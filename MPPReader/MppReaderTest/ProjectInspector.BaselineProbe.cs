using System.Globalization;
using System.Text.Json;
using MPXJ.Net;
using MppReaderTest.Models;
using Task = MPXJ.Net.Task;

namespace MppReaderTest;

/// <summary>
/// --baseline-probe diagnostic: checks whether MPXJ exposes baselines 0..10 and their monthly time-phased cost/work.
/// It only reads; it never touches the regular project dump.
/// </summary>
public sealed partial class ProjectInspector
{
    private const int MaxBaseline = 10;
    private static readonly CultureInfo ProbeInv = CultureInfo.InvariantCulture;

    private sealed class MonthAcc
    {
        public readonly SortedDictionary<string, (double Cost, double Work)> Items = new(StringComparer.Ordinal);

        public void Add(string month, double cost, double work)
        {
            Items.TryGetValue(month, out var cur);
            Items[month] = (cur.Cost + cost, cur.Work + work);
        }
    }

    public BaselineProbeDump RunBaselineProbe(string sourceFile, int? requestedBaseline)
    {
        var probe = new BaselineProbeDump { File = sourceFile };
        var projectSummary = _tasks.FirstOrDefault(t => Safe(() => t.ID, "Task.ID") == 0);

        // 1. Inventory
        for (var n = 0; n <= MaxBaseline; n++)
        {
            var number = n;
            var tasksWithData = _tasks.Count(t => !Safe(() => t.Summary, "Task.Summary") && (TaskBaselineCost(t, number) > 0 || TaskBaselineWork(t, number) > 0));
            var asgWithData = _assignments.Count(a => AssignmentBaselineCost(a, number) > 0 || AssignmentBaselineWork(a, number) > 0);
            probe.Baselines.Add(new BaselineInventoryDump
            {
                Number = n,
                SavedOn = Iso(BaselineSavedOn(n)),
                TasksWithData = tasksWithData,
                AssignmentsWithData = asgWithData,
                ProjectBaselineCost = projectSummary == null ? null : Safe(() => n == 0 ? projectSummary.BaselineCost : projectSummary.GetBaselineCost(number), "Task.GetBaselineCost(summary)")
            });
        }

        // 2. Chosen baseline: last saved baseline that has data (ProjectProperties.BaselineForEarnedValue is not reliable in .mpp).
        BaselineInventoryDump? chosen;
        string reason;
        if (requestedBaseline.HasValue)
        {
            chosen = probe.Baselines[requestedBaseline.Value];
            reason = "parameter";
        }
        else
        {
            chosen = probe.Baselines
                .Where(b => b.TasksWithData > 0 || b.AssignmentsWithData > 0)
                .OrderBy(b => b.SavedOn == null ? "" : b.SavedOn, StringComparer.Ordinal)
                .ThenBy(b => b.Number)
                .LastOrDefault();
            reason = "latestWithData";
        }

        if (chosen == null)
        {
            probe.Warnings.Add("Ninguna línea base 0-10 tiene datos de coste o trabajo.");
            probe.Warnings.AddRange(_warnings.Values.Select(w => w.Count > 1 ? $"{w.Message} (x{w.Count})" : w.Message));
            return probe;
        }

        var baseline = chosen.Number;
        probe.Chosen = new BaselineChosenDump { Number = baseline, Reason = reason, SavedOn = chosen.SavedOn };

        // 3. Per-assignment monthly distribution
        var totals = new MonthAcc();
        foreach (var a in _assignments)
        {
            var cost = AssignmentBaselineCost(a, baseline);
            var work = AssignmentBaselineWork(a, baseline);
            if (cost <= 0 && work <= 0) continue;
            probe.Assignments.Add(BuildAssignment(a, baseline, cost, work, totals));
        }

        probe.MonthlyTotals = totals.Items
            .Select(kv => new BaselineMonthDump { Month = kv.Key, Cost = Money(kv.Value.Cost), Work = Money(kv.Value.Work) })
            .ToList();

        // 4. Controls
        var c = probe.Controls;
        var a0 = chosen.ProjectBaselineCost;
        var b = _assignments.Sum(x => AssignmentBaselineCost(x, baseline));
        var cSum = probe.Assignments.Sum(x => x.Months.Sum(m => m.Cost));
        c.A = a0.HasValue ? Money(a0.Value) : null;
        c.B = Money(b);
        c.C = Money(cSum);
        if (a0.HasValue)
        {
            c.DiffAB = Money(a0.Value - b);
            c.DiffABPct = a0.Value != 0 ? Money((a0.Value - b) / a0.Value * 100) : null;
        }
        c.DiffBC = Money(b - cSum);
        c.DiffBCPct = b != 0 ? Money((b - cSum) / b * 100) : null;
        foreach (var g in probe.Assignments.GroupBy(x => x.CostSource)) c.ByCostSource[g.Key] = g.Count();
        c.Contoured = probe.Assignments.Count(x => !IsFlat(x.WorkContour));
        c.Flat = probe.Assignments.Count(x => IsFlat(x.WorkContour));
        c.TopDiffs = probe.Assignments
            .Select(x => new BaselineTopDiffDump
            {
                TaskUid = x.TaskUid,
                ResourceUid = x.ResourceUid,
                ResourceType = x.ResourceType,
                WorkContour = x.WorkContour,
                CostSource = x.CostSource,
                BaselineCost = x.Cost,
                MonthlyCost = Money(x.Months.Sum(m => m.Cost)),
                Diff = Money(x.Cost - x.Months.Sum(m => m.Cost))
            })
            .OrderByDescending(x => Math.Abs(x.Diff))
            .Take(10)
            .ToList();

        BuildTaskGaps(probe, baseline);

        probe.Warnings.AddRange(_warnings.Values.Select(w => w.Count > 1 ? $"{w.Message} (x{w.Count})" : w.Message));
        return probe;
    }

