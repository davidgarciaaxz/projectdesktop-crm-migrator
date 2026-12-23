import { BaselineTaskRecord, PlanTask } from "./baseline";

/** State of a task of the current plan against the current baseline. */
export type PlanState = "new" | "changed" | "same";

export interface PlanRow {
    id: string;
    parentId: string | null;
    level: number;
    wbs: string;
    name: string;
    start: string | null;
    finish: string | null;
    effort: number | null;
    isSummary: boolean;
    state: PlanState;
    /** Leaf tasks under this row (itself for a leaf). */
    leaves: string[];
}

const EFFORT_TOLERANCE = 0.01;

/**
 * Rows of the current plan in WBS order (parent before children, by display sequence) with their state against the current baseline:
 * new = the task has no row in the baseline; changed = start, finish or effort differ; same otherwise. A summary is changed or new
 * when any task under it is. Like "Set baseline / Selected tasks" in Project Desktop, the rows are tasks of the plan, not of a baseline.
 */
export function planRows(plan: PlanTask[], baseline: BaselineTaskRecord[]): PlanRow[] {
    const byTask = new Map<string, BaselineTaskRecord>();
    for (const row of baseline) if (row.taskId) byTask.set(row.taskId, row);
    const ids = new Set(plan.map((task) => task.id));
    const children = new Map<string, PlanTask[]>();
    for (const task of plan) {
        const parent = task.parentId && ids.has(task.parentId) ? task.parentId : "";
        const list = children.get(parent) ?? [];
        list.push(task);
        children.set(parent, list);
    }
    for (const list of children.values()) list.sort((a, b) => (a.displaySequence ?? 0) - (b.displaySequence ?? 0));

    const rows: PlanRow[] = [];
    const walk = (parent: string, prefix: string, level: number): void => {
        (children.get(parent) ?? []).forEach((task, index) => {
            const wbs = prefix === "" ? String(index + 1) : `${prefix}.${index + 1}`;
            const hasChildren = (children.get(task.id) ?? []).length > 0;
            const row: PlanRow = {
                id: task.id, parentId: parent || null, level, wbs, name: task.name, start: task.start, finish: task.finish,
                effort: task.effort, isSummary: task.isSummary || hasChildren, state: "same", leaves: [],
            };
            rows.push(row);
            walk(task.id, wbs, level + 1);
            if (!row.isSummary) {
                const old = byTask.get(task.id);
                row.state = !old ? "new"
                    : old.start !== task.start || old.finish !== task.finish || Math.abs((old.effort ?? 0) - (task.effort ?? 0)) > EFFORT_TOLERANCE ? "changed" : "same";
                row.leaves = [task.id];
            }
        });
    };
    walk("", "", 0);

    // Summaries: leaves and state from the rows below them (rows are in pre-order, so walk backwards).
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    for (let index = rows.length - 1; index >= 0; index--) {
        const row = rows[index];
        if (!row.parentId) continue;
        const owner = byId.get(row.parentId);
        if (!owner) continue;
        owner.leaves.push(...row.leaves);
        if (row.state === "new" && owner.state !== "changed") owner.state = byTask.has(owner.id) ? "changed" : "new";
        else if (row.state === "changed") owner.state = "changed";
    }
    return rows;
}

/** Rows shown: optionally only new and changed ones (with their summaries), filtered by name or WBS. */
export function filterPlanRows(rows: PlanRow[], onlyChanged: boolean, query: string): PlanRow[] {
    const text = query.trim().toLowerCase();
    return rows.filter((row) => (!onlyChanged || row.state !== "same")
        && (text === "" || row.name.toLowerCase().includes(text) || row.wbs.startsWith(text)));
}

/** Toggles a row: a summary selects or clears all its leaves (the summaries themselves are recalculated, never frozen). */
export function toggleSelection(selected: Set<string>, row: PlanRow): Set<string> {
    const next = new Set(selected);
    const all = row.leaves.length > 0 && row.leaves.every((id) => next.has(id));
    for (const id of row.leaves) {
        if (all) next.delete(id);
        else next.add(id);
    }
    return next;
}

/** "Checked", "mixed" or "unchecked" for the checkbox of a row. */
export function checkState(selected: Set<string>, row: PlanRow): boolean | "mixed" {
    if (row.leaves.length === 0) return false;
    const count = row.leaves.filter((id) => selected.has(id)).length;
    return count === 0 ? false : count === row.leaves.length ? true : "mixed";
}

/** axz_scopejson written on the header and read by the partial baseline plugin. */
export function scopeJson(selected: Iterable<string>, rollupAll: boolean, rollupSelected: boolean): string {
    return JSON.stringify({ tasks: Array.from(selected), rollupAll, rollupSelected });
}
