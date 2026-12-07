namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Valores de calendarImport.projectCalendarSource.</summary>
public static class ProjectCalendarSource
{
    public const string ProjectCalendar = "ProjectCalendar";
    public const string DominantResourceBase = "DominantResourceBase";
}

/// <summary>Horas de trabajo (Work) de las hojas por calendario efectivo. DominantUniqueId es null si no hay horas.</summary>
public sealed record EffectiveCalendarAnalysis(
    int ProjectCalendarUniqueId, IReadOnlyDictionary<int, decimal> HoursByCalendar, decimal TotalHours, int? DominantUniqueId, decimal DominantPercent);

/// <summary>
/// Calendario efectivo de cada tarea hoja = calendario de tarea si tiene; si no, si tiene asignaciones Work y no ignora el calendario de recursos, el calendario base
/// de sus recursos (ponderado por el trabajo de cada asignación); si no, el calendario del proyecto. Se pondera por las horas de trabajo de las tareas.
/// Lo usan el comando profile y la importación (projectCalendarSource = DominantResourceBase): una sola implementación.
/// </summary>
public static class EffectiveCalendarAnalyzer
{
    /// <summary>Recursos que no son Work (Material, coste...).</summary>
    public static HashSet<int> NonWorkResourceUniqueIds(MppProject project)
        => project.Resources.Where(r => !r.IsNull && r.Type != ResourceImportPlanner.WorkType && r.Type.Length > 0).Select(r => r.UniqueId).ToHashSet();

    public static EffectiveCalendarAnalysis Analyze(MppProject project)
    {
        var projectCalendarUid = MppCalendarResolver.Resolve(project).UniqueId;
        var leaves = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask && !t.IsSummary).ToList();
        var baseCalendarByResource = project.Resources.Where(r => r.BaseCalendarUniqueId is not null).GroupBy(r => r.UniqueId).ToDictionary(g => g.Key, g => g.First().BaseCalendarUniqueId!.Value);
        var nonWork = NonWorkResourceUniqueIds(project);
        var assignmentsByTask = project.ResourceAssignments
            .Where(a => !a.TaskMissing && !a.ResourceMissing && a.TaskUniqueId is not null && a.ResourceUniqueId is { } r && !nonWork.Contains(r))
            .GroupBy(a => a.TaskUniqueId!.Value).ToDictionary(g => g.Key, g => g.ToList());

        var hours = new Dictionary<int, decimal>();
        void Add(int uid, decimal value) { if (value > 0) hours[uid] = hours.GetValueOrDefault(uid) + value; }
        foreach (var t in leaves)
        {
            assignmentsByTask.TryGetValue(t.UniqueId, out var asg);
            var taskHours = t.WorkHours ?? asg?.Sum(a => a.WorkHours ?? 0m) ?? 0m;
            if (taskHours <= 0) continue;
            if (t.CalendarUniqueId is { } taskCalendar) { Add(taskCalendar, taskHours); continue; }
            if (asg is { Count: > 0 } && !t.IgnoreResourceCalendar)
            {
                var weights = asg.Select(a => (Calendar: baseCalendarByResource.TryGetValue(a.ResourceUniqueId!.Value, out var rc) ? rc : projectCalendarUid, Work: a.WorkHours ?? 0m)).ToList();
                var totalWeight = weights.Sum(w => w.Work);
                foreach (var w in weights) Add(w.Calendar, totalWeight > 0 ? taskHours * w.Work / totalWeight : taskHours / weights.Count);
                continue;
            }
            Add(projectCalendarUid, taskHours);
        }

        var total = hours.Values.Sum();
        if (total <= 0) return new EffectiveCalendarAnalysis(projectCalendarUid, hours, 0m, null, 0m);
        var top = hours.OrderByDescending(h => h.Value).First();
        return new EffectiveCalendarAnalysis(projectCalendarUid, hours, total, top.Key, Math.Round(top.Value / total * 100m, 1));
    }
}

/// <summary>Resultado de elegir el calendario del proyecto: el del MPP, el elegido (con herencia), sus excepciones, el motivo y el % de horas del dominante.</summary>
public sealed record ChosenProjectCalendar(MppCalendar ProjectCalendar, MppCalendar Chosen, List<MppException> Exceptions, string Reason, decimal? HoursPercent);

/// <summary>
/// Elige el calendario del proyecto según calendarImport.projectCalendarSource. Lo usan la etapa [2/8] de import y create-calendar-template: una sola implementación.
/// WorkWeeks y excepciones se toman del calendario elegido, con lo que hereda de sus calendarios base.
/// </summary>
public static class ProjectCalendarSelector
{
    public static ChosenProjectCalendar Choose(MppProject project, CalendarImportSettings settings, List<string> warnings)
    {
        var mppProjectCalendar = MppCalendarResolver.Resolve(project);
        var mppCalendar = mppProjectCalendar;
        var calendarExceptions = project.Exceptions.Where(e => e.CalendarUniqueId == mppProjectCalendar.UniqueId).ToList();
        string calendarReason;
        decimal? calendarHoursPercent = null;
        if (string.Equals(settings.ProjectCalendarSource, ProjectCalendarSource.DominantResourceBase, StringComparison.OrdinalIgnoreCase))
        {
            // Mismo cálculo que el comando profile (EffectiveCalendarAnalyzer).
            var analysis = EffectiveCalendarAnalyzer.Analyze(project);
            calendarHoursPercent = analysis.DominantPercent;
            if (analysis.DominantUniqueId is not { } dominantUid)
                calendarReason = "no hours of work to weight; the MPP project calendar is kept";
            else if (project.Calendars.All(c => c.UniqueId != dominantUid))
            {
                warnings.Add($"El calendario dominante (UniqueId {dominantUid}) no aparece en Calendars[]; se usa el calendario del proyecto del MPP.");
                calendarReason = $"dominant calendar {dominantUid} not found in Calendars[]; the MPP project calendar is kept";
            }
            else
            {
                (mppCalendar, calendarExceptions) = MppCalendarResolver.ResolveWithInheritance(project, dominantUid);
                calendarReason = dominantUid == mppProjectCalendar.UniqueId
                    ? "dominant by work hours (it is the MPP project calendar)"
                    : "dominant by work hours (ProjectCalendarSource = DominantResourceBase)";
                if (analysis.DominantPercent < 80m)
                    warnings.Add($"El calendario dominante '{mppCalendar.Name}' solo cubre el {analysis.DominantPercent.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture)}% de las horas de trabajo (< 80%); " +
                                 "se usa igualmente como calendario del proyecto.");
            }
        }
        else
        {
            (mppCalendar, calendarExceptions) = MppCalendarResolver.ResolveWithInheritance(project, mppProjectCalendar.UniqueId);
            calendarReason = "ProjectCalendarSource = ProjectCalendar";
        }
        return new ChosenProjectCalendar(mppProjectCalendar, mppCalendar, calendarExceptions, calendarReason, calendarHoursPercent);
    }
}
