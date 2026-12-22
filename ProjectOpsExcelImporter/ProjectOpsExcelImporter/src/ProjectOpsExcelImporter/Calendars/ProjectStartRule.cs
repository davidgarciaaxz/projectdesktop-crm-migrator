using System.Globalization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Inicio del proyecto (msdyn_scheduledstart): el día, la tarea de la que sale (null si es el respaldo) y la Fecha de comienzo del MPP.</summary>
public sealed record ProjectStartResult(DateOnly? Date, MppTask? FirstTask, DateOnly? MppStartDate)
{
    public bool DiffersFromMppStartDate => Date != MppStartDate;
}

/// <summary>
/// Inicio del proyecto = comienzo de la primera tarea activa (PMO OESIA, 22/12/2026); respaldo: Fecha de comienzo del MPP.
/// Cuentan las tareas IsActive, no nulas y que no son la tarea resumen del proyecto (las resúmenes normales no cambian el mínimo).
/// El día se toma en la hora local del MPP, sin convertir a UTC: un comienzo a las 00:30 de Madrid no pasa al día anterior.
/// </summary>
public static class ProjectStartRule
{
    public static ProjectStartResult Evaluate(MppProject project)
    {
        var mppStartDate = project.StartDate is { } s ? DateOnly.FromDateTime(s) : (DateOnly?)null;
        var first = project.Tasks.Where(t => t.IsActive && !t.IsNull && !t.IsProjectSummaryTask && t.Start.HasValue).MinBy(t => t.Start!.Value);
        return first is null
            ? new ProjectStartResult(mppStartDate, null, mppStartDate)
            : new ProjectStartResult(DateOnly.FromDateTime(first.Start!.Value), first, mppStartDate);
    }

    /// <summary>Línea informativa del log de importación; null si el inicio coincide con la Fecha de comienzo del MPP.</summary>
    public static string? LogLine(ProjectStartResult result)
    {
        if (!result.DiffersFromMppStartDate || result.Date is not { } date || result.FirstTask is not { } task) return null;
        var mpp = result.MppStartDate is { } m ? Format(m) : "-";
        return $"Inicio del proyecto = comienzo de la primera tarea ({Format(date)}, «{task.Name}»); la Fecha de comienzo del MPP era {mpp}";
    }

    private static string Format(DateOnly d) => d.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
}
