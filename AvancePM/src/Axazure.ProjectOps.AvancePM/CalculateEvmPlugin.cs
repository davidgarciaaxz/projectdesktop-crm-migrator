using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Axazure.ProjectOps.FinancialForecast;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>
    /// Custom API axz_CalculateEVM (action bound to msdyn_project, synchronous, main stage = inside the DB transaction).
    /// In: ReportingMonth (Date), SaveSnapshot (Bool), Source (Int: 1 Manual, 2 Automatic), SkipIfExists (Bool), CutoffDate (Date, optional; if missing, today in the configured time zone).
    /// Out: Status (Created | Skipped | Calculation only | Error), Message, SnapshotId (Guid), ResultJson.
    /// Skipped: snapshot already exists (SkipIfExists), or the project has no current baseline or its BAC is 0. The no-baseline case is Skipped, not Error, so callers branch on Status.
    /// Expected cases return Status + Message without throwing; unexpected errors throw InvalidPluginExecutionException (rolls back).
    /// Reads and writes with system rights AFTER checking that the calling user can read the project.
    /// Config (unsecure, optional): Windows time zone id, default "Romance Standard Time".
    /// </summary>
    public class CalculateEvmPlugin : IPlugin
    {
        const int Completed = 2, Approved = 4, CostTransaction = 192350000;
        const int ClassTime = 192350000, ClassExpense = 192350001, ClassMaterial = 192350002;   // msdyn_transactionclassification
        const int SourceManual = 913640000, SourceAutomatic = 913640001;
        readonly string _zoneId;

        public CalculateEvmPlugin() : this(null) { }
        public CalculateEvmPlugin(string unsecureConfig) { _zoneId = string.IsNullOrWhiteSpace(unsecureConfig) ? "Romance Standard Time" : unsecureConfig.Trim(); }

        public void Execute(IServiceProvider sp)
        {
            var ctx = (IPluginExecutionContext)sp.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)sp.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)sp.GetService(typeof(IOrganizationServiceFactory));
            var total = Stopwatch.StartNew();
            try
            {
                var target = ctx.InputParameters.Contains("Target") ? ctx.InputParameters["Target"] as EntityReference : null;
                if (target == null || target.LogicalName != "msdyn_project")
                    throw new InvalidPluginExecutionException("axz_CalculateEVM must be bound to msdyn_project.");

                // Access check as the caller, then everything else as SYSTEM.
                Entity project;
                try { project = factory.CreateOrganizationService(ctx.UserId).Retrieve("msdyn_project", target.Id, new ColumnSet(true)); }
                catch (Exception ex) { throw new InvalidPluginExecutionException("You do not have read access to the project: " + ex.Message, ex); }
                var svc = factory.CreateOrganizationService(null);

                DateTime today = Today();
                DateTime cutoff = Date(In<DateTime?>(ctx, "CutoffDate")) ?? today;
                DateTime month = Date(In<DateTime?>(ctx, "ReportingMonth")) ?? cutoff;
                month = new DateTime(month.Year, month.Month, 1);
                bool save = In<bool?>(ctx, "SaveSnapshot") == true;
                bool skip = In<bool?>(ctx, "SkipIfExists") == true;
                int source = In<int?>(ctx, "Source") == 2 ? SourceAutomatic : SourceManual;

                Entity existing = null;
                if (save)
                {
                    existing = FindSnapshot(svc, target.Id, month);
                    if (existing != null && skip)
                        { Out(ctx, "Skipped", "A snapshot for " + month.ToString("yyyy-MM") + " already exists for this project; it was not recalculated.", null, null); return; }
                }

                var header = CurrentBaseline(svc, target.Id);
                if (header == null) { Out(ctx, "Skipped", "There is no current baseline (Completed or Approved)", null, null); return; }

                var warnings = new List<string>();
                var tasks = Tasks(svc, target.Id, warnings);
                if (tasks.Count == 0) { Out(ctx, "Error", "The project has no tasks", null, null); return; }

                var baseline = BaselineTasks(svc, header.Id);
                if (baseline.Sum(b => b.Bac) == 0m) { Out(ctx, "Skipped", "The current baseline (" + header.Name + ") has BAC 0; no snapshot was calculated.", null, null); return; }
                var periods = Periods(svc, header.Id, warnings);
                // Summary rows of a captured baseline repeat the cost of their children: only leaf rows count (BaselineTasks skips summaries).
                var leafIds = new HashSet<Guid>(baseline.Select(b => b.Id));
                periods = periods.Where(p => leafIds.Contains(p.TaskBaselineId)).ToList();
                var openings = Openings(svc, target.Id);
                var actuals = Actuals(svc, target.Id, cutoff, project.GetAttributeValue<DateTime?>("axz_evmignoreactualsuntil"), warnings);
                trace.Trace("EVM data: baseline tasks {0}, periods {1}, tasks {2}, openings {3}, actuals {4}", baseline.Count, periods.Count, tasks.Count, openings.Count, actuals.Count);

                Func<DateTime, bool> workday = Workdays(svc, project, month, cutoff, warnings, trace);
                var forecast = Forecast(svc, target.Id, cutoff, warnings, trace);
                long readMs = total.ElapsedMilliseconds;
                var phase = Stopwatch.StartNew();
                var res = EvmCalculator.Calculate(cutoff, OptionInt(project, "axz_evmethod", 1), OptionInt(project, "axz_eacmethod", 5),
                    Money(project, "axz_eacmanual"), baseline, periods, tasks, openings, actuals, workday, forecast);
                res.Warnings.AddRange(warnings);

                string json = Json(project.GetAttributeValue<string>("msdyn_subject"), month, header, res);
                long calcMs = phase.ElapsedMilliseconds;
                if (!save)
                {
                    long totalOnly = total.ElapsedMilliseconds;
                    trace.Trace("EVM timing: read {0} ms, calculate {1} ms, total {2} ms", readMs, calcMs, totalOnly);
                    json = WithTimings(json, string.Format(CultureInfo.InvariantCulture, "{{\"read\":{0},\"calculate\":{1},\"total\":{2}}}", readMs, calcMs, totalOnly));
                    Out(ctx, "Calculation only", "Calculation completed; no snapshot was saved.", null, json);
                    return;
                }

                var stats = new SaveStats();
                Guid id = Save(trace, svc, target, project, month, header, res, source, existing, today, DateTime.UtcNow, stats);
                long totalMs = total.ElapsedMilliseconds;
                trace.Trace("EVM timing: read {0} ms, calculate {1} ms, header {2} ms, lines {3} ms ({4}: upd {5}, new {6}, del {7}), project {8} ms, total {9} ms",
                    readMs, calcMs, stats.HeaderMs, stats.LinesMs, stats.Mode, stats.Updated, stats.Created, stats.Deleted, stats.ProjectMs, totalMs);
                json = WithTimings(json, string.Format(CultureInfo.InvariantCulture,
                    "{{\"read\":{0},\"calculate\":{1},\"saveHeader\":{2},\"saveLines\":{3},\"saveProject\":{4},\"total\":{5},\"lines\":{{\"mode\":\"{6}\",\"updated\":{7},\"created\":{8},\"deleted\":{9}}}}}",
                    readMs, calcMs, stats.HeaderMs, stats.LinesMs, stats.ProjectMs, totalMs, stats.Mode, stats.Updated, stats.Created, stats.Deleted));
                json = json.Substring(0, json.Length - 1) + ",\"headerReactivated\":" + (stats.Reactivated ? "true" : "false") + "}";
                Out(ctx, "Created", (existing == null ? "Snapshot created: " : "Snapshot updated: ") + month.ToString("yyyy-MM") + "." + (stats.Reactivated ? " (reactivated)" : ""), id, json);
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException("EVM calculation failed: " + ex.Message, ex);
            }
        }

        // ---------- input / output ----------

        static T In<T>(IPluginExecutionContext c, string name) { object v; return c.InputParameters.TryGetValue(name, out v) && v is T ? (T)v : default(T); }

        /// <summary>Takes the calendar day as sent (the API gives UTC; callers should send noon UTC).</summary>
        /// A parameter that was not sent can arrive as DateTime.MinValue (or a 1900-ish default): treated as "not provided".
        static DateTime? Date(DateTime? d) { return d.HasValue && d.Value.Year > 1900 ? new DateTime(d.Value.Year, d.Value.Month, d.Value.Day) : (DateTime?)null; }

        static void Out(IPluginExecutionContext c, string status, string message, Guid? id, string json)
        {
            c.OutputParameters["Status"] = status;
            c.OutputParameters["Message"] = message;
            if (id.HasValue) c.OutputParameters["SnapshotId"] = id.Value;
            if (json != null) c.OutputParameters["ResultJson"] = json;
        }

        TimeZoneInfo Zone()
        {
            // Windows id first (plugin sandbox, .NET Framework), IANA id last (Linux/tests); same fallback chain as EvmCalcCheck.
            foreach (var id in new[] { _zoneId, "Romance Standard Time", "Europe/Madrid" })
            {
                try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
                catch (TimeZoneNotFoundException) { }
                catch (InvalidTimeZoneException) { }
            }
            throw new InvalidPluginExecutionException("Time zone '" + _zoneId + "' was not found, nor 'Romance Standard Time' / 'Europe/Madrid'.");
        }

        DateTime Today() { return TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, Zone()).Date; }

        /// <summary>Option set value (OptionSetValue or int) as int; unknown/empty/out of 1-5 → fallback.</summary>
        static int OptionInt(Entity e, string name, int fallback)
        {
            object v; if (!e.Attributes.TryGetValue(name, out v)) return fallback;
            int n = v is OptionSetValue ? ((OptionSetValue)v).Value : v is int ? (int)v : fallback;
            return n >= 1 && n <= 5 ? n : fallback;
        }

        static decimal? Dec(Entity e, string name)
        {
            object v; if (!e.Attributes.TryGetValue(name, out v)) return null;
            if (v is Money) return ((Money)v).Value;
            if (v is decimal) return (decimal)v;
            if (v is double) return (decimal)(double)v;
            if (v is int) return (int)v;
            return null;
        }
        static decimal? Money(Entity e, string name) { return Dec(e, name); }

        // ---------- reads (same rules as tools/EvmCalcCheck) ----------

        class Header { public Guid Id; public string Name; }

        static Header CurrentBaseline(IOrganizationService svc, Guid projectId)
        {
            var q = new QueryExpression("axz_projectbaseline") { ColumnSet = new ColumnSet("axz_name", "axz_baselinenumber", "axz_mppbaselinenumber", "axz_status") };
            q.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            var best = All(svc, q)
                .Where(e => { var s = e.GetAttributeValue<OptionSetValue>("axz_status"); return s != null && (s.Value == Completed || s.Value == Approved); })
                .OrderByDescending(e => e.GetAttributeValue<int?>("axz_baselinenumber") ?? -1)
                .ThenByDescending(e => e.GetAttributeValue<int?>("axz_mppbaselinenumber") ?? -1).FirstOrDefault();
            return best == null ? null : new Header { Id = best.Id, Name = best.GetAttributeValue<string>("axz_name") };
        }

        static List<EvmBaselineTask> BaselineTasks(IOrganizationService svc, Guid baselineId)
        {
            // ColumnSet(true): tolerant to optional columns (axz_effort = hours, axz_wbs).
            var q = new QueryExpression("axz_projecttaskbaseline") { ColumnSet = new ColumnSet(true) };
            q.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
            // Summary rows (axz_issummary) repeat the cost of their children in captured and partial baselines: excluded from BAC/PV/EV.
            return All(svc, q).Where(e => e.GetAttributeValue<bool?>("axz_issummary") != true).Select(e =>
            {
                int uid;
                return new EvmBaselineTask
                {
                    Id = e.Id, TaskId = e.GetAttributeValue<EntityReference>("axz_projecttaskid") == null ? (Guid?)null : e.GetAttributeValue<EntityReference>("axz_projecttaskid").Id,
                    MppUid = int.TryParse(e.GetAttributeValue<string>("axz_sourceprojecttaskid"), out uid) ? uid : (int?)null,
                    Name = e.GetAttributeValue<string>("axz_name") ?? "", Wbs = e.GetAttributeValue<string>("axz_wbs"),
                    Bac = Dec(e, "axz_totalcost") ?? 0m, BacHours = Dec(e, "axz_effort") ?? 0m
                };
            }).ToList();
        }

        List<EvmPeriod> Periods(IOrganizationService svc, Guid baselineId, List<string> warnings)
        {
            bool userLocal = IsUserLocal(svc, "axz_projecttaskbaselineperiod", "axz_periodstart", warnings);
            var zone = Zone();
            var q = new QueryExpression("axz_projecttaskbaselineperiod") { ColumnSet = new ColumnSet(true) };
            q.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
            var list = new List<EvmPeriod>();
            foreach (var e in All(svc, q))
            {
                var tb = e.GetAttributeValue<EntityReference>("axz_projecttaskbaselineid");
                var start = e.GetAttributeValue<DateTime?>("axz_periodstart");
                if (tb == null || !start.HasValue) continue;
                // Same rule as EvmCalcCheck: UserLocal columns hold UTC instants, date-only ones the calendar day.
                DateTime day = userLocal ? TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(start.Value, DateTimeKind.Utc), zone).Date : start.Value.Date;
                list.Add(new EvmPeriod { TaskBaselineId = tb.Id, Month = new DateTime(day.Year, day.Month, 1), Cost = Dec(e, "axz_totalcost") ?? 0m, Hours = Dec(e, "axz_effort") ?? 0m,
                    Labor = Dec(e, "axz_laborcost") ?? 0m, Material = Dec(e, "axz_materialcost") ?? 0m });
            }
            return list;
        }

        /// <summary>Finish = msdyn_scheduledend as the local day (same rule as the periods and actuals): saved on each line as axz_plannedfinish.</summary>
        List<EvmTask> Tasks(IOrganizationService svc, Guid projectId, List<string> warnings)
        {
            bool userLocal = IsUserLocal(svc, "msdyn_projecttask", "msdyn_scheduledend", warnings);
            var zone = Zone();
            var q = new QueryExpression("msdyn_projecttask") { ColumnSet = new ColumnSet("msdyn_subject", "axz_pmpercentcomplete", "msdyn_scheduledend") };
            q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            return All(svc, q).Select(e => new EvmTask
            {
                Id = e.Id, Subject = e.GetAttributeValue<string>("msdyn_subject") ?? "", Percent = Dec(e, "axz_pmpercentcomplete"),
                Finish = EvmCalculator.LocalDay(e.GetAttributeValue<DateTime?>("msdyn_scheduledend"), userLocal, zone)
            }).ToList();
        }

        static List<EvmOpening> Openings(IOrganizationService svc, Guid projectId)
        {
            var q = new QueryExpression("axz_evmopeningbalance") { ColumnSet = new ColumnSet("axz_mpptaskuniqueid", "axz_projecttaskid", "axz_actualcost", "axz_actualwork", "axz_actuallaborcost", "axz_actualmaterialcost", "axz_actualfixedcost") };
            q.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            return All(svc, q).Select(e => new EvmOpening
            {
                MppUid = e.GetAttributeValue<int?>("axz_mpptaskuniqueid"),
                TaskId = e.GetAttributeValue<EntityReference>("axz_projecttaskid") == null ? (Guid?)null : e.GetAttributeValue<EntityReference>("axz_projecttaskid").Id,
                Cost = Dec(e, "axz_actualcost") ?? 0m, Hours = Dec(e, "axz_actualwork") ?? 0m,
                Labor = Dec(e, "axz_actuallaborcost") ?? 0m, Material = Dec(e, "axz_actualmaterialcost") ?? 0m, Expense = Dec(e, "axz_actualfixedcost") ?? 0m
            }).ToList();
        }

        List<EvmActual> Actuals(IOrganizationService svc, Guid projectId, DateTime cutoff, DateTime? ignoreCreatedUntil, List<string> warnings)
        {
            bool userLocal = IsUserLocal(svc, "msdyn_actual", "msdyn_transactiondate", warnings);
            var q = new QueryExpression("msdyn_actual") { ColumnSet = new ColumnSet("msdyn_amount", "msdyn_task", "msdyn_transactiondate", "msdyn_quantity", "msdyn_transactionclassification") };
            q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            q.Criteria.AddCondition("msdyn_transactiontypecode", ConditionOperator.Equal, CostTransaction);
            q.Criteria.AddCondition("msdyn_amount", ConditionOperator.NotNull);
            q.Criteria.AddCondition("msdyn_transactiondate", ConditionOperator.LessThan, cutoff.AddDays(2));   // loose bound; exact day check below
            if (ignoreCreatedUntil.HasValue) q.Criteria.AddCondition("createdon", ConditionOperator.GreaterThan, ignoreCreatedUntil.Value);
            var list = new List<EvmActual>();
            var zone = Zone();
            int other = 0;
            foreach (var e in All(svc, q))
            {
                var d = e.GetAttributeValue<DateTime?>("msdyn_transactiondate");
                if (!d.HasValue) continue;
                DateTime day = userLocal ? TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(d.Value, DateTimeKind.Utc), zone).Date : d.Value.Date;
                if (day > cutoff) continue;
                var t = e.GetAttributeValue<EntityReference>("msdyn_task");
                var cls = e.GetAttributeValue<OptionSetValue>("msdyn_transactionclassification");
                var kind = cls == null ? CostKind.Expense : cls.Value == ClassTime ? CostKind.Labor : cls.Value == ClassMaterial ? CostKind.Material : CostKind.Expense;
                if (cls == null || (cls.Value != ClassTime && cls.Value != ClassMaterial && cls.Value != ClassExpense)) other++;
                list.Add(new EvmActual { TaskId = t == null ? (Guid?)null : t.Id, Amount = Dec(e, "msdyn_amount") ?? 0m, Hours = Dec(e, "msdyn_quantity") ?? 0m, Kind = kind });
            }
            if (other > 0) warnings.Add(other + " actual(s) with classification other than Time/Material/Expense: counted as expense.");
            return list;
        }

        // ---------- planned cost of the current plan (ETC plan, PMO OESIA 22/12/2026) ----------

        const int EstimateCost = 192350000, ClassTimeEstimate = 192350000;

        /// <summary>Planned cost per local day after the cutoff: labor = assignments' planned work × cost contour (the same calculation as the Financial Forecast,
        /// FinancialForecastCalculator), material/expense = cost estimate lines on their local start day (Time lines are left out: labor comes from assignments).
        /// Returns null if the labor part cannot be read (ETC plan stays empty); an estimate-line failure only adds a warning.</summary>
        List<EvmForecastItem> Forecast(IOrganizationService svc, Guid projectId, DateTime cutoff, List<string> warnings, ITracingService trace)
        {
            var zone = Zone();
            var items = new List<EvmForecastItem>();
            try
            {
                var q = new QueryExpression("msdyn_resourceassignment") { ColumnSet = new ColumnSet("msdyn_plannedwork", "msdyn_plannedcostcontour", "msdyn_taskid", "msdyn_projectteamid") };
                q.Criteria.AddCondition("msdyn_projectid", ConditionOperator.Equal, projectId);
                q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
                var assignments = All(svc, q).Select(e => new ForecastAssignment
                {
                    Id = e.Id,
                    TaskId = e.GetAttributeValue<EntityReference>("msdyn_taskid") == null ? (Guid?)null : e.GetAttributeValue<EntityReference>("msdyn_taskid").Id,
                    ProjectTeamId = e.GetAttributeValue<EntityReference>("msdyn_projectteamid") == null ? (Guid?)null : e.GetAttributeValue<EntityReference>("msdyn_projectteamid").Id,
                    PlannedWorkJson = e.GetAttributeValue<string>("msdyn_plannedwork"),
                    ContourJson = e.GetAttributeValue<string>("msdyn_plannedcostcontour")
                }).ToList();
                var labor = FinancialForecastCalculator.Calculate(1, 2, zone, cutoff.AddDays(1), null, assignments, null, null);
                foreach (var row in labor.Rows)
                {
                    DateTime day;
                    if (DateTime.TryParseExact(row.Period, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day))
                        items.Add(new EvmForecastItem { Day = day, Amount = row.Amount });
                }
                if (labor.Warnings.Count > 0) warnings.Add("Planned labor: " + labor.Warnings.Count + " warning(s), e.g. " + labor.Warnings[0]);
            }
            catch (Exception ex)
            {
                trace.Trace("Forecast (labor) failed: " + ex);
                warnings.Add("The planned labor cost could not be read (" + ex.Message + "): ETC (plan), EAC (plan) and EAC_t are left empty.");
                return null;
            }
            try
            {
                var q = new QueryExpression("msdyn_estimateline") { ColumnSet = new ColumnSet("msdyn_amount", "msdyn_startdatetime", "msdyn_transactionclassification") };
                q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
                q.Criteria.AddCondition("msdyn_transactiontypecode", ConditionOperator.Equal, EstimateCost);
                foreach (var e in All(svc, q))
                {
                    var cls = e.GetAttributeValue<OptionSetValue>("msdyn_transactionclassification");
                    if (cls != null && cls.Value == ClassTimeEstimate) continue;
                    var start = e.GetAttributeValue<DateTime?>("msdyn_startdatetime");
                    if (!start.HasValue) continue;
                    DateTime day = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(start.Value, DateTimeKind.Utc), zone).Date;
                    if (day <= cutoff) continue;
                    items.Add(new EvmForecastItem { Day = day, Amount = Dec(e, "msdyn_amount") ?? 0m });
                }
            }
            catch (Exception ex)
            {
                trace.Trace("Forecast (estimate lines) failed: " + ex);
                warnings.Add("Material and expense estimate lines could not be read (" + ex.Message + "): ETC (plan) only includes labor.");
            }
            return items;
        }

        static bool IsUserLocal(IOrganizationService svc, string entity, string attribute, List<string> warnings)
        {
            try
            {
                var r = (RetrieveAttributeResponse)svc.Execute(new RetrieveAttributeRequest { EntityLogicalName = entity, LogicalName = attribute, RetrieveAsIfPublished = false });
                var dt = r.AttributeMetadata as DateTimeAttributeMetadata;
                return dt == null || dt.DateTimeBehavior == null || dt.DateTimeBehavior.Value == "UserLocal";
            }
            catch (Exception ex)
            {
                warnings.Add("Could not read the DateTimeBehavior of " + entity + "." + attribute + " (" + ex.Message + "); assuming UserLocal.");
                return true;
            }
        }

        static List<Entity> All(IOrganizationService svc, QueryExpression q)
        {
            var all = new List<Entity>();
            q.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
            while (true)
            {
                var page = svc.RetrieveMultiple(q);
                all.AddRange(page.Entities);
                if (!page.MoreRecords) return all;
                q.PageInfo.PageNumber++;
                q.PageInfo.PagingCookie = page.PagingCookie;
            }
        }

        // ---------- project calendar ----------

        /// <summary>Working days = days with an Available block from ExpandCalendar on the project calendar (msdyn_calendarid, text GUID), as in ProjectCalendarViewer.
        /// If the calendar is missing or cannot be expanded: Monday-Friday, with a warning.</summary>
        Func<DateTime, bool> Workdays(IOrganizationService svc, Entity project, DateTime month, DateTime cutoff, List<string> warnings, ITracingService trace)
        {
            Func<DateTime, bool> monFri = d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday;
            Guid calId;
            if (!Guid.TryParse((project.GetAttributeValue<string>("msdyn_calendarid") ?? "").Trim('{', '}', ' '), out calId))
            {
                warnings.Add("Project has no calendar: cutoff-month PV is prorated with Monday-Friday.");
                return monFri;
            }
            try
            {
                var zone = Zone();
                DateTime from = month, to = month.AddMonths(1);
                var resp = (ExpandCalendarResponse)svc.Execute(new ExpandCalendarRequest
                {
                    CalendarId = calId,
                    Start = TimeZoneInfo.ConvertTimeToUtc(from, zone).AddDays(-1),
                    End = TimeZoneInfo.ConvertTimeToUtc(to, zone).AddDays(1)
                });
                var days = new HashSet<DateTime>();
                foreach (var b in resp.result ?? new TimeInfo[0])
                {
                    if (b.TimeCode != 0 || (b.SubCode != SubCode.Unspecified && b.SubCode != SubCode.Schedulable) || !b.Start.HasValue || !b.End.HasValue || b.End <= b.Start) continue;
                    DateTime s = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(b.Start.Value, DateTimeKind.Utc), zone);
                    DateTime e = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(b.End.Value, DateTimeKind.Utc), zone);
                    for (DateTime d = s.Date; d < e; d = d.AddDays(1)) days.Add(d);
                }
                if (days.Count == 0) { warnings.Add("The project calendar has no working days in the cutoff month: Monday-Friday is used."); return monFri; }
                return d => days.Contains(d.Date);
            }
            catch (Exception ex)
            {
                trace.Trace("ExpandCalendar failed: " + ex);
                warnings.Add("The project calendar could not be expanded (" + ex.Message + "): Monday-Friday is used.");
                return monFri;
            }
        }

        // ---------- save (one transaction: the whole plugin runs in it) ----------

        static Entity FindSnapshot(IOrganizationService svc, Guid projectId, DateTime month)
        {
            var q = new QueryExpression("axz_evmsnapshot") { ColumnSet = new ColumnSet("statecode"), TopCount = 1 };
            q.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            q.Criteria.AddCondition("axz_periodstart", ConditionOperator.Equal, month);
            return svc.RetrieveMultiple(q).Entities.FirstOrDefault();
        }

        Guid Save(ITracingService trace, IOrganizationService svc, EntityReference project, Entity projectRow, DateTime month, Header header, EvmResult r, int source, Entity existing, DateTime today, DateTime nowUtc, SaveStats stats)
        {
            var snap = new Entity("axz_evmsnapshot");
            string name = (projectRow.GetAttributeValue<string>("msdyn_subject") ?? "EVM") + " " + month.ToString("yyyy-MM");
            snap["axz_name"] = name.Length > 200 ? name.Substring(0, 200) : name;
            snap["axz_projectid"] = project;
            snap["axz_periodstart"] = month;
            snap["axz_cutoffdate"] = r.Cutoff;
            snap["axz_calculatedon"] = nowUtc;
            snap["axz_projectbaselineid"] = new EntityReference("axz_projectbaseline", header.Id);
            snap["axz_source"] = new OptionSetValue(source);
            // Same attribute type as the project's configuration column (picklist -> picklist).
            foreach (var n in new[] { "axz_evmethod", "axz_eacmethod" })
            {
                object v; if (projectRow.Attributes.TryGetValue(n, out v)) snap[n] = v;
            }
            Set(snap, "axz_bac", M(r.Bac)); Set(snap, "axz_pv", M(r.Pv)); Set(snap, "axz_ev", M(r.Ev)); Set(snap, "axz_ac", M(r.Ac));
            Set(snap, "axz_acopening", M(r.AcOpening)); Set(snap, "axz_acprojectops", M(r.AcPo));
            Set(snap, "axz_aclabor", M(r.AcLabor)); Set(snap, "axz_acmaterial", M(r.AcMaterial)); Set(snap, "axz_acexpense", M(AcExpenseOf(r)));   // rounded parts add up exactly to axz_ac
            Set(snap, "axz_evlabor", M(r.EvLabor)); Set(snap, "axz_evmaterial", M(r.EvMaterial));   // A.19: CPI by type = EV / AC of the type
            Set(snap, "axz_acoutsidebaseline", M(AcOutsideBaselineOf(r)));
            Set(snap, "axz_sv", M(r.Sv)); Set(snap, "axz_cv", M(r.Cv));
            Set(snap, "axz_eac", M(r.Eac)); Set(snap, "axz_eacbudget", M(r.EacBudget)); Set(snap, "axz_eaccpi", M(r.EacCpi));
            Set(snap, "axz_eaccpispi", M(r.EacCpiSpi)); Set(snap, "axz_eacmanual", M(r.EacManual));
            Set(snap, "axz_etc", M(r.Etc)); Set(snap, "axz_vac", M(r.Vac));
            Set(snap, "axz_spi", r.Spi); Set(snap, "axz_cpi", r.Cpi); Set(snap, "axz_tcpi", r.Tcpi);
            Set(snap, "axz_percentplanned", r.PercentPlanned); Set(snap, "axz_percentcomplete", r.PercentComplete);
            Set(snap, "axz_bachours", r.BacHours); Set(snap, "axz_pvhours", r.PvHours); Set(snap, "axz_evhours", r.EvHours); Set(snap, "axz_achours", r.AcHours);
            Set(snap, "axz_svhours", r.SvHours); Set(snap, "axz_spihours", r.SpiHours); Set(snap, "axz_cpihours", r.CpiHours);
            Set(snap, "axz_esdays", r.EsDays); Set(snap, "axz_atdays", r.AtDays); Set(snap, "axz_svtdays", r.SvtDays); Set(snap, "axz_spit", r.Spit);
            // PMO OESIA 22/12/2026 (columns created by EvmSchemaSetup).
            Set(snap, "axz_etcplan", M(r.EtcPlan)); Set(snap, "axz_eacplan", M(r.EacPlan)); Set(snap, "axz_vacplan", M(r.VacPlan)); Set(snap, "axz_vaccpi", M(r.VacCpi));
            Set(snap, "axz_esmonths", r.EsMonths); Set(snap, "axz_atmonths", r.AtMonths); Set(snap, "axz_svtmonths", r.SvtMonths);
            Set(snap, "axz_pdmonths", r.PdMonths); Set(snap, "axz_eactmonths", r.EactMonths); Set(snap, "axz_vactmonths", r.VactMonths);
            Set(snap, "axz_eactesmonths", r.EactEsMonths); Set(snap, "axz_vactesmonths", r.VactEsMonths);
            snap["axz_scd"] = r.Scd; snap["axz_eact"] = r.Eact;
            snap["axz_forecastjson"] = ForecastJson(r);

            // New month: header, lines (CreateMultiple in batches of 100), project.
            // Existing month: lines are reconciled by key (delete the surplus, update, create); if the keys are not unique,
            // the old behaviour is kept (delete all, header, CreateMultiple). Project is always last.
            Guid id = existing == null ? Guid.Empty : existing.Id;
            var sw = new Stopwatch();
            if (existing == null)
            {
                sw.Restart();
                id = svc.Create(snap);
                stats.HeaderMs = sw.ElapsedMilliseconds;
                trace.Trace("EVM save: header created {0}", id);

                sw.Restart();
                var lines = r.Rows.Select(x => Line(x, id, project, false)).ToList();
                BatchExecute(svc, lines, true);
                stats.LinesMs = sw.ElapsedMilliseconds;
                stats.Mode = "new"; stats.Created = lines.Count;
                trace.Trace("EVM save: {0} lines created", lines.Count);
            }
            else
            {
                snap.Id = id;
                // An inactive header (statecode 1) would stay hidden from the dashboard: reactivate it in the same header update.
                var state = existing.GetAttributeValue<OptionSetValue>("statecode");
                if (state != null && state.Value != 0)
                {
                    snap["statecode"] = new OptionSetValue(0);
                    snap["statuscode"] = new OptionSetValue(1);
                    stats.Reactivated = true;
                    trace.Trace("EVM save: header reactivated");
                }
                sw.Restart();
                var q = new QueryExpression("axz_evmsnapshotline") { ColumnSet = new ColumnSet("axz_projecttaskid", "axz_projecttaskbaselineid") };
                q.Criteria.AddCondition("axz_evmsnapshotid", ConditionOperator.Equal, id);
                var old = All(svc, q);
                var oldKeys = old.Select(e => new KeyValuePair<Guid, string>(e.Id, LineKey(e.GetAttributeValue<EntityReference>("axz_projecttaskid"),
                    e.GetAttributeValue<EntityReference>("axz_projecttaskbaselineid")))).ToList();
                var newKeys = r.Rows.Select(x => LineKey(x.TaskId, x.BaselineTaskId)).ToList();
                var plan = SnapshotLineReconciler.Plan(oldKeys, newKeys);
                long linesMs = sw.ElapsedMilliseconds;
                trace.Trace("EVM save: {0} existing lines, {1} new lines", old.Count, newKeys.Count);

                if (plan.Reconcilable)
                {
                    stats.Mode = "reconcile";
                    sw.Restart();
                    svc.Update(snap);
                    stats.HeaderMs = sw.ElapsedMilliseconds;
                    trace.Trace("EVM save: header updated {0}", id);

                    sw.Restart();
                    // Surplus lines are deleted first, so a create can never collide with a line that is about to disappear.
                    foreach (var did in plan.DeleteIds) svc.Delete("axz_evmsnapshotline", did);
                    var updates = plan.Updates.Select(u => { var e = Line(r.Rows[u.NewIndex], id, project, true); e.Id = u.ExistingId; return e; }).ToList();
                    BatchExecute(svc, updates, false);
                    var creates = plan.CreateIndexes.Select(i => Line(r.Rows[i], id, project, false)).ToList();
                    BatchExecute(svc, creates, true);
                    stats.LinesMs = linesMs + sw.ElapsedMilliseconds;
                    stats.Updated = updates.Count; stats.Created = creates.Count; stats.Deleted = plan.DeleteIds.Count;
                    trace.Trace("EVM save: lines reconciled (updated {0}, created {1}, deleted {2})", stats.Updated, stats.Created, stats.Deleted);
                }
                else
                {
                    stats.Mode = "replace";
                    trace.Trace("EVM save: lines cannot be reconciled ({0}); deleting all {1} and recreating", plan.Reason, old.Count);
                    sw.Restart();
                    foreach (var e in old) svc.Delete(e.LogicalName, e.Id);
                    linesMs += sw.ElapsedMilliseconds;

                    sw.Restart();
                    svc.Update(snap);
                    stats.HeaderMs = sw.ElapsedMilliseconds;
                    trace.Trace("EVM save: header updated {0}", id);

                    sw.Restart();
                    var lines = r.Rows.Select(x => Line(x, id, project, false)).ToList();
                    BatchExecute(svc, lines, true);
                    stats.LinesMs = linesMs + sw.ElapsedMilliseconds;
                    stats.Created = lines.Count; stats.Deleted = old.Count;
                    trace.Trace("EVM save: {0} lines created", lines.Count);
                }
            }

            // Project outputs.
            sw.Restart();
            // Only the most recent closing feeds the project outputs: saving an older month must not overwrite them.
            var current = svc.Retrieve("msdyn_project", project.Id, new ColumnSet("axz_lastcutoffdate"));
            var lastCutoff = current.GetAttributeValue<DateTime?>("axz_lastcutoffdate");
            if (lastCutoff.HasValue && lastCutoff.Value.Date > r.Cutoff.Date)
            {
                trace.Trace("EVM save: project outputs kept (last cutoff {0:yyyy-MM-dd} is later than {1:yyyy-MM-dd})", lastCutoff.Value, r.Cutoff);
            }
            else
            {
                var p = new Entity("msdyn_project", project.Id);
                // axz_lastspi / axz_lastcpi accept 0..100: an index outside that range (tiny PV or AC at project start) is stored empty.
                p["axz_lastspi"] = ProjectIndex(r.Spi); p["axz_lastcpi"] = ProjectIndex(r.Cpi); p["axz_lastcutoffdate"] = r.Cutoff;
                p["axz_lastevmsnapshotid"] = new EntityReference("axz_evmsnapshot", id);
                svc.Update(p);
                trace.Trace("EVM save: project updated");
            }
            stats.ProjectMs = sw.ElapsedMilliseconds;
            return id;
        }

        static decimal? ProjectIndex(decimal? value)
        {
            if (!value.HasValue || value.Value < 0m || value.Value > 100m) return null;
            return Math.Round(value.Value, 10);
        }

        class SaveStats
        {
            public long HeaderMs, LinesMs, ProjectMs;
            public int Updated, Created, Deleted;
            public string Mode = "new";
            public bool Reactivated;
        }

        /// <summary>
        /// Line key = the project task when there is one (same as the Dataverse alternate key axz_snapshotandtask = snapshot + task),
        /// otherwise the baseline task (baseline rows without task), otherwise "-" (AC without task).
        /// The baseline task is NOT part of the key when the task exists: a new or partial baseline gives every task a new baseline-task id,
        /// and matching on it made the reconcile create a second line for the same task (duplicate key error, ZZ-TEST 24/12).
        /// </summary>
        static string LineKey(EntityReference task, EntityReference baselineTask) { return LineKey(task == null ? (Guid?)null : task.Id, baselineTask == null ? (Guid?)null : baselineTask.Id); }
        static string LineKey(Guid? task, Guid? baselineTask)
        {
            if (task.HasValue) return "t|" + task.Value.ToString("N");
            return baselineTask.HasValue ? "b|" + baselineTask.Value.ToString("N") : "-";
        }

        /// <summary>CreateMultiple / UpdateMultiple on axz_evmsnapshotline in batches of 100.</summary>
        static void BatchExecute(IOrganizationService svc, List<Entity> items, bool create)
        {
            for (int i = 0; i < items.Count; i += 100)
            {
                var col = new EntityCollection(items.Skip(i).Take(100).ToList()) { EntityName = "axz_evmsnapshotline" };
                if (create) svc.Execute(new CreateMultipleRequest { Targets = col });
                else svc.Execute(new UpdateMultipleRequest { Targets = col });
            }
        }

        /// <summary>Appends "timings" as the last property of the ResultJson object (the rest of the JSON is untouched).</summary>
        static string WithTimings(string json, string timings) { return json.Substring(0, json.Length - 1) + ",\"timings\":" + timings + "}"; }

        /// <param name="forUpdate">Optional lookups that have no value on this row are set explicitly to null, so no old value survives.</param>
        static Entity Line(EvmRow x, Guid snapshotId, EntityReference project, bool forUpdate)
        {
            var l = new Entity("axz_evmsnapshotline");
            string name = string.IsNullOrEmpty(x.Name) ? "(sin nombre)" : x.Name;
            l["axz_name"] = name.Length > 200 ? name.Substring(0, 200) : name;
            l["axz_evmsnapshotid"] = new EntityReference("axz_evmsnapshot", snapshotId);
            l["axz_projectid"] = project;
            if (x.TaskId.HasValue) l["axz_projecttaskid"] = new EntityReference("msdyn_projecttask", x.TaskId.Value);
            else if (forUpdate) l["axz_projecttaskid"] = null;
            if (x.BaselineTaskId.HasValue) l["axz_projecttaskbaselineid"] = new EntityReference("axz_projecttaskbaseline", x.BaselineTaskId.Value);
            else if (forUpdate) l["axz_projecttaskbaselineid"] = null;
            // Planned finish of the task at the closing (date only, like axz_cutoffdate); lines without a PO task leave it empty.
            if (x.PlannedFinish.HasValue) l["axz_plannedfinish"] = x.PlannedFinish.Value;
            else if (forUpdate) l["axz_plannedfinish"] = null;
            l["axz_wbs"] = x.Wbs;
            l["axz_bac"] = M(x.Bac); l["axz_pv"] = M(x.Pv); l["axz_ev"] = M(x.Ev); l["axz_ac"] = M(x.Ac); l["axz_sv"] = M(x.Sv); l["axz_cv"] = M(x.Cv);
            Set(l, "axz_spi", x.Spi); Set(l, "axz_cpi", x.Cpi); Set(l, "axz_percentcomplete", x.Percent);
            l["axz_bachours"] = x.BacHours; l["axz_pvhours"] = x.PvHours; l["axz_evhours"] = x.EvHours; l["axz_achours"] = x.AcHours;
            return l;
        }

        /// <summary>Expense AC = rounded total minus rounded labor and material, so the rounded parts add up exactly to AC.</summary>
        static decimal AcExpenseOf(EvmResult r) { return Math.Round(r.Ac, 2) - Math.Round(r.AcLabor, 2) - Math.Round(r.AcMaterial, 2); }
        /// <summary>AC booked on rows that have no baseline task.</summary>
        static decimal AcOutsideBaselineOf(EvmResult r) { return r.Rows.Where(x => x.BaselineTaskId == null).Sum(x => x.Ac); }

        static Money M(decimal v) { return new Money(Math.Round(v, 2)); }
        static Money M(decimal? v) { return v.HasValue ? M(v.Value) : null; }
        /// <summary>Null stays null (empty), never 0 or infinity.</summary>
        static void Set(Entity e, string n, Money v) { e[n] = v; }
        static void Set(Entity e, string n, decimal? v) { e[n] = v.HasValue ? Math.Round(v.Value, 4) : (decimal?)null; }

        // ---------- ResultJson (header + tasks) for the future PCF ----------

        static string Json(string projectName, DateTime month, Header baseline, EvmResult r)
        {
            var sb = new StringBuilder("{");
            Str(sb, "project", projectName); Str(sb, "baseline", baseline.Name); Str(sb, "baselineId", baseline.Id.ToString("D"));
            Str(sb, "reportingMonth", month.ToString("yyyy-MM-dd")); Str(sb, "cutoffDate", r.Cutoff.ToString("yyyy-MM-dd"));
            Num(sb, "evMethod", r.EvMethod); Num(sb, "eacMethod", r.EacMethod);
            Num(sb, "bac", r.Bac); Num(sb, "pv", r.Pv); Num(sb, "ev", r.Ev); Num(sb, "ac", r.Ac); Num(sb, "acOpening", r.AcOpening); Num(sb, "acProjectOps", r.AcPo);
            Num(sb, "acLabor", Math.Round(r.AcLabor, 2)); Num(sb, "acMaterial", Math.Round(r.AcMaterial, 2)); Num(sb, "acExpense", AcExpenseOf(r));
            Num(sb, "evLabor", Math.Round(r.EvLabor, 2)); Num(sb, "evMaterial", Math.Round(r.EvMaterial, 2)); Num(sb, "cpiLabor", r.CpiLabor); Num(sb, "cpiMaterial", r.CpiMaterial);
            Num(sb, "acOutsideBaseline", Math.Round(AcOutsideBaselineOf(r), 2));
            Num(sb, "sv", r.Sv); Num(sb, "cv", r.Cv); Num(sb, "spi", r.Spi); Num(sb, "cpi", r.Cpi);
            Num(sb, "eac", r.Eac); Num(sb, "etc", r.Etc); Num(sb, "vac", r.Vac); Num(sb, "tcpi", r.Tcpi);
            Num(sb, "eacBudget", r.EacBudget); Num(sb, "eacCpi", r.EacCpi); Num(sb, "eacCpiSpi", r.EacCpiSpi); Num(sb, "eacManual", r.EacManual);
            Num(sb, "percentPlanned", r.PercentPlanned); Num(sb, "percentComplete", r.PercentComplete);
            Num(sb, "bacHours", r.BacHours); Num(sb, "pvHours", r.PvHours); Num(sb, "evHours", r.EvHours); Num(sb, "acHours", r.AcHours);
            Num(sb, "svHours", r.SvHours); Num(sb, "spiHours", r.SpiHours); Num(sb, "cpiHours", r.CpiHours);
            Num(sb, "esDays", r.EsDays); Num(sb, "atDays", r.AtDays); Num(sb, "svtDays", r.SvtDays); Num(sb, "spit", r.Spit);
            Num(sb, "etcPlan", r.EtcPlan); Num(sb, "eacPlan", r.EacPlan); Num(sb, "vacPlan", r.VacPlan); Num(sb, "vacCpi", r.VacCpi);
            Num(sb, "esMonths", r.EsMonths); Num(sb, "atMonths", r.AtMonths); Num(sb, "svtMonths", r.SvtMonths);
            Num(sb, "pdMonths", r.PdMonths); Num(sb, "eactMonths", r.EactMonths); Num(sb, "vactMonths", r.VactMonths);
            Num(sb, "eactEsMonths", r.EactEsMonths); Num(sb, "vactEsMonths", r.VactEsMonths);
            Str(sb, "scd", r.Scd.HasValue ? r.Scd.Value.ToString("yyyy-MM-dd") : null); Str(sb, "eact", r.Eact.HasValue ? r.Eact.Value.ToString("yyyy-MM-dd") : null);
            sb.Append("\"forecast\":").Append(ForecastJson(r) ?? "null").Append(',');
            sb.Append("\"warnings\":[").Append(string.Join(",", r.Warnings.Select(w => Quote(w)))).Append("],\"tasks\":[");
            sb.Append(string.Join(",", r.Rows.Select(x =>
            {
                var t = new StringBuilder("{");
                Str(t, "taskId", x.TaskId.HasValue ? x.TaskId.Value.ToString("D") : null); Str(t, "wbs", x.Wbs); Str(t, "name", x.Name);
                Num(t, "bac", x.Bac); Num(t, "pv", x.Pv); Num(t, "ev", x.Ev); Num(t, "ac", x.Ac); Num(t, "sv", x.Sv); Num(t, "cv", x.Cv);
                Num(t, "spi", x.Spi); Num(t, "cpi", x.Cpi); Num(t, "percent", x.Percent);
                Num(t, "acLabor", x.AcLabor); Num(t, "acMaterial", x.AcMaterial); Num(t, "acExpense", x.AcExpense);
                Num(t, "bacHours", x.BacHours); Num(t, "pvHours", x.PvHours); Num(t, "evHours", x.EvHours); Num(t, "acHours", x.AcHours);
                t.Length--; // trailing comma
                return t.Append("}").ToString();
            })));
            return sb.Append("]}").ToString();
        }

        /// <summary>Monthly forecast after the cutoff for the S-curve: [{"month":"yyyy-MM","cost":n,"ev":n}]; null when there is none.</summary>
        static string ForecastJson(EvmResult r)
        {
            if (r.Forecast == null) return null;
            return "[" + string.Join(",", r.Forecast.Select(m => "{\"month\":\"" + m.Month.ToString("yyyy-MM") + "\",\"cost\":"
                + Math.Round(m.Cost, 2).ToString(CultureInfo.InvariantCulture) + ",\"ev\":" + Math.Round(m.Ev, 2).ToString(CultureInfo.InvariantCulture) + "}")) + "]";
        }

        static void Str(StringBuilder sb, string k, string v) { sb.Append('"').Append(k).Append("\":").Append(v == null ? "null" : Quote(v)).Append(','); }
        static void Num(StringBuilder sb, string k, decimal? v) { sb.Append('"').Append(k).Append("\":").Append(v.HasValue ? Math.Round(v.Value, 4).ToString(CultureInfo.InvariantCulture) : "null").Append(','); }
        static void Num(StringBuilder sb, string k, int v) { sb.Append('"').Append(k).Append("\":").Append(v.ToString(CultureInfo.InvariantCulture)).Append(','); }

        static string Quote(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }
    }
}
