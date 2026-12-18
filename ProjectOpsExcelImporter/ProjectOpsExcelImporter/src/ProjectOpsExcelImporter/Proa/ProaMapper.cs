using System.Globalization;
using ProjectOpsExcelImporter.Calendars;

namespace ProjectOpsExcelImporter.Proa;

/// <summary>Result of mapping a PROA payload: the MppProject for the existing importers plus counts and warnings.</summary>
public sealed record ProaMapResult(
    MppProject Project, Guid ProjectGuid, IReadOnlyList<string> Warnings, int Tasks, int Summaries, int Milestones,
    int DependenciesIn, int DependenciesDropped, int DependenciesSent, int BridgeTasks, IReadOnlyList<PlatformLimitViolation> LimitViolations);

/// <summary>Pure mapping (no Dataverse): ProaPayload -> MppProject usable by ProjectTaskImporter / ProjectDependencyImporter.</summary>
public static class ProaMapper
{
    /// <summary>Default duration of a leaf task, in the unit used by MppTask.DurationUnits (<see cref="DurationUnit"/>).</summary>
    public const decimal ProaDefaultLeafDurationDays = 1m;
    public const string DurationUnit = "Days";
    private const string DateFormat = "yyyy-MM-dd";
    /// <summary><see cref="PlatformLimitViolation.Rule"/> of a dependency cycle in the final link set.</summary>
    public const string CycleRule = "DependencyCycle";

