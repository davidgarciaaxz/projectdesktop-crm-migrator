using System.Globalization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Un incumplimiento de un límite de Project Operations detectado offline.</summary>
public sealed record PlatformLimitViolation(string Rule, int? UniqueId, string? Name, string Value, string Limit);

/// <summary>Una tarea con más de 20 vínculos: cuántas predecesoras y cuántas sucesoras tiene.</summary>
public sealed record TaskLinkCount(int UniqueId, string? Name, int Predecessors, int Successors)
{
    public int Total => Predecessors + Successors;
}

/// <summary>Política para tareas hoja que superan el límite de duración: Stop (por defecto) o Split.</summary>
public static class LongLeafTaskPolicy
{
    public const string Stop = "Stop";
    public const string Split = "Split";
}

/// <summary>Límites oficiales de Project Operations (Learn, "Project and task limitations"; días de 8 h) comprobados con los datos del JSON.</summary>
public static class PlatformLimits
{
    public const decimal MaxLeafTaskDays = 1250m;
    public const decimal MaxSummaryTaskDays = 5475m;
    public const decimal MaxProjectDays = 5475m;
    public const int MaxTasks = 3000;
    public const int MaxOutlineLevels = 10;
    public const int MaxLinksPerTask = 20;
    public const int MaxSuccessorLinksPerProject = 2000;
    public const int MaxResourcesPerTask = 50;
    /// <summary>Project schedule APIs (Learn, "Use Project schedule APIs"): operaciones por OperationSet, tramos por actualización de contorno y OperationSets abiertos por usuario.</summary>
    public const int MaxOperationsPerOperationSet = 200;
    public const int MaxContoursPerUpdate = 100;
    public const int MaxOpenOperationSetsPerUser = 10;
    public static readonly DateTime MinDate = new(2000, 1, 1);
    public static readonly DateTime MaxDate = new(2149, 12, 31, 23, 59, 59);

