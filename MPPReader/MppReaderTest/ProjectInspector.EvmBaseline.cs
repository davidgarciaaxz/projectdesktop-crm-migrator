using System.Globalization;
using System.Text.Json;
using MPXJ.Net;
using MppReaderTest.Models;
using Task = MPXJ.Net.Task;

namespace MppReaderTest;

/// <summary>
/// --evm-baseline mode: exports the earned value baseline (PV) per leaf task and month to a separate JSON file.
/// It only reads; it reuses the baseline helpers of the probe and never touches the regular project dump.
/// </summary>
public sealed partial class ProjectInspector
{
    private static readonly CultureInfo EvmInv = CultureInfo.InvariantCulture;
    private int _evmWorkFromTaskCount;
    private double _evmWorkFromTaskHours;
    private static int _evmMilestonesAdded;
    private static int _evmNoCostTasksAdded;

    /// <summary>Returns the dump; <c>EvBaseline</c> is null when no baseline could be selected (nothing must be written then).</summary>
    public EvmBaselineDump RunEvmBaseline(string sourceFile, int? requestedBaseline)
    {
        var dump = new EvmBaselineDump
        {
            SourceFile = sourceFile,
            ProjectName = Safe(() => _project.ProjectProperties.ProjectTitle, "ProjectProperties.ProjectTitle")
                          ?? Safe(() => _project.ProjectProperties.Name, "ProjectProperties.Name"),
            GeneratedAt = Iso(DateTime.Now)!
        };

        var leafTasks = _tasks
            .Where(t => !Safe(() => t.Summary, "Task.Summary") && Safe(() => t.ID, "Task.ID") != 0)
            .ToList();
        var projectSummary = _tasks.FirstOrDefault(t => Safe(() => t.ID, "Task.ID") == 0);

        // 1. Inventory of the baselines that have data (0..10)
        for (var n = 0; n <= MaxBaseline; n++)
        {
            var number = n;
            var withData = leafTasks.Where(t => TaskBaselineCost(t, number) > 0 || TaskBaselineWork(t, number) > 0).ToList();
            var asgWithData = _assignments.Count(a => AssignmentBaselineCost(a, number) > 0 || AssignmentBaselineWork(a, number) > 0);
            if (withData.Count == 0 && asgWithData == 0) continue;
            dump.Baselines.Add(new EvmBaselineInventoryDump
            {
                Number = n,
                SavedOn = Iso(BaselineSavedOn(n)),
                LeafTasks = withData.Count,
                Assignments = asgWithData,
                TotalCost = Money(leafTasks.Sum(t => TaskBaselineCost(t, number)))
            });
        }

        // 2. Selection
        EvmBaselineInventoryDump? chosen;
        string selection;
        if (requestedBaseline.HasValue)
        {
            chosen = dump.Baselines.FirstOrDefault(b => b.Number == requestedBaseline.Value);
            selection = "override";
            if (chosen == null) dump.Warnings.Add($"La línea base {requestedBaseline.Value} no tiene datos de coste o trabajo.");
        }
        else
        {
            chosen = dump.Baselines.LastOrDefault();
            selection = "latestWithData";
            if (chosen == null) dump.Warnings.Add("Ninguna línea base 0-10 tiene datos de coste o trabajo.");
        }

        if (chosen == null)
        {
            dump.Warnings.AddRange(_warnings.Values.Select(w => w.Count > 1 ? $"{w.Message} (x{w.Count})" : w.Message));
            return dump;
        }

        var baseline = chosen.Number;
        dump.EvBaseline = new EvmBaselineSelectionDump { Number = baseline, Selection = selection, SavedOn = chosen.SavedOn };

        // 3. Tasks
        _evmWorkFromTaskCount = 0;
        _evmWorkFromTaskHours = 0;
        _evmMilestonesAdded = 0;
        _evmNoCostTasksAdded = 0;
        foreach (var t in leafTasks)
        {
            var task = BuildEvmTask(t, baseline);
            if (task != null)
            {
                dump.Tasks.Add(task);
                continue;
            }

            // No cost or work: milestones and dated leaf tasks still go in, with their baseline dates only (no months).
            var isMilestone = Safe(() => t.Milestone, "Task.Milestone");
            var datesOnly = BuildEvmDatesOnlyTask(t, baseline, isMilestone);
            if (datesOnly == null) continue;
            dump.Tasks.Add(datesOnly);
            if (isMilestone) _evmMilestonesAdded++;
            else _evmNoCostTasksAdded++;
        }
        Console.WriteLine($"  Horas residuales repartidas en {_evmWorkFromTaskCount} tareas (+{_evmWorkFromTaskHours.ToString("N2", EvmInv)} h)");

        // 4. Controls
        var c = dump.Controls;
        var summaryCost = projectSummary == null ? (double?)null : TaskBaselineCost(projectSummary, baseline);
        c.ProjectSummaryCost = summaryCost.HasValue ? Money(summaryCost.Value) : null;
        c.LeafTasksCost = Money(leafTasks.Sum(t => TaskBaselineCost(t, baseline)));
        c.AssignmentsCost = Money(_assignments.Sum(a => AssignmentBaselineCost(a, baseline)));
        c.FixedCost = Money(dump.Tasks.Sum(t => t.BaselineFixedCost));
        c.ResidualCost = Money(dump.Tasks.Sum(t => t.ResidualCost));
        c.MonthsTotal = Money(dump.Tasks.Sum(t => t.Months.Sum(m => m.TotalCost)));

        dump.Warnings.AddRange(_warnings.Values.Select(w => w.Count > 1 ? $"{w.Message} (x{w.Count})" : w.Message));
        return dump;
    }

