using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Fase de dependencias del import: SOLO las relaciones entre tareas ya importadas (tipo y retardo).
// No se importan recursos, asignaciones, costes ni porcentaje completado. Las fechas de las tareas las recalcula Project Operations
// con las dependencias; aquí se observa y se compara con el MPP, sin corregir nada.

public sealed record PlannedDependency(MppDependency Source, Guid DependencyId, PlannedTask Predecessor, PlannedTask Successor, string LinkTypeKey, int LinkTypeValue, long LagSeconds,
    long? OriginalLagSeconds = null, long? AdjustedFromLagSeconds = null)
{
    /// <summary>Retardo del MPP en segundos (antes de la conversión de --convert-lags o del ajuste a las fechas del MPP).</summary>
    public long MppLagSeconds => AdjustedFromLagSeconds ?? OriginalLagSeconds ?? LagSeconds;
}

public sealed record SkippedDependency(MppDependency Source, string Reason);

public sealed record DependencyPlan(IReadOnlyList<PlannedDependency> Dependencies, IReadOnlyList<SkippedDependency> Skipped, IReadOnlyList<(MppDependency Original, int OldPred, int OldSucc, int NewPred, int NewSucc, string Reason)> Substituted);

public static class DependencyImportPlanner
{
    public const string Stage = "Dependencies";

    /// <summary>GUID determinista, con la misma fórmula y espacio de nombres que el importador existente (proyecto:dep:pred:succ:tipo:retardo).</summary>
    public static Guid DependencyId(Guid projectId, int predecessorUniqueId, int successorUniqueId, string linkTypeKey, long lagSeconds)
        => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{projectId:D}:dep:{predecessorUniqueId}:{successorUniqueId}:{linkTypeKey}:{lagSeconds}");

    public static string LinkTypeKey(string mppRelationType) => mppRelationType switch
    {
        "FinishStart" => "FinishToStart",
        "StartStart" => "StartToStart",
        "FinishFinish" => "FinishToFinish",
        "StartFinish" => "StartToFinish",
        var other => throw Fail($"Tipo de relación '{other}' no soportado.")
    };

    /// <summary>Convierte el tipo de enlace a la enumeración MS Project (PjTaskLinkType para msdyn_projecttaskdependencylinktype).</summary>
    public static int MsProjectLinkType(string linkTypeKey) => linkTypeKey switch
    {
        "FinishToFinish" => 0,
        "FinishToStart" => 1,
        "StartToFinish" => 2,
        "StartToStart" => 3,
        var other => throw Fail($"Tipo de enlace '{other}' no tiene equivalente en MS Project.")
    };

    /// <summary>Texto de presentación para el tipo de enlace.</summary>
    public static string LinkTypeDisplayText(string linkTypeKey) => linkTypeKey switch
    {
        "FinishToStart" => "FS",
        "StartToStart" => "SS",
        "FinishToFinish" => "FF",
        "StartToFinish" => "SF",
        var other => other
    };

    /// <summary>
    /// Retardo en segundos (positivo = retardo, negativo = adelanto). Los días del MPP son días de trabajo de HoursPerDay horas;
    /// semanas y meses se convierten con DaysPerWeek/DaysPerMonth, como en la fase de tareas. Es un supuesto que se contrasta con las fechas que calcula Project Operations.
    /// </summary>
    public static long LagSeconds(MppDependency d, TaskDurationRules rules)
    {
        var secondsPerDay = rules.HoursPerDay * 3600m;
        var seconds = d.LagUnits.ToLowerInvariant() switch
        {
            "days" => d.LagValue * secondsPerDay,
            "hours" => d.LagValue * 3600m,
            "minutes" => d.LagValue * 60m,
            "weeks" => d.LagValue * rules.DaysPerWeek * secondsPerDay,
            "months" => d.LagValue * rules.DaysPerMonth * secondsPerDay,
            var other => throw Fail($"Unidad de retardo '{other}' no soportada en la relación {d.RelationUniqueId}.")
        };
        var rounded = (long)Math.Round(seconds, 0, MidpointRounding.AwayFromZero);
        if (Math.Abs(rounded) > int.MaxValue)
            throw Fail($"El retardo de la relación {d.RelationUniqueId} ({d.LagValue} {d.LagUnits}) excede el rango del campo (entero de 32 bits en segundos).");
        return rounded;
    }

    /// <summary>
    /// Función pura (sin Dataverse) sobre la lista de vínculos y la jerarquía de tareas: sustituye los extremos que son tareas resumen por sus subtareas
    /// (la final como predecesora, la inicial como sucesora) y elimina los vínculos duplicados. Es idempotente: tras aplicarla ningún extremo es un resumen con
    /// hijos, así que volver a aplicarla (p. ej. en <see cref="Build"/>) no cambia nada. Los vínculos con una tarea que no está en <paramref name="tasks"/> se dejan igual.
    /// Un vínculo que tras sustituir queda de una tarea consigo misma se descarta (Project Operations no admite autodependencias).
    /// Antes de sustituir, un vínculo entre un resumen y cualquiera de sus descendientes (en cualquier dirección) se descarta con aviso; si va del resumen a la subtarea,
    /// esa subtarea es "de cierre" del resumen y, cuando el resumen hace de predecesora, se sustituye por sus subtareas finales sin contar las de cierre
    /// (ver <see cref="SummaryLinkResolver"/>). Sin vínculos entre resumen y descendiente el resultado es el de siempre.
    /// Después deduplica por par (predecesora, sucesora): Project Operations admite un solo vínculo por par (E_DUPPRED), ver <see cref="DeduplicateByPair"/>.
    /// </summary>
    public static SummaryLinkSubstitution SubstituteSummaryLinks(IEnumerable<MppTask> tasks, IEnumerable<MppDependency> dependencies)
    {
        var all = dependencies.ToList();
        var taskList = tasks.ToList();
        var resolver = new SummaryLinkResolver(taskList, all);
        var result = new List<MppDependency>(all.Count);
        var substituted = new List<(MppDependency Original, int OldPred, int OldSucc, int NewPred, int NewSucc)>();
        var seen = new HashSet<(int, int, string, decimal, string)>();
        int duplicates = 0, selfLinks = 0;
        foreach (var d in all.OrderBy(x => x.RelationUniqueId))
        {
            if (resolver.IsDiscarded(d)) continue;
            var current = d;
            var changed = false;
            if (resolver.TryGet(d.PredecessorUniqueId, out var predecessor) && resolver.TryGet(d.SuccessorUniqueId, out var successor))
            {
                var pred = resolver.FinalSubtask(predecessor).UniqueId;
                var succ = resolver.InitialSubtask(successor).UniqueId;
                if (pred != d.PredecessorUniqueId || succ != d.SuccessorUniqueId)
                {
                    if (pred == succ) { selfLinks++; continue; }
                    current = d with { PredecessorUniqueId = pred, SuccessorUniqueId = succ };
                    changed = true;
                }
            }

            if (!seen.Add((current.PredecessorUniqueId, current.SuccessorUniqueId, current.RelationType, current.LagValue, current.LagUnits)))
            {
                duplicates++;
                continue;
            }
            if (changed) substituted.Add((d, d.PredecessorUniqueId, d.SuccessorUniqueId, current.PredecessorUniqueId, current.SuccessorUniqueId));
            result.Add(current);
        }

        var names = new Dictionary<int, string>();
        foreach (var t in taskList) names.TryAdd(t.UniqueId, t.Name);
        var (kept, pairWarnings) = DeduplicateByPair(result, uid => names.GetValueOrDefault(uid) ?? "?");
        var keptIds = kept.Select(k => k.RelationUniqueId).ToHashSet();
        var finalSubstituted = substituted.Where(x => keptIds.Contains(x.Original.RelationUniqueId)).ToList();
        var warnings = resolver.DiscardWarnings.Concat(resolver.FallbackWarnings).Concat(pairWarnings).ToList();
        return new SummaryLinkSubstitution(kept, finalSubstituted, duplicates, selfLinks)
        {
            PairDuplicates = result.Count - kept.Count, DiscardedSummaryLinks = resolver.DiscardWarnings.Count, Warnings = warnings
        };
    }

