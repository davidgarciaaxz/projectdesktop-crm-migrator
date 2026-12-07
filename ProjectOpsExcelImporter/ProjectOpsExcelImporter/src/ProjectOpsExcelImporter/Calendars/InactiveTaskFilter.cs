using System.Globalization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Una tarea inactiva del MPP que no se importa, con los vínculos y las asignaciones que se omiten con ella.</summary>
public sealed record InactiveTaskOmission(MppTask Task, IReadOnlyList<MppDependency> Links, IReadOnlyList<MppResourceAssignment> Assignments);

/// <summary>
/// Las tareas inactivas del MPP (IsActive = false) no se importan, ni sus vínculos ni sus asignaciones. Un vínculo que llega a una tarea inactiva
/// o sale de ella se omite sin puentearlo (MS Project tampoco lo tiene en cuenta al planificar). No toca hitos ni tareas de duración 0.
/// </summary>
public static class InactiveTaskFilter
{
    public static (MppProject Project, List<InactiveTaskOmission> Omitted) Apply(MppProject project)
    {
        var inactive = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask && !t.IsActive).ToList();
        if (inactive.Count == 0) return (project, []);
        var ids = inactive.Select(t => t.UniqueId).ToHashSet();
        var omitted = inactive.Select(t => new InactiveTaskOmission(t,
            project.Dependencies.Where(d => d.PredecessorUniqueId == t.UniqueId || d.SuccessorUniqueId == t.UniqueId).ToList(),
            project.ResourceAssignments.Where(a => a.TaskUniqueId == t.UniqueId).ToList())).ToList();
        var filtered = project with
        {
            Tasks = project.Tasks.Where(t => !ids.Contains(t.UniqueId)).ToList(),
            Dependencies = project.Dependencies.Where(d => !ids.Contains(d.PredecessorUniqueId) && !ids.Contains(d.SuccessorUniqueId)).ToList(),
            ResourceAssignments = project.ResourceAssignments.Where(a => a.TaskUniqueId is not { } taskId || !ids.Contains(taskId)).ToList()
        };
        return (filtered, omitted);
    }

    /// <summary>Informe "Inactive task (not imported)": tarea, vínculos omitidos y asignaciones omitidas.</summary>
    public static void Print(IReadOnlyList<InactiveTaskOmission> omitted, TextWriter o)
    {
        if (omitted.Count == 0) return;
        var inv = CultureInfo.InvariantCulture;
        var links = omitted.SelectMany(x => x.Links).DistinctBy(d => d.RelationUniqueId).Count();
        var assignments = omitted.Sum(x => x.Assignments.Count);
        o.WriteLine($"      Inactive task (not imported): {omitted.Count} tasks; {links} links omitted (not bridged); {assignments} assignments omitted");
        foreach (var x in omitted)
        {
            var hours = x.Assignments.Sum(a => a.WorkHours ?? 0m).ToString("0.##", inv);
            var counts = $"{x.Links.Count} links omitted, {x.Assignments.Count} assignments omitted ({hours} h)";
            o.WriteLine($"          task {x.Task.UniqueId} '{x.Task.Name}': {counts}");
            foreach (var d in x.Links)
            {
                var lag = d.LagValue.ToString("0.##", inv);
                o.WriteLine($"             link {d.PredecessorUniqueId} -> {d.SuccessorUniqueId} [{d.RelationType} lag {lag} {d.LagUnits}]");
            }
        }
    }
}