    private EvmTaskDump? BuildEvmTask(Task t, int n)
    {
        var uid = Safe(() => t.UniqueID, "Task.UniqueID");
        var ctx = $"Task[UID={uid}]";
        var taskLb = TaskBaselineCost(t, n);
        var assignments = Safe(() => t.ResourceAssignments?.ToList(), ctx + ".ResourceAssignments") ?? new List<ResourceAssignment>();
        var relevant = assignments.Where(a => AssignmentBaselineCost(a, n) != 0 || AssignmentBaselineWork(a, n) != 0).ToList();
        if (taskLb == 0 && relevant.Count == 0) return null;

        var task = new EvmTaskDump
        {
            TaskUniqueId = uid,
            TaskId = Safe(() => t.ID, ctx + ".ID"),
            OutlineNumber = Safe(() => t.OutlineNumber, ctx + ".OutlineNumber"),
            Wbs = Safe(() => t.WBS, ctx + ".WBS"),
            Name = Safe(() => t.Name, ctx + ".Name"),
            Bac = Money(taskLb),
            BaselineWork = Money(TaskBaselineWorkHours(t, n)),
            BaselineFixedCost = Money(TaskBaselineFixedCost(t, n)),
            AssignmentsCost = Money(assignments.Sum(a => AssignmentBaselineCost(a, n)))
        };
        task.ResidualCost = Money(task.Bac - task.AssignmentsCost - task.BaselineFixedCost);
        task.FixedCostAccrual = EvmFixedCostAccrual(t, ctx, task);

        // Dates: baseline dates, or the current ones when the baseline has none.
        var start = TaskBaselineStart(t, n);
        var finish = TaskBaselineFinish(t, n);
        if (start == null || finish == null)
        {
            start ??= Safe(() => t.Start, ctx + ".Start");
            finish ??= Safe(() => t.Finish, ctx + ".Finish");
            task.Warnings.Add("Sin fechas de línea base: se usan las fechas actuales de la tarea.");
        }
        task.BaselineStart = Iso(start);
        task.BaselineFinish = Iso(finish);

        // a) Assignments: real monthly distribution (same method as the probe).
        var scratch = new MonthAcc();
        var asgMonths = new SortedDictionary<string, double>(StringComparer.Ordinal);
        var workMonths = new SortedDictionary<string, double>(StringComparer.Ordinal);
        foreach (var a in relevant)
        {
            var cost = AssignmentBaselineCost(a, n);
            var work = AssignmentBaselineWork(a, n);
            var built = BuildAssignment(a, n, cost, work, scratch);
            var type = built.ResourceType;
            var isWork = type == null || type == nameof(ResourceType.Work);
            var asg = new EvmAssignmentDump
            {
                ResourceUniqueId = built.ResourceUid,
                ResourceName = Safe(() => a.Resource?.Name, ctx + ".Resource.Name"),
                ResourceType = type,
                WorkContour = built.WorkContour,
                BaselineCost = Money(cost),
                BaselineWork = isWork ? Money(work) : null,
                BaselineQuantity = type == nameof(ResourceType.Material) ? Money(work) : null
            };
            foreach (var m in built.Months)
            {
                var monthWork = isWork ? m.Work : 0;
                asg.Months.Add(new EvmAssignmentMonthDump { Period = m.Month, Cost = m.Cost, Work = monthWork });
                asgMonths[m.Month] = asgMonths.GetValueOrDefault(m.Month) + m.Cost;
                if (monthWork != 0) workMonths[m.Month] = workMonths.GetValueOrDefault(m.Month) + monthWork;
            }
            task.Assignments.Add(asg);
        }

        var calendar = Safe(() => t.Calendar, ctx + ".Calendar") ?? Safe(() => _project.DefaultCalendar, "ProjectFile.DefaultCalendar");
        if (calendar == null) task.Warnings.Add("Sin calendario de tarea ni de proyecto: el reparto lineal va al mes de inicio.");

        // Dates used for fixed/residual spreading; fall back to the assignment months when the task has none.
        var spreadStart = start;
        var spreadFinish = finish;
        if ((spreadStart == null || spreadFinish == null) && asgMonths.Count > 0)
        {
            spreadStart ??= MonthStart(asgMonths.Keys.First());
            spreadFinish ??= MonthStart(asgMonths.Keys.Last());
            task.Warnings.Add("Sin fechas de tarea: el reparto de coste fijo y residual usa los meses de las asignaciones.");
        }
        var canSpread = spreadStart != null && spreadFinish != null;

        var asgRaw = asgMonths.Values.Sum();
        if (asgMonths.Count == 0 && task.AssignmentsCost != 0)
        {
            task.Warnings.Add("Asignaciones sin reparto mensual: su coste se reparte linealmente por días laborables.");
            if (canSpread) asgMonths = SpreadWorkingDays(spreadStart!.Value, spreadFinish!.Value, task.AssignmentsCost, calendar);
            else task.Warnings.Add("No hay fechas para repartir el coste de las asignaciones.");
        }
        else if (Math.Abs(asgRaw - task.AssignmentsCost) > 1)
        {
            task.Warnings.Add($"El reparto mensual de las asignaciones ({Money(asgRaw):N2}) difiere de su coste ({task.AssignmentsCost:N2}).");
        }
        asgMonths = FitToTotal(asgMonths, task.AssignmentsCost);

        // b) Fixed cost by accrual
        var fixedMonths = new SortedDictionary<string, double>(StringComparer.Ordinal);
        if (task.BaselineFixedCost != 0)
        {
            if (!canSpread) task.Warnings.Add("No hay fechas para repartir el coste fijo.");
            else if (task.FixedCostAccrual == "Start") fixedMonths = SingleMonth(spreadStart!.Value, task.BaselineFixedCost);
            else if (task.FixedCostAccrual == "End") fixedMonths = SingleMonth(spreadFinish!.Value, task.BaselineFixedCost);
            else fixedMonths = SpreadWorkingDays(spreadStart!.Value, spreadFinish!.Value, task.BaselineFixedCost, calendar);
        }

        // c) Residual cost (can be negative), linear by working days
        var residualMonths = new SortedDictionary<string, double>(StringComparer.Ordinal);
        if (Math.Abs(task.ResidualCost) >= 0.01)
        {
            if (canSpread) residualMonths = SpreadWorkingDays(spreadStart!.Value, spreadFinish!.Value, task.ResidualCost, calendar);
            else task.Warnings.Add("No hay fechas para repartir el coste residual.");
        }

        // c2) Residual work: task baseline hours not covered by the assignments, spread like the residual cost (same method and dates).
        var asgHours = workMonths.Values.Sum();
        var residualWork = task.BaselineWork - asgHours;
        if (residualWork > 0.5)
        {
            if (canSpread)
            {
                foreach (var kv in SpreadWorkingDays(spreadStart!.Value, spreadFinish!.Value, residualWork, calendar))
                {
                    workMonths[kv.Key] = workMonths.GetValueOrDefault(kv.Key) + kv.Value;
                }
                _evmWorkFromTaskCount++;
                _evmWorkFromTaskHours += residualWork;
                Console.WriteLine($"  Reparto de horas residual: '{task.Name}' (Id. único {uid}) tarea={task.BaselineWork.ToString("N2", EvmInv)} h, "
                                  + $"asignaciones={asgHours.ToString("N2", EvmInv)} h, residual={residualWork.ToString("N2", EvmInv)} h");
            }
            else
            {
                task.Warnings.Add("No hay fechas para repartir las horas residuales.");
            }
        }

        // d) Task months: the rounding adjustment of each component keeps the sum equal to Bac.
        var keys = asgMonths.Keys.Union(fixedMonths.Keys).Union(residualMonths.Keys).Union(workMonths.Keys).OrderBy(k => k, StringComparer.Ordinal);
        foreach (var key in keys)
        {
            var asgCost = asgMonths.GetValueOrDefault(key);
            var fixedCost = fixedMonths.GetValueOrDefault(key);
            var residualCost = residualMonths.GetValueOrDefault(key);
            task.Months.Add(new EvmTaskMonthDump
            {
                Period = key,
                AssignmentsCost = asgCost,
                FixedCost = fixedCost,
                ResidualCost = residualCost,
                TotalCost = Money(asgCost + fixedCost + residualCost),
                Work = Money(workMonths.GetValueOrDefault(key))
            });
        }
        return task;
    }

