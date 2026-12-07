using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [Materials] (--materials true): una línea de estimación de coste (msdyn_estimateline) por asignación de recurso Material y mes.
// Importe del mes = coste de la asignación en el MPP x unidades del mes / unidades totales (Timephased); la última línea absorbe el redondeo.

public sealed record MaterialLine(string Month, decimal Units, decimal Amount, DateTime LocalDate, Guid LineId, PlannedTask Task);

public sealed record MaterialAssignmentPlan(
    MppResourceAssignment Assignment, MppResource Resource, string Mode, decimal MppCost, IReadOnlyList<MaterialLine> Lines, string? Note);

public sealed record MaterialPlan(IReadOnlyList<MaterialAssignmentPlan> Assignments, IReadOnlyList<MppResourceAssignment> CostAssignments, IReadOnlyList<string> Warnings);

public sealed record MaterialEnvironment(Guid EstimateId, Guid OrganizationalUnitId, Guid UnitId, Guid UnitScheduleId, string UnitName);

public sealed record ExistingEstimateLine(Guid Id, decimal? Amount, int? TransactionType);

public sealed record MaterialTaskCost(Guid TaskId, decimal? PlannedMaterialCost);

public interface IMaterialEstimateService
{
    /// <summary>Cabecera de estimación del proyecto, unidad organizativa (la del proyecto o, si no la tiene, la configurada) y unidad de medida. Falla si falta algo.</summary>
    Task<MaterialEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Líneas de estimación del proyecto (coste y venta emparejada).</summary>
    Task<IReadOnlyList<ExistingEstimateLine>> ReadLinesAsync(Guid projectId, CancellationToken cancellationToken);
    Task CreateLineAsync(Guid projectId, MaterialEnvironment environment, MaterialLine line, string resourceName, CancellationToken cancellationToken);
    /// <summary>msdyn_plannedmaterialcost de las tareas (null si no se puede leer).</summary>
    Task<IReadOnlyList<MaterialTaskCost>> ReadTaskCostsAsync(Guid projectId, CancellationToken cancellationToken);
}

/// <summary>Minutos laborables del calendario elegido (excepciones no recurrentes, semanas de trabajo y semana base); las excepciones recurrentes no se tienen en cuenta.</summary>
public sealed class ProjectWorkingTime
{
    private readonly ChosenProjectCalendar _calendar;
    private readonly Dictionary<DateOnly, IReadOnlyList<NormalizedTimePeriod>> _cache = [];

    public ProjectWorkingTime(ChosenProjectCalendar calendar) => _calendar = calendar;

    public decimal WorkingMinutes(DateTime from, DateTime to)
    {
        decimal total = 0;
        for (var d = from.Date; d <= to.Date; d = d.AddDays(1))
        {
            var dayStart = d == from.Date ? from.TimeOfDay.TotalMinutes : 0d;
            var dayEnd = d == to.Date ? to.TimeOfDay.TotalMinutes : 1440d;
            foreach (var p in Periods(DateOnly.FromDateTime(d)))
            {
                var overlap = Math.Min(p.EndMinute, dayEnd) - Math.Max(p.StartMinute, dayStart);
                if (overlap > 0) total += (decimal)overlap;
            }
        }
        return total;
    }

    private IReadOnlyList<NormalizedTimePeriod> Periods(DateOnly date)
    {
        if (_cache.TryGetValue(date, out var cached)) return cached;
        var exception = _calendar.Exceptions.LastOrDefault(e => !e.IsRecurring && e.From <= date && date <= e.To);
        IReadOnlyList<NormalizedTimePeriod> periods;
        if (exception is not null) periods = exception.Working ? Parse(exception.Periods) : [];
        else
        {
            var week = _calendar.Chosen.WorkWeeks.FirstOrDefault(w => w.From <= date && date <= w.To);
            var days = week?.Days ?? _calendar.Chosen.Days;
            var day = days.FirstOrDefault(x => Enum.TryParse<DayOfWeek>(x.Day, true, out var dow) && dow == date.DayOfWeek);
            periods = day is { EffectiveWorking: true } ? Parse(day.EffectivePeriods) : [];
        }
        return _cache[date] = periods;
    }