    private static readonly TaskDurationRules DefaultLagRules = new();

    /// <summary>Prioridad del tipo al elegir entre vínculos del mismo par: FS (0) > SS (1) > FF (2) > SF (3); un tipo desconocido va el último.</summary>
    private static int LinkTypeRank(string relationType) => relationType switch
    {
        "FinishStart" => 0,
        "StartStart" => 1,
        "FinishFinish" => 2,
        "StartFinish" => 3,
        _ => 4
    };

    private static string RelationTypeText(string relationType) => relationType switch
    {
        "FinishStart" => "FS",
        "StartStart" => "SS",
        "FinishFinish" => "FF",
        "StartFinish" => "SF",
        var other => other
    };

    /// <summary>Retardo en minutos para comparar vínculos (días/semanas/meses con las jornadas por defecto; unidad desconocida: el valor tal cual).</summary>
    private static decimal LagMinutes(MppDependency d, TaskDurationRules rules)
    {
        var minutesPerDay = rules.HoursPerDay * 60m;
        return d.LagUnits.ToLowerInvariant() switch
        {
            "minutes" => d.LagValue,
            "hours" => d.LagValue * 60m,
            "days" => d.LagValue * minutesPerDay,
            "weeks" => d.LagValue * rules.DaysPerWeek * minutesPerDay,
            "months" => d.LagValue * rules.DaysPerMonth * minutesPerDay,
            _ => d.LagValue
        };
    }

    private static string LagText(MppDependency d) => FormatLagEs(d.LagValue, d.LagUnits);

    /// <summary>Función pura: retardo en español ("0 días", "1 día", "4 horas", "30 minutos", "1 semana", "2 meses"; coma decimal). Unidad desconocida: valor y unidad tal cual.</summary>
    internal static string FormatLagEs(decimal value, string units)
    {
        var (singular, plural) = units.ToLowerInvariant() switch
        {
            "days" => ("día", "días"),
            "hours" => ("hora", "horas"),
            "minutes" => ("minuto", "minutos"),
            "weeks" => ("semana", "semanas"),
            "months" => ("mes", "meses"),
            _ => (units, units)
        };
        var number = value.ToString("0.##", CultureInfo.InvariantCulture).Replace('.', ',');
        return $"{number} {(Math.Abs(value) == 1m ? singular : plural)}";
    }

    /// <summary>
    /// Función pura: deja un único vínculo por par (predecesora, sucesora), como exige Project Operations. Regla determinista: prevalece el tipo FS > SS > FF > SF;
    /// a igualdad de tipo, el de mayor retardo; a igualdad, el primero en orden de entrada. Respeta el orden de entrada de los vínculos conservados y es idempotente.
    /// Cada vínculo descartado genera un aviso con UID y nombre de ambas tareas y tipo y retardo del conservado y del descartado.
    /// </summary>
    public static (List<MppDependency> Kept, List<string> Warnings) DeduplicateByPair(IReadOnlyList<MppDependency> links, Func<int, string> nameOf, TaskDurationRules? rules = null)
    {
        rules ??= DefaultLagRules;
        var winners = new Dictionary<(int Pred, int Succ), int>();
        var warnings = new List<string>();
        for (var i = 0; i < links.Count; i++)
        {
            var candidate = links[i];
            var pair = (candidate.PredecessorUniqueId, candidate.SuccessorUniqueId);
            if (!winners.TryGetValue(pair, out var current)) { winners[pair] = i; continue; }

            var incumbent = links[current];
            var rankDiff = LinkTypeRank(candidate.RelationType) - LinkTypeRank(incumbent.RelationType);
            var candidateWins = rankDiff < 0 || (rankDiff == 0 && LagMinutes(candidate, rules) > LagMinutes(incumbent, rules));
            var (keep, drop) = candidateWins ? (candidate, incumbent) : (incumbent, candidate);
            if (candidateWins) winners[pair] = i;
            warnings.Add($"Par duplicado {pair.Item1} \"{nameOf(pair.Item1)}\" → {pair.Item2} \"{nameOf(pair.Item2)}\": Project Operations admite un solo vínculo por par; " +
                         $"se conserva {RelationTypeText(keep.RelationType)} con retardo {LagText(keep)} y se descarta {RelationTypeText(drop.RelationType)} con retardo {LagText(drop)}.");
        }
        var keptIndexes = winners.Values.ToHashSet();
        var kept = links.Where((_, i) => keptIndexes.Contains(i)).ToList();
        return (kept, warnings);
    }

    /// <summary>Función pura: busca un ciclo en los vínculos (predecesora, sucesora). Devuelve los UIDs del ciclo con el primero repetido al final (A, B, C, A), o null si no hay.</summary>
    public static IReadOnlyList<int>? FindCycle(IEnumerable<(int Predecessor, int Successor)> links)
    {
        var graph = new Dictionary<int, List<int>>();
        foreach (var (pred, succ) in links)
        {
            if (!graph.TryGetValue(pred, out var list)) graph[pred] = list = [];
            list.Add(succ);
        }
        var state = new Dictionary<int, int>();         // 1 = en el camino actual, 2 = terminado
        foreach (var start in graph.Keys.OrderBy(uid => uid))
        {
            if (state.ContainsKey(start)) continue;
            var nodes = new List<int> { start };
            var next = new List<int> { 0 };
            state[start] = 1;
            while (nodes.Count > 0)
            {
                var top = nodes.Count - 1;
                var node = nodes[top];
                if (!graph.TryGetValue(node, out var successors) || next[top] >= successors.Count)
                {
                    state[node] = 2;
                    nodes.RemoveAt(top);
                    next.RemoveAt(top);
                    continue;
                }
                var child = successors[next[top]++];
                if (!state.TryGetValue(child, out var childState))
                {
                    state[child] = 1;
                    nodes.Add(child);
                    next.Add(0);
                }
                else if (childState == 1)
                {
                    var cycle = nodes.GetRange(nodes.IndexOf(child), nodes.Count - nodes.IndexOf(child));
                    cycle.Add(child);
                    return cycle;
                }
            }
        }
        return null;
    }

    /// <summary>Texto de un ciclo: 'UID "Nombre" → UID "Nombre" → ...'.</summary>
    public static string FormatCycle(IReadOnlyList<int> cycle, Func<int, string> nameOf) => string.Join(" → ", cycle.Select(uid => $"{uid} \"{nameOf(uid)}\""));