    /// <summary>
    /// Row for a milestone (baseline finish) or a leaf task (baseline start and finish) that has no baseline cost or work.
    /// All amounts are 0 and there are no months. Returns null when the baseline dates are missing.
    /// </summary>
    private EvmTaskDump? BuildEvmDatesOnlyTask(Task t, int n, bool isMilestone)
    {
        var start = TaskBaselineStart(t, n);
        var finish = TaskBaselineFinish(t, n);
        if (finish == null) return null;
        if (start == null)
        {
            if (!isMilestone) return null;
            start = finish;
        }

        var uid = Safe(() => t.UniqueID, "Task.UniqueID");
        var ctx = $"Task[UID={uid}]";
        var task = new EvmTaskDump
        {
            TaskUniqueId = uid,
            TaskId = Safe(() => t.ID, ctx + ".ID"),
            OutlineNumber = Safe(() => t.OutlineNumber, ctx + ".OutlineNumber"),
            Wbs = Safe(() => t.WBS, ctx + ".WBS"),
            Name = Safe(() => t.Name, ctx + ".Name"),
            Bac = 0,
            BaselineWork = Money(TaskBaselineWorkHours(t, n)),
            BaselineFixedCost = 0,
            AssignmentsCost = 0,
            ResidualCost = 0,
            BaselineStart = Iso(start),
            BaselineFinish = Iso(finish)
        };
        task.FixedCostAccrual = EvmFixedCostAccrual(t, ctx, task);
        return task;
    }

