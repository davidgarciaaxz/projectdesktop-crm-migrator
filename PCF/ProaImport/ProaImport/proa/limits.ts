/**
 * Pure replica (no React, no PCF) of the pre-validation the C# importer runs before creating anything:
 * ProaMapper.MapDependencies + ResolveLinkLimits = DependencyImportPlanner.SubstituteSummaryLinks (SummaryLinkResolver, DeduplicateByPair)
 * + ManyLinksBridger.Apply + PlatformLimits.Validate + DependencyImportPlanner.FindCycle, in that order.
 *
 * Differences with C# that cannot be replicated here (the data is not in the PROA payload or is not known at analysis time):
 *  - PlatformLimits leaf/summary duration, task dates, project duration and project start/finish date: the PROA payload has fixed durations
 *    (1 day, or 0 for milestones) and no task dates, and the project start date is chosen later in the form.
 *  - TaskImportPlanner.Build (task selection TaskMaxCount/TaskUniqueIds): every task of the payload is assumed to be imported.
 *  - Bridge tasks need a Guid in C#; the PROA tasks always get one (deterministic from the file hash), so only UniqueId < 5,000,000 is checked.
 *  - Link types: the C# mapper sends every PROA link as FinishStart (the payload type is only informative), so every link is FS here too.
 */

export const MAX_TASKS = 3000;
export const MAX_OUTLINE_LEVELS = 10;
export const MAX_LINKS_PER_TASK = 20;
export const MAX_LINKS_PER_PROJECT = 2000;
const BRIDGE_BASE = 1_600_000_000;
const MAX_PER_BRIDGE = MAX_LINKS_PER_TASK - 1;
const MAX_BRIDGEABLE_UID = 5_000_000;

export type LimitLinkType = "FS" | "SS" | "FF" | "SF";

/** Task as the PCF stores it in proa-payload.json. */
export interface LimitTaskInput {
    uid: number;
    parentUid: number | null;
    level: number;
    name: string;
    summary: boolean;
    milestone: boolean;
}

/** Dependency as the PCF stores it in proa-payload.json. */
export interface LimitDependencyInput {
    predecessorUid: number;
    successorUid: number;
    type: string;
    lagMinutes: number;
}

export interface LimitOptions {
    /** options.summaryLinks = "skip": links with a summary task are dropped before anything else. */
    skipSummaryLinks?: boolean;
}

export interface LimitTask extends LimitTaskInput {
    /** True for the 0-day milestones added to bridge tasks with more than 20 links. */
    bridge: boolean;
}

export interface LimitLink {
    predecessorUid: number;
    successorUid: number;
    type: LimitLinkType;
    lagMinutes: number;
    /** Indexes (in the input dependencies) of the original plan links this final link comes from; empty for the link to a bridge. */
    origins: number[];
}

/** A finding. `rule` selects the resx texts (Limit_<rule>_Title / Limit_<rule>_Item); `params` fill the item text. */
export interface LimitIssue {
    rule: string;
    params: string[];
    /** Resx key (and its params) of why a task with too many links could not be bridged. */
    reason?: { key: string; params: string[] };
    /** Extra lines, e.g. the original plan links behind a cycle. */
    details?: string[];
}

export interface LinkLimits {
    /** Final tasks (original ones plus bridges) in plan order. */
    tasks: LimitTask[];
    links: LimitLink[];
    finalTasks: number;
    bridgesAdded: number;
    /** Dependencies of the payload. */
    inputLinks: number;
    /** Links whose summary endpoint was replaced by a subtask and that survive in the final set. */
    substituted: number;
    /** Links dropped because they repeat a pair (exact repeats + the pair rule FS > SS > FF > SF, longest lag). */
    duplicates: number;
    /** Links dropped because, after replacing the summary, predecessor and successor are the same task. */
    selfLinks: number;
    /** Links dropped because they join a summary with one of its own descendants. */
    hierarchyDiscarded: number;
    /** duplicates + selfLinks + hierarchyDiscarded: everything dropped after the payload (inputLinks - finalLinks + bridge links added). */
    discarded: number;
    finalLinks: number;
    maxLinksPerTask: number;
    levels: number;
    /** Violations that block the import. */
    errors: LimitIssue[];
    warnings: LimitIssue[];
}