    /// <summary>
    /// Breaks down the A-B gap: control D (leaf tasks), per-leaf task-vs-assignments gaps and summary tasks with own baseline cost.
    /// </summary>
    private void BuildTaskGaps(BaselineProbeDump probe, int n)
    {
        double controlD = 0;
        var noAsgCount = 0;
        double noAsgLb = 0;
        var leafGaps = new List<BaselineTaskGapDump>();
        var summaryGaps = new List<BaselineTaskGapDump>();

        foreach (var t in _tasks)
        {
            var uid = Safe(() => t.UniqueID, "Task.UniqueID");
            var ctx = $"Task[UID={uid}]";
            var isSummary = Safe(() => t.Summary, ctx + ".Summary");
            var isProjectSummary = Safe(() => t.ID, ctx + ".ID") == 0;
            var taskLb = TaskBaselineCost(t, n);

            if (isSummary || isProjectSummary)
            {
                if (taskLb == 0) continue;
                var children = Safe(() => t.ChildTasks?.ToList(), ctx + ".ChildTasks") ?? new List<Task>();
                var ownLb = taskLb - children.Sum(c => TaskBaselineCost(c, n));
                if (Math.Abs(ownLb) < 1) continue;
                summaryGaps.Add(new BaselineTaskGapDump
                {
                    Kind = "summary",
                    TaskUid = uid,
                    Name = Safe(() => t.Name, ctx + ".Name"),
                    Assignments = 0,
                    TaskLB = Money(taskLb),
                    OwnLB = Money(ownLb),
                    BaselineFixedCost = Money(TaskBaselineFixedCost(t, n)),
                    BaselineStart = Iso(TaskBaselineStart(t, n)),
                    BaselineFinish = Iso(TaskBaselineFinish(t, n))
                });
                continue;
            }

            controlD += taskLb;
            var assignments = Safe(() => t.ResourceAssignments?.ToList(), ctx + ".ResourceAssignments") ?? new List<ResourceAssignment>();
            var asgLb = assignments.Sum(a => AssignmentBaselineCost(a, n));
            var dif = taskLb - asgLb;
            if (taskLb > 0 && assignments.Count == 0)
            {
                noAsgCount++;
                noAsgLb += taskLb;
            }
            if (Math.Abs(dif) < 1) continue;
            leafGaps.Add(new BaselineTaskGapDump
            {
                Kind = "leaf",
                TaskUid = uid,
                Name = Safe(() => t.Name, ctx + ".Name"),
                Assignments = assignments.Count,
                TaskLB = Money(taskLb),
                AsgLB = Money(asgLb),
                Dif = Money(dif),
                BaselineFixedCost = Money(TaskBaselineFixedCost(t, n)),
                BaselineStart = Iso(TaskBaselineStart(t, n)),
                BaselineFinish = Iso(TaskBaselineFinish(t, n))
            });
        }

        probe.ControlD = Money(controlD);
        probe.LeafWithoutAssignmentsCount = noAsgCount;
        probe.LeafWithoutAssignmentsLB = Money(noAsgLb);
        probe.TaskGaps.AddRange(leafGaps.OrderByDescending(g => Math.Abs(g.Dif ?? 0)));
        probe.TaskGaps.AddRange(summaryGaps.OrderByDescending(g => Math.Abs(g.OwnLB ?? 0)));
    }