    /// <summary>Comprueba todos los límites sobre las tareas que se importarían (respetando TaskMaxCount/TaskUniqueIds) y sus dependencias y asignaciones.</summary>
    public static List<PlatformLimitViolation> Validate(MppProject project, CalendarImportSettings settings)
    {
        var violations = new List<PlatformLimitViolation>();
        var selection = new TaskSelection(settings.TaskMaxCount, settings.TaskUniqueIds);
        var plan = TaskImportPlanner.Build(project, settings.DurationRules, selection);
        var inv = CultureInfo.InvariantCulture;
        string D(decimal v) => v.ToString("0.##", inv) + " days";
        var selected = plan.Tasks.Select(t => t.Source.UniqueId).ToHashSet();
        var names = plan.Tasks.ToDictionary(t => t.Source.UniqueId, t => t.Source.Name);

        if (settings.ImportTasks)
        {
            if (plan.Tasks.Count > MaxTasks)
                violations.Add(new("TaskCount", null, null, $"{plan.Tasks.Count} tasks", $"{MaxTasks} tasks"));

            foreach (var t in plan.Tasks)
            {
                var s = t.Source;
                var days = t.DurationDays ?? SafeDays(s, settings.DurationRules);
                if (!s.IsSummary && days > MaxLeafTaskDays)
                    violations.Add(new("LeafTaskDuration", s.UniqueId, s.Name, D(days.Value), D(MaxLeafTaskDays)));
                if (s.IsSummary && days > MaxSummaryTaskDays)
                    violations.Add(new("SummaryTaskDuration", s.UniqueId, s.Name, D(days.Value), D(MaxSummaryTaskDays)));
                if (s.OutlineLevel > MaxOutlineLevels)
                    violations.Add(new("OutlineLevels", s.UniqueId, s.Name, $"level {s.OutlineLevel}", $"{MaxOutlineLevels} levels"));
                foreach (var (label, date) in new[] { ("Start", s.Start), ("Finish", s.Finish) })
                {
                    if (date is { } d && (d < MinDate || d > MaxDate))
                        violations.Add(new("DateRange", s.UniqueId, s.Name, $"{label} {d:yyyy-MM-dd}", $"{MinDate:yyyy-MM-dd}..{MaxDate:yyyy-MM-dd}"));
                }
            }

            var projectSummary = project.Tasks.FirstOrDefault(t => t.IsProjectSummaryTask);
            if (projectSummary is not null && SafeDays(projectSummary, settings.DurationRules) is { } projectDays && projectDays > MaxProjectDays)
                violations.Add(new("ProjectDuration", projectSummary.UniqueId, projectSummary.Name, D(projectDays), D(MaxProjectDays)));
        }

        if (settings.ImportDependencies)
        {
            var links = project.Dependencies.Where(d => selected.Contains(d.PredecessorUniqueId) && selected.Contains(d.SuccessorUniqueId)).ToList();
            if (links.Count > MaxSuccessorLinksPerProject)
                violations.Add(new("SuccessorLinksPerProject", null, null, $"{links.Count} links", $"{MaxSuccessorLinksPerProject} links"));
            var perTask = links.SelectMany(l => new[] { l.PredecessorUniqueId, l.SuccessorUniqueId }).GroupBy(uid => uid).Where(g => g.Count() > MaxLinksPerTask);
            foreach (var g in perTask)
                violations.Add(new("LinksPerTask", g.Key, names.GetValueOrDefault(g.Key), $"{g.Count()} links (predecessors + successors)", $"{MaxLinksPerTask} links"));
        }

        if (settings.ImportResources)
        {
            var perTask = project.ResourceAssignments
                .Where(a => a.TaskUniqueId is { } uid && selected.Contains(uid) && a.ResourceUniqueId is not null)
                .GroupBy(a => a.TaskUniqueId!.Value)
                .Select(g => (Uid: g.Key, Count: g.Select(a => a.ResourceUniqueId).Distinct().Count()))
                .Where(x => x.Count > MaxResourcesPerTask);
            foreach (var (uid, count) in perTask)
                violations.Add(new("ResourcesPerTask", uid, names.GetValueOrDefault(uid), $"{count} resources", $"{MaxResourcesPerTask} resources"));
        }

        if (project.StartDate is { } ps && (ps < MinDate || ps > MaxDate))
            violations.Add(new("DateRange", null, project.Title, $"Project start {ps:yyyy-MM-dd}", $"{MinDate:yyyy-MM-dd}..{MaxDate:yyyy-MM-dd}"));
        if (project.FinishDate is { } pf && (pf < MinDate || pf > MaxDate))
            violations.Add(new("DateRange", null, project.Title, $"Project finish {pf:yyyy-MM-dd}", $"{MinDate:yyyy-MM-dd}..{MaxDate:yyyy-MM-dd}"));
        return violations;
    }

    /// <summary>Tareas con más de <see cref="MaxLinksPerTask"/> vínculos (predecesoras + sucesoras) en un conjunto de vínculos (predecesora, sucesora), ordenadas por UniqueId.</summary>
    public static IReadOnlyList<TaskLinkCount> TasksOverLinkLimit(IEnumerable<(int Predecessor, int Successor)> links, Func<int, string?> nameOf)
    {
        var predecessors = new Dictionary<int, int>();
        var successors = new Dictionary<int, int>();
        foreach (var (pred, succ) in links)
        {
            successors[pred] = successors.GetValueOrDefault(pred) + 1;
            predecessors[succ] = predecessors.GetValueOrDefault(succ) + 1;
        }
        return predecessors.Keys.Union(successors.Keys).OrderBy(uid => uid)
            .Select(uid => new TaskLinkCount(uid, nameOf(uid), predecessors.GetValueOrDefault(uid), successors.GetValueOrDefault(uid)))
            .Where(t => t.Total > MaxLinksPerTask).ToList();
    }