    private static IReadOnlyList<NormalizedTimePeriod> Parse(IEnumerable<string> raw)
    {
        try { return MppCalendarNormalizer.ParsePeriods(raw, "material cost split"); }
        catch (CalendarImportException) { return []; }
    }
}

public static class MaterialPlanner
{
    public static Guid LineId(Guid projectId, int assignmentUniqueId, string month)
        => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{projectId:D}:materialline:{assignmentUniqueId}:{month}");

    public static MaterialPlan Build(MppProject project, TaskPlan taskPlan, ProjectWorkingTime workingTime, Guid projectId)
    {
        var resources = project.Resources.Where(r => !r.IsNull).GroupBy(r => r.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var tasksByUid = taskPlan.Tasks.Where(t => t.Source.LinkLimitBridge is null).GroupBy(t => t.Source.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var warnings = new List<string>();
        var plans = new List<MaterialAssignmentPlan>();
        var costAssignments = new List<MppResourceAssignment>();

        // Split reparte la asignación en una por parte con el mismo coste y la misma escala de tiempo: se vuelve a una sola por asignación original.
        foreach (var group in project.ResourceAssignments.GroupBy(a => a.OriginalUniqueId ?? a.UniqueId).OrderBy(g => g.Key))
        {
            var first = group.First();
            if (first.ResourceUniqueId is not { } ruid || !resources.TryGetValue(ruid, out var resource)) continue;
            if (string.Equals(resource.Type, "Cost", StringComparison.OrdinalIgnoreCase)) { costAssignments.Add(first); continue; }
            if (!string.Equals(resource.Type, "Material", StringComparison.OrdinalIgnoreCase)) continue;

            var candidates = group.Select(a => a.TaskUniqueId).Where(u => u is not null).Select(u => tasksByUid.GetValueOrDefault(u!.Value)).OfType<PlannedTask>().ToList();
            var cost = first.Cost is { } c ? Math.Round(c, 2, MidpointRounding.AwayFromZero) : 0m;
            if (candidates.Count == 0)
            {
                plans.Add(new MaterialAssignmentPlan(first, resource, "-", cost, [], "the task is not in the import plan (--max-tasks / --task-ids?)"));
                continue;
            }
            if (cost == 0m)
            {
                plans.Add(new MaterialAssignmentPlan(first, resource, "-", cost, [], "cost 0 in the MPP: no line"));
                continue;
            }

            var (mode, months, note) = SplitByMonth(first, resource, candidates, workingTime);
            var lines = new List<MaterialLine>();
            if (months.Count > 0)
            {
                var totalUnits = months.Sum(m => m.Units);
                var left = cost;
                for (var i = 0; i < months.Count; i++)
                {
                    var m = months[i];
                    var amount = i == months.Count - 1 ? left : Math.Round(cost * m.Units / totalUnits, 2, MidpointRounding.AwayFromZero);
                    left -= amount;
                    if (amount == 0m) continue;
                    var key = m.Date.ToString("yyyy-MM", CultureInfo.InvariantCulture);
                    lines.Add(new MaterialLine(key, m.Units, amount, m.Date, LineId(projectId, first.OriginalUniqueId ?? first.UniqueId, key), PickTask(candidates, m.Date)));
                }
            }
            plans.Add(new MaterialAssignmentPlan(first, resource, mode, cost, lines, note));
        }
        return new MaterialPlan(plans, costAssignments, warnings);
    }

    /// <summary>Con Split: la parte cuyas fechas contienen el día de la línea; si ninguna, la más cercana por inicio.</summary>
    private static PlannedTask PickTask(IReadOnlyList<PlannedTask> candidates, DateTime date)
    {
        if (candidates.Count == 1) return candidates[0];
        return candidates.FirstOrDefault(t => t.Source.Start is { } s && t.Source.Finish is { } f && s.Date <= date.Date && date.Date <= f.Date)
               ?? candidates.OrderBy(t => t.Source.Start is { } s ? Math.Abs((s - date).TotalDays) : double.MaxValue).First();
    }

    private static (string Mode, List<(DateTime Date, decimal Units)> Months, string? Note) SplitByMonth(
        MppResourceAssignment a, MppResource resource, IReadOnlyList<PlannedTask> candidates, ProjectWorkingTime workingTime)
    {
        var segments = Segments(a, "Regular").Concat(Segments(a, "Overtime")).ToList();
        var mode = "Timephased (actual + remaining work)";
        if (segments.Count == 0)
        {
            segments = Segments(a, "PlannedWork").ToList();
            mode = "Timephased (planned work)";
        }
        var months = new SortedDictionary<string, (DateTime Date, decimal Units)>();
        foreach (var s in segments)
            foreach (var piece in SplitSegment(s, workingTime))
                Add(months, piece.Date, piece.Units);
        if (months.Count > 0 && months.Values.Sum(m => m.Units) > 0m) return (mode, months.Values.Where(m => m.Units > 0m).OrderBy(m => m.Date).ToList(), null);

        // Sin escala de tiempo útil: AccrueAt del recurso (Start / End / Prorated) sobre las fechas de la asignación (o de la tarea).
        var start = a.Start ?? candidates.Select(t => t.Source.Start).FirstOrDefault(d => d is not null);
        var finish = a.Finish ?? candidates.Select(t => t.Source.Finish).LastOrDefault(d => d is not null);
        if (start is not { } from || finish is not { } to) return ("AccrueAt", [], "no timephased and no dates: no line");
        var accrue = resource.AccrueAt ?? "Prorated";
        if (accrue.Equals("Start", StringComparison.OrdinalIgnoreCase)) return ($"AccrueAt = Start", [(from.Date, 1m)], null);
        if (accrue.Equals("End", StringComparison.OrdinalIgnoreCase)) return ($"AccrueAt = End", [(to.Date, 1m)], null);
        var prorated = new SortedDictionary<string, (DateTime Date, decimal Units)>();
        foreach (var piece in SplitSegment(new MppTimephasedSegment(from, to, 1m), workingTime)) Add(prorated, piece.Date, piece.Units);
        return ($"AccrueAt = {accrue} (no timephased)", prorated.Values.Where(m => m.Units > 0m).OrderBy(m => m.Date).ToList(), null);
    }

    private static void Add(SortedDictionary<string, (DateTime Date, decimal Units)> months, DateTime date, decimal units)
    {
        var key = date.ToString("yyyy-MM", CultureInfo.InvariantCulture);
        months[key] = months.TryGetValue(key, out var m) ? (m.Date <= date ? m.Date : date, m.Units + units) : (date, units);
    }

    private static IEnumerable<MppTimephasedSegment> Segments(MppResourceAssignment a, string nameContains)
        => a.Timephased.Where(kv => kv.Key.Contains(nameContains, StringComparison.OrdinalIgnoreCase)).SelectMany(kv => kv.Value).Where(s => s.Minutes > 0m);

    /// <summary>Un tramo dentro de un mes pasa entero (fecha = inicio del tramo, medianoche); uno que cruza meses se reparte por tiempo laborable del calendario (o natural si no hay).</summary>
    internal static IEnumerable<(DateTime Date, decimal Units)> SplitSegment(MppTimephasedSegment s, ProjectWorkingTime workingTime)
    {
        var hours = s.Minutes / 60m;
        if (s.Start.Year == s.Finish.Year && s.Start.Month == s.Finish.Month) { yield return (s.Start.Date, hours); yield break; }
        var parts = new List<(DateTime Date, decimal Weight)>();
        for (var monthStart = new DateTime(s.Start.Year, s.Start.Month, 1); monthStart <= s.Finish; monthStart = monthStart.AddMonths(1))
        {
            var from = monthStart > s.Start ? monthStart : s.Start;
            var monthEnd = monthStart.AddMonths(1);
            var to = monthEnd < s.Finish ? monthEnd : s.Finish;
            parts.Add((from.Date, workingTime.WorkingMinutes(from, to)));
        }
        if (parts.Sum(p => p.Weight) <= 0m)
        {
            parts.Clear();
            for (var monthStart = new DateTime(s.Start.Year, s.Start.Month, 1); monthStart <= s.Finish; monthStart = monthStart.AddMonths(1))
            {
                var from = monthStart > s.Start ? monthStart : s.Start;
                var monthEnd = monthStart.AddMonths(1);
                var to = monthEnd < s.Finish ? monthEnd : s.Finish;
                parts.Add((from.Date, (decimal)(to - from).TotalMinutes));
            }
        }
        var total = parts.Sum(p => p.Weight);
        if (total <= 0m) { yield return (s.Start.Date, hours); yield break; }
        foreach (var p in parts.Where(p => p.Weight > 0m)) yield return (p.Date, hours * p.Weight / total);
    }
}

public sealed record MaterialSummary(int Assignments, int Lines, int Created, int Reused, int Different, decimal MppTotal, decimal CreatedTotal, decimal PoTotal, int PairedSalesLines);

/// <summary>Crea las líneas de estimación de coste de los materiales. Idempotente: el id de la línea es determinista (asignación + mes); si existe y el importe coincide se reutiliza.</summary>
public sealed class ProjectMaterialImporter
{
    private const decimal Tolerance = 0.005m;
    private const int SalesTransactionType = 192350005;
    private readonly IMaterialEstimateService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;

    public ProjectMaterialImporter(IMaterialEstimateService service, CalendarImportSettings settings, TextWriter output)
    {
        _service = service;
        _settings = settings;
        _out = output;
    }

    public async Task<MaterialSummary> RunAsync(Guid projectId, MppProject project, ChosenProjectCalendar calendar, bool dryRun, CancellationToken ct)
    {
        var taskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var plan = MaterialPlanner.Build(project, taskPlan, new ProjectWorkingTime(calendar), projectId);
        var env = await _service.ReadEnvironmentAsync(projectId, ct).ConfigureAwait(false);
        Line("Estimate header", env.EstimateId.ToString("D"));
        Line("Organizational unit", env.OrganizationalUnitId.ToString("D"));
        Line("Unit", $"{env.UnitName} {env.UnitId:D} (schedule {env.UnitScheduleId:D})");
        var existing = (await _service.ReadLinesAsync(projectId, ct).ConfigureAwait(false)).GroupBy(l => l.Id).ToDictionary(g => g.Key, g => g.First());

        int created = 0, reused = 0, different = 0, budget = _settings.MaterialMaxLines ?? int.MaxValue;
        decimal createdTotal = 0m;
        var createdByTask = new Dictionary<Guid, decimal>();
        _out.WriteLine();
        foreach (var a in plan.Assignments)
        {
            var results = new List<string>();
            decimal assignmentCreated = 0m;
            foreach (var l in a.Lines)
            {
                string result;
                if (existing.TryGetValue(l.LineId, out var found))
                {
                    if (found.Amount is { } amount && Math.Abs(amount - l.Amount) <= Tolerance) { result = "Reused"; reused++; assignmentCreated += l.Amount; }
                    else { result = $"DIFFERENT (existing {found.Amount?.ToString("0.00", CultureInfo.InvariantCulture) ?? "-"}; not modified)"; different++; }
                }
                else if (budget <= 0) result = "Skipped (--material-max-lines reached)";
                else
                {
                    if (!dryRun) await _service.CreateLineAsync(projectId, env, l, a.Resource.Name ?? string.Empty, ct).ConfigureAwait(false);
                    budget--;
                    created++;
                    assignmentCreated += l.Amount;
                    createdTotal += l.Amount;
                    createdByTask[l.Task.TaskId] = createdByTask.GetValueOrDefault(l.Task.TaskId) + l.Amount;
                    result = dryRun ? "Would create" : "Created";
                }
                results.Add($"{l.Month}: {l.Amount.ToString("0.00", CultureInfo.InvariantCulture)} [{result}]");
            }

            var mppRounded = a.MppCost;
            var status = a.Lines.Count == 0 ? a.Note ?? "no lines" : Math.Abs(a.Lines.Sum(l => l.Amount) - mppRounded) <= Tolerance ? "OK" : "SUM MISMATCH";
            _out.WriteLine($"      Assignment {a.Assignment.UniqueId} (task {a.Assignment.TaskUniqueId} {Trim(a.Assignment.TaskName)}; resource {Trim(a.Resource.Name)}; {a.Mode})");
            _out.WriteLine($"         lines {a.Lines.Count}: {(results.Count == 0 ? "-" : string.Join("; ", results))}");
            _out.WriteLine($"         MPP total {mppRounded.ToString("0.00", CultureInfo.InvariantCulture)}  lines total {a.Lines.Sum(l => l.Amount).ToString("0.00", CultureInfo.InvariantCulture)}  result: {status}");
        }

        var mppTotal = plan.Assignments.Sum(a => a.MppCost);
        var pairedAndCost = await _service.ReadLinesAsync(projectId, ct).ConfigureAwait(false);
        var expectedIds = plan.Assignments.SelectMany(a => a.Lines).Select(l => l.LineId).ToHashSet();
        var poTotal = dryRun ? 0m : pairedAndCost.Where(l => expectedIds.Contains(l.Id)).Sum(l => l.Amount ?? 0m);
        var paired = dryRun ? 0 : pairedAndCost.Count(l => l.TransactionType == SalesTransactionType);

        _out.WriteLine();
        _out.WriteLine("[Materials summary]");
        Line("Material assignments", plan.Assignments.Count.ToString());
        Line("Lines planned", plan.Assignments.Sum(a => a.Lines.Count).ToString());
        Line(dryRun ? "Would create" : "Created", created.ToString());
        Line("Reused (same amount)", reused.ToString());
        Line("Different amount", different.ToString());
        Line("MPP total (cost)", mppTotal.ToString("0.00", CultureInfo.InvariantCulture));
        Line("Created total", createdTotal.ToString("0.00", CultureInfo.InvariantCulture));
        Line("Project Operations", dryRun ? "(dry-run: not read)" : $"{poTotal.ToString("0.00", CultureInfo.InvariantCulture)} in cost lines of these assignments; paired sales lines in project: {paired}");
        if (!dryRun && createdByTask.Count > 0) await PrintTaskCostsAsync(projectId, createdByTask, ct).ConfigureAwait(false);
        if (plan.CostAssignments.Count > 0)
            Line("Cost resources", $"{plan.CostAssignments.Count} assignments pending (not imported yet): {string.Join(", ", plan.CostAssignments.Select(c => c.UniqueId))}");
        foreach (var w in plan.Warnings) Line("WARNING", w);
        return new MaterialSummary(plan.Assignments.Count, plan.Assignments.Sum(a => a.Lines.Count), created, reused, different, mppTotal, createdTotal, poTotal, paired);
    }

    /// <summary>Plan de materiales sin Dataverse (líneas y total del MPP); las líneas se crean en la fase [Materials].</summary>
    public static void PrintOfflinePlan(MppProject project, CalendarImportSettings settings, ChosenProjectCalendar calendar, TextWriter o)
    {
        var inv = CultureInfo.InvariantCulture;
        var projectGuid = project.ProjectGuid ?? Guid.Empty;
        var taskPlan = TaskImportPlanner.Build(project, settings.DurationRules, new TaskSelection(settings.TaskMaxCount, settings.TaskUniqueIds), projectGuid);
        var plan = MaterialPlanner.Build(project, taskPlan, new ProjectWorkingTime(calendar), projectGuid);
        o.WriteLine();
        o.WriteLine("[Materials] Plan (offline, nothing is created)");
        o.WriteLine($"      Material assignments  : {plan.Assignments.Count}");
        o.WriteLine($"      Lines planned         : {plan.Assignments.Sum(a => a.Lines.Count)}");
        o.WriteLine($"      MPP total (cost)      : {plan.Assignments.Sum(a => a.MppCost).ToString("0.00", inv)}");
        o.WriteLine($"      Lines total           : {plan.Assignments.Sum(a => a.Lines.Sum(l => l.Amount)).ToString("0.00", inv)}");
        o.WriteLine($"      Negative lines        : {plan.Assignments.Sum(a => a.Lines.Count(l => l.Amount < 0m))} ({plan.Assignments.Sum(a => a.Lines.Where(l => l.Amount < 0m).Sum(l => l.Amount)).ToString("0.00", inv)})");
        o.WriteLine($"      Without lines         : {plan.Assignments.Count(a => a.Lines.Count == 0)}");
        o.WriteLine($"      Cost resources        : {plan.CostAssignments.Count} assignments pending (not imported)");
        foreach (var w in plan.Warnings.Take(10)) o.WriteLine($"      WARNING               : {w}");
    }

    private async Task PrintTaskCostsAsync(Guid projectId, Dictionary<Guid, decimal> createdByTask, CancellationToken ct)
    {
        var costs = await _service.ReadTaskCostsAsync(projectId, ct).ConfigureAwait(false);
        foreach (var (taskId, created) in createdByTask)
        {
            var po = costs.FirstOrDefault(c => c.TaskId == taskId)?.PlannedMaterialCost;
            Line("Task planned material cost", $"{taskId:D}: created lines {created.ToString("0.00", CultureInfo.InvariantCulture)}, msdyn_plannedmaterialcost {(po is { } v ? v.ToString("0.00", CultureInfo.InvariantCulture) : "(not readable)")}");
        }
    }

    private static string Trim(string? name) => (name ?? string.Empty).Length <= 40 ? name ?? string.Empty : name![..37] + "...";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-26}: {value}");
}

public sealed class DataverseMaterialEstimateService : IMaterialEstimateService
{
    private const int CostTransactionType = 192350000;
    private const int MaterialClassification = 192350002;
    private const int BillingTypeNonChargeable = 192350001;
    private const int MadridTimeZoneCode = 105;
    /// <summary>Nombre de la unidad de medida por defecto en Project Operations para líneas sin producto (suposición: la línea de referencia no indica la unidad).</summary>
    private const string DefaultUnitName = "Primary Unit";
    private readonly DataverseClient _client;
    private readonly CalendarImportSettings _settings;

