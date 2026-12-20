import { dayNumber } from "./util";

const DAY_MS = 86400000;
/** 1970-01-01 was a Thursday: day number 0 maps to weekday 4 (0 = Sunday). */
const EPOCH_WEEKDAY = 4;

/** Link types of msdyn_projecttaskdependencylinktype. Project Operations has no lag, so the lag is always 0. */
export const LINK_FF = 0;
export const LINK_FS = 1;
export const LINK_SF = 2;
export const LINK_SS = 3;

export interface CpTask {
    id: string;
    parentId: string | null;
    name: string;
    /** Day keys (YYYY-MM-DD). */
    start: string | null;
    finish: string | null;
    isSummary: boolean;
    isMilestone: boolean;
    /** Percent complete set by the project manager, 0 to 100. */
    pmPercent: number | null;
}

export interface CpLink {
    pred: string;
    succ: string;
    /** One of LINK_FF, LINK_FS, LINK_SF, LINK_SS. Any other value makes the link ignored. */
    type: number;
}

export type CpStatus = "ok" | "cycle" | "nodates";

export interface CpEntry {
    /** Total slack in working days. Null when the task has no dates or is in a cycle. */
    slackDays: number | null;
    critical: boolean;
    lateFinish: string | null;
    status: CpStatus;
}

export interface CpSummary {
    criticalCount: number;
    delayedCriticalCount: number;
    projectFinish: string | null;
    usedLinks: number;
    ignoredLinks: number;
    cycleTasks: string[];
    calendarFallback: boolean;
}

export interface CpResult {
    tasks: Map<string, CpEntry>;
    summary: CpSummary;
}

interface Node {
    task: CpTask;
    /** Index of the first working day of the task, and of the day after its last one (exclusive). */
    start: number;
    end: number;
    duration: number;
    /** Late finish (exclusive index). */
    lateEnd: number;
}

/** Number of days of the sorted list that are lower than the key. */
function countBefore(days: string[], key: string, inclusive: boolean): number {
    let low = 0;
    let high = days.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (days[middle] < key || (inclusive && days[middle] === key)) low = middle + 1;
        else high = middle;
    }
    return low;
}

/** Day key of a day number since 1970-01-01. */
function keyOf(dayNo: number): string {
    return new Date(dayNo * DAY_MS).toISOString().slice(0, 10);
}

/** Monday to Friday day keys between two day keys, both included. The fallback when the project calendar cannot be read. */
export function weekdayList(from: string, to: string): string[] {
    const days: string[] = [];
    for (let current = dayNumber(from); current <= dayNumber(to); current++) {
        const weekday = (current + EPOCH_WEEKDAY) % 7;
        if (weekday >= 1 && weekday <= 5) days.push(keyOf(current));
    }
    return days;
}

/**
 * Latest finish allowed to the predecessor of a link, given the late start and late finish of its successor. The observed tolerance of the
 * link in the current plan is added: the plan always meets its links, so a negative gap can only be hours rounded to whole days.
 */
function limitOf(type: number, pred: Node, succ: Node): number {
    const lateStart = succ.lateEnd - succ.duration;
    switch (type) {
        case LINK_FS: return lateStart + Math.max(0, pred.end - succ.start);
        case LINK_SS: return lateStart + pred.duration + Math.max(0, pred.start - succ.start);
        case LINK_FF: return succ.lateEnd + Math.max(0, pred.end - succ.end);
        default: return succ.lateEnd + pred.duration + Math.max(0, pred.start - succ.end);
    }
}

/**
 * Critical path of the current plan. The network has the tasks that are not summaries and have dates; durations are counted in working
 * days of the list (sorted day keys). A task is critical when its total slack is not over the threshold and it is not complete.
 * Summaries take the minimum slack of their descendants and are critical when any descendant is.
 */