    public static DependencyPlan Build(MppProject project, TaskPlan taskPlan, TaskDurationRules rules, CalendarImportSettings settings, Guid projectId,
        ProjectWorkingTime? workingTime = null)
    {
        var adjustLags = string.Equals(settings.UnmetLinkLagPolicy, UnmetLinkLagPolicy.AdjustToMppDates, StringComparison.OrdinalIgnoreCase);
        if (adjustLags) workingTime ??= MppLinkChecker.TryBuildWorkingTime(project, settings);
        var byUid = taskPlan.Tasks.ToDictionary(t => t.Source.UniqueId);
        var planned = new List<PlannedDependency>();
        var skipped = new List<SkippedDependency>();
        var substituted = new List<(MppDependency Original, int OldPred, int OldSucc, int NewPred, int NewSucc, string Reason)>();
        var seen = new HashSet<Guid>();
        var converter = settings.ConvertLags ? new LagConverter(project, settings, []) : null;
        // Sin la regla resumen-descendiente: en este punto los vínculos ya llegan resueltos por SubstituteSummaryLinks (PROA) y un MPP no los contiene.
        var resolver = new SummaryLinkResolver(taskPlan.Tasks.Select(t => t.Source), project.Dependencies, applyHierarchyRule: false);

        foreach (var d in project.Dependencies.OrderBy(x => x.RelationUniqueId))
        {

            if (!byUid.TryGetValue(d.PredecessorUniqueId, out var predecessor) || !byUid.TryGetValue(d.SuccessorUniqueId, out var successor))
            {
                skipped.Add(new SkippedDependency(d, "una de las tareas no está seleccionada o no es importable"));
                continue;
            }

            // Sustituir tareas resumen por sus subtareas (no-op si ya llegan sustituidas)
            var pred = byUid[resolver.FinalSubtask(predecessor.Source).UniqueId];
            var succ = byUid[resolver.InitialSubtask(successor.Source).UniqueId];

            var key = LinkTypeKey(d.RelationType);
            if (!settings.DependencyLinkTypeValues.TryGetValue(key, out var value)) 
                throw Fail($"Falta DependencyLinkTypeValues.{key} en la configuración.");
            var lag = LagSeconds(d, rules);

            // Vínculo no cumplido en el MPP con la sucesora sin empezar: se envía el tiempo laborable real entre las fechas del MPP (no se convierte después).
            long? adjustedFrom = null;
            long sentLag;
            if (adjustLags && workingTime is not null && (succ.Source.PercentComplete ?? 0m) == 0m
                && MppLinkChecker.Unmet(succ.Source, pred.Source, key, lag, MppLinkChecker.ToleranceMinutes, workingTime) is not null
                && MppLinkChecker.WorkingLagSeconds(succ.Source, pred.Source, key, workingTime) is { } workingLag && workingLag != lag)
            {
                sentLag = workingLag;
                adjustedFrom = lag;
            }
            else sentLag = converter?.Convert(pred.Source, succ.Source, key, lag) ?? lag;
            var id = DependencyId(projectId, pred.Source.UniqueId, succ.Source.UniqueId, key, sentLag);
            if (!seen.Add(id))
            {
                skipped.Add(new SkippedDependency(d, $"relación duplicada ({pred.Source.UniqueId} → {succ.Source.UniqueId})"));
                continue;
            }

            // Registrar sustitución si es necesario
            if (pred.Source.UniqueId != d.PredecessorUniqueId || succ.Source.UniqueId != d.SuccessorUniqueId)
            {
                substituted.Add((d, d.PredecessorUniqueId, d.SuccessorUniqueId, pred.Source.UniqueId, succ.Source.UniqueId,
                    $"{predecessor.Source.Name} → {pred.Source.Name}; {successor.Source.Name} → {succ.Source.Name}"));
            }

            planned.Add(new PlannedDependency(d, id, pred, succ, key, value, sentLag,
                adjustedFrom is null && sentLag != lag ? lag : null, adjustedFrom));
        }

        if (settings.DependencyMaxCount is { } max) 
            planned = planned.Take(max).ToList();

        return new DependencyPlan(planned, skipped, substituted);
    }

    private static CalendarImportException Fail(string message) => new(ImportExitCodes.Dependencies, Stage, message);
}

/// <summary>Resultado de <see cref="DependencyImportPlanner.SubstituteSummaryLinks"/>: vínculos finales, sustituciones hechas y vínculos descartados.</summary>
public sealed record SummaryLinkSubstitution(IReadOnlyList<MppDependency> Dependencies,
    IReadOnlyList<(MppDependency Original, int OldPred, int OldSucc, int NewPred, int NewSucc)> Substituted, int Duplicates, int SelfLinks)
{
    /// <summary>Vínculos descartados por repetir el par (predecesora, sucesora) con distinto tipo o retardo.</summary>
    public int PairDuplicates { get; init; }

    /// <summary>Vínculos descartados por unir un resumen con uno de sus descendientes.</summary>
    public int DiscardedSummaryLinks { get; init; }

    /// <summary>Un aviso por cada vínculo descartado (resumen con su propia subtarea, o par duplicado) y por cada resumen sin subtareas distintas de las de cierre.</summary>
    public IReadOnlyList<string> Warnings { get; init; } = [];
}

/// <summary>
/// Resuelve, sobre la jerarquía de tareas y los vínculos originales, la subtarea final/inicial que sustituye a un resumen (lógica pura).
/// Los vínculos entre un resumen y un descendiente suyo se descartan; si van del resumen al descendiente, éste es tarea "de cierre" del resumen
/// y se excluye (con todo su subárbol) al calcular las subtareas finales del resumen.
/// </summary>
internal sealed class SummaryLinkResolver
{
    private static readonly IReadOnlySet<int> NoExclusions = new HashSet<int>();
    private readonly Dictionary<int, MppTask> _byUid = [];
    private readonly ILookup<int, MppTask> _children;
    private readonly ILookup<int, int> _successorsOf;
    private readonly ILookup<int, int> _predecessorsOf;
    private readonly HashSet<MppDependency> _discarded = [];
    private readonly Dictionary<int, HashSet<int>> _closure = [];
    private readonly List<string> _discardWarnings = [];
    private readonly List<string> _fallbackWarnings = [];
    private readonly HashSet<int> _fallbackWarned = [];

    public SummaryLinkResolver(IEnumerable<MppTask> tasks, IEnumerable<MppDependency> dependencies, bool applyHierarchyRule = true)
    {
        var list = tasks.ToList();
        foreach (var t in list) _byUid.TryAdd(t.UniqueId, t);
        _children = list.ToLookup(t => t.ParentUniqueId);
        var all = dependencies.ToList();
        if (applyHierarchyRule)
            foreach (var d in all.OrderBy(x => x.RelationUniqueId)) ClassifyHierarchyLink(d);
        var links = all.Where(d => !_discarded.Contains(d)).ToList();
        _successorsOf = links.ToLookup(d => d.PredecessorUniqueId, d => d.SuccessorUniqueId);
        _predecessorsOf = links.ToLookup(d => d.SuccessorUniqueId, d => d.PredecessorUniqueId);
    }

    /// <summary>Avisos de los vínculos descartados por unir un resumen con un descendiente suyo, en orden de RelationUniqueId.</summary>
    public IReadOnlyList<string> DiscardWarnings => _discardWarnings;

