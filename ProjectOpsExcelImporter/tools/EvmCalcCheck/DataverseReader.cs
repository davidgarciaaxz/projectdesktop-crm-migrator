using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace EvmCalcCheck;

/// <summary>Read-only access to Dataverse: only Retrieve, RetrieveMultiple and RetrieveAttribute are used.</summary>
internal sealed class DataverseReader
{
    public const int BaselineStatusCompleted = 2;
    public const int BaselineStatusApproved = 4;
    public const int TransactionTypeCost = 192350000;
    private const string UserLocal = "UserLocal";
    private const string RomanceTimeZoneId = "Romance Standard Time";
    private const string FallbackTimeZoneId = "Europe/Madrid";
    private readonly IOrganizationService _service;

    public DataverseReader(IOrganizationService service) => _service = service;

    public List<string> Warnings { get; } = [];

    public ProjectInfo ReadProject(Guid projectId)
    {
        Entity p = _service.Retrieve("msdyn_project", projectId, new ColumnSet("msdyn_subject", "axz_evmopeningdate", "axz_evmignoreactualsuntil"));
        return new ProjectInfo(
            p.GetAttributeValue<string>("msdyn_subject") ?? string.Empty,
            p.GetAttributeValue<DateTime?>("axz_evmopeningdate"),
            p.GetAttributeValue<DateTime?>("axz_evmignoreactualsuntil"));
    }