export function computeCriticalPath(
    tasks: CpTask[], links: CpLink[], workingDays: string[], today: string, calendarFallback: boolean, threshold = 0,
): CpResult {
    const entries = new Map<string, CpEntry>();
    const nodes = new Map<string, Node>();
    for (const task of tasks) {
        if (task.isSummary) continue;
        if (task.start === null || task.finish === null) {
            entries.set(task.id, { slackDays: null, critical: false, lateFinish: null, status: "nodates" });
            continue;
        }
        const start = countBefore(workingDays, task.start, false);
        const end = task.isMilestone ? start : Math.max(start, countBefore(workingDays, task.finish, true));
        nodes.set(task.id, { task, start, end, duration: end - start, lateEnd: 0 });
    }

    const outgoing = new Map<string, CpLink[]>();
    const incoming = new Map<string, number>();
    let usedLinks = 0;
    let ignoredLinks = 0;
    for (const link of links) {
        const known = [LINK_FF, LINK_FS, LINK_SF, LINK_SS].includes(link.type);
        if (!known || !nodes.has(link.pred) || !nodes.has(link.succ)) { ignoredLinks++; continue; }
        usedLinks++;
        outgoing.set(link.pred, [...(outgoing.get(link.pred) ?? []), link]);
        incoming.set(link.succ, (incoming.get(link.succ) ?? 0) + 1);
    }

    // Kahn: the nodes it never reaches are in a cycle (or after one).
    const order: Node[] = [];
    const queue: Node[] = [...nodes.values()].filter((node) => !incoming.has(node.task.id));
    // The array grows while it is walked: for-of visits the nodes that are pushed.
    for (const node of queue) {
        order.push(node);
        for (const link of outgoing.get(node.task.id) ?? []) {
            const left = (incoming.get(link.succ) ?? 0) - 1;
            incoming.set(link.succ, left);
            if (left === 0) queue.push(nodes.get(link.succ)!);
        }
    }
    const ordered = new Set(order.map((node) => node.task.id));

    let projectEnd = 0;
    for (const node of nodes.values()) projectEnd = Math.max(projectEnd, node.end);
    for (const node of nodes.values()) node.lateEnd = projectEnd;

    // Backward pass: successors are final before their predecessors.
    for (let index = order.length - 1; index >= 0; index--) {
        const node = order[index];
        let lateEnd = projectEnd;
        for (const link of outgoing.get(node.task.id) ?? []) {
            if (!ordered.has(link.succ)) continue;
            lateEnd = Math.min(lateEnd, limitOf(link.type, node, nodes.get(link.succ)!));
        }
        node.lateEnd = lateEnd;
    }

    const dayAt = (index: number): string | null => (index >= 0 && index < workingDays.length ? workingDays[index] : null);
    const cycleTasks: string[] = [];
    let criticalCount = 0;
    let delayedCriticalCount = 0;
    for (const node of nodes.values()) {
        const task = node.task;
        if (!ordered.has(task.id)) {
            cycleTasks.push(task.name);
            entries.set(task.id, { slackDays: null, critical: false, lateFinish: null, status: "cycle" });
            continue;
        }
        const slackDays = node.lateEnd - node.end;
        const critical = slackDays <= threshold && (task.pmPercent ?? 0) < 100;
        if (critical) criticalCount++;
        if (critical && task.finish !== null && task.finish < today) delayedCriticalCount++;
        const lateFinish = dayAt(task.isMilestone ? node.lateEnd : node.lateEnd - 1);
        entries.set(task.id, { slackDays, critical, lateFinish, status: "ok" });
    }

    // Summaries: minimum slack and "any critical" of their descendants.
    const children = new Map<string, CpTask[]>();
    for (const task of tasks) {
        if (task.parentId === null) continue;
        children.set(task.parentId, [...(children.get(task.parentId) ?? []), task]);
    }
    const visiting = new Set<string>();
    const roll = (task: CpTask): { slackDays: number | null; critical: boolean } => {
        if (!task.isSummary) {
            const entry = entries.get(task.id);
            return { slackDays: entry?.slackDays ?? null, critical: entry?.critical ?? false };
        }
        const done = entries.get(task.id);
        if (done) return { slackDays: done.slackDays, critical: done.critical };
        if (visiting.has(task.id)) return { slackDays: null, critical: false };
        visiting.add(task.id);
        let slackDays: number | null = null;
        let critical = false;
        for (const child of children.get(task.id) ?? []) {
            const part = roll(child);
            if (part.slackDays !== null) slackDays = slackDays === null ? part.slackDays : Math.min(slackDays, part.slackDays);
            critical = critical || part.critical;
        }
        visiting.delete(task.id);
        entries.set(task.id, { slackDays, critical, lateFinish: null, status: slackDays === null ? "nodates" : "ok" });
        return { slackDays, critical };
    };
    for (const task of tasks) if (task.isSummary) roll(task);

    return {
        tasks: entries,
        summary: {
            criticalCount,
            delayedCriticalCount,
            projectFinish: nodes.size > 0 ? dayAt(projectEnd - 1) : null,
            usedLinks,
            ignoredLinks,
            cycleTasks,
            calendarFallback,
        },
    };
}