    public DataverseMaterialEstimateService(DataverseClient client, CalendarImportSettings settings)
    {
        _client = client;
        _settings = settings;
    }

    public async Task<MaterialEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken ct)
    {
        var estimates = await _client.GetAsync($"msdyn_estimates?$select=msdyn_estimateid&$filter={Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}")}&$top=1", ct).ConfigureAwait(false);
        var estimateId = Guid.TryParse((estimates["value"] as JsonArray)?.FirstOrDefault()?["msdyn_estimateid"]?.GetValue<string>(), out var e)
            ? e
            : throw new CalendarImportException(ImportExitCodes.Resources, "Materials", "El proyecto no tiene cabecera de estimación (msdyn_estimate).");

        var project = await _client.GetAsync($"msdyn_projects({projectId:D})?$select=_msdyn_contractorganizationalunitid_value", ct).ConfigureAwait(false);
        var unitId = Guid.TryParse(project["_msdyn_contractorganizationalunitid_value"]?.GetValue<string>(), out var o) ? o : _settings.DefaultResourcingUnitId;
        if (unitId is not { } orgUnit)
            throw new CalendarImportException(ImportExitCodes.Resources, "Materials", "No hay unidad organizativa: el proyecto no la tiene y falta calendarImport.defaultResourcingUnitId.");