    public static string Format(PlatformLimitViolation v)
        => $"[{v.Rule}] {(v.UniqueId is { } uid ? $"UniqueId {uid} " : string.Empty)}{(v.Name is null ? string.Empty : $"\"{v.Name}\" ")}: {v.Value} > limit {v.Limit}";

    private static decimal? SafeDays(MppTask task, TaskDurationRules rules)
    {
        try { return TaskImportPlanner.ToDays(task, rules); }
        catch (CalendarImportException) { return null; }
    }
}

/// <summary>Una tarea hoja que supera el límite de duración y se crea como resumen con N partes.</summary>
public sealed record LongLeafSplit(int UniqueId, string Name, decimal TotalDays, int Parts);

/// <summary>
/// longLeafTaskPolicy = Split: la tarea hoja de más de 1250 días pasa a ser un RESUMEN con su nombre y UniqueId originales y N partes
/// "nombre (parte k/N)" de duración ≤ 1250 días encadenadas con vínculos FS. Las predecesoras apuntan a la primera parte, las sucesoras salen de la
/// última y cada asignación se copia a cada parte con su trabajo repartido en proporción a la duración. Todo se hace sobre el modelo del JSON,
/// antes de crear nada, y los ids son deterministas: UniqueId de la parte = 1.000.000.000 + UniqueId*100 + k; su Guid se deriva del Guid de la tarea.
/// </summary>
public static class LongLeafTaskSplitter
{
    private const int SyntheticBase = 1_000_000_000;

    public static int PartUniqueId(int uniqueId, int part) => SyntheticBase + uniqueId * 100 + part;

    public static (MppProject Project, List<LongLeafSplit> Splits) Apply(MppProject project, TaskDurationRules rules)
    {
        var toSplit = new Dictionary<int, (decimal Days, int Parts)>();
        foreach (var t in project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask && !t.IsSummary))
        {
            var days = TaskImportPlanner.ToDays(t, rules);
            if (days is not > PlatformLimits.MaxLeafTaskDays) continue;
            if (t.UniqueId >= 5_000_000 || t.Guid is null)
                throw new CalendarImportException(ImportExitCodes.PlatformLimits, ImportStages.SchemaValidation, $"La tarea {t.UniqueId} no se puede partir (necesita Guid y UniqueId < 5.000.000).");
            toSplit[t.UniqueId] = (days.Value, (int)Math.Ceiling(days.Value / PlatformLimits.MaxLeafTaskDays));
        }
        if (toSplit.Count == 0) return (project, []);

        var tasks = new List<MppTask>();
        var offset = 0;                                                    // desplaza el Id (orden visible) de las tareas siguientes para dejar hueco a las partes
        var splits = new List<LongLeafSplit>();
        foreach (var t in project.Tasks.OrderBy(t => t.Id))
        {
            if (!toSplit.TryGetValue(t.UniqueId, out var info))
            {
                tasks.Add(t with { Id = t.Id + offset });
                continue;
            }

            var (total, n) = info;
            var durations = PartDurations(total, n);
            tasks.Add(t with { Id = t.Id + offset, IsSummary = true, DurationLimitSplit = $"summary of {n} parts" });
            for (var k = 1; k <= n; k++)
            {
                var elapsedBefore = durations.Take(k - 1).Sum() / total;
                DateTime? start = t.Start;
                if (k > 1 && t.Start is { } s0 && t.Finish is { } f0)
                    start = s0.Date.AddDays(Math.Round((f0.Date - s0.Date).TotalDays * (double)elapsedBefore)) + s0.TimeOfDay;
                tasks.Add(t with
                {
                    UniqueId = PartUniqueId(t.UniqueId, k),
                    Id = t.Id + offset + k,
                    Guid = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{t.Guid:D}:part:{k}"),
                    Name = $"{t.Name} (parte {k}/{n})",
                    OutlineLevel = t.OutlineLevel + 1,
                    ParentUniqueId = t.UniqueId,
                    IsSummary = false,
                    IsMilestone = false,
                    Start = start,
                    Finish = k == n ? t.Finish : null,
                    DurationValue = durations[k - 1],
                    DurationUnits = "Days",
                    PercentComplete = null,
                    Notes = null,
                    IsSplit = false,
                    SplitReason = null,
                    Splits = [],
                    DurationLimitSplit = $"part {k}/{n}"
                });
            }
            offset += n;
            splits.Add(new LongLeafSplit(t.UniqueId, t.Name, total, n));
        }

