using System.Globalization;
using System.Text.Json;
using MPXJ.Net;
using MppReaderTest.Models;
using Task = MPXJ.Net.Task;

namespace MppReaderTest;

/// <summary>
/// --evm-actuals mode: exports the accumulated actual cost per leaf task at the cutoff date (opening balance for EVM)
/// and checks whether the actual work is proportional to the percent complete. It only reads the MPP.
/// </summary>
public sealed partial class ProjectInspector
{
    private const string DefaultActualsCutoff = "2026-10-31";
    private const double WorkGapToleranceHours = 0.5;

    /// <summary>Builds the dump. The cutoff is --cutoff when given, else ProjectProperties.StatusDate, else 2026-10-31.</summary>
    public EvmActualsDump RunEvmActuals(string sourceFile, DateTime? requestedCutoff)
    {
        var statusDate = Safe(() => _project.ProjectProperties.StatusDate, "ProjectProperties.StatusDate");
        DateTime cutoff;
        string source;
        if (requestedCutoff.HasValue)
        {
            cutoff = requestedCutoff.Value;
            source = "cli";
        }
        else if (statusDate.HasValue)
        {
            cutoff = statusDate.Value;
            source = "statusDate";
        }
        else
        {
            cutoff = DateTime.ParseExact(DefaultActualsCutoff, "yyyy-MM-dd", EvmInv);
            source = "default";
        }

        var dump = new EvmActualsDump
        {
            MppFile = sourceFile,
            GeneratedAt = Iso(DateTime.Now)!,
            CutoffDate = cutoff.ToString("yyyy-MM-dd", EvmInv),
            CutoffSource = source,
            StatusDate = Iso(statusDate)
        };

        var leafTasks = _tasks
            .Where(t => !Safe(() => t.Summary, "Task.Summary") && Safe(() => t.ID, "Task.ID") != 0)
            .ToList();
        var projectSummary = _tasks.FirstOrDefault(t => Safe(() => t.ID, "Task.ID") == 0);

        foreach (var t in leafTasks) dump.Tasks.Add(BuildEvmActualsTask(t));

        // Controls: leaf totals against the project summary task (row 0)
        var c = dump.Controls;
        c.LeafTasks = new EvmActualsTotalsDump
        {
            ActualCost = Money(dump.Tasks.Sum(t => t.ActualCost)),
            Acwp = Money(dump.Tasks.Sum(t => t.Acwp)),
            Bcwp = Money(dump.Tasks.Sum(t => t.Bcwp)),
            Bcws = Money(dump.Tasks.Sum(t => t.Bcws)),
            Work = Money(dump.Tasks.Sum(t => t.Work)),
            ActualWork = Money(dump.Tasks.Sum(t => t.ActualWork))
        };
        if (projectSummary != null)
        {
            const string ctx = "Task[ID=0]";
            c.ProjectSummary = new EvmActualsTotalsDump
            {
                ActualCost = Money(Number(() => projectSummary.ActualCost, ctx + ".ActualCost")),
                Acwp = Money(Number(() => projectSummary.ACWP, ctx + ".ACWP")),
                Bcwp = Money(Number(() => projectSummary.BCWP, ctx + ".BCWP")),
                Bcws = Money(Number(() => projectSummary.BCWS, ctx + ".BCWS")),
                Work = Money(ToHours(Safe(() => projectSummary.Work, ctx + ".Work")) ?? 0),
                ActualWork = Money(ToHours(Safe(() => projectSummary.ActualWork, ctx + ".ActualWork")) ?? 0)
            };
        }
        else
        {
            dump.Warnings.Add("No existe la tarea resumen del proyecto (ID 0): no hay valores de comparación.");
        }

        // Work check
        var w = dump.WorkCheck;
        w.TasksWithGap = dump.Tasks.Count(t => Math.Abs(t.WorkGap) > WorkGapToleranceHours);
        w.SumAbsWorkGap = Money(dump.Tasks.Sum(t => Math.Abs(t.WorkGap)));
        w.InconsistentTasks = dump.Tasks.Count(t => t.ActualWork > 0 && (t.PercentComplete == 0 || (t.PercentComplete == 100 && t.ActualWork < t.Work)));

        dump.Warnings.AddRange(_warnings.Values.Select(x => x.Count > 1 ? $"{x.Message} (x{x.Count})" : x.Message));
        return dump;
    }