    private BaselineAssignmentDump BuildAssignment(ResourceAssignment a, int n, double cost, double work, MonthAcc totals)
    {
        var ctx = $"Assignment[UID={Safe(() => a.UniqueID, "ResourceAssignment.UniqueID")}]";
        var resource = Safe(() => a.Resource, ctx + ".Resource");
        var isMaterial = resource != null && Safe(() => resource.Type, ctx + ".Resource.Type") == ResourceType.Material;
        var start = (n == 0 ? Safe(() => a.BaselineStart, ctx + ".BaselineStart") : Safe(() => a.GetBaselineStart(n), ctx + ".GetBaselineStart"))
                    ?? Safe(() => a.Start, ctx + ".Start");
        var finish = (n == 0 ? Safe(() => a.BaselineFinish, ctx + ".BaselineFinish") : Safe(() => a.GetBaselineFinish(n), ctx + ".GetBaselineFinish"))
                     ?? Safe(() => a.Finish, ctx + ".Finish");

        var dump = new BaselineAssignmentDump
        {
            TaskUid = Safe(() => a.TaskUniqueID, ctx + ".TaskUniqueID"),
            ResourceUid = Safe(() => a.ResourceUniqueID, ctx + ".ResourceUniqueID"),
            ResourceType = resource?.Type?.ToString(),
            WorkContour = Safe(() => a.WorkContour?.Name, ctx + ".WorkContour"),
            Start = Iso(start),
            Finish = Iso(finish),
            Cost = Money(cost),
            Work = Money(work)
        };

        var calendar = Safe(() => a.Task?.Calendar, ctx + ".Task.Calendar") ?? Safe(() => _project.DefaultCalendar, "ProjectFile.DefaultCalendar");
        var months = new MonthAcc();
        var costMonths = new MonthAcc();
        var workMonths = new MonthAcc();
        var hasCost = false;
        var hasWork = false;
        var method = "none";

        // Raw time-phased segments (Start/Finish/TotalAmount); a segment crossing months is prorated by working hours.
        var rawCost = Safe(() => a.GetRawTimephasedBaselineCost(n)?.ToList(), ctx + ".GetRawTimephasedBaselineCost");
        foreach (var s in rawCost ?? new List<TimephasedCost>())
        {
            if (s.Start == null || s.Finish == null || s.TotalAmount == null) continue;
            Prorate(costMonths, s.Start.Value, s.Finish.Value, s.TotalAmount.Value, true, calendar);
            hasCost = true;
            method = "raw";
        }

        var rawWork = Safe(() => a.GetRawTimephasedBaselineWork(n)?.ToList(), ctx + ".GetRawTimephasedBaselineWork");
        foreach (var s in rawWork ?? new List<TimephasedWork>())
        {
            var hours = WorkHours(s.TotalAmount, isMaterial);
            if (s.Start == null || s.Finish == null || hours == null) continue;
            Prorate(workMonths, s.Start.Value, s.Finish.Value, hours.Value, false, calendar);
            hasWork = true;
            method = "raw";
        }

        // Fallback: MPXJ calculated time-phased values over natural-month ranges.
        if ((!hasCost || !hasWork) && start.HasValue && finish.HasValue)
        {
            var (ranges, keys) = MonthRanges(start.Value, finish.Value);
            if (!hasCost)
            {
                var values = Safe(() => a.GetTimephasedBaselineCost(n, ranges)?.ToList(), ctx + ".GetTimephasedBaselineCost");
                for (var i = 0; values != null && i < values.Count && i < keys.Count; i++)
                {
                    if (values[i] is not { } v || v == 0) continue;
                    costMonths.Add(keys[i], v, 0);
                    hasCost = true;
                    if (method == "none") method = "calculated";
                }
            }
            if (!hasWork)
            {
                var values = Safe(() => a.GetTimephasedBaselineWork(n, ranges, TimeUnit.Hours)?.ToList(), ctx + ".GetTimephasedBaselineWork");
                for (var i = 0; values != null && i < values.Count && i < keys.Count; i++)
                {
                    var hours = WorkHours(values[i], isMaterial);
                    if (hours is not { } h || h == 0) continue;
                    workMonths.Add(keys[i], 0, h);
                    hasWork = true;
                    if (method == "none") method = "calculated";
                }
            }
        }

        dump.TimephasedMethod = method;
        var ratio = work > 0 ? cost / work : 0;
        if (hasCost)
        {
            dump.CostSource = "timephased";
            foreach (var kv in costMonths.Items) months.Add(kv.Key, kv.Value.Cost, 0);
        }
        else if (hasWork && ratio > 0)
        {
            dump.CostSource = "derivedFromWork";
            foreach (var kv in workMonths.Items) months.Add(kv.Key, kv.Value.Work * ratio, 0);
        }
        else
        {
            dump.CostSource = "none";
        }
        foreach (var kv in workMonths.Items) months.Add(kv.Key, 0, kv.Value.Work);

        foreach (var kv in months.Items)
        {
            dump.Months.Add(new BaselineMonthDump { Month = kv.Key, Cost = Money(kv.Value.Cost), Work = Money(kv.Value.Work) });
            totals.Add(kv.Key, kv.Value.Cost, kv.Value.Work);
        }
        return dump;
    }