    /// <summary>Working days of the cutoff month (same rule as AvancePM): days with an Available block from ExpandCalendar on the project calendar
    /// (msdyn_calendarid, text GUID). If the calendar is missing or cannot be expanded: Monday-Friday, with a warning.</summary>
    public WorkdayCalendar ReadWorkdays(Guid projectId, DateOnly cutoff)
    {
        WorkdayCalendar monFri = new(d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday, "Monday-Friday");
        Entity project = _service.Retrieve("msdyn_project", projectId, new ColumnSet("msdyn_calendarid"));
        string rawCalendarId = (project.GetAttributeValue<string>("msdyn_calendarid") ?? string.Empty).Trim('{', '}', ' ');
        if (!Guid.TryParse(rawCalendarId, out Guid calendarId))
        {
            Warnings.Add("Project has no calendar: cutoff-month PV is prorated with Monday-Friday.");
            return monFri;
        }
        try
        {
            TimeZoneInfo zone = Zone();
            DateTime from = new(cutoff.Year, cutoff.Month, 1);
            DateTime to = from.AddMonths(1);
            ExpandCalendarRequest request = new()
            {
                CalendarId = calendarId,
                Start = TimeZoneInfo.ConvertTimeToUtc(from, zone).AddDays(-1),
                End = TimeZoneInfo.ConvertTimeToUtc(to, zone).AddDays(1)
            };
            ExpandCalendarResponse response = (ExpandCalendarResponse)_service.Execute(request);
            HashSet<DateOnly> days = [];
            foreach (TimeInfo block in response.result ?? [])
            {
                if (block.TimeCode != 0 || (block.SubCode != SubCode.Unspecified && block.SubCode != SubCode.Schedulable)) continue;
                if (!block.Start.HasValue || !block.End.HasValue || block.End <= block.Start) continue;
                DateTime s = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(block.Start.Value, DateTimeKind.Utc), zone);
                DateTime e = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(block.End.Value, DateTimeKind.Utc), zone);
                for (DateTime d = s.Date; d < e; d = d.AddDays(1)) days.Add(DateOnly.FromDateTime(d));
            }
            if (days.Count == 0)
            {
                Warnings.Add("The project calendar has no working days in the cutoff month: Monday-Friday is used.");
                return monFri;
            }
            return new WorkdayCalendar(days.Contains, "project calendar");
        }
        catch (Exception ex)
        {
            Warnings.Add($"The project calendar could not be expanded ({ex.Message}): Monday-Friday is used.");
            return monFri;
        }
    }

    public List<BaselineHeader> ReadHeaders(Guid projectId)
    {
        QueryExpression query = new("axz_projectbaseline")
        {
            ColumnSet = new ColumnSet("axz_name", "axz_baselinenumber", "axz_mppbaselinenumber", "axz_status")
        };
        query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
        return RetrieveAll(query)
            .Select(e => new BaselineHeader(
                e.Id,
                e.GetAttributeValue<string>("axz_name") ?? string.Empty,
                e.GetAttributeValue<int?>("axz_baselinenumber"),
                e.GetAttributeValue<int?>("axz_mppbaselinenumber"),
                e.GetAttributeValue<OptionSetValue>("axz_status")?.Value))
            .ToList();
    }

    public List<TaskBaselineRecord> ReadTaskBaselines(Guid baselineId)
    {
        QueryExpression query = new("axz_projecttaskbaseline")
        {
            ColumnSet = new ColumnSet("axz_name", "axz_projecttaskid", "axz_sourceprojecttaskid", "axz_totalcost")
        };
        query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
        return RetrieveAll(query)
            .Select(e => new TaskBaselineRecord(
                e.Id,
                e.GetAttributeValue<EntityReference>("axz_projecttaskid")?.Id,
                int.TryParse(e.GetAttributeValue<string>("axz_sourceprojecttaskid"), out int uid) ? uid : null,
                e.GetAttributeValue<string>("axz_name") ?? string.Empty,
                Dec(e, "axz_totalcost")))
            .ToList();
    }

    public List<PeriodRecord> ReadPeriods(Guid baselineId)
    {
        string behavior = BehaviorOf("axz_projecttaskbaselineperiod", "axz_periodstart");
        QueryExpression query = new("axz_projecttaskbaselineperiod")
        {
            ColumnSet = new ColumnSet("axz_projecttaskbaselineid", "axz_periodstart", "axz_totalcost", "axz_effort")
        };
        query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
        List<PeriodRecord> periods = [];
        foreach (Entity e in RetrieveAll(query))
        {
            EntityReference? taskBaseline = e.GetAttributeValue<EntityReference>("axz_projecttaskbaselineid");
            DateTime? start = e.GetAttributeValue<DateTime?>("axz_periodstart");
            if (taskBaseline is null || start is null) continue;
            periods.Add(new PeriodRecord(taskBaseline.Id, ToDay(start.Value, behavior), Dec(e, "axz_totalcost"), Dec(e, "axz_effort")));
        }
        return periods;
    }

    public List<PoTask> ReadPoTasks(Guid projectId)
    {
        QueryExpression query = new("msdyn_projecttask") { ColumnSet = new ColumnSet("msdyn_subject", "axz_pmpercentcomplete") };
        query.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
        return RetrieveAll(query)
            .Select(e => new PoTask(e.Id, e.GetAttributeValue<string>("msdyn_subject") ?? string.Empty, DecN(e, "axz_pmpercentcomplete")))
            .ToList();
    }

    public List<OpeningRecord> ReadOpeningBalances(Guid projectId)
    {
        QueryExpression query = new("axz_evmopeningbalance")
        {
            ColumnSet = new ColumnSet("axz_mpptaskuniqueid", "axz_projecttaskid", "axz_actualcost", "axz_actualwork")
        };
        query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
        return RetrieveAll(query)
            .Select(e => new OpeningRecord(
                e.GetAttributeValue<int?>("axz_mpptaskuniqueid"),
                e.GetAttributeValue<EntityReference>("axz_projecttaskid")?.Id,
                Dec(e, "axz_actualcost"),
                Dec(e, "axz_actualwork")))
            .ToList();
    }

    /// <summary>Cost actuals of the project up to the cutoff day (inclusive). Returns the included ones and how many were read.</summary>
    public (List<ActualRecord> Included, int Read) ReadActuals(Guid projectId, DateOnly cutoff, DateTime? ignoreCreatedUntil)
    {
        string behavior = BehaviorOf("msdyn_actual", "msdyn_transactiondate");
        QueryExpression query = new("msdyn_actual")
        {
            ColumnSet = new ColumnSet("msdyn_amount", "msdyn_task", "msdyn_transactiondate", "createdon", "msdyn_quantity", "msdyn_unit")
        };
        query.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
        query.Criteria.AddCondition("msdyn_transactiontypecode", ConditionOperator.Equal, TransactionTypeCost);
        query.Criteria.AddCondition("msdyn_amount", ConditionOperator.NotNull);
        // Loose server-side bound (two extra days); the exact day comparison is done below with the column's DateTimeBehavior.
        query.Criteria.AddCondition("msdyn_transactiondate", ConditionOperator.LessThan, cutoff.AddDays(2).ToDateTime(TimeOnly.MinValue));
        if (ignoreCreatedUntil is { } until) query.Criteria.AddCondition("createdon", ConditionOperator.GreaterThan, until);

        HashSet<Guid> hourUnits = ReadHourUnitIds();
        List<Entity> rows = RetrieveAll(query);
        List<ActualRecord> included = [];
        foreach (Entity e in rows)
        {
            DateTime? date = e.GetAttributeValue<DateTime?>("msdyn_transactiondate");
            if (date is null) continue;
            DateOnly day = ToDay(date.Value, behavior);
            if (day > cutoff) continue;
            Guid? unitId = e.GetAttributeValue<EntityReference>("msdyn_unit")?.Id;
            bool isHour = unitId is { } u && hourUnits.Contains(u);
            included.Add(new ActualRecord(e.GetAttributeValue<EntityReference>("msdyn_task")?.Id, Dec(e, "msdyn_amount"), day, Dec(e, "msdyn_quantity"), isHour));
        }
        return (included, rows.Count);
    }

    /// <summary>Ids of the units of measure (uom) whose name is an hour unit (hour, hours, hora, horas).</summary>
    private HashSet<Guid> ReadHourUnitIds()
    {
        string[] hourNames = ["hour", "hours", "hora", "horas"];
        QueryExpression query = new("uom") { ColumnSet = new ColumnSet("name") };
        return RetrieveAll(query)
            .Where(e => hourNames.Contains((e.GetAttributeValue<string>("name") ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase))
            .Select(e => e.Id)
            .ToHashSet();
    }

    private List<Entity> RetrieveAll(QueryExpression query)
    {
        List<Entity> all = [];
        query.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
        while (true)
        {
            EntityCollection page = _service.RetrieveMultiple(query);
            all.AddRange(page.Entities);
            if (!page.MoreRecords) break;
            query.PageInfo.PageNumber++;
            query.PageInfo.PagingCookie = page.PagingCookie;
        }
        return all;
    }

    private string BehaviorOf(string entity, string attribute)
    {
        try
        {
            RetrieveAttributeRequest request = new() { EntityLogicalName = entity, LogicalName = attribute, RetrieveAsIfPublished = false };
            RetrieveAttributeResponse response = (RetrieveAttributeResponse)_service.Execute(request);
            if (response.AttributeMetadata is DateTimeAttributeMetadata dateTime && dateTime.DateTimeBehavior is { } behavior) return behavior.Value;
        }
        catch (Exception ex)
        {
            Warnings.Add($"Could not read the DateTimeBehavior of {entity}.{attribute} ({ex.Message}); assuming {UserLocal}.");
        }
        return UserLocal;
    }

    private static DateOnly ToDay(DateTime value, string behavior)
    {
        if (!behavior.Equals(UserLocal, StringComparison.OrdinalIgnoreCase)) return DateOnly.FromDateTime(value);
        DateTime utc = value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc);
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, Zone()));
    }

    private static TimeZoneInfo Zone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(RomanceTimeZoneId); }
        catch (TimeZoneNotFoundException) { return TimeZoneInfo.FindSystemTimeZoneById(FallbackTimeZoneId); }
    }

    private static decimal Dec(Entity e, string attribute) => DecN(e, attribute) ?? 0m;

    private static decimal? DecN(Entity e, string attribute) => e.GetAttributeValue<object>(attribute) switch
    {
        Money m => m.Value,
        decimal d => d,
        double x => (decimal)x,
        int i => i,
        _ => null
    };
}