    private EvmActualsTaskDump BuildEvmActualsTask(Task t)
    {
        var uid = Safe(() => t.UniqueID, "Task.UniqueID");
        var ctx = $"Task[UID={uid}]";
        var percent = Number(() => t.PercentageComplete, ctx + ".PercentageComplete");
        var work = ToHours(Safe(() => t.Work, ctx + ".Work")) ?? 0;
        var actualWork = ToHours(Safe(() => t.ActualWork, ctx + ".ActualWork")) ?? 0;
        var expected = work * percent / 100;
        var actualCost = Number(() => t.ActualCost, ctx + ".ActualCost");

        var task = new EvmActualsTaskDump
        {
            UniqueId = uid,
            Id = Safe(() => t.ID, ctx + ".ID"),
            Wbs = Safe(() => t.WBS, ctx + ".WBS"),
            Name = Safe(() => t.Name, ctx + ".Name"),
            Start = Iso(Safe(() => t.Start, ctx + ".Start")),
            Finish = Iso(Safe(() => t.Finish, ctx + ".Finish")),
            ActualStart = Iso(Safe(() => t.ActualStart, ctx + ".ActualStart")),
            ActualFinish = Iso(Safe(() => t.ActualFinish, ctx + ".ActualFinish")),
            PercentComplete = Money(percent),
            PercentWorkComplete = Money(Number(() => t.PercentageWorkComplete, ctx + ".PercentageWorkComplete")),
            PhysicalPercentComplete = Money(Number(() => t.PhysicalPercentComplete, ctx + ".PhysicalPercentComplete")),
            Work = Money(work),
            ActualWork = Money(actualWork),
            ExpectedActualWork = Money(expected),
            WorkGap = Money(actualWork - expected),
            Cost = Money(Number(() => t.Cost, ctx + ".Cost")),
            ActualCost = Money(actualCost),
            Acwp = Money(Number(() => t.ACWP, ctx + ".ACWP")),
            Bcwp = Money(Number(() => t.BCWP, ctx + ".BCWP")),
            Bcws = Money(Number(() => t.BCWS, ctx + ".BCWS"))
        };

        var assignments = Safe(() => t.ResourceAssignments?.ToList(), ctx + ".ResourceAssignments") ?? new List<ResourceAssignment>();
        double asgTotal = 0;
        foreach (var a in assignments)
        {
            var actx = $"Assignment[UID={Safe(() => a.UniqueID, ctx + ".Assignment.UniqueID")}]";
            var resource = Safe(() => a.Resource, actx + ".Resource");
            var type = resource == null ? null : Safe(() => resource.Type, actx + ".Resource.Type");
            var asgActual = Number(() => a.ActualCost, actx + ".ActualCost");
            asgTotal += asgActual;

            // A missing resource or type is treated as a Work resource, like in --evm-baseline.
            switch (type)
            {
                case ResourceType.Material: task.ActualMaterialCost += asgActual; break;
                case ResourceType.Cost: task.ActualCostResourceCost += asgActual; break;
                default: task.ActualLaborCost += asgActual; break;
            }

            task.Assignments.Add(new EvmActualsAssignmentDump
            {
                ResourceUniqueId = Safe(() => a.ResourceUniqueID, actx + ".ResourceUniqueID"),
                ResourceName = resource == null ? null : Safe(() => resource.Name, actx + ".Resource.Name"),
                ResourceType = type?.ToString(),
                Work = Money(ToHours(Safe(() => a.Work, actx + ".Work")) ?? 0),
                ActualWork = Money(ToHours(Safe(() => a.ActualWork, actx + ".ActualWork")) ?? 0),
                Cost = Money(Number(() => a.Cost, actx + ".Cost")),
                ActualCost = Money(asgActual)
            });
        }

        task.ActualLaborCost = Money(task.ActualLaborCost);
        task.ActualMaterialCost = Money(task.ActualMaterialCost);
        task.ActualCostResourceCost = Money(task.ActualCostResourceCost);
        task.ActualFixedCost = Money(actualCost - asgTotal);
        return task;
    }

    /// <summary>Reads a numeric MPXJ property; null or unreadable values count as 0.</summary>
    private double Number(Func<double?> getter, string context) => Safe(getter, context) ?? 0;

