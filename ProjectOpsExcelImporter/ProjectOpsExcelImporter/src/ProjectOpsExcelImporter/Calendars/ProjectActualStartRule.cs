using System.Globalization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Primer real de una tarea: fecha (hora local del MPP), de dónde sale y, si es un tramo, el tipo de recurso de su asignación.</summary>
internal sealed record TaskFirstActual(int TaskUid, string TaskName, DateTime At, bool FromTimephased, string? ResourceType, DateOnly? TaskActualStart);

/// <summary>Resultado de la regla del inicio real del proyecto (msdyn_actualstart). Start es null si ninguna tarea candidata tiene real.</summary>
internal sealed record ActualStartRuleResult(TaskFirstActual? First, DateTime? FirstWorkActual, IReadOnlyList<TaskFirstActual> Actuals)
{
    public DateTime? Start => First?.At;
}

/// <summary>
/// Inicio real del proyecto = mínimo de los primeros reales de las tareas hoja activas (tramos ActualRegularWork con cantidad > 0;
/// respaldo: ActualStart de la tarea si tiene avance). No usa el 'Comienzo real' tecleado de la tarea resumen ni de tareas con tramos.
/// </summary>
internal static class ProjectActualStartRule
{
    /// <summary>Diferencia en días a partir de la cual se avisa (inicio real frente a la Fecha de comienzo, ActualStart de tarea frente a su primer tramo).</summary>
    public const int WarningThresholdDays = 30;
    private const string ActualWorkKey = "ActualRegularWork";
    private const int MaxListed = 5;

    public static ActualStartRuleResult Evaluate(MppProject project)
    {
        var assignmentsByTask = project.ResourceAssignments.Where(a => a.TaskUniqueId is not null).ToLookup(a => a.TaskUniqueId!.Value);
        var actuals = new List<TaskFirstActual>();
        DateTime? firstWork = null;
        foreach (var task in project.Tasks.Where(t => !t.IsNull && !t.IsSummary && !t.IsProjectSummaryTask && t.IsActive))
        {
            var segments = assignmentsByTask[task.UniqueId]
                .SelectMany(a => ActualSegments(a).Select(s => (s.Start, a.ResourceType)))
                .ToList();
            if (segments.Count > 0)
            {
                var first = segments.MinBy(s => s.Start);
                actuals.Add(new TaskFirstActual(task.UniqueId, task.Name, first.Start, true, first.ResourceType, task.ActualStart));
                foreach (var s in segments.Where(s => string.Equals(s.ResourceType, "Work", StringComparison.OrdinalIgnoreCase)))
                    if (firstWork is null || s.Start < firstWork) firstWork = s.Start;
            }
            else if (task.ActualStart is { } actualStart && (task.ActualWorkHours > 0m || task.ActualCost > 0m || task.PercentComplete > 0m))
                actuals.Add(new TaskFirstActual(task.UniqueId, task.Name, actualStart.ToDateTime(TimeOnly.MinValue), false, null, task.ActualStart));
        }
        return new ActualStartRuleResult(actuals.MinBy(a => a.At), firstWork, actuals);
    }

    /// <summary>Tramos ActualRegularWork con cantidad (minutos, cultura invariante) mayor que cero.</summary>
    private static IEnumerable<MppTimephasedSegment> ActualSegments(MppResourceAssignment a)
        => a.Timephased.Where(kv => kv.Key.Equals(ActualWorkKey, StringComparison.OrdinalIgnoreCase)).SelectMany(kv => kv.Value).Where(s => s.Minutes > 0m);

    /// <summary>Aviso de proyecto si el inicio real es más de 30 días anterior a la Fecha de comienzo; null si no procede.</summary>
    public static string? ProjectWarning(ActualStartRuleResult result, DateTime? projectStartDate)
    {
        if (result.Start is not { } start || projectStartDate is not { } plannedStart) return null;
        var days = (int)(plannedStart - start).TotalDays;
        if (days <= WarningThresholdDays) return null;
        var before = result.Actuals.Where(a => a.At < plannedStart).OrderBy(a => a.At).ToList();
        var listed = string.Join("; ", before.Take(MaxListed).Select(a =>
            $"UID {a.TaskUid} '{a.TaskName}' {Format(a.At)} ({a.ResourceType ?? "task ActualStart"})"));
        var firstWork = result.FirstWorkActual is { } w ? Format(w) : "none";
        return $"msdyn_actualstart {Format(start)} is {days} days before the project start date {Format(plannedStart)}; first work actual {firstWork}; "
            + $"{before.Count} task(s) with actuals before the start date: {listed}{(before.Count > MaxListed ? "; ..." : string.Empty)}";
    }

    /// <summary>Aviso de tarea si el ActualStart de alguna tarea es más de 30 días anterior a su primer tramo real; null si no procede.</summary>
    public static string? TaskWarning(ActualStartRuleResult result)
    {
        var suspicious = result.Actuals
            .Where(a => a.FromTimephased && a.TaskActualStart is { } s && (a.At - s.ToDateTime(TimeOnly.MinValue)).TotalDays > WarningThresholdDays)
            .OrderBy(a => a.TaskActualStart).ToList();
        if (suspicious.Count == 0) return null;
        var listed = string.Join("; ", suspicious.Take(MaxListed).Select(a =>
            $"UID {a.TaskUid} '{a.TaskName}' ActualStart {a.TaskActualStart!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}, first timephased {Format(a.At)}"));
        return $"{suspicious.Count} task(s) have an ActualStart more than {WarningThresholdDays} days before their first timephased actual: "
            + $"{listed}{(suspicious.Count > MaxListed ? "; ..." : string.Empty)}";
    }

    public static string Format(DateTime d) => d.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
}