    /// <summary>
    /// Adds the amount to the months touched by [start, finish], prorated by the working hours of the calendar.
    /// Without calendar or without working time in the segment it falls back to natural calendar days.
    /// </summary>
    private void Prorate(MonthAcc target, DateTime start, DateTime finish, double amount, bool isCost, ProjectCalendar? calendar)
    {
        var first = start.Date;
        var last = finish.Date;
        if (finish > start && finish.TimeOfDay == TimeSpan.Zero) last = last.AddDays(-1);
        if (last < first) last = first;
        if (last > first && calendar != null)
        {
            var hours = new SortedDictionary<string, double>(StringComparer.Ordinal);
            var total = 0.0;
            for (var month = new DateTime(start.Year, start.Month, 1); month <= finish; month = month.AddMonths(1))
            {
                var from = start > month ? start : month;
                var next = month.AddMonths(1);
                var to = finish < next ? finish : next;
                if (to <= from) continue;
                var worked = Safe(() => calendar.GetWork(from, to, TimeUnit.Hours)?.DurationValue, "ProjectCalendar.GetWork") ?? 0;
                if (worked <= 0) continue;
                hours[month.ToString("yyyy-MM", ProbeInv)] = worked;
                total += worked;
            }
            if (total > 0)
            {
                foreach (var kv in hours)
                {
                    var part = amount * kv.Value / total;
                    target.Add(kv.Key, isCost ? part : 0, isCost ? 0 : part);
                }
                return;
            }
        }
        var totalDays = (last - first).Days + 1;
        var cursor = first;
        while (cursor <= last)
        {
            var monthEnd = new DateTime(cursor.Year, cursor.Month, 1).AddMonths(1).AddDays(-1);
            var segmentEnd = monthEnd < last ? monthEnd : last;
            var days = (segmentEnd - cursor).Days + 1;
            var share = amount * days / totalDays;
            target.Add(cursor.ToString("yyyy-MM", ProbeInv), isCost ? share : 0, isCost ? 0 : share);
            cursor = segmentEnd.AddDays(1);
        }
    }

    private static (List<DateTimeRange> Ranges, List<string> Keys) MonthRanges(DateTime start, DateTime finish)
    {
        var ranges = new List<DateTimeRange>();
        var keys = new List<string>();
        var month = new DateTime(start.Year, start.Month, 1);
        var lastMonth = new DateTime(finish.Year, finish.Month, 1);
        while (month <= lastMonth)
        {
            ranges.Add(new DateTimeRange(month, month.AddMonths(1)));
            keys.Add(month.ToString("yyyy-MM", ProbeInv));
            month = month.AddMonths(1);
        }
        return (ranges, keys);
    }

