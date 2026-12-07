namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Política para tareas con más de 20 vínculos (predecesoras + sucesoras): Stop (por defecto) o Bridge.</summary>
public static class ManyLinksPolicy
{
    public const string Stop = "Stop";
    public const string Bridge = "Bridge";
}

/// <summary>Un hito puente creado: lado (successors/predecessors), tipo del vínculo entre la original y el puente y nº de vínculos que mueve.</summary>
public sealed record LinkBridgeInfo(int UniqueId, string Name, string Side, string BridgeLink, int MovedLinks);

/// <summary>Una tarea con demasiados vínculos que se resolvió con puentes.</summary>
public sealed record LinkBridgeTask(int UniqueId, string Name, int Predecessors, int Successors, int DirectLinks, IReadOnlyList<LinkBridgeInfo> Bridges);

/// <summary>Una tarea con demasiados vínculos que no se pudo resolver; sigue siendo una violación (Stop).</summary>
public sealed record LinkBridgeUnresolved(int UniqueId, string Name, string Reason);

/// <summary>
/// manyLinksPolicy = Bridge: una tarea no resumen con más de 20 vínculos conserva en la original sus vínculos del otro lado y los que quepan del lado grande;
/// el resto cuelga de hitos puente de 0 días bajo el mismo padre ("nombre (vínculos k/N)"), cada uno con 1 vínculo hacia/desde la original y hasta 19 del lado grande.
/// Los vínculos movidos conservan tipo y retardo, así que las fechas que exigen no cambian:
///  - sucesoras FS/FF cuelgan de un puente enlazado FS lag 0 desde la original (el puente cae en su fin); SS/SF, de un puente SS lag 0 (cae en su inicio);
///  - predecesoras FS/SS entran a un puente que enlaza FS lag 0 a la original; FF/SF, a un puente que enlaza FF lag 0.
/// Se agrupa por esas dos clases, de modo que siempre se mantienen los tipos exactos. Si ni así cabe (p. ej. demasiados vínculos en los dos lados), la tarea queda
/// como violación. Se trabaja sobre el modelo del JSON antes de crear nada; UniqueId del puente = 1.600.000.000 + UniqueId*100 + k (la tarea original necesita
/// UniqueId &lt; 5.000.000 y Guid); sin asignaciones. Si la política Split también se usa, este paso va ANTES de partir las tareas largas.
/// </summary>
public static class ManyLinksBridger
{
    private const int BridgeBase = 1_600_000_000;
    private const int MaxPerBridge = PlatformLimits.MaxLinksPerTask - 1;

    public static int BridgeUniqueId(int uniqueId, int k) => BridgeBase + uniqueId * 100 + k;

    private static int Chunks(int n) => (n + MaxPerBridge - 1) / MaxPerBridge;

    /// <summary>Reparto mínimo de puentes: cuántos de cada clase se dejan directos (d0, d1) y cuántos puentes hacen falta, con d0 + d1 + puentes &lt;= free.</summary>
    private static (int D0, int D1, int Bridges)? PlanSide(int n0, int n1, int free)
    {
        (int D0, int D1, int Bridges)? best = null;
        for (var d0 = 0; d0 <= n0; d0++)
            for (var d1 = 0; d1 <= n1; d1++)
            {
                var b = Chunks(n0 - d0) + Chunks(n1 - d1);
                if (d0 + d1 + b > free) continue;
                if (best is null || b < best.Value.Bridges || (b == best.Value.Bridges && d0 + d1 > best.Value.D0 + best.Value.D1)) best = (d0, d1, b);
            }
        return best;
    }

