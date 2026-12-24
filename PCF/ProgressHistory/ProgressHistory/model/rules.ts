import { ClosingPeriod, DayKey } from "./period";
import { OutlineNode } from "./outline";
import { BaselineData, PlannedValue, ProgressData } from "./types";

/** A jump above this many points in one month needs a comment. */
export const JUMP_LIMIT = 30;
/** A new progress more than this many points below the plan needs a comment. */
export const BEHIND_LIMIT = 20;

export type FilterKey = "inProgress" | "shouldStart" | "overdue" | "all";
export const FILTERS: readonly FilterKey[] = ["inProgress", "shouldStart", "overdue", "all"];

/** invalid: not an integer 0-100; back: below the previous progress; jump / behind: comment required; ok: progress this month. */
export type Issue = "invalid" | "back" | "jump" | "behind" | "ok" | "none";

/** What the user typed for a task. */
export interface RowEdit {
    text: string;
    comment: string;
}

/** Row of the grid before the user's edits. */
export interface BaseRow {
    id: string;
    outline: string;
    subject: string;
    indent: number;
    leaf: boolean;
    milestone: boolean;
    ancestors: string[];
    start?: DayKey;
    finish?: DayKey;
    /** BAC of the task in the current baseline (undefined: no baseline). */
    bac?: number;
    /** BAC of the task / BAC of the project × 100. */
    weight?: number;
    /** Progress at the start of the closing month. */
    previous: number;
    /** Progress saved now on the task (rounded); the initial value of the new progress. */
    current: number;
    /** Planned % at the end of the closing month (undefined: no baseline or BAC 0). */
    plan?: number;
    initialComment: string;
    /** Comment of the month before (tooltip). */
    lastComment: string;
    historyId?: string;
    /** The task was saved but its history row was not: the next save writes it. */
    historyPending: boolean;
}

export interface RowState extends BaseRow {
    text: string;
    comment: string;
    /** New progress; undefined when the text is not an integer 0-100. */
    value?: number;
    percentChanged: boolean;
    commentChanged: boolean;
    dirty: boolean;
    delta?: number;
    /** EV earned this month: BAC × (new − previous) / 100. */
    evMonth?: number;
    issue: Issue;
    /** Pending change that cannot be saved. */
    blocking: boolean;
}

export const round = (value: number, digits = 0): number => Math.round(value * 10 ** digits) / 10 ** digits;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Integer 0-100 or undefined. */
export function parsePercent(text: string): number | undefined {
    const trimmed = text.trim();
    if (!/^\d{1,3}$/.test(trimmed)) return undefined;
    const value = Number(trimmed);
    return value <= 100 ? value : undefined;
}

/** PV per task and in total up to the last day of the closing month (whole baseline months, as the plugin at a month-end cutoff). */
export function plannedValue(baseline: BaselineData | undefined, period: ClosingPeriod): PlannedValue {
    const byTask = new Map<string, number>();
    let total = 0;
    if (!baseline) return { byTask, total };
    for (const item of baseline.months) {
        if (item.month > period.index) continue;
        total += item.cost;
        if (item.taskId !== "") byTask.set(item.taskId, (byTask.get(item.taskId) ?? 0) + item.cost);
    }
    return { byTask, total };
}

export function buildBaseRows(
    nodes: readonly OutlineNode[], data: ProgressData, pv: PlannedValue, pendingHistory: Readonly<Record<string, number>>,
): BaseRow[] {
    const baseline = data.baseline;
    const bacTotal = baseline?.bacTotal ?? 0;
    return nodes.map((node): BaseRow => {
        const task = node.task;
        const history = data.current.get(task.id);
        const current = round(clamp(task.percent ?? 0, 0, 100));
        const pending = node.leaf && !history ? pendingHistory[task.id] : undefined;
        const previous = round(clamp(history?.previous ?? pending ?? current, 0, 100));
        const bac = baseline ? baseline.bacByTask.get(task.id) ?? 0 : undefined;
        const weight = bac !== undefined && bacTotal !== 0 ? (bac / bacTotal) * 100 : undefined;
        const plan = bac !== undefined && bac !== 0 ? round(clamp(((pv.byTask.get(task.id) ?? 0) / bac) * 100, 0, 100)) : undefined;
        return {
            id: task.id,
            outline: node.outline,
            subject: task.subject,
            indent: node.indent,
            leaf: node.leaf,
            milestone: task.milestone,
            ancestors: node.ancestors,
            start: task.start,
            finish: task.finish,
            bac,
            weight,
            previous,
            current,
            plan,
            initialComment: history?.comment ?? "",
            lastComment: data.previousComments.get(task.id) ?? "",
            historyId: history?.id,
            historyPending: pending !== undefined,
        };
    });
}