        var dependencies = new List<MppDependency>();
        foreach (var d in project.Dependencies)
        {
            var pred = toSplit.TryGetValue(d.PredecessorUniqueId, out var p) ? PartUniqueId(d.PredecessorUniqueId, p.Parts) : d.PredecessorUniqueId;   // las sucesoras salen de la última parte
            var succ = toSplit.ContainsKey(d.SuccessorUniqueId) ? PartUniqueId(d.SuccessorUniqueId, 1) : d.SuccessorUniqueId;                          // las predecesoras van a la primera
            dependencies.Add(d with { PredecessorUniqueId = pred, SuccessorUniqueId = succ });
        }
        foreach (var (uid, info) in toSplit)
        {
            for (var k = 1; k < info.Parts; k++)
            {
                dependencies.Add(new MppDependency
                {
                    RelationUniqueId = PartUniqueId(uid, k),
                    PredecessorUniqueId = PartUniqueId(uid, k),
                    SuccessorUniqueId = PartUniqueId(uid, k + 1),
                    RelationType = "FinishStart",
                    LagValue = 0m,
                    LagUnits = "Days"
                });
            }
        }

        var assignments = new List<MppResourceAssignment>();
        foreach (var a in project.ResourceAssignments)
        {
            if (a.TaskUniqueId is not { } taskUid || !toSplit.TryGetValue(taskUid, out var info))
            {
                assignments.Add(a);
                continue;
            }

            var durations = PartDurations(info.Days, info.Parts);
            // Horas con 2 decimales (límite de msdyn_effort): se reparte el total redondeado y la última parte absorbe la diferencia, así la suma es exacta.
            var left = new decimal?[] { a.WorkHours, a.ActualWorkHours, a.RemainingWorkHours }.Select(h => h is { } v ? Math.Round(v, 2, MidpointRounding.AwayFromZero) : (decimal?)null).ToArray();
            var totals = (decimal?[])left.Clone();
            for (var k = 1; k <= info.Parts; k++)
            {
                var shares = new decimal?[3];
                for (var i = 0; i < 3; i++)
                {
                    if (totals[i] is null) continue;
                    shares[i] = k == info.Parts ? left[i] : Math.Round(totals[i]!.Value * durations[k - 1] / info.Days, 2, MidpointRounding.AwayFromZero);
                    left[i] -= shares[i];
                }

                assignments.Add(a with
                {
                    UniqueId = SyntheticBase + (a.UniqueId % 10_000_000) * 100 + k,
                    OriginalUniqueId = a.UniqueId,
                    Guid = a.Guid is { } ag ? DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{ag:D}:part:{k}") : null,
                    TaskUniqueId = PartUniqueId(taskUid, k),
                    TaskName = $"{a.TaskName} (parte {k}/{info.Parts})",
                    WorkHours = shares[0],
                    ActualWorkHours = shares[1],
                    RemainingWorkHours = shares[2]
                });
            }
        }

        return (project with { Tasks = tasks, Dependencies = dependencies, ResourceAssignments = assignments }, splits);
    }

    /// <summary>Reparte la duración en N partes iguales (2 decimales); la última absorbe el redondeo.</summary>
    public static List<decimal> PartDurations(decimal total, int parts)
    {
        var each = Math.Round(total / parts, 2, MidpointRounding.AwayFromZero);
        var list = Enumerable.Repeat(each, parts - 1).ToList();
        list.Add(total - list.Sum());
        return list;
    }
}