    private string EvmFixedCostAccrual(Task t, string ctx, EvmTaskDump task)
    {
        var text = Safe(() => t.FixedCostAccrual, ctx + ".FixedCostAccrual")?.ToString()
                   ?? Safe(() => _project.ProjectProperties.DefaultFixedCostAccrual, "ProjectProperties.DefaultFixedCostAccrual")?.ToString();
        if (string.Equals(text, "Start", StringComparison.OrdinalIgnoreCase)) return "Start";
        if (string.Equals(text, "End", StringComparison.OrdinalIgnoreCase)) return "End";
        if (!string.Equals(text, "Prorated", StringComparison.OrdinalIgnoreCase))
        {
            task.Warnings.Add($"Acumulación de coste fijo '{text ?? "-"}' no reconocida: se usa Prorated.");
        }
        return "Prorated";
    }

    /// <summary>Baseline work of the task in hours (the probe helper returns the raw duration value).</summary>
    private double TaskBaselineWorkHours(Task t, int n)
    {
        var d = n == 0 ? Safe(() => t.BaselineWork, "Task.BaselineWork") : Safe(() => t.GetBaselineWork(n), $"Task.GetBaselineWork({n})");
        return ToHours(d) ?? 0;
    }

    private static DateTime MonthStart(string period) => DateTime.ParseExact(period + "-01", "yyyy-MM-dd", EvmInv);