    /// <summary>Avisos de los resúmenes que, sin sus tareas de cierre, se han quedado sin subtareas (se usa el cálculo anterior). Se rellena al llamar a <see cref="FinalSubtask"/>.</summary>
    public IReadOnlyList<string> FallbackWarnings => _fallbackWarnings;

    public bool IsDiscarded(MppDependency dependency) => _discarded.Contains(dependency);

    private void ClassifyHierarchyLink(MppDependency d)
    {
        if (!_byUid.TryGetValue(d.PredecessorUniqueId, out var pred) || !_byUid.TryGetValue(d.SuccessorUniqueId, out var succ)) return;
        var ancestorToDescendant = pred.IsSummary && IsWithin(succ.UniqueId, pred.UniqueId);
        var descendantToAncestor = succ.IsSummary && IsWithin(pred.UniqueId, succ.UniqueId);
        if (!ancestorToDescendant && !descendantToAncestor) return;

        _discarded.Add(d);
        var warning = $"Vínculo descartado {pred.UniqueId} \"{pred.Name}\" → {succ.UniqueId} \"{succ.Name}\": un resumen no puede vincularse con su propia subtarea";
        if (ancestorToDescendant)
        {
            if (!_closure.TryGetValue(pred.UniqueId, out var closing)) _closure[pred.UniqueId] = closing = [];
            closing.Add(succ.UniqueId);
            warning += $"; {succ.UniqueId} se trata como tarea de cierre de {pred.UniqueId}";
        }
        _discardWarnings.Add(warning + ".");
    }

    public bool TryGet(int uniqueId, out MppTask task) => _byUid.TryGetValue(uniqueId, out task!);

    /// <summary>
    /// Si es resumen, su última subtarea final (sin sucesora dentro del resumen), sin contar sus tareas de cierre ni los descendientes de éstas (también en los resúmenes anidados).
    /// Si al quitarlas no queda ninguna subtarea, usa el cálculo sin exclusiones y avisa. Si no es resumen, la propia tarea.
    /// </summary>
    public MppTask FinalSubtask(MppTask task)
    {
        if (!task.IsSummary) return task;
        var result = Final(task, _closure.TryGetValue(task.UniqueId, out var own) ? own : NoExclusions, useClosure: true);
        if (result is not null) return result;

        var fallback = Final(task, NoExclusions, useClosure: false) ?? task;
        if (_fallbackWarned.Add(task.UniqueId))
            _fallbackWarnings.Add($"Resumen {task.UniqueId} \"{task.Name}\" sin subtareas distintas de sus tareas de cierre: se usa {fallback.UniqueId} \"{fallback.Name}\" como predecesora.");
        return fallback;
    }

    /// <summary>Subtarea final del resumen sin las tareas excluidas; null si todas sus subtareas quedan excluidas.</summary>
    private MppTask? Final(MppTask task, IReadOnlySet<int> excluded, bool useClosure)
    {
        if (!task.IsSummary) return task;
        var all = _children[task.UniqueId].ToList();
        if (all.Count == 0) return task;
        var children = excluded.Count == 0 ? all : all.Where(c => !IsExcluded(c.UniqueId, excluded)).ToList();
        if (children.Count == 0) return null;
        MppTask? last = null;
        foreach (var child in children)
        {
            var inner = Final(child, useClosure ? WithClosureOf(excluded, child.UniqueId) : excluded, useClosure);
            if (inner is not null && !_successorsOf[child.UniqueId].Any(s => IsWithin(s, task.UniqueId) && !IsExcluded(s, excluded))) last = inner;
        }
        return last ?? children[^1];
    }

    private IReadOnlySet<int> WithClosureOf(IReadOnlySet<int> excluded, int summaryUid)
    {
        if (!_closure.TryGetValue(summaryUid, out var own)) return excluded;
        var merged = new HashSet<int>(excluded);
        merged.UnionWith(own);
        return merged;
    }

    /// <summary>La tarea, o alguno de sus ascendientes, está en el conjunto de excluidas.</summary>
    private bool IsExcluded(int taskUid, IReadOnlySet<int> excluded)
    {
        if (excluded.Count == 0) return false;
        var visited = new HashSet<int>();
        for (var current = _byUid.GetValueOrDefault(taskUid); current is not null && visited.Add(current.UniqueId); current = _byUid.GetValueOrDefault(current.ParentUniqueId))
            if (excluded.Contains(current.UniqueId)) return true;
        return false;
    }

    /// <summary>Si es resumen, su primera subtarea inicial (sin predecesora dentro del resumen); si no, la propia tarea.</summary>
    public MppTask InitialSubtask(MppTask task)
    {
        if (!task.IsSummary) return task;
        var children = _children[task.UniqueId].ToList();
        if (children.Count == 0) return task;
        foreach (var child in children)
            if (!_predecessorsOf[child.UniqueId].Any(p => IsWithin(p, task.UniqueId))) return InitialSubtask(child);
        return children[0];
    }

    /// <summary>La tarea es descendiente (directa o indirecta) del resumen.</summary>
    private bool IsWithin(int taskUid, int summaryUid)
    {
        var visited = new HashSet<int>();
        var current = _byUid.GetValueOrDefault(taskUid);
        while (current is not null && current.ParentUniqueId > 0 && visited.Add(current.UniqueId))
        {
            if (current.ParentUniqueId == summaryUid) return true;
            current = _byUid.GetValueOrDefault(current.ParentUniqueId);
        }
        return false;
    }
}

/// <summary>Atributos que se envían a la Project Scheduling API para cada dependencia (nombres de enlace como el importador existente).</summary>
public static class DependencyEntityBuilder
{
    public static JsonObject Build(PlannedDependency d, Guid projectId, CalendarImportSettings settings)
    {
        var entity = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttaskdependency",
            ["msdyn_projecttaskdependencyid"] = d.DependencyId.ToString("D"),
            ["msdyn_Project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_PredecessorTask@odata.bind"] = $"/msdyn_projecttasks({d.Predecessor.TaskId:D})",
            ["msdyn_SuccessorTask@odata.bind"] = $"/msdyn_projecttasks({d.Successor.TaskId:D})",
            [settings.DependencyLinkTypeAttribute] = d.LinkTypeValue,
            ["msdyn_projecttaskdependencylinktype"] = DependencyImportPlanner.MsProjectLinkType(d.LinkTypeKey)
        };
        if (d.LagSeconds != 0) entity[settings.DependencyLagAttribute] = d.LagSeconds;
        return entity;
    }
}

public sealed record DependencySnapshot(Guid Id, Guid? PredecessorTaskId, Guid? SuccessorTaskId, int? LinkType, int? MsProjectLinkType, long? LagSeconds);

public interface IProjectDependencyService
{
    Task<IReadOnlySet<Guid>> GetExistingDependencyIdsAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Crea las dependencias con la Project Scheduling API (OperationSet + PssCreate + ExecuteOperationSet).</summary>
    Task CreateDependenciesAsync(Guid projectId, IReadOnlyList<JsonObject> entities, CancellationToken cancellationToken);
    /// <summary>Espera a que exista la dependencia; si el servicio de planificación informa de un error, lo lanza enseguida.</summary>
    Task WaitForDependencyAsync(Guid dependencyId, CancellationToken cancellationToken);
    Task<IReadOnlyList<DependencySnapshot>> ReadDependenciesAsync(Guid projectId, CancellationToken cancellationToken);
}