    /// <summary>Hours for labour work; for Material resources the quantity (Duration value) is kept as is.</summary>
    private double? WorkHours(Duration? d, bool isMaterial)
    {
        if (d == null) return null;
        return isMaterial ? d.DurationValue : ToHours(d);
    }

    private DateTime? BaselineSavedOn(int n) =>
        n == 0 ? Safe(() => _project.ProjectProperties.BaselineDate, "ProjectProperties.BaselineDate")
               : Safe(() => _project.ProjectProperties.GetBaselineDate(n), $"ProjectProperties.GetBaselineDate({n})");

    private double TaskBaselineCost(Task t, int n) =>
        (n == 0 ? Safe(() => t.BaselineCost, "Task.BaselineCost") : Safe(() => t.GetBaselineCost(n), $"Task.GetBaselineCost({n})")) ?? 0;

    private double TaskBaselineFixedCost(Task t, int n) =>
        (n == 0 ? Safe(() => t.BaselineFixedCost, "Task.BaselineFixedCost") : Safe(() => t.GetBaselineFixedCost(n), $"Task.GetBaselineFixedCost({n})")) ?? 0;

    private DateTime? TaskBaselineStart(Task t, int n) =>
        n == 0 ? Safe(() => t.BaselineStart, "Task.BaselineStart") : Safe(() => t.GetBaselineStart(n), $"Task.GetBaselineStart({n})");

    private DateTime? TaskBaselineFinish(Task t, int n) =>
        n == 0 ? Safe(() => t.BaselineFinish, "Task.BaselineFinish") : Safe(() => t.GetBaselineFinish(n), $"Task.GetBaselineFinish({n})");

    private double TaskBaselineWork(Task t, int n) =>
        (n == 0 ? Safe(() => t.BaselineWork, "Task.BaselineWork") : Safe(() => t.GetBaselineWork(n), $"Task.GetBaselineWork({n})"))?.DurationValue ?? 0;

    private double AssignmentBaselineCost(ResourceAssignment a, int n) =>
        (n == 0 ? Safe(() => a.BaselineCost, "ResourceAssignment.BaselineCost") : Safe(() => a.GetBaselineCost(n), $"ResourceAssignment.GetBaselineCost({n})")) ?? 0;

    private double AssignmentBaselineWork(ResourceAssignment a, int n)
    {
        var d = n == 0 ? Safe(() => a.BaselineWork, "ResourceAssignment.BaselineWork") : Safe(() => a.GetBaselineWork(n), $"ResourceAssignment.GetBaselineWork({n})");
        if (d == null) return 0;
        var resource = Safe(() => a.Resource, "ResourceAssignment.Resource");
        var isMaterial = resource != null && Safe(() => resource.Type, "Resource.Type") == ResourceType.Material;
        return WorkHours(d, isMaterial) ?? 0;
    }

    private static bool IsFlat(string? contour) => string.Equals(contour, "Flat", StringComparison.OrdinalIgnoreCase);

    private static double Money(double value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    private static string? Iso(DateTime? value) => value?.ToString("yyyy-MM-dd'T'HH:mm:ss", ProbeInv);

    public static void WriteBaselineProbe(BaselineProbeDump dump, string path)
    {
        var options = new JsonSerializerOptions(JsonReportWriter.Options) { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
        using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        using var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true, Encoder = options.Encoder });
        JsonSerializer.Serialize(writer, dump, options);
    }