    private static SortedDictionary<string, double> SingleMonth(DateTime date, double amount) =>
        new(StringComparer.Ordinal) { [date.ToString("yyyy-MM", EvmInv)] = Money(amount) };

    /// <summary>
    /// Spreads the amount linearly over the working days of [start, finish] using ProjectCalendar.IsWorkingDate.
    /// Without working days (milestone, 1-day task, no calendar) everything goes to the start month.
    /// The primary criterion is the calendar working hours of each monthly slice (exact start/finish time, partial days),
    /// like MS Project and the OESIA macro; whole working days are the fallback when there is no calendar or no hours.
    /// </summary>
    private SortedDictionary<string, double> SpreadWorkingDays(DateTime start, DateTime finish, double amount, ProjectCalendar? calendar)
    {
        if (calendar != null && finish > start)
        {
            var totalHours = Safe(() => calendar.GetWork(start, finish, TimeUnit.Hours)?.DurationValue, "ProjectCalendar.GetWork") ?? 0;
            if (totalHours > 0)
            {
                var hours = new SortedDictionary<string, double>(StringComparer.Ordinal);
                for (var month = new DateTime(start.Year, start.Month, 1); month <= finish; month = month.AddMonths(1))
                {
                    var from = start > month ? start : month;
                    var next = month.AddMonths(1);
                    var to = finish < next ? finish : next;
                    if (to <= from) continue;
                    var worked = Safe(() => calendar.GetWork(from, to, TimeUnit.Hours)?.DurationValue, "ProjectCalendar.GetWork") ?? 0;
                    if (worked > 0) hours[month.ToString("yyyy-MM", EvmInv)] = amount * worked / totalHours;
                }
                if (hours.Count > 0) return FitToTotal(hours, amount);
            }
        }

        var counts = new SortedDictionary<string, int>(StringComparer.Ordinal);
        var total = 0;
        if (calendar != null && finish.Date >= start.Date)
        {
            var last = DateOnly.FromDateTime(finish);
            for (var d = DateOnly.FromDateTime(start); d <= last; d = d.AddDays(1))
            {
                var day = d;
                if (!Safe(() => calendar.IsWorkingDate(day), "ProjectCalendar.IsWorkingDate")) continue;
                var key = day.ToString("yyyy-MM", EvmInv);
                counts[key] = counts.GetValueOrDefault(key) + 1;
                total++;
            }
        }
        if (total == 0) return SingleMonth(start, amount);

        var result = new SortedDictionary<string, double>(StringComparer.Ordinal);
        foreach (var kv in counts) result[kv.Key] = amount * kv.Value / total;
        return FitToTotal(result, amount);
    }