export function evaluate(base: BaseRow, edit: RowEdit | undefined): RowState {
    const text = edit?.text ?? String(base.current);
    const comment = edit?.comment ?? base.initialComment;
    const value = parsePercent(text);
    const percentChanged = value === undefined ? text.trim() !== String(base.current) : value !== base.current;
    const commentChanged = comment.trim() !== base.initialComment.trim();
    const dirty = base.leaf && (percentChanged || commentChanged || base.historyPending);
    const delta = value === undefined ? undefined : value - base.previous;
    const evMonth = delta !== undefined && base.bac !== undefined ? (base.bac * delta) / 100 : undefined;
    const hasComment = comment.trim().length > 0;
    let issue: Issue = "none";
    if (base.leaf) {
        if (value === undefined || delta === undefined) issue = "invalid";
        else if (value < base.previous) issue = "back";
        else if (delta > JUMP_LIMIT && !hasComment) issue = "jump";
        else if (base.plan !== undefined && value < base.plan - BEHIND_LIMIT && !hasComment) issue = "behind";
        else if (delta > 0) issue = "ok";
    }
    const blocking = dirty && issue !== "ok" && issue !== "none";
    return { ...base, text, comment, value, percentChanged, commentChanged, dirty, delta, evMonth, issue, blocking };
}

/** New progress used for totals and filters: the typed value, or the saved one while the text is not valid. */
export const effectiveValue = (row: RowState): number => row.value ?? row.current;

/**
 * Filters of the toolbar (leaf rows only). keepDirty: a changed row stays visible in «overdue» while its new value is typed
 * (otherwise it would disappear when the user types 100); the counts use the plain rule.
 */
export function matchesFilter(row: RowState, filter: FilterKey, period: ClosingPeriod, keepDirty = false): boolean {
    if (!row.leaf) return false;
    const started = row.start !== undefined && row.start <= period.end;
    switch (filter) {
        case "inProgress": {
            const open = started && row.finish !== undefined && row.finish >= period.start && row.previous < 100;
            return open || (row.previous >= 1 && row.previous <= 99);
        }
        case "shouldStart":
            return started && row.previous === 0 && row.plan !== undefined && row.plan > 0;
        case "overdue":
            return row.finish !== undefined && row.finish <= period.end && (effectiveValue(row) < 100 || (keepDirty && row.dirty));
        default:
            return true;
    }
}

export interface Kpis {
    /** Σ BAC × previous / 100 over the leaf tasks. */
    evSaved: number;
    /** Σ BAC × new / 100 over the leaf tasks. */
    evNew: number;
    /** PV of the project at the end of the closing month. */
    pv: number;
    cpi?: number;
    spi?: number;
    changed: number;
    blocking: number;
}

export function buildKpis(rows: readonly RowState[], pv: PlannedValue, ac: number | undefined, hasBaseline: boolean): Kpis {
    let evSaved = 0;
    let evNew = 0;
    let changed = 0;
    let blocking = 0;
    for (const row of rows) {
        if (!row.leaf) continue;
        if (row.dirty) changed += 1;
        if (row.blocking) blocking += 1;
        if (row.bac === undefined) continue;
        evSaved += (row.bac * row.previous) / 100;
        evNew += (row.bac * effectiveValue(row)) / 100;
    }
    return {
        evSaved,
        evNew,
        pv: pv.total,
        cpi: hasBaseline && ac !== undefined && ac !== 0 ? evNew / ac : undefined,
        spi: hasBaseline && pv.total !== 0 ? evNew / pv.total : undefined,
        changed,
        blocking,
    };
}

/**
 * «Suggest from plan» for a visible, unchanged, editable row: new = max(previous, plan). A value already saved this month
 * is never lowered. Undefined when there is nothing to suggest.
 */
export function suggestion(row: RowState): string | undefined {
    if (!row.leaf || row.dirty || row.plan === undefined) return undefined;
    const value = Math.max(row.previous, row.plan, row.current);
    return value === row.current ? undefined : String(value);
}

/** Visible rows: the leaf rows that pass the filters plus their summary tasks (grey group rows), in outline order. */
export function visibleRows(rows: readonly RowState[], visibleLeaves: ReadonlySet<string>): RowState[] {
    const groups = new Set<string>();
    for (const row of rows) {
        if (visibleLeaves.has(row.id)) for (const id of row.ancestors) groups.add(id);
    }
    return rows.filter((row) => visibleLeaves.has(row.id) || (!row.leaf && groups.has(row.id)));
}