    public static void WriteEvmActuals(EvmActualsDump dump, string path)
    {
        var options = new JsonSerializerOptions(JsonReportWriter.Options) { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
        using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        using var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true, Encoder = options.Encoder });
        JsonSerializer.Serialize(writer, dump, options);
    }

    public static void PrintEvmActuals(EvmActualsDump d, string jsonPath)
    {
        string N(double v) => v.ToString("N2", EvmInv);
        var leaf = d.Controls.LeafTasks;
        var sum = d.Controls.ProjectSummary;

        Console.WriteLine();
        Console.WriteLine("=== EVM ACTUALS ===");
        var origin = d.CutoffSource switch
        {
            "cli" => "parámetro --cutoff",
            "statusDate" => "fecha de estado del MPP",
            _ => $"valor por defecto ({DefaultActualsCutoff})"
        };
        Console.WriteLine($"  Fecha de corte: {d.CutoffDate} (origen: {origin}); StatusDate del MPP: {d.StatusDate ?? "-"}");
        Console.WriteLine($"  Tareas hoja exportadas: {d.Tasks.Count}");
        Console.WriteLine();
        Console.WriteLine("  Totales        Hojas        Resumen (fila 0)   Diferencia");
        PrintRow("ActualCost", leaf.ActualCost, sum?.ActualCost);
        PrintRow("ACWP", leaf.Acwp, sum?.Acwp);
        PrintRow("BCWP", leaf.Bcwp, sum?.Bcwp);
        PrintRow("BCWS", leaf.Bcws, sum?.Bcws);

        var labor = d.Tasks.Sum(t => t.ActualLaborCost);
        var material = d.Tasks.Sum(t => t.ActualMaterialCost);
        var costRes = d.Tasks.Sum(t => t.ActualCostResourceCost);
        var fixedCost = d.Tasks.Sum(t => t.ActualFixedCost);
        Console.WriteLine();
        Console.WriteLine("  Reparto del ActualCost de las tareas hoja:");
        Console.WriteLine($"    Mano de obra      = {N(labor)}");
        Console.WriteLine($"    Material          = {N(material)}");
        Console.WriteLine($"    Recurso de coste  = {N(costRes)}");
        Console.WriteLine($"    Coste fijo        = {N(fixedCost)}");

        var w = d.WorkCheck;
        Console.WriteLine();
        Console.WriteLine($"  workCheck: {w.TasksWithGap} tareas con |gap| > {WorkGapToleranceHours.ToString("0.0", EvmInv)} h; suma |gap| = {N(w.SumAbsWorkGap)} h; "
                          + $"{w.InconsistentTasks} tareas con trabajo real incoherente con el % completado");
        Console.WriteLine($"  Trabajo hojas: work = {N(leaf.Work)} h, actualWork = {N(leaf.ActualWork)} h"
                          + (sum == null ? "" : $" (resumen: {N(sum.Work)} h / {N(sum.ActualWork)} h)"));
        var top = d.Tasks.OrderByDescending(t => Math.Abs(t.WorkGap)).Take(15).ToList();
        if (top.Count > 0)
        {
            Console.WriteLine("  15 tareas con mayor |gap|:");
            Console.WriteLine($"    {"UID",6} {"Nombre",-40} {"%comp",6} {"work",10} {"actual",10} {"expected",10} {"gap",10}");
            foreach (var t in top)
            {
                var name = t.Name ?? "";
                if (name.Length > 40) name = name[..40];
                Console.WriteLine($"    {t.UniqueId,6} {name,-40} {t.PercentComplete.ToString("0.##", EvmInv),6} {N(t.Work),10} {N(t.ActualWork),10} "
                                  + $"{N(t.ExpectedActualWork),10} {N(t.WorkGap),10}");
            }
        }

        Console.WriteLine();
        Console.WriteLine($"  Avisos: {d.Warnings.Count} (ver JSON)");
        Console.WriteLine($"  Fichero: {jsonPath}");

        void PrintRow(string label, double leafValue, double? summaryValue)
        {
            var summaryText = summaryValue.HasValue ? N(summaryValue.Value) : "-";
            var diffText = summaryValue.HasValue ? N(summaryValue.Value - leafValue) : "-";
            Console.WriteLine($"  {label,-12} {N(leafValue),14} {summaryText,18} {diffText,12}");
        }
    }
}