    public static Guid ProjectGuid(string fileHash) => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"proa:{fileHash.Trim()}");

    public static Guid TaskGuid(string fileHash, int uid) => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"proa:{fileHash.Trim()}:task:{uid}");

    public static bool TryParseStartDate(string? text, out DateTime date)
        => DateTime.TryParseExact(text, DateFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    /// <summary>Errors that make the mapping impossible (needed even for a dry-run).</summary>
    public static IReadOnlyList<string> ValidateStructure(ProaPayload payload)
    {
        var errors = new List<string>();
        if (payload.Project is not { } project) return ["Falta el objeto 'project'."];
        if (string.IsNullOrWhiteSpace(project.Name)) errors.Add("project.name está vacío.");
        if (string.IsNullOrWhiteSpace(project.FileHash)) errors.Add("project.fileHash está vacío (hace falta para los GUID deterministas).");
        var tasks = payload.Tasks ?? [];
        if (tasks.Count == 0) errors.Add("'tasks' está vacío.");
        var seen = new HashSet<int>();
        foreach (var t in tasks)
        {
            if (t.Uid <= 0) errors.Add($"Tarea con uid {t.Uid}: el uid debe ser mayor que 0.");
            else if (!seen.Add(t.Uid)) errors.Add($"uid {t.Uid} duplicado.");
            else if (t.ParentUid is { } parent && !(parent != t.Uid && seen.Contains(parent)))
                errors.Add($"Tarea {t.Uid}: su padre {parent} no existe o aparece después (las tareas deben venir en orden de esquema).");
        }
        return errors;
    }

    /// <summary>Errors that only matter when creating the project in Dataverse.</summary>
    public static IReadOnlyList<string> ValidateCreationData(ProaPayload payload)
    {
        var errors = new List<string>();
        if (payload.Project is not { } project) return [];
        if (!TryParseStartDate(project.StartDate, out _)) errors.Add($"project.startDate '{project.StartDate}' no es una fecha yyyy-MM-dd válida.");
        if (!Guid.TryParse(project.ProjectManagerId, out _)) errors.Add($"project.projectManagerId '{project.ProjectManagerId}' no es un GUID válido.");
        if (!Guid.TryParse(project.WorkHourTemplateId, out _)) errors.Add($"project.workHourTemplateId '{project.WorkHourTemplateId}' no es un GUID válido.");
        return errors;
    }

    public static ProaMapResult Map(ProaPayload payload, TaskDurationRules rules)
    {
        var structureErrors = ValidateStructure(payload);
        if (structureErrors.Count > 0) throw new ArgumentException(string.Join(" ", structureErrors));
        var project = payload.Project!;
        var options = project.Options ?? new ProaOptions();
        var hash = project.FileHash!.Trim();
        var warnings = new List<string>();
        var source = payload.Tasks!;

        var tasks = new List<MppTask>(source.Count);
        var milestoneCount = 0;
        for (var i = 0; i < source.Count; i++)
        {
            var t = source[i];
            var isMilestone = !t.Summary && t.Milestone && options.Milestones;
            if (isMilestone) milestoneCount++;
            decimal? duration = t.Summary ? null : isMilestone ? 0m : ProaDefaultLeafDurationDays;
            tasks.Add(new MppTask
            {
                UniqueId = t.Uid,
                Id = i + 1,
                Guid = TaskGuid(hash, t.Uid),
                Name = t.Name ?? string.Empty,
                OutlineLevel = t.Level,
                ParentUniqueId = t.ParentUid ?? 0,
                IsSummary = t.Summary,
                IsMilestone = isMilestone,
                DurationValue = duration,
                DurationUnits = duration is null ? null : DurationUnit,
                Notes = options.NotesToDescription ? t.Notes : null
            });
        }

        var dependencies = MapDependencies(payload, options, warnings, out var dependenciesIn, out var dropped);
        var hasStartDate = TryParseStartDate(project.StartDate, out var startDate);
        var mapped = new MppProject
        {
            Title = project.Name,
            ProjectGuid = ProjectGuid(hash),
            StartDate = hasStartDate ? startDate : null,
            Tasks = tasks,
            Dependencies = dependencies
        };

        var (bridgedProject, bridged, violations) = ResolveLinkLimits(mapped, rules, warnings);

        return new ProaMapResult(
            bridgedProject, mapped.ProjectGuid!.Value, warnings, source.Count, source.Count(t => t.Summary), milestoneCount,
            dependenciesIn, dropped, bridgedProject.Dependencies.Count, bridged.Sum(b => b.Bridges.Count), violations);
    }

    /// <summary>
    /// Pure pre-validation of the links (no Dataverse), in this order: (1) replace summary endpoints by their subtasks and drop duplicates, exactly as the dependency
    /// importer does, so that everything below works on the FINAL link set; (2) bridges for tasks with more than 20 links; (3) platform limits.
    /// The importer repeats the substitution (idempotent) and aborts before the first batch if a limit is still exceeded.
    /// </summary>
    public static (MppProject Project, List<LinkBridgeTask> Bridged, List<PlatformLimitViolation> Violations) ResolveLinkLimits(
        MppProject mapped, TaskDurationRules rules, List<string> warnings)
    {
        var substitution = DependencyImportPlanner.SubstituteSummaryLinks(mapped.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask), mapped.Dependencies);
        if (substitution.Substituted.Count > 0)
            warnings.Add($"{substitution.Substituted.Count} dependencia(s) con tarea resumen sustituida(s) por sus subtareas antes de comprobar los límites de vínculos.");
        if (substitution.Duplicates > 0) warnings.Add($"{substitution.Duplicates} dependencia(s) duplicada(s) tras sustituir resúmenes: se envía una sola.");
        if (substitution.SelfLinks > 0) warnings.Add($"{substitution.SelfLinks} dependencia(s) descartada(s): tras sustituir el resumen predecesora y sucesora son la misma tarea.");
        warnings.AddRange(substitution.Warnings);

        var (bridgedProject, bridged, unresolved) = ManyLinksBridger.Apply(mapped with { Dependencies = substitution.Dependencies.ToList() });
        foreach (var b in bridged)
            warnings.Add($"Puente por más de 20 vínculos: tarea {b.UniqueId} \"{b.Name}\" ({b.Predecessors} pred + {b.Successors} suc) -> {b.Bridges.Count} hito(s) puente de 0 días.");
        var limitSettings = new CalendarImportSettings { ImportTasks = true, ImportDependencies = true, DurationRules = rules };
        var violations = PlatformLimits.Validate(bridgedProject, limitSettings);
        foreach (var v in violations)
        {
            var reason = v.Rule == "LinksPerTask" && unresolved.FirstOrDefault(u => u.UniqueId == v.UniqueId) is { } why ? $" Sin puente posible: {why.Reason}." : string.Empty;
            warnings.Add($"Límite de Project Operations: {PlatformLimits.Format(v)}.{reason}");
        }

        // Ciclos en el conjunto FINAL (tras sustituir, deduplicar y puentear): Project Operations rechaza el lote.
        var names = bridgedProject.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First().Name);
        string Name(int uid) => names.GetValueOrDefault(uid) ?? "?";
        if (DependencyImportPlanner.FindCycle(bridgedProject.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId))) is { } cycle)
        {
            var text = DependencyImportPlanner.FormatCycle(cycle, Name);
            violations.Add(new PlatformLimitViolation(CycleRule, cycle[0], Name(cycle[0]), text, "sin ciclos"));
            warnings.Add($"Error de validación: ciclo de dependencias tras sustituir resúmenes: {text}.");
        }
        return (bridgedProject, bridged, violations);
    }

    private static List<MppDependency> MapDependencies(ProaPayload payload, ProaOptions options, List<string> warnings, out int input, out int dropped)
    {
        var source = payload.Dependencies ?? [];
        var tasks = payload.Tasks!;
        var known = tasks.Select(t => t.Uid).ToHashSet();
        var summaries = tasks.Where(t => t.Summary).Select(t => t.Uid).ToHashSet();
        var skipSummaryLinks = string.Equals(options.SummaryLinks, "skip", StringComparison.OrdinalIgnoreCase);
        if (!skipSummaryLinks && !string.Equals(options.SummaryLinks ?? "import", "import", StringComparison.OrdinalIgnoreCase))
            warnings.Add($"options.summaryLinks '{options.SummaryLinks}' no reconocido; se usa 'import'.");

        var result = new List<MppDependency>(source.Count);
        int unknown = 0, selfLinks = 0, summaryDropped = 0, otherType = 0;
        foreach (var d in source)
        {
            if (!known.Contains(d.PredecessorUid) || !known.Contains(d.SuccessorUid)) { unknown++; continue; }
            if (d.PredecessorUid == d.SuccessorUid) { selfLinks++; continue; }
            if (skipSummaryLinks && (summaries.Contains(d.PredecessorUid) || summaries.Contains(d.SuccessorUid))) { summaryDropped++; continue; }
            if (!string.Equals(d.Type, "FS", StringComparison.OrdinalIgnoreCase)) otherType++;
            result.Add(new MppDependency
            {
                RelationUniqueId = result.Count + 1,
                PredecessorUniqueId = d.PredecessorUid,
                SuccessorUniqueId = d.SuccessorUid,
                RelationType = "FinishStart",
                LagValue = d.LagMinutes,
                LagUnits = "Minutes"
            });
        }
        if (unknown > 0) warnings.Add($"{unknown} dependencia(s) descartada(s): referencian una tarea que no existe.");
        if (selfLinks > 0) warnings.Add($"{selfLinks} dependencia(s) descartada(s): predecesora y sucesora son la misma tarea.");
        if (summaryDropped > 0) warnings.Add($"{summaryDropped} dependencia(s) con tarea resumen descartada(s) (options.summaryLinks = skip).");
        if (otherType > 0) warnings.Add($"{otherType} dependencia(s) con tipo distinto de FS se envían como FinishStart.");
        input = source.Count;
        dropped = source.Count - result.Count;
        return result;
    }
}