interface WTask extends LimitTaskInput {
    parent: number;
    bridge: boolean;
}

interface Link {
    rel: number;
    p: number;
    s: number;
    type: LimitLinkType;
    lag: number;
    origins: number[];
}

const TYPE_RANK: Record<LimitLinkType, number> = { FS: 0, SS: 1, FF: 2, SF: 3 };

function lagText(minutes: number): string {
    return `${Number(minutes.toFixed(2))} min`;
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// SummaryLinkResolver
// ----------------------------------------------------------------------------------------------------------------------------------------

class SummaryLinkResolver {
    private readonly byUid = new Map<number, WTask>();
    private readonly children = new Map<number, WTask[]>();
    private readonly successorsOf = new Map<number, number[]>();
    private readonly predecessorsOf = new Map<number, number[]>();
    private readonly closure = new Map<number, Set<number>>();
    private readonly discarded = new Set<Link>();
    private readonly fallbackWarned = new Set<number>();
    readonly discardIssues: LimitIssue[] = [];
    readonly fallbackIssues: LimitIssue[] = [];
    private readonly noExclusions: ReadonlySet<number> = new Set<number>();

    constructor(tasks: WTask[], links: Link[]) {
        tasks.forEach((t) => {
            if (!this.byUid.has(t.uid)) this.byUid.set(t.uid, t);
            const list = this.children.get(t.parent);
            if (list) list.push(t);
            else this.children.set(t.parent, [t]);
        });
        links.forEach((d) => this.classifyHierarchyLink(d));
        links.forEach((d) => {
            if (this.discarded.has(d)) return;
            this.push(this.successorsOf, d.p, d.s);
            this.push(this.predecessorsOf, d.s, d.p);
        });
    }

    private push(map: Map<number, number[]>, key: number, value: number): void {
        const list = map.get(key);
        if (list) list.push(value);
        else map.set(key, [value]);
    }

    isDiscarded(d: Link): boolean {
        return this.discarded.has(d);
    }

    tryGet(uid: number): WTask | undefined {
        return this.byUid.get(uid);
    }

    private classifyHierarchyLink(d: Link): void {
        const pred = this.byUid.get(d.p);
        const succ = this.byUid.get(d.s);
        if (!pred || !succ) return;
        const ancestorToDescendant = pred.summary && this.isWithin(succ.uid, pred.uid);
        const descendantToAncestor = succ.summary && this.isWithin(pred.uid, succ.uid);
        if (!ancestorToDescendant && !descendantToAncestor) return;
        this.discarded.add(d);
        const params = [String(pred.uid), pred.name, String(succ.uid), succ.name];
        if (ancestorToDescendant) {
            const closing = this.closure.get(pred.uid) ?? new Set<number>();
            closing.add(succ.uid);
            this.closure.set(pred.uid, closing);
            this.discardIssues.push({ rule: "HierarchyClosing", params });
        } else this.discardIssues.push({ rule: "HierarchyDiscarded", params });
    }

    /** The task is a descendant (direct or indirect) of the summary. */
    private isWithin(taskUid: number, summaryUid: number): boolean {
        const visited = new Set<number>();
        let current = this.byUid.get(taskUid);
        while (current && current.parent > 0 && !visited.has(current.uid)) {
            visited.add(current.uid);
            if (current.parent === summaryUid) return true;
            current = this.byUid.get(current.parent);
        }
        return false;
    }

    private isExcluded(taskUid: number, excluded: ReadonlySet<number>): boolean {
        if (excluded.size === 0) return false;
        const visited = new Set<number>();
        let current = this.byUid.get(taskUid);
        while (current && !visited.has(current.uid)) {
            visited.add(current.uid);
            if (excluded.has(current.uid)) return true;
            current = this.byUid.get(current.parent);
        }
        return false;
    }

    private withClosureOf(excluded: ReadonlySet<number>, summaryUid: number): ReadonlySet<number> {
        const own = this.closure.get(summaryUid);
        if (!own) return excluded;
        const merged = new Set<number>();
        excluded.forEach((u) => merged.add(u));
        own.forEach((u) => merged.add(u));
        return merged;
    }

    finalSubtask(task: WTask): WTask {
        if (!task.summary) return task;
        const result = this.final(task, this.closure.get(task.uid) ?? this.noExclusions, true);
        if (result) return result;
        const fallback = this.final(task, this.noExclusions, false) ?? task;
        if (!this.fallbackWarned.has(task.uid)) {
            this.fallbackWarned.add(task.uid);
            this.fallbackIssues.push({ rule: "SummaryFallback", params: [String(task.uid), task.name, String(fallback.uid), fallback.name] });
        }
        return fallback;
    }

    private final(task: WTask, excluded: ReadonlySet<number>, useClosure: boolean): WTask | null {
        if (!task.summary) return task;
        const all = this.children.get(task.uid) ?? [];
        if (all.length === 0) return task;
        const kids = excluded.size === 0 ? all : all.filter((c) => !this.isExcluded(c.uid, excluded));
        if (kids.length === 0) return null;
        let last: WTask | null = null;
        for (const child of kids) {
            const inner = this.final(child, useClosure ? this.withClosureOf(excluded, child.uid) : excluded, useClosure);
            const successors = this.successorsOf.get(child.uid) ?? [];
            const hasSuccessorInside = successors.some((s) => this.isWithin(s, task.uid) && !this.isExcluded(s, excluded));
            if (inner && !hasSuccessorInside) last = inner;
        }
        return last ?? kids[kids.length - 1];
    }

    initialSubtask(task: WTask): WTask {
        if (!task.summary) return task;
        const kids = this.children.get(task.uid) ?? [];
        if (kids.length === 0) return task;
        for (const child of kids) {
            const predecessors = this.predecessorsOf.get(child.uid) ?? [];
            if (!predecessors.some((p) => this.isWithin(p, task.uid))) return this.initialSubtask(child);
        }
        return kids[0];
    }
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// ProaMapper.MapDependencies
// ----------------------------------------------------------------------------------------------------------------------------------------

function mapDependencies(tasks: WTask[], dependencies: LimitDependencyInput[], options: LimitOptions): Link[] {
    const known = new Set<number>();
    const summaries = new Set<number>();
    tasks.forEach((t) => {
        known.add(t.uid);
        if (t.summary) summaries.add(t.uid);
    });
    const result: Link[] = [];
    dependencies.forEach((d, index) => {
        if (!known.has(d.predecessorUid) || !known.has(d.successorUid)) return;
        if (d.predecessorUid === d.successorUid) return;
        if (options.skipSummaryLinks && (summaries.has(d.predecessorUid) || summaries.has(d.successorUid))) return;
        // The C# mapper sends every link as FinishStart, whatever the payload type says.
        result.push({ rel: result.length + 1, p: d.predecessorUid, s: d.successorUid, type: "FS", lag: d.lagMinutes, origins: [index] });
    });
    return result;
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// DependencyImportPlanner.SubstituteSummaryLinks + DeduplicateByPair
// ----------------------------------------------------------------------------------------------------------------------------------------

interface Substitution {
    links: Link[];
    substituted: number;
    duplicates: number;
    selfLinks: number;
    pairDuplicates: number;
    hierarchyDiscarded: number;
    issues: LimitIssue[];
}

function substituteSummaryLinks(tasks: WTask[], input: Link[]): Substitution {
    const resolver = new SummaryLinkResolver(tasks, input);
    const result: Link[] = [];
    const changedRel = new Set<number>();
    const seen = new Map<string, Link>();
    let duplicates = 0;
    let selfLinks = 0;
    for (const d of input) {
        if (resolver.isDiscarded(d)) continue;
        let current: Link = { ...d, origins: d.origins.slice() };
        let changed = false;
        const predecessor = resolver.tryGet(d.p);
        const successor = resolver.tryGet(d.s);
        if (predecessor && successor) {
            const pred = resolver.finalSubtask(predecessor).uid;
            const succ = resolver.initialSubtask(successor).uid;
            if (pred !== d.p || succ !== d.s) {
                if (pred === succ) {
                    selfLinks++;
                    continue;
                }
                current = { ...current, p: pred, s: succ };
                changed = true;
            }
        }
        const key = `${current.p}|${current.s}|${current.type}|${current.lag}`;
        const first = seen.get(key);
        if (first) {
            duplicates++;
            first.origins.push(...current.origins);
            continue;
        }
        seen.set(key, current);
        if (changed) changedRel.add(current.rel);
        result.push(current);
    }

    const names = new Map<number, string>();
    tasks.forEach((t) => {
        if (!names.has(t.uid)) names.set(t.uid, t.name);
    });
    const issues: LimitIssue[] = [];
    const kept = deduplicateByPair(result, (uid) => names.get(uid) ?? "?", issues);
    const keptRel = new Set<number>(kept.map((k) => k.rel));
    let substituted = 0;
    changedRel.forEach((rel) => {
        if (keptRel.has(rel)) substituted++;
    });
    return {
        links: kept,
        substituted,
        duplicates,
        selfLinks,
        pairDuplicates: result.length - kept.length,
        hierarchyDiscarded: resolver.discardIssues.length,
        issues: resolver.discardIssues.concat(resolver.fallbackIssues, issues),
    };
}

/** One link per (predecessor, successor) pair: FS > SS > FF > SF, then the longest lag, then the first in input order. */
function deduplicateByPair(links: Link[], nameOf: (uid: number) => string, issues: LimitIssue[]): Link[] {
    const winners = new Map<string, number>();
    links.forEach((candidate, i) => {
        const pair = `${candidate.p}|${candidate.s}`;
        const current = winners.get(pair);
        if (current === undefined) {
            winners.set(pair, i);
            return;
        }
        const incumbent = links[current];
        const rankDiff = TYPE_RANK[candidate.type] - TYPE_RANK[incumbent.type];
        const candidateWins = rankDiff < 0 || (rankDiff === 0 && candidate.lag > incumbent.lag);
        const keep = candidateWins ? candidate : incumbent;
        const drop = candidateWins ? incumbent : candidate;
        if (candidateWins) winners.set(pair, i);
        issues.push({
            rule: "PairDuplicate",
            params: [
                String(candidate.p),
                nameOf(candidate.p),
                String(candidate.s),
                nameOf(candidate.s),
                keep.type,
                lagText(keep.lag),
                drop.type,
                lagText(drop.lag),
            ],
        });
    });
    const keptIndexes = new Set<number>();
    winners.forEach((i) => keptIndexes.add(i));
    links.forEach((link, i) => {
        if (keptIndexes.has(i)) return;
        const winner = links[winners.get(`${link.p}|${link.s}`)!];
        winner.origins = winner.origins.concat(link.origins);
    });
    return links.filter((_, i) => keptIndexes.has(i));
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// ManyLinksBridger
// ----------------------------------------------------------------------------------------------------------------------------------------

interface BridgedTask {
    uid: number;
    name: string;
    predecessors: number;
    successors: number;
    bridges: number;
}

interface Unresolved {
    uid: number;
    reason: { key: string; params: string[] };
}

interface SidePlan {
    d0: number;
    d1: number;
    bridges: number;
}

const chunks = (n: number): number => Math.floor((n + MAX_PER_BRIDGE - 1) / MAX_PER_BRIDGE);

/** Fewest bridges: how many links of each class stay direct and how many bridges are needed, with d0 + d1 + bridges <= free. */
function planSide(n0: number, n1: number, free: number): SidePlan | null {
    let best: SidePlan | null = null;
    for (let d0 = 0; d0 <= n0; d0++) {
        for (let d1 = 0; d1 <= n1; d1++) {
            const bridges = chunks(n0 - d0) + chunks(n1 - d1);
            if (d0 + d1 + bridges > free) continue;
            if (best === null || bridges < best.bridges || (bridges === best.bridges && d0 + d1 > best.d0 + best.d1)) best = { d0, d1, bridges };
        }
    }
    return best;
}

const succClass0 = (d: Link): boolean => d.type === "FS" || d.type === "FF";
const predClass0 = (d: Link): boolean => d.type === "FS" || d.type === "SS";

function applyBridges(tasks: WTask[], input: Link[]) {
    const byUid = new Map<number, WTask>();
    tasks.forEach((t) => {
        if (!byUid.has(t.uid)) byUid.set(t.uid, t);
    });
    const links = input.slice();
    const counts = (d: Link): boolean => byUid.has(d.p) && byUid.has(d.s);
    const tally = new Map<number, number>();
    links.filter(counts).forEach((d) => {
        tally.set(d.p, (tally.get(d.p) ?? 0) + 1);
        tally.set(d.s, (tally.get(d.s) ?? 0) + 1);
    });
    const over = Array.from(tally.keys())
        .filter((u) => tally.get(u)! > MAX_LINKS_PER_TASK)
        .sort((a, b) => a - b);
    const bridged: BridgedTask[] = [];
    const unresolved: Unresolved[] = [];
    if (over.length === 0) return { tasks, links, bridged, unresolved };

    const before = new Map<number, WTask[]>();
    const after = new Map<number, WTask[]>();
    const byRel = (a: Link, b: Link): number => a.rel - b.rel;
    for (const uid of over) {
        const t = byUid.get(uid)!;
        const preds = links.filter((d) => counts(d) && d.s === uid).sort(byRel);
        const succs = links.filter((d) => counts(d) && d.p === uid).sort(byRel);
        if (preds.length + succs.length <= MAX_LINKS_PER_TASK) continue;
        if (t.summary) {
            unresolved.push({ uid, reason: { key: "Limit_Reason_summary", params: [] } });
            continue;
        }
        if (t.uid >= MAX_BRIDGEABLE_UID) {
            unresolved.push({ uid, reason: { key: "Limit_Reason_uid", params: [] } });
            continue;
        }

        const succPlan = planSide(succs.filter(succClass0).length, succs.filter((d) => !succClass0(d)).length, MAX_LINKS_PER_TASK - preds.length);
        const predPlan = planSide(preds.filter(predClass0).length, preds.filter((d) => !predClass0(d)).length, MAX_LINKS_PER_TASK - succs.length);
        if (succPlan === null && predPlan === null) {
            unresolved.push({ uid, reason: { key: "Limit_Reason_bothSides", params: [String(preds.length), String(succs.length)] } });
            continue;
        }
        const bridgeSuccessors = predPlan === null || (succPlan !== null && succPlan.bridges <= predPlan.bridges);
        const plan = (bridgeSuccessors ? succPlan : predPlan)!;
        const side = bridgeSuccessors ? succs : preds;
        const isClass0 = bridgeSuccessors ? succClass0 : predClass0;
        const groups = [
            { class0: true, items: side.filter(isClass0), direct: plan.d0 },
            { class0: false, items: side.filter((d) => !isClass0(d)), direct: plan.d1 },
        ];

        const made: WTask[] = [];
        let k = 0;
        for (const group of groups) {
            for (let from = group.direct; from < group.items.length; from += MAX_PER_BRIDGE) {
                const chunk = group.items.slice(from, from + MAX_PER_BRIDGE);
                k++;
                const bridgeUid = BRIDGE_BASE + uid * 100 + k;
                const bridgeType: LimitLinkType = bridgeSuccessors ? (group.class0 ? "FS" : "SS") : group.class0 ? "FS" : "FF";
                const bridge: WTask = { ...t, uid: bridgeUid, summary: false, milestone: true, bridge: true };
                byUid.set(bridgeUid, bridge);
                made.push(bridge);
                const target = bridgeSuccessors ? after : before;
                target.set(uid, (target.get(uid) ?? []).concat(bridge));
                links.push({
                    rel: bridgeUid,
                    p: bridgeSuccessors ? uid : bridgeUid,
                    s: bridgeSuccessors ? bridgeUid : uid,
                    type: bridgeType,
                    lag: 0,
                    origins: [],
                });
                for (const d of chunk) {
                    const i = links.indexOf(d);
                    links[i] = bridgeSuccessors ? { ...d, p: bridgeUid } : { ...d, s: bridgeUid };
                }
            }
        }
        made.forEach((bridge, j) => {
            bridge.name = `${t.name} (vínculos ${j + 1}/${made.length})`;
        });
        bridged.push({ uid, name: t.name, predecessors: preds.length, successors: succs.length, bridges: made.length });
    }
    if (bridged.length === 0) return { tasks, links, bridged, unresolved };

    const finalTasks: WTask[] = [];
    tasks.forEach((t) => {
        finalTasks.push(...(before.get(t.uid) ?? []), t, ...(after.get(t.uid) ?? []));
    });
    return { tasks: finalTasks, links, bridged, unresolved };
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// FindCycle
// ----------------------------------------------------------------------------------------------------------------------------------------

/** First cycle found, with its first uid repeated at the end (A, B, C, A), or null. Same traversal order as the C# FindCycle. */
function findCycle(links: Link[]): number[] | null {
    const graph = new Map<number, number[]>();
    links.forEach((l) => {
        const list = graph.get(l.p);
        if (list) list.push(l.s);
        else graph.set(l.p, [l.s]);
    });
    const state = new Map<number, number>();
    const starts = Array.from(graph.keys()).sort((a, b) => a - b);
    for (const start of starts) {
        if (state.has(start)) continue;
        const nodes = [start];
        const next = [0];
        state.set(start, 1);
        while (nodes.length > 0) {
            const top = nodes.length - 1;
            const node = nodes[top];
            const successors = graph.get(node);
            if (!successors || next[top] >= successors.length) {
                state.set(node, 2);
                nodes.pop();
                next.pop();
                continue;
            }
            const child = successors[next[top]++];
            const childState = state.get(child);
            if (childState === undefined) {
                state.set(child, 1);
                nodes.push(child);
                next.push(0);
            } else if (childState === 1) {
                const cycle = nodes.slice(nodes.indexOf(child));
                cycle.push(child);
                return cycle;
            }
        }
    }
    return null;
}

// ----------------------------------------------------------------------------------------------------------------------------------------
// Entry point
// ----------------------------------------------------------------------------------------------------------------------------------------

export function resolveLinkLimits(tasks: LimitTaskInput[], dependencies: LimitDependencyInput[], options: LimitOptions = {}): LinkLimits {
    const source: WTask[] = tasks.map((t) => ({ ...t, name: t.name ?? "", parent: t.parentUid ?? 0, bridge: false }));
    const originalNames = new Map<number, string>();
    source.forEach((t) => {
        if (!originalNames.has(t.uid)) originalNames.set(t.uid, t.name);
    });

    const mapped = mapDependencies(source, dependencies, options);
    const substitution = substituteSummaryLinks(source, mapped);
    const warnings: LimitIssue[] = substitution.issues.slice();
    if (substitution.selfLinks > 0) warnings.push({ rule: "SelfLinks", params: [String(substitution.selfLinks)] });

    const bridging = applyBridges(source, substitution.links);
    bridging.bridged.forEach((b) => {
        warnings.push({
            rule: "Bridge",
            params: [String(b.uid), b.name, String(b.predecessors), String(b.successors), String(b.bridges)],
        });
    });

    const finalTasks = bridging.tasks;
    const finalLinks = bridging.links;
    const names = new Map<number, string>();
    finalTasks.forEach((t) => {
        if (!names.has(t.uid)) names.set(t.uid, t.name);
    });
    const nameOf = (uid: number): string => names.get(uid) ?? "?";

    // PlatformLimits.Validate (only the rules that can be evaluated on a PROA payload).
    const errors: LimitIssue[] = [];
    if (finalTasks.length > MAX_TASKS) errors.push({ rule: "TaskCount", params: [String(finalTasks.length), String(MAX_TASKS)] });
    finalTasks.forEach((t) => {
        if (t.level > MAX_OUTLINE_LEVELS) {
            errors.push({ rule: "OutlineLevels", params: [String(t.uid), t.name, String(t.level), String(MAX_OUTLINE_LEVELS)] });
        }
    });
    const selected = new Set<number>(finalTasks.map((t) => t.uid));
    const selectedLinks = finalLinks.filter((l) => selected.has(l.p) && selected.has(l.s));
    if (selectedLinks.length > MAX_LINKS_PER_PROJECT) {
        errors.push({ rule: "SuccessorLinksPerProject", params: [String(selectedLinks.length), String(MAX_LINKS_PER_PROJECT)] });
    }
    const perTask = new Map<number, number>();
    selectedLinks.forEach((l) => {
        perTask.set(l.p, (perTask.get(l.p) ?? 0) + 1);
        perTask.set(l.s, (perTask.get(l.s) ?? 0) + 1);
    });
    let maxLinksPerTask = 0;
    perTask.forEach((count, uid) => {
        maxLinksPerTask = Math.max(maxLinksPerTask, count);
        if (count <= MAX_LINKS_PER_TASK) return;
        const why = bridging.unresolved.find((u) => u.uid === uid);
        errors.push({ rule: "LinksPerTask", params: [String(uid), nameOf(uid), String(count), String(MAX_LINKS_PER_TASK)], reason: why?.reason });
    });

    // Cycles in the FINAL set (after substituting, deduplicating and bridging): Project Operations rejects the batch.
    const cycle = findCycle(finalLinks);
    if (cycle) errors.push(describeCycle(cycle, finalLinks, nameOf, dependencies, originalNames));

    return {
        tasks: finalTasks.map((t) => ({
            uid: t.uid,
            parentUid: t.parentUid,
            level: t.level,
            name: t.name,
            summary: t.summary,
            milestone: t.milestone,
            bridge: t.bridge,
        })),
        links: finalLinks.map((l) => ({ predecessorUid: l.p, successorUid: l.s, type: l.type, lagMinutes: l.lag, origins: l.origins })),
        finalTasks: finalTasks.length,
        bridgesAdded: finalTasks.length - source.length,
        inputLinks: dependencies.length,
        substituted: substitution.substituted,
        duplicates: substitution.duplicates + substitution.pairDuplicates,
        selfLinks: substitution.selfLinks,
        hierarchyDiscarded: substitution.hierarchyDiscarded,
        discarded: substitution.duplicates + substitution.pairDuplicates + substitution.selfLinks + substitution.hierarchyDiscarded,
        finalLinks: finalLinks.length,
        maxLinksPerTask,
        levels: finalTasks.reduce((max, t) => Math.max(max, t.level), 0),
        errors,
        warnings,
    };
}

/** The cycle on the final tasks plus, as an improvement over C#, the ORIGINAL plan links that produced each edge of it. */
function describeCycle(
    cycle: number[],
    links: Link[],
    nameOf: (uid: number) => string,
    dependencies: LimitDependencyInput[],
    originalNames: Map<number, string>,
): LimitIssue {
    const text = cycle.map((uid) => `${uid} "${nameOf(uid)}"`).join(" → ");
    const details: string[] = [];
    const listed = new Set<number>();
    for (let i = 0; i < cycle.length - 1; i++) {
        const edge = links.find((l) => l.p === cycle[i] && l.s === cycle[i + 1]);
        (edge?.origins ?? []).forEach((index) => {
            const d = dependencies[index];
            if (!d || listed.has(index)) return;
            listed.add(index);
            const pred = `${originalNames.get(d.predecessorUid) ?? "?"} (${d.predecessorUid})`;
            const succ = `${originalNames.get(d.successorUid) ?? "?"} (${d.successorUid})`;
            details.push(`${pred} → ${succ}`);
        });
    }
    return { rule: "DependencyCycle", params: [text], details };
}