    public static void PrintBaselineProbe(BaselineProbeDump d, string jsonPath)
    {
        Console.WriteLine();
        Console.WriteLine("=== BASELINE PROBE ===");
        Console.WriteLine("  Nº  Guardada            Tareas hoja  Asignaciones  Coste LB tarea resumen");
        foreach (var b in d.Baselines)
        {
            Console.WriteLine($"  {b.Number,2}  {b.SavedOn ?? "-",-19} {b.TasksWithData,11}  {b.AssignmentsWithData,12}  {(b.ProjectBaselineCost.HasValue ? b.ProjectBaselineCost.Value.ToString("N2", ProbeInv) : "-")}");
        }
        if (d.Chosen == null)
        {
            Console.WriteLine("  Sin línea base con datos.");
            return;
        }

        var c = d.Controls;
        Console.WriteLine();
        Console.WriteLine($"  Línea base elegida: {d.Chosen.Number} ({d.Chosen.Reason}, guardada {d.Chosen.SavedOn ?? "-"})");
        Console.WriteLine($"  A (tarea resumen)        = {Num(c.A)}");
        Console.WriteLine($"  B (suma asignaciones)    = {Num(c.B)}");
        Console.WriteLine($"  C (suma reparto mensual) = {Num(c.C)}");
        Console.WriteLine($"  A-B = {Num(c.DiffAB)} ({Num(c.DiffABPct)} %)   B-C = {Num(c.DiffBC)} ({Num(c.DiffBCPct)} %)");
        Console.WriteLine($"  costSource: {(c.ByCostSource.Count == 0 ? "-" : string.Join(", ", c.ByCostSource.Select(kv => $"{kv.Key}={kv.Value}")))}");
        Console.WriteLine($"  Asignaciones CONTOURED/otro perfil: {c.Contoured}  Flat: {c.Flat}  (total {d.Assignments.Count})");
        Console.WriteLine($"  Método timephased: {string.Join(", ", d.Assignments.GroupBy(x => x.TimephasedMethod).Select(g => $"{g.Key}={g.Count()}"))}");
        Console.WriteLine("  Top 10 diferencias coste LB vs reparto mensual:");
        foreach (var t in c.TopDiffs)
        {
            Console.WriteLine($"    task {t.TaskUid} res {t.ResourceUid} {t.ResourceType} {t.WorkContour} [{t.CostSource}] LB={Num(t.BaselineCost)} mensual={Num(t.MonthlyCost)} dif={Num(t.Diff)}");
        }
        Console.WriteLine($"  D (suma tareas hoja) = {Num(d.ControlD)}");
        Console.WriteLine($"  A-D = {Num(c.A - d.ControlD)} (coste en tareas resumen)");
        Console.WriteLine($"  D-B = {Num(d.ControlD - c.B)} (tareas hoja sin asignación equivalente)");
        Console.WriteLine($"  Tareas hoja con taskLB > 0 y sin asignaciones: {d.LeafWithoutAssignmentsCount} (suma taskLB = {Num(d.LeafWithoutAssignmentsLB)})");
        Console.WriteLine("  Top 20 huecos tarea vs asignaciones:");
        foreach (var g in d.TaskGaps.Where(g => g.Kind == "leaf").Take(20))
        {
            var name = g.Name ?? "";
            if (name.Length > 40) name = name[..40];
            var fixedText = g.BaselineFixedCost is { } f && f != 0 ? $" fijoLB={Num(f)}" : "";
            Console.WriteLine($"    task {g.TaskUid} \"{name}\" asigs={g.Assignments} taskLB={Num(g.TaskLB)} asgLB={Num(g.AsgLB)} dif={Num(g.Dif)}{fixedText} LBinicio={DateText(g.BaselineStart)} LBfin={DateText(g.BaselineFinish)}");
        }
        var summaries = d.TaskGaps.Where(g => g.Kind == "summary").ToList();
        Console.WriteLine($"  Tareas resumen con coste propio (|ownLB| >= 1): {summaries.Count}");
        foreach (var g in summaries)
        {
            var name = g.Name ?? "";
            if (name.Length > 40) name = name[..40];
            Console.WriteLine($"    task {g.TaskUid} \"{name}\" taskLB={Num(g.TaskLB)} ownLB={Num(g.OwnLB)}");
        }
        Console.WriteLine($"  Curva PV mensual: {d.MonthlyTotals.Count} meses" +
                          (d.MonthlyTotals.Count > 0 ? $" ({d.MonthlyTotals[0].Month} .. {d.MonthlyTotals[^1].Month})" : ""));
        if (d.Warnings.Count > 0) Console.WriteLine($"  Avisos: {d.Warnings.Count} (ver JSON)");
        Console.WriteLine($"  Fichero: {jsonPath}");

        static string Num(double? v) => v.HasValue ? v.Value.ToString("N2", ProbeInv) : "-";
        static string DateText(string? iso) => iso is { Length: >= 10 } ? iso[..10] : "-";
    }
}