    /// <summary>Rounds every month to 2 decimals and lets the last month absorb the rounding so the sum is exactly the target.</summary>
    private static SortedDictionary<string, double> FitToTotal(SortedDictionary<string, double> raw, double target)
    {
        var result = new SortedDictionary<string, double>(StringComparer.Ordinal);
        if (raw.Count == 0) return result;
        var lastKey = raw.Keys.Last();
        double sum = 0;
        foreach (var kv in raw)
        {
            if (kv.Key == lastKey) continue;
            result[kv.Key] = Money(kv.Value);
            sum += result[kv.Key];
        }
        result[lastKey] = Money(target - sum);
        return result;
    }

    public static void WriteEvmBaseline(EvmBaselineDump dump, string path)
    {
        var options = new JsonSerializerOptions(JsonReportWriter.Options) { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
        using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        using var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true, Encoder = options.Encoder });
        JsonSerializer.Serialize(writer, dump, options);
    }

    public static void PrintEvmBaseline(EvmBaselineDump d, string jsonPath)
    {
        Console.WriteLine();
        Console.WriteLine("=== EVM BASELINE ===");
        if (d.EvBaseline == null)
        {
            foreach (var w in d.Warnings) Console.WriteLine($"  AVISO: {w}");
            Console.WriteLine("  No se genera fichero.");
            return;
        }

        var c = d.Controls;
        var months = d.Tasks.SelectMany(t => t.Months).Select(m => m.Period).Distinct(StringComparer.Ordinal).OrderBy(p => p, StringComparer.Ordinal).ToList();
        var diffAd = c.ProjectSummaryCost.HasValue ? c.ProjectSummaryCost.Value - c.LeafTasksCost : (double?)null;
        var diffMonths = c.LeafTasksCost - c.MonthsTotal;
        Console.WriteLine($"  Línea base elegida: {d.EvBaseline.Number} ({d.EvBaseline.Selection}, guardada {d.EvBaseline.SavedOn ?? "-"})");
        Console.WriteLine($"  A (tarea resumen) = {Num(c.ProjectSummaryCost)}   D (tareas hoja) = {Num(c.LeafTasksCost)}   A-D = {Num(diffAd)}");
        Console.WriteLine($"  B (asignaciones)  = {Num(c.AssignmentsCost)}");
        Console.WriteLine($"  Coste fijo        = {Num(c.FixedCost)}");
        Console.WriteLine($"  Coste residual    = {Num(c.ResidualCost)}");
        Console.WriteLine($"  D-(B+fijo+residual) = {Num(c.LeafTasksCost - (c.AssignmentsCost + c.FixedCost + c.ResidualCost))}");
        Console.WriteLine($"  monthsTotal = {Num(c.MonthsTotal)}   D-monthsTotal = {Num(diffMonths)}");
        Console.WriteLine($"  Tareas con coste: {d.Tasks.Count - _evmMilestonesAdded - _evmNoCostTasksAdded}");
        Console.WriteLine($"  Hitos añadidos: {_evmMilestonesAdded}");
        Console.WriteLine($"  Tareas sin coste añadidas: {_evmNoCostTasksAdded}");
        Console.WriteLine($"  Total de filas: {d.Tasks.Count}");
        Console.WriteLine($"  Meses: {(months.Count == 0 ? "-" : $"{months[0]} .. {months[^1]} ({months.Count})")}");
        var taskWarnings = d.Tasks.Sum(t => t.Warnings.Count);
        Console.WriteLine($"  Avisos: {d.Warnings.Count} generales, {taskWarnings} en tareas (ver JSON)");
        if (diffAd.HasValue && Math.Abs(diffAd.Value) > 1) Console.WriteLine($"  AVISO: |A-D| = {Num(Math.Abs(diffAd.Value))} > 1");
        if (Math.Abs(diffMonths) > 1) Console.WriteLine($"  AVISO: |D-monthsTotal| = {Num(Math.Abs(diffMonths))} > 1");
        Console.WriteLine($"  Fichero: {jsonPath}");

        static string Num(double? v) => v.HasValue ? v.Value.ToString("N2", EvmInv) : "-";
    }
}