        var uoms = await _client.GetAsync($"uoms?$select=uomid,name,_uomscheduleid_value&$filter={Uri.EscapeDataString($"name eq '{DefaultUnitName}'")}&$top=1", ct).ConfigureAwait(false);
        var uom = (uoms["value"] as JsonArray)?.FirstOrDefault();
        if (!Guid.TryParse(uom?["uomid"]?.GetValue<string>(), out var uomId) || !Guid.TryParse(uom?["_uomscheduleid_value"]?.GetValue<string>(), out var scheduleId))
            throw new CalendarImportException(ImportExitCodes.Resources, "Materials", $"No se encuentra la unidad de medida '{DefaultUnitName}' (uom) con su grupo de unidades.");
        return new MaterialEnvironment(estimateId, orgUnit, uomId, scheduleId, DefaultUnitName);
    }

    public async Task<IReadOnlyList<ExistingEstimateLine>> ReadLinesAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_estimatelines?$select=msdyn_estimatelineid,msdyn_amount,msdyn_transactiontypecode&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var list = new List<ExistingEstimateLine>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_estimatelineid"]?.GetValue<string>(), out var id))
                list.Add(new ExistingEstimateLine(id, ToDecimal(item!["msdyn_amount"]), item["msdyn_transactiontypecode"]?.GetValue<int>()));
        return list;
    }

    public async Task CreateLineAsync(Guid projectId, MaterialEnvironment env, MaterialLine line, string resourceName, CancellationToken ct)
    {
        var utc = TimeZoneHelper.ConvertMppToUtc(line.LocalDate.Date, MadridTimeZoneCode).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var body = new JsonObject
        {
            ["msdyn_estimatelineid"] = line.LineId.ToString("D"),
            ["msdyn_transactiontypecode"] = CostTransactionType,
            ["msdyn_transactionclassification"] = MaterialClassification,
            ["msdyn_isproductoverridden"] = true,
            ["msdyn_writeinproductdescription"] = resourceName,
            ["msdyn_quantity"] = 1,
            ["msdyn_price"] = line.Amount,
            ["msdyn_amount"] = line.Amount,
            ["msdyn_startdatetime"] = utc,
            ["msdyn_enddatetime"] = utc,
            ["msdyn_accountingdate"] = utc,
            ["msdyn_billingtype"] = BillingTypeNonChargeable,
            ["msdyn_Task@odata.bind"] = $"/msdyn_projecttasks({line.Task.TaskId:D})",
            ["msdyn_Project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_Estimate@odata.bind"] = $"/msdyn_estimates({env.EstimateId:D})",
            ["msdyn_Unit@odata.bind"] = $"/uoms({env.UnitId:D})",
            ["msdyn_UnitSchedule@odata.bind"] = $"/uomschedules({env.UnitScheduleId:D})",
            ["msdyn_ResourceOrganizationalUnitId@odata.bind"] = $"/msdyn_organizationalunits({env.OrganizationalUnitId:D})"
        };
        await _client.PostActionAsync("msdyn_estimatelines", body, ct).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<MaterialTaskCost>> ReadTaskCostsAsync(Guid projectId, CancellationToken ct)
    {
        try
        {
            var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
            var response = await _client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid,msdyn_plannedmaterialcost&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
            var list = new List<MaterialTaskCost>();
            foreach (var item in response["value"] as JsonArray ?? [])
                if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id)) list.Add(new MaterialTaskCost(id, ToDecimal(item!["msdyn_plannedmaterialcost"])));
            return list;
        }
        catch (HttpRequestException) { return []; }
    }

    private static decimal? ToDecimal(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : null) : null;
}