public sealed record DependencyImportSummary(int Selected, int Skipped, int Created, int AlreadyExisting, int Match, int Difference,
    int TasksMoved, int TasksMatchBefore, int TasksMatchAfter, int TasksTotal);

/// <summary>Crea las dependencias (idempotente), las lee de vuelta, y observa cómo reprograma Project Operations las tareas.</summary>
public sealed class ProjectDependencyImporter
{
    private const int MaxDetailedMatchBlocks = 60;
    private readonly IProjectDependencyService _dependencies;
    private readonly IProjectTaskService _tasks;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    public ProjectDependencyImporter(IProjectDependencyService dependencies, IProjectTaskService tasks, CalendarImportSettings settings,
        TextWriter output, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _dependencies = dependencies;
        _tasks = tasks;
        _settings = settings;
        _out = output;
        _delay = delay ?? Task.Delay;
    }

    public async Task<DependencyImportSummary> RunAsync(Guid projectId, MppProject project, ImportState state, Action save, CancellationToken ct,
        IReadOnlyList<OmittedUnmetLink>? omittedUnmet = null, ProjectWorkingTime? workingTime = null)
    {
        var taskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        workingTime ??= MppLinkChecker.TryBuildWorkingTime(project, _settings);
        var adjustLags = string.Equals(_settings.UnmetLinkLagPolicy, UnmetLinkLagPolicy.AdjustToMppDates, StringComparison.OrdinalIgnoreCase);
        if (adjustLags && workingTime is null)
            Line("WARNING", "unmetLinkLagPolicy = AdjustToMppDates not applied: the project calendar could not be resolved; MPP lags are sent as they are.");
        var plan = DependencyImportPlanner.Build(project, taskPlan, _settings.DurationRules, _settings, projectId, workingTime);
        var skipped = plan.Skipped.ToList();
        
        // Registrar sustituciones (dependencias con tareas resumen que fueron reemplazadas)
        if (plan.Substituted.Count > 0)
        {
            _out.WriteLine("[Dependency substitutions]");
            foreach (var (original, oldPred, oldSucc, newPred, newSucc, reason) in plan.Substituted)
            {
                var oldPredName = project.Tasks.FirstOrDefault(t => t.UniqueId == oldPred)?.Name ?? $"({oldPred})";
                var oldSuccName = project.Tasks.FirstOrDefault(t => t.UniqueId == oldSucc)?.Name ?? $"({oldSucc})";
                var newPredName = project.Tasks.FirstOrDefault(t => t.UniqueId == newPred)?.Name ?? $"({newPred})";
                var newSuccName = project.Tasks.FirstOrDefault(t => t.UniqueId == newSucc)?.Name ?? $"({newSucc})";
                _out.WriteLine($"  {oldPredName} ({oldPred}) → {oldSuccName} ({oldSucc})  ⇒  {newPredName} ({newPred}) → {newSuccName} ({newSucc})");
            }
            _out.WriteLine();
        }

        // Las dos tareas de cada dependencia tienen que existir ya en Dataverse.
        var before = (await _tasks.ReadTasksAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(t => t.Id);
        var usable = new List<PlannedDependency>();
        foreach (var d in plan.Dependencies)
        {
            if (before.ContainsKey(d.Predecessor.TaskId) && before.ContainsKey(d.Successor.TaskId)) usable.Add(d);
            else skipped.Add(new SkippedDependency(d.Source, "una de las tareas no existe todavía en Dataverse"));
        }

        if (omittedUnmet is { Count: > 0 })
        {
            _out.WriteLine("[Unmet links omitted]");
            string Name(int uid) => project.Tasks.FirstOrDefault(t => t.UniqueId == uid)?.Name ?? "?";
            foreach (var o in omittedUnmet)
                Line("Omitted", $"{o.Link.PredecessorUniqueId} ({Name(o.Link.PredecessorUniqueId)}) -> {o.Link.SuccessorUniqueId} ({Name(o.Link.SuccessorUniqueId)}): " +
                                $"omitido: vínculo no cumplido en el MPP con sucesora completada [{o.Detail}]");
            _out.WriteLine();
        }
        Line("Selected", $"{usable.Count} dependencies to apply; {skipped.Count} skipped (of {project.Dependencies.Count} in the JSON)");
        if (_settings.ConvertLags) LagConversionReport.Print(usable, _out);
        foreach (var group in skipped.GroupBy(s => s.Reason))
            Line("Skipped", $"{group.Count()}: {group.Key}" + (group.Count() <= 3 ? " (" + string.Join(", ", group.Select(g => $"{g.Source.PredecessorUniqueId}->{g.Source.SuccessorUniqueId}")) + ")" : string.Empty));

        // Última barrera antes de enviar nada: el conjunto FINAL de vínculos no puede superar los límites de Project Operations.
        EnsureLinkLimits(usable);

        var existing = await _dependencies.GetExistingDependencyIdsAsync(projectId, ct).ConfigureAwait(false);
        foreach (var d in usable.Where(d => existing.Contains(d.DependencyId))) state.CreatedDependencies.Add(d.DependencyId);
        var pending = usable.Where(d => !existing.Contains(d.DependencyId)).ToList();
        Line("Existing", $"{usable.Count - pending.Count} already in Project Operations (not recreated)");

        var created = 0;
        foreach (var batch in pending.Chunk(_settings.TaskBatchSize))
        {
            await PssOperationSets.SendWithDuplicateRetryAsync<PlannedDependency>(batch, async part =>
            {
                await _dependencies.CreateDependenciesAsync(projectId, part.Select(d => DependencyEntityBuilder.Build(d, projectId, _settings)).ToList(), ct).ConfigureAwait(false);
                await _dependencies.WaitForDependencyAsync(part[^1].DependencyId, ct).ConfigureAwait(false);
            }, () => _dependencies.GetExistingDependencyIdsAsync(projectId, ct), d => d.DependencyId, message => Line("WARNING", message)).ConfigureAwait(false);
            foreach (var d in batch) state.CreatedDependencies.Add(d.DependencyId);
            created += batch.Length;
            save();
            Line("Created", $"{created}/{pending.Count}");
        }

        var (snapshots, complete) = await ReadBackDependenciesAsync(projectId, usable, ct).ConfigureAwait(false);
        var (match, difference) = CompareDependencies(usable, snapshots);

        // Efecto de las dependencias en las fechas: Project Operations reprograma las tareas sucesoras.
        var after = await ReadStableTasksAsync(projectId, taskPlan, ct).ConfigureAwait(false);
        var report = ReportTaskMovement(taskPlan, usable, before, after, workingTime);

        _out.WriteLine();
        _out.WriteLine("[Dependencies summary]");
        Line("Dependencies", $"{usable.Count} (MATCH {match}, DIFFERENCE {difference}); skipped {skipped.Count}");
        if (omittedUnmet is { Count: > 0 }) Line("Unmet links omitted", $"{omittedUnmet.Count} (omitido: vínculo no cumplido en el MPP con sucesora completada; unmetLinkPolicy = SkipIfSuccessorCompleted)");
        if (adjustLags)
        {
            var adjusted = usable.Where(d => d.AdjustedFromLagSeconds is not null).ToList();
            var secondsPerDay = _settings.DurationRules.HoursPerDay * 3600m;
            string Days(long seconds) => secondsPerDay > 0 ? (seconds / secondsPerDay).ToString("0.###", CultureInfo.InvariantCulture) : "?";
            _out.WriteLine($"      Lags adjusted to MPP dates : {adjusted.Count}");
            foreach (var d in adjusted)
                Line("WARNING", $"{d.Predecessor.Source.UniqueId} ({d.Predecessor.Source.Name}) -> {d.Successor.Source.UniqueId} ({d.Successor.Source.Name}) " +
                                $"lag MPP {Days(d.AdjustedFromLagSeconds!.Value)} d -> enviado {Days(d.LagSeconds)} d");
        }
        var bridgeMoved = usable.Count(d => d.Source.LinkLimitBridge?.StartsWith("moved", StringComparison.Ordinal) == true);
        var bridgeAdded = usable.Count(d => d.Source.LinkLimitBridge?.StartsWith("added", StringComparison.Ordinal) == true);
        if (bridgeMoved + bridgeAdded > 0)
            Line("Bridge links", $"{taskPlan.Tasks.Count(t => t.Source.LinkLimitBridge is not null)} bridges (puente por límite de vínculos de Project Operations); {bridgeMoved} links moved to bridges, {bridgeAdded} bridge links added");
        Line("Tasks moved", $"{report.Moved} of {taskPlan.Tasks.Count} changed their dates after the dependencies were created");
        Line("Tasks vs MPP", $"MATCH before {report.MatchBefore} -> after {report.MatchAfter} of {taskPlan.Tasks.Count}");
        Line("Moved tasks", $"{report.Moved} (with progress in the MPP {report.WithProgress}; with an unmet link in the MPP {report.WithUnmetLink}; with a constraint {report.WithConstraint}; " +
                            $"cascade {report.WithCascade}; unexplained {report.Unexplained}) - each moved task is counted once, in that order of priority");
        if (!complete) Line("WARNING", "Not every dependency was readable before the read-back timed out.");
        Line("Note", "Differences are observations of what Project Operations calculated (times are UTC as returned); nothing is corrected automatically.");
        return new DependencyImportSummary(usable.Count, skipped.Count, created, usable.Count - pending.Count, match, difference,
            report.Moved, report.MatchBefore, report.MatchAfter, taskPlan.Tasks.Count);
    }

    /// <summary>Aborta (sin enviar ningún lote) si alguna tarea supera 20 vínculos (predecesoras + sucesoras) o el proyecto supera 2.000 vínculos.</summary>
    internal static void EnsureLinkLimits(IReadOnlyList<PlannedDependency> usable)
    {
        var names = new Dictionary<int, string>();
        foreach (var d in usable)
        {
            names.TryAdd(d.Predecessor.Source.UniqueId, d.Predecessor.Source.Name);
            names.TryAdd(d.Successor.Source.UniqueId, d.Successor.Source.Name);
        }
        var over = PlatformLimits.TasksOverLinkLimit(usable.Select(d => (d.Predecessor.Source.UniqueId, d.Successor.Source.UniqueId)), uid => names.GetValueOrDefault(uid));
        var tooMany = usable.Count > PlatformLimits.MaxSuccessorLinksPerProject;
        string Name(int uid) => names.GetValueOrDefault(uid) ?? "?";
        var duplicatePairs = usable.GroupBy(d => (Pred: d.Predecessor.Source.UniqueId, Succ: d.Successor.Source.UniqueId)).Where(g => g.Count() > 1).ToList();
        var cycle = DependencyImportPlanner.FindCycle(usable.Select(d => (d.Predecessor.Source.UniqueId, d.Successor.Source.UniqueId)));
        if (over.Count == 0 && !tooMany && duplicatePairs.Count == 0 && cycle is null) return;

        var lines = new List<string>();
        foreach (var g in duplicatePairs)
            lines.Add($"  Par duplicado {g.Key.Pred} \"{Name(g.Key.Pred)}\" → {g.Key.Succ} \"{Name(g.Key.Succ)}\": {g.Count()} vínculos (Project Operations admite uno por par).");
        if (cycle is not null) lines.Add($"  Ciclo de dependencias: {DependencyImportPlanner.FormatCycle(cycle, Name)}.");
        if (tooMany) lines.Add($"El proyecto tiene {usable.Count} vínculos y el límite es {PlatformLimits.MaxSuccessorLinksPerProject}.");
        foreach (var t in over)
            lines.Add($"  UniqueId {t.UniqueId} \"{t.Name}\": {t.Predecessors} predecesoras + {t.Successors} sucesoras = {t.Total} vínculos (límite {PlatformLimits.MaxLinksPerTask}).");
        throw new CalendarImportException(ImportExitCodes.PlatformLimits, DependencyImportPlanner.Stage,
            "No se envía ninguna dependencia: el conjunto final de vínculos no es válido para Project Operations (límites, pares duplicados o ciclos)." + Environment.NewLine + string.Join(Environment.NewLine, lines));
    }

    private async Task<(Dictionary<Guid, DependencySnapshot> Snapshots, bool Complete)> ReadBackDependenciesAsync(Guid projectId, List<PlannedDependency> planned, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(_settings.TaskReadbackTimeoutSeconds);
        while (true)
        {
            var all = (await _dependencies.ReadDependenciesAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(s => s.Id);
            var ready = planned.All(p => all.ContainsKey(p.DependencyId));
            if (ready || DateTime.UtcNow >= deadline) return (all, ready);
            await _delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    private (int Match, int Difference) CompareDependencies(List<PlannedDependency> planned, Dictionary<Guid, DependencySnapshot> snapshots)
    {
        int match = 0, difference = 0, printedMatches = 0;
        foreach (var d in planned)
        {
            snapshots.TryGetValue(d.DependencyId, out var po);
            var reasons = new List<string>();
            if (po is null) reasons.Add("not found in Project Operations");
            else
            {
                if (po.PredecessorTaskId != d.Predecessor.TaskId) reasons.Add("predecessor");
                if (po.SuccessorTaskId != d.Successor.TaskId) reasons.Add("successor");
                // Comparar usando msdyn_projecttaskdependencylinktype (MS Project enum)
                var expectedMsType = DependencyImportPlanner.MsProjectLinkType(d.LinkTypeKey);
                if (po.MsProjectLinkType != expectedMsType) reasons.Add("type");
                if ((po.LagSeconds ?? 0) != d.LagSeconds) reasons.Add("lag");
            }
            var isMatch = reasons.Count == 0;
            if (isMatch) match++; else difference++;
            // Con muchas dependencias solo se detallan las diferencias; los lags ajustados a las fechas del MPP se detallan siempre.
            if (isMatch && d.AdjustedFromLagSeconds is null && ++printedMatches > MaxDetailedMatchBlocks) continue;

            _out.WriteLine();
            _out.WriteLine("[Dependency]");
            Line("MPP RelationUniqueID", d.Source.RelationUniqueId.ToString());
            if (d.Source.LinkLimitBridge is not null) Line("Bridge by links", $"puente por límite de vínculos de Project Operations ({d.Source.LinkLimitBridge})");
            Line("Predecessor", $"{d.Predecessor.Source.UniqueId} ({d.Predecessor.Source.Name})");
            Line("Successor", $"{d.Successor.Source.UniqueId} ({d.Successor.Source.Name})");
            Line("MPP Type", $"{d.Source.RelationType} -> {DependencyImportPlanner.LinkTypeDisplayText(d.LinkTypeKey)} ({d.LinkTypeKey} = {d.LinkTypeValue})");
            Line("MPP Lag", $"{d.Source.LagValue.ToString(CultureInfo.InvariantCulture)} {d.Source.LagUnits} -> {d.LagSeconds} s sent" +
                            (d.OriginalLagSeconds is { } originalLag ? $" (converted from {originalLag} s)" : string.Empty));
            if (d.AdjustedFromLagSeconds is { } adjustedFrom)
                Line("Lag adjusted", $"{adjustedFrom} s -> {d.LagSeconds} s (vínculo no cumplido en el MPP con sucesora sin empezar; se respetan las fechas del MPP)");
            Line("Project Operations ID", d.DependencyId.ToString("D"));
            var expectedMsProjectType = DependencyImportPlanner.MsProjectLinkType(d.LinkTypeKey);
            Line("PO Type", po?.MsProjectLinkType is { } mlT ? $"{GetLinkTypeTextFromMsProject(mlT)} ({mlT}) [msdyn_linktype={po.LinkType}]" : "-");
            Line("PO Lag", po?.LagSeconds is { } lag ? $"{lag} s" : (po is null ? "-" : "0 s"));
            Line("Result", isMatch ? "MATCH" : $"DIFFERENCE ({string.Join(", ", reasons)})");
        }
        if (printedMatches > MaxDetailedMatchBlocks) Line("Note", $"{printedMatches - MaxDetailedMatchBlocks} more MATCH dependencies not detailed (only differences are listed beyond {MaxDetailedMatchBlocks}).");
        return (match, difference);
    }

    private static string GetLinkTypeTextFromMsProject(int msProjectType) => msProjectType switch
    {
        0 => "FF",
        1 => "FS",
        2 => "SF",
        3 => "SS",
        _ => msProjectType.ToString(CultureInfo.InvariantCulture)
    };

    /// <summary>Project Operations recalcula las fechas de forma asíncrona: se lee hasta que dos lecturas seguidas coinciden.</summary>
    private async Task<Dictionary<Guid, TaskSnapshot>> ReadStableTasksAsync(Guid projectId, TaskPlan plan, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(_settings.TaskReadbackTimeoutSeconds);
        Dictionary<Guid, TaskSnapshot>? previous = null;
        while (true)
        {
            var current = (await _tasks.ReadTasksAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(t => t.Id);
            if (previous is not null && plan.Tasks.All(t => Same(previous, current, t.TaskId))) return current;
            if (DateTime.UtcNow >= deadline) return current;
            previous = current;
            await _delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    private static bool Same(Dictionary<Guid, TaskSnapshot> a, Dictionary<Guid, TaskSnapshot> b, Guid id)
        => a.TryGetValue(id, out var x) && b.TryGetValue(id, out var y) && x.Start == y.Start && x.End == y.End;

    private sealed record MovementReport(int Moved, int MatchBefore, int MatchAfter, int WithProgress, int WithUnmetLink, int WithConstraint, int WithCascade, int Unexplained);

    private static bool HasConstraint(MppTask t)
        => !string.IsNullOrWhiteSpace(t.ConstraintType)
           && !t.ConstraintType.Replace("_", string.Empty).Equals("AsSoonAsPossible", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Vínculos entrantes de la tarea que NO se cumplen por fechas en el MPP (FS: la sucesora empieza antes de que acabe la predecesora, etc.).
    /// Indica fechas reales/avance: MS Project las conserva aunque el vínculo no se cumpla. Misma comprobación que unmetLinkPolicy: retardo del MPP en tiempo laborable del calendario del proyecto.
    /// </summary>
    private static List<string> UnmetIncomingLinks(MppTask successor, IEnumerable<PlannedDependency> incoming, ProjectWorkingTime? workingTime)
    {
        var unmet = new List<string>();
        foreach (var d in incoming)
        {
            if (MppLinkChecker.Unmet(successor, d.Predecessor.Source, d.LinkTypeKey, d.MppLagSeconds, MppLinkChecker.ToleranceMinutes, workingTime) is { } u)
                unmet.Add($"{d.Predecessor.Source.UniqueId} {u.Label} ({Fmt(u.Successor)} < {Fmt(u.Required)})");
        }
        return unmet;
    }

    private MovementReport ReportTaskMovement(TaskPlan plan, IReadOnlyList<PlannedDependency> dependencies, Dictionary<Guid, TaskSnapshot> before, Dictionary<Guid, TaskSnapshot> after,
        ProjectWorkingTime? workingTime)
    {
        var incomingBySuccessor = dependencies.GroupBy(d => d.Successor.TaskId).ToDictionary(g => g.Key, g => g.AsEnumerable());
        int withProgress = 0, withUnmet = 0, withConstraint = 0, withCascade = 0, unexplained = 0;
        // Tareas que se movieron: base de la categoría "cascade" (una predecesora movida, directa o a través de un resumen, arrastra a la sucesora).
        var movedUids = plan.Tasks
            .Where(t => before.TryGetValue(t.TaskId, out var pb) && after.TryGetValue(t.TaskId, out var pa) && (pb.Start != pa.Start || pb.End != pa.End))
            .Select(t => t.Source.UniqueId).ToHashSet();
        var parentOf = plan.Tasks.ToDictionary(t => t.Source.UniqueId, t => t.Source.ParentUniqueId);
        var linksBySuccessor = dependencies.SelectMany(d => new[] { (Key: d.Successor.Source.UniqueId, Link: d), (Key: d.Source.SuccessorUniqueId, Link: d) })
            .GroupBy(x => x.Key).ToDictionary(g => g.Key, g => g.Select(x => x.Link).Distinct().ToList());
        List<int> MovedPredecessors(int uid)
        {
            // Predecesoras de la tarea y de sus resúmenes ascendentes (un vínculo al resumen afecta a sus subtareas) que se han movido.
            var result = new List<int>();
            var seen = new HashSet<int>();
            for (var current = uid; current != 0 && seen.Add(current); current = parentOf.GetValueOrDefault(current))
                if (linksBySuccessor.TryGetValue(current, out var links))
                    foreach (var d in links)
                        foreach (var pu in new[] { d.Predecessor.Source.UniqueId, d.Source.PredecessorUniqueId })
                            if (pu != uid && movedUids.Contains(pu) && !result.Contains(pu)) result.Add(pu);
            return result;
        }
        const int timeZoneCode = 105;  // Madrid
        const int toleranceMinutes = 5; // Tolerancia para diferencias de minutos (Project Operations a veces añade 1-2 min)
        int moved = 0, matchBefore = 0, matchAfter = 0;
        _out.WriteLine();
        _out.WriteLine("[Tasks moved by the dependencies]");
        foreach (var task in plan.Tasks)
        {
            before.TryGetValue(task.TaskId, out var b);
            after.TryGetValue(task.TaskId, out var a);
            var s = task.Source;
            var matchedBefore = DatesMatch(s, b, timeZoneCode, toleranceMinutes);
            var matchedAfter = DatesMatch(s, a, timeZoneCode, toleranceMinutes);
            if (matchedBefore) matchBefore++;
            if (matchedAfter) matchAfter++;
            if (b is null || a is null || (b.Start == a.Start && b.End == a.End)) continue;
            moved++;
            _out.WriteLine();
            _out.WriteLine("[Task]");
            Line("MPP UniqueID", s.UniqueId.ToString());
            Line("Name", s.Name);
            Line("MPP Start / Finish", $"{Fmt(s.Start)} / {Fmt(s.Finish)}");
            Line("PO before", b is null ? "-" : $"{FmtWithLocal(b.Start, b.Start is { } bs ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(bs, timeZoneCode) : null)} / {FmtWithLocal(b.End, b.End is { } be ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(be, timeZoneCode) : null)}");
            Line("PO after", a is null ? "-" : $"{FmtWithLocal(a.Start, a.Start is { } als ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(als, timeZoneCode) : null)} / {FmtWithLocal(a.End, a.End is { } ae ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(ae, timeZoneCode) : null)}");
            var progress = s.PercentComplete is { } pc && pc > 0;
            var unmet = incomingBySuccessor.TryGetValue(task.TaskId, out var incoming) ? UnmetIncomingLinks(s, incoming, workingTime) : [];
            var constrained = HasConstraint(s);
            Line("MPP PercentComplete", s.PercentComplete is { } pcv ? $"{pcv.ToString("0.##", CultureInfo.InvariantCulture)} %" : "-");
            Line("MPP Constraint", constrained ? $"{s.ConstraintType}{(s.ConstraintDate is { } cdv ? " " + Fmt(cdv) : string.Empty)}" : "-");
            Line("MPP unmet links", unmet.Count == 0 ? "none" : string.Join("; ", unmet));
            string explanation;
            if (progress) { withProgress++; explanation = "progress in the MPP (actual dates kept by MS Project; Project Operations does not receive the progress)"; }
            else if (unmet.Count > 0) { withUnmet++; explanation = "incoming link not met by dates in the MPP (actual dates / progress)"; }
            else if (constrained) { withConstraint++; explanation = "constraint in the MPP"; }
            else if (MovedPredecessors(s.UniqueId) is { Count: > 0 } movedPreds)
            {
                withCascade++;
                explanation = $"cascade: no explanation of its own, but predecessor(s) {string.Join(", ", movedPreds.Take(6))}{(movedPreds.Count > 6 ? ", ..." : string.Empty)} (direct or through its summary) moved";
            }
            else { unexplained++; explanation = "no explanation found in the MPP data"; }
            Line("Explanation", explanation);
            Line("Result vs MPP", matchedAfter ? (matchedBefore ? "MATCH (unchanged result)" : "MATCH (now matches the MPP)") : (matchedBefore ? "DIFFERENCE (it matched before)" : "DIFFERENCE"));
        }
        if (moved == 0) Line("Result", "no task changed its dates");
        return new MovementReport(moved, matchBefore, matchAfter, withProgress, withUnmet, withConstraint, withCascade, unexplained);
    }

    private static string FmtWithLocal(DateTime? utc, DateTime? local)
    {
        if (utc is null) return "-";
        return local is { } l ? $"{Fmt(l)} ({Fmt(utc)})" : Fmt(utc);
    }

    private static bool DatesMatch(MppTask task, TaskSnapshot? po, int timeZoneCode, int toleranceMinutes)
    {
        if (po is null || po.Start is not { } ps || po.End is not { } pe) return false;
        
        // Convertir fechas de Dataverse (UTC) a hora local para comparar con MPP
        var poStartLocal = TimeZoneHelper.ConvertUtcToLocal(ps, timeZoneCode);
        var poEndLocal = TimeZoneHelper.ConvertUtcToLocal(pe, timeZoneCode);
        
        // Comparar fecha y hora al minuto con tolerancia
        if (task.Start is { } ms)
        {
            var diff_minutes = Math.Abs((ms - poStartLocal).TotalMinutes);
            if (diff_minutes > toleranceMinutes) return false;
        }
        if (task.Finish is { } mf)
        {
            var diff_minutes = Math.Abs((mf - poEndLocal).TotalMinutes);
            if (diff_minutes > toleranceMinutes) return false;
        }
        return true;
    }

    private static string Fmt(DateTime? value) => value is { } v ? v.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) + (v.Kind == DateTimeKind.Utc ? "Z" : string.Empty) : "-";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-22}: {value}");
}

/// <summary>Lectura/escritura de dependencias en Dataverse con los nombres del importador existente (OperationSet + msdyn_PssCreateV2).</summary>
public sealed class DataverseProjectDependencyService : IProjectDependencyService
{
    private readonly DataverseClient _client;
    private readonly CalendarImportSettings _settings;
    private Guid _lastOperationSetId;

    public DataverseProjectDependencyService(DataverseClient client, CalendarImportSettings settings)
    {
        _client = client;
        _settings = settings;
    }

    public async Task<IReadOnlySet<Guid>> GetExistingDependencyIdsAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_projecttaskdependencies?$select=msdyn_projecttaskdependencyid&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var set = new HashSet<Guid>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskdependencyid"]?.GetValue<string>(), out var id)) set.Add(id);
        return set;
    }

    public async Task CreateDependenciesAsync(Guid projectId, IReadOnlyList<JsonObject> entities, CancellationToken ct)
    {
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = $"Importación MPP: crear {entities.Count} dependencias"
        }, ct).ConfigureAwait(false);
        _lastOperationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(_lastOperationSetId, $"crear {entities.Count} dependencias");

        var array = new JsonArray();
        foreach (var entity in entities) array.Add(entity);
        await _client.PostActionAsync("msdyn_PssCreateV2", new JsonObject
        {
            ["EntityCollection"] = array,
            ["OperationSetId"] = _lastOperationSetId.ToString("D")
        }, ct).ConfigureAwait(false);
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = _lastOperationSetId.ToString("D") }, ct).ConfigureAwait(false);
    }

    public Task WaitForDependencyAsync(Guid dependencyId, CancellationToken ct)
        => PssOperationSets.WaitForRecordOrFailureAsync(_client, _lastOperationSetId, "msdyn_projecttaskdependencies", dependencyId, _settings.OperationSetTimeoutSeconds, ct);

    public async Task<IReadOnlyList<DependencySnapshot>> ReadDependenciesAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync(
            $"msdyn_projecttaskdependencies?$select=msdyn_projecttaskdependencyid,_msdyn_predecessortask_value,_msdyn_successortask_value,{_settings.DependencyLinkTypeAttribute},msdyn_projecttaskdependencylinktype,{_settings.DependencyLagAttribute}&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var list = new List<DependencySnapshot>();
        foreach (var item in response["value"] as JsonArray ?? [])
        {
            if (!Guid.TryParse(item?["msdyn_projecttaskdependencyid"]?.GetValue<string>(), out var id)) continue;
            list.Add(new DependencySnapshot(id,
                Guid.TryParse(item!["_msdyn_predecessortask_value"]?.GetValue<string>(), out var pred) ? pred : null,
                Guid.TryParse(item["_msdyn_successortask_value"]?.GetValue<string>(), out var succ) ? succ : null,
                item[_settings.DependencyLinkTypeAttribute] is JsonValue t && t.TryGetValue<int>(out var linkType) ? linkType : null,
                item["msdyn_projecttaskdependencylinktype"] is JsonValue ml && ml.TryGetValue<int>(out var msLinkType) ? msLinkType : null,
                item[_settings.DependencyLagAttribute] is JsonValue l && l.TryGetValue<long>(out var lag) ? lag : null));
        }
        return list;
    }
}