    public static (MppProject Project, List<LinkBridgeTask> Bridged, List<LinkBridgeUnresolved> Unresolved) Apply(MppProject project)
    {
        var tasksByUid = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var links = project.Dependencies.ToList();
        bool Counts(MppDependency d) => tasksByUid.ContainsKey(d.PredecessorUniqueId) && tasksByUid.ContainsKey(d.SuccessorUniqueId);
        var over = links.Where(Counts).SelectMany(d => new[] { d.PredecessorUniqueId, d.SuccessorUniqueId }).GroupBy(u => u)
            .Where(g => g.Count() > PlatformLimits.MaxLinksPerTask).Select(g => g.Key).OrderBy(u => u).ToList();
        var bridged = new List<LinkBridgeTask>();
        var unresolved = new List<LinkBridgeUnresolved>();
        if (over.Count == 0) return (project, bridged, unresolved);

        var before = new Dictionary<int, List<MppTask>>();
        var after = new Dictionary<int, List<MppTask>>();
        foreach (var uid in over)
        {
            var t = tasksByUid[uid];
            var preds = links.Where(d => Counts(d) && d.SuccessorUniqueId == uid).OrderBy(d => d.RelationUniqueId).ToList();
            var succs = links.Where(d => Counts(d) && d.PredecessorUniqueId == uid).OrderBy(d => d.RelationUniqueId).ToList();
            if (preds.Count + succs.Count <= PlatformLimits.MaxLinksPerTask) continue;           // ya lo resolvió el puenteo de otra tarea
            if (t.IsSummary) { unresolved.Add(new(uid, t.Name, "es una tarea resumen: sus vínculos se sustituyen por los de sus subtareas y no se puede puentear")); continue; }
            if (t.UniqueId >= 5_000_000 || t.Guid is null) { unresolved.Add(new(uid, t.Name, "necesita Guid y UniqueId < 5.000.000 para derivar los ids de los puentes")); continue; }

            // Lado sucesoras: clase 0 = FS/FF (puente FS), clase 1 = SS/SF (puente SS). Lado predecesoras: clase 0 = FS/SS (puente FS), clase 1 = FF/SF (puente FF).
            static bool SuccClass0(MppDependency d) => d.RelationType is "FinishStart" or "FinishFinish";
            static bool PredClass0(MppDependency d) => d.RelationType is "FinishStart" or "StartStart";
            var succPlan = PlanSide(succs.Count(SuccClass0), succs.Count(d => !SuccClass0(d)), PlatformLimits.MaxLinksPerTask - preds.Count);
            var predPlan = PlanSide(preds.Count(PredClass0), preds.Count(d => !PredClass0(d)), PlatformLimits.MaxLinksPerTask - succs.Count);
            if (succPlan is null && predPlan is null)
            {
                unresolved.Add(new(uid, t.Name, $"{preds.Count} predecesoras y {succs.Count} sucesoras: ni puenteando un solo lado cabe en {PlatformLimits.MaxLinksPerTask} vínculos (puentear los dos lados no está soportado)"));
                continue;
            }
            var bridgeSuccessors = predPlan is null || (succPlan is not null && succPlan.Value.Bridges <= predPlan.Value.Bridges);
            var plan = bridgeSuccessors ? succPlan!.Value : predPlan!.Value;
            var side = bridgeSuccessors ? succs : preds;
            var isClass0 = bridgeSuccessors ? (Func<MppDependency, bool>)SuccClass0 : PredClass0;
            var groups = new[] { (Class0: true, Items: side.Where(isClass0).ToList(), Direct: plan.D0), (Class0: false, Items: side.Where(d => !isClass0(d)).ToList(), Direct: plan.D1) };

            var info = new List<LinkBridgeInfo>();
            var k = 0;
            foreach (var (class0, items, direct) in groups)
            {
                foreach (var chunk in items.Skip(direct).Chunk(MaxPerBridge))
                {
                    k++;
                    var bridgeUid = BridgeUniqueId(uid, k);
                    // Fecha de referencia del puente: donde cae según el tipo de vínculo con la original.
                    DateTime? at = bridgeSuccessors ? (class0 ? t.Finish : t.Start) : (class0 ? t.Start : t.Finish);
                    var bridgeLink = bridgeSuccessors ? (class0 ? "FinishStart" : "StartStart") : (class0 ? "FinishStart" : "FinishFinish");
                    var label = $"{(bridgeSuccessors ? "successors" : "predecessors")} of {uid}";
                    var bridge = t with
                    {
                        UniqueId = bridgeUid,
                        Guid = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{t.Guid:D}:bridge:{k}"),
                        IsSummary = false, IsMilestone = true, Start = at, Finish = at,
                        DurationValue = 0m, DurationUnits = "Days", PercentComplete = null, Notes = null, WorkHours = null,
                        ConstraintType = null, ConstraintDate = null, IsSplit = false, SplitReason = null, Splits = [], DurationLimitSplit = null,
                        LinkLimitBridge = $"{label}; moves {chunk.Length} links"
                    };
                    tasksByUid[bridgeUid] = bridge;
                    (bridgeSuccessors ? after : before).TryAdd(uid, []);
                    (bridgeSuccessors ? after : before)[uid].Add(bridge);
                    info.Add(new LinkBridgeInfo(bridgeUid, string.Empty, label.Split(' ')[0], bridgeLink, chunk.Length));

                    links.Add(new MppDependency
                    {
                        RelationUniqueId = bridgeUid,
                        PredecessorUniqueId = bridgeSuccessors ? uid : bridgeUid,
                        SuccessorUniqueId = bridgeSuccessors ? bridgeUid : uid,
                        RelationType = bridgeLink, LagValue = 0m, LagUnits = "Days",
                        LinkLimitBridge = $"added: {(bridgeSuccessors ? $"{uid} -> bridge {bridgeUid}" : $"bridge {bridgeUid} -> {uid}")}"
                    });
                    foreach (var d in chunk)
                    {
                        var i = links.IndexOf(d);
                        links[i] = bridgeSuccessors
                            ? d with { PredecessorUniqueId = bridgeUid, LinkLimitBridge = $"moved: now leaves from bridge {bridgeUid} (original predecessor {uid})" }
                            : d with { SuccessorUniqueId = bridgeUid, LinkLimitBridge = $"moved: now enters bridge {bridgeUid} (original successor {uid})" };
                    }
                }
            }

            // Nombres "<nombre> (vínculos k/N)": N se conoce solo al final.
            var total = k;
            var renamed = new List<LinkBridgeInfo>();
            for (var j = 1; j <= total; j++)
            {
                var bridgeUid = BridgeUniqueId(uid, j);
                var name = $"{t.Name} (vínculos {j}/{total})";
                tasksByUid[bridgeUid] = tasksByUid[bridgeUid] with { Name = name };
                var list = after.GetValueOrDefault(uid)?.Any(b => b.UniqueId == bridgeUid) == true ? after[uid] : before[uid];
                list[list.FindIndex(b => b.UniqueId == bridgeUid)] = tasksByUid[bridgeUid];
                renamed.Add(info[j - 1] with { Name = name });
            }
            bridged.Add(new LinkBridgeTask(uid, t.Name, preds.Count, succs.Count, plan.D0 + plan.D1, renamed));
        }

        if (bridged.Count == 0) return (project, bridged, unresolved);

        var tasks = new List<MppTask>();
        var offset = 0;                                                    // desplaza el Id (orden visible) de las tareas siguientes para dejar hueco a los puentes
        foreach (var t in project.Tasks.OrderBy(t => t.Id))
        {
            var id = t.Id + offset;
            foreach (var b in before.GetValueOrDefault(t.UniqueId) ?? []) tasks.Add(b with { Id = id++ });
            tasks.Add(t with { Id = id++ });
            foreach (var b in after.GetValueOrDefault(t.UniqueId) ?? []) tasks.Add(b with { Id = id++ });
            offset = id - t.Id - 1;
        }
        return (project with { Tasks = tasks, Dependencies = links }, bridged, unresolved);
    }
}
