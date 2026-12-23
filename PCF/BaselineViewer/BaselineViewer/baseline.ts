import { dayNumber, workingDays as weekdaysBetween } from "./util";

/** True when the day key (YYYY-MM-DD) is a working day. Without one, Monday to Friday are. */
export type WorkingDayTest = (key: string) => boolean;

const DAY_MS_BASE = 86400000;

/** Working days between two day keys, both included. Without `isWorking`, Monday to Friday. Zero when the finish is before the start. */
export function workingDays(start: string, finish: string, isWorking?: WorkingDayTest): number {
    if (!isWorking) return weekdaysBetween(start, finish);
    const last = dayNumber(finish);
    let days = 0;
    for (let current = dayNumber(start); current <= last; current++) {
        if (isWorking(new Date(current * DAY_MS_BASE).toISOString().slice(0, 10))) days++;
    }
    return days;
}

export const STATUS_COMPLETED = 2;
export const STATUS_APPROVED = 4;

export interface BaselineInfo {
    id: string;
    name: string;
    number: number | null;
    status: number | null;
    source: number | null;
    baselineDate: string | null;
    createdOn: string | null;
    /** Partial baseline (axz_baselinetype position 1), change reference, description and source baseline. Empty when the columns do not exist. */
    partial?: boolean;
    changeReference?: string;
    description?: string;
    parentId?: string;
}

/** Dates are day keys (YYYY-MM-DD) in the user's local calendar. */
export interface BaselineTaskRecord {
    id: string;
    wbs: string;
    name: string;
    start: string | null;
    finish: string | null;
    duration: number | null;
    effort: number | null;
    totalCost: number | null;
    laborCost: number | null;
    materialCost: number | null;
    expenseCost: number | null;
    fixedCost: number | null;
    isSummary: boolean;
    isMilestone: boolean;
    /** Id of the current task of the plan this row was captured from. Empty when unknown. */
    taskId: string;
}

/** Current task of the plan: only what the hierarchy needs. */
export interface PlanTask {
    id: string;
    name: string;
    parentId: string | null;
    displaySequence: number | null;
    /** Milestone in the current plan. Migrated baselines do not flag their milestones, so this one counts too. */
    isMilestone: boolean;
    /** Scheduled start and finish (day keys), effort in hours and summary flag of the current task. */
    start: string | null;
    finish: string | null;
    effort: number | null;
    duration: number | null;
    isSummary: boolean;
}

export type RowKind = "summary" | "task" | "milestone";

export interface BaselineRow {
    key: string;
    parentKey: string | null;
    /** Id of the current task the row stands for. Empty for the group and for rows without a task. */
    taskId: string;
    level: number;
    /** WBS computed on the current hierarchy. Empty for tasks that are no longer in the plan. */
    wbs: string;
    /** WBS stored in the baseline. Empty for synthesized summaries. */
    baselineWbs: string;
    name: string;
    start: string | null;
    finish: string | null;
    durationDays: number | null;
    effort: number | null;
    cost: number | null;
    kind: RowKind;
    /** True for the summaries built from their children (and the group of removed tasks). */
    synthesized: boolean;
    /** True when the row adds to the totals: it comes from a baseline row that is not a summary. */
    counts: boolean;
    hasChildren: boolean;
    /** True for the group "tasks that are no longer in the plan". */
    group: boolean;
}

export interface BaselineTotals {
    tasks: number;
    summaries: number;
    milestones: number;
    start: string | null;
    finish: string | null;
    effort: number | null;
    cost: number | null;
}

export interface BaselineView {
    rows: BaselineRow[];
    totals: BaselineTotals;
}

/** Baselines from the highest number to the lowest. Those without a number go last. */
export function sortBaselines(list: BaselineInfo[]): BaselineInfo[] {
    return [...list].sort((a, b) => {
        if (a.number === b.number) return 0;
        if (a.number === null) return 1;
        if (b.number === null) return -1;
        return b.number - a.number;
    });
}

/** The current baseline: the highest number that is Completed or Approved. Null when there is none. */
export function currentBaselineId(list: BaselineInfo[]): string | null {
    const found = sortBaselines(list).find((item) => item.status === STATUS_COMPLETED || item.status === STATUS_APPROVED);
    return found?.id ?? null;
}

/** Baseline to select by default: the current one or, without it, the first of the list. */
export function defaultBaselineId(list: BaselineInfo[]): string | null {
    return currentBaselineId(list) ?? sortBaselines(list)[0]?.id ?? null;
}

/** Natural order of WBS codes: 1, 1.2, 1.10, 2. Empty codes go last. */
export function compareWbs(a: string, b: string): number {
    if (a === b) return 0;
    if (a === "") return 1;
    if (b === "") return -1;
    const left = a.split(".");
    const right = b.split(".");
    const shared = Math.min(left.length, right.length);
    for (let index = 0; index < shared; index++) {
        const x = Number(left[index]);
        const y = Number(right[index]);
        if (Number.isFinite(x) && Number.isFinite(y)) {
            if (x !== y) return x - y;
        } else {
            const text = left[index].localeCompare(right[index]);
            if (text !== 0) return text;
        }
    }
    return left.length - right.length;
}

const NO_SEQUENCE = Number.MAX_SAFE_INTEGER;

/**
 * WBS code of every task from the parent/child hierarchy: children sorted by display sequence and numbered 1, 2, 3... per level,
 * joined with "." to the parent code. Tasks whose parent is not in the list count as roots. Cycles are ignored.
 */
export function computeWbs(tasks: PlanTask[]): Map<string, string> {
    const ids = new Set(tasks.map((task) => task.id));
    const children = new Map<string, PlanTask[]>();
    const roots: PlanTask[] = [];
    for (const task of tasks) {
        const parent = task.parentId;
        if (parent === null || parent === task.id || !ids.has(parent)) {
            roots.push(task);
            continue;
        }
        const siblings = children.get(parent);
        if (siblings) siblings.push(task);
        else children.set(parent, [task]);
    }
    const sequence = (task: PlanTask): number => task.displaySequence ?? NO_SEQUENCE;
    const bySequence = (a: PlanTask, b: PlanTask): number => sequence(a) - sequence(b);
    const codes = new Map<string, string>();
    const pending: { task: PlanTask; code: string }[] = [];
    const enqueue = (list: PlanTask[], prefix: string): void => {
        const sorted = [...list].sort(bySequence);
        for (let index = sorted.length - 1; index >= 0; index--) {
            pending.push({ task: sorted[index], code: prefix === "" ? `${index + 1}` : `${prefix}.${index + 1}` });
        }
    };
    enqueue(roots, "");
    while (pending.length > 0) {
        const { task, code } = pending.pop()!;
        if (codes.has(task.id)) continue;
        codes.set(task.id, code);
        enqueue(children.get(task.id) ?? [], code);
    }
    return codes;
}

interface Node {
    key: string;
    taskId: string;
    name: string;
    record: BaselineTaskRecord | null;
    /** Milestone by its baseline row or by its current task. Never a summary. */
    milestone: boolean;
    group: boolean;
    children: Node[];
    order: number;
    start: string | null;
    finish: string | null;
    durationDays: number | null;
    effort: number | null;
    cost: number | null;
}

function sum(values: (number | null)[]): number | null {
    let total: number | null = null;
    for (const value of values) if (value !== null) total = (total ?? 0) + value;
    return total;
}

function earliest(values: (string | null)[]): string | null {
    let found: string | null = null;
    for (const value of values) if (value !== null && (found === null || value < found)) found = value;
    return found;
}

function latest(values: (string | null)[]): string | null {
    let found: string | null = null;
    for (const value of values) if (value !== null && (found === null || value > found)) found = value;
    return found;
}

/** Total cost of the row; without it, the sum of its labour, material, expense and fixed costs. */
function recordCost(record: BaselineTaskRecord): number | null {
    return record.totalCost ?? sum([record.laborCost, record.materialCost, record.expenseCost, record.fixedCost]);
}

function newNode(
    key: string, taskId: string, name: string, record: BaselineTaskRecord | null, order: number, group = false, milestone = false,
): Node {
    return {
        key, taskId, name, record, milestone, group, children: [], order,
        start: null, finish: null, durationDays: null, effort: null, cost: null,
    };
}

/** Values of a node: its own baseline row, or the aggregate of its children for a synthesized summary. Children are resolved first. */
function resolve(node: Node, isWorking?: WorkingDayTest): void {
    for (const child of node.children) resolve(child, isWorking);
    const record = node.record;
    if (record) {
        node.start = record.start;
        node.finish = record.finish;
        node.effort = record.effort;
        node.cost = recordCost(record);
        if (node.milestone) node.durationDays = 0;
        else if (record.duration !== null) node.durationDays = record.duration;
        else node.durationDays = record.start !== null && record.finish !== null ? workingDays(record.start, record.finish, isWorking) : null;
        return;
    }
    node.start = earliest(node.children.map((child) => child.start));
    node.finish = latest(node.children.map((child) => child.finish));
    node.effort = sum(node.children.map((child) => child.effort));
    node.cost = sum(node.children.map((child) => child.cost));
    node.durationDays = node.start !== null && node.finish !== null ? workingDays(node.start, node.finish, isWorking) : null;
}

/** Parent of every plan task. Tasks whose parent is missing or that close a cycle are roots (null). */
function parentMap(plan: PlanTask[]): Map<string, string | null> {
    const byId = new Map(plan.map((task) => [task.id, task] as const));
    const parents = new Map<string, string | null>();
    for (const task of plan) {
        const chain: string[] = [];
        let current: PlanTask | undefined = task;
        while (current && !parents.has(current.id) && !chain.includes(current.id)) {
            chain.push(current.id);
            current = current.parentId === null ? undefined : byId.get(current.parentId);
        }
        // chain[i] hangs from chain[i + 1]; the last one from the task already resolved above it, or it is a root.
        for (let index = 0; index < chain.length; index++) {
            const above = index + 1 < chain.length ? chain[index + 1] : current && parents.has(current.id) ? current.id : null;
            parents.set(chain[index], above);
        }
    }
    return parents;
}

/** Position of each plan task when the plan is read top to bottom (display sequence, children right after their parent). */
function planOrder(plan: PlanTask[], parents: Map<string, string | null>): Map<string, number> {
    const children = new Map<string | null, PlanTask[]>();
    for (const task of plan) {
        const parent = parents.get(task.id) ?? null;
        const list = children.get(parent);
        if (list) list.push(task);
        else children.set(parent, [task]);
    }
    const sequence = (task: PlanTask): number => task.displaySequence ?? NO_SEQUENCE;
    const order = new Map<string, number>();
    const pending: PlanTask[] = [...(children.get(null) ?? [])].sort((a, b) => sequence(b) - sequence(a));
    while (pending.length > 0) {
        const task = pending.pop()!;
        if (order.has(task.id)) continue;
        order.set(task.id, order.size);
        const own = [...(children.get(task.id) ?? [])].sort((a, b) => sequence(b) - sequence(a));
        pending.push(...own);
    }
    return order;
}

function sortNodes(nodes: Node[]): void {
    nodes.sort((a, b) => a.order - b.order);
    for (const node of nodes) sortNodes(node.children);
}

function rowKind(node: Node): RowKind {
    if (!node.record) return "summary";
    if (node.record.isSummary) return "summary";
    return node.milestone ? "milestone" : "task";
}

function flatten(
    nodes: Node[], parentKey: string | null, level: number, wbs: Map<string, string>, rows: BaselineRow[],
): void {
    for (const node of nodes) {
        rows.push({
            key: node.key,
            parentKey,
            taskId: node.group ? "" : node.taskId,
            level,
            wbs: node.group ? "" : wbs.get(node.taskId) ?? "",
            baselineWbs: node.record?.wbs ?? "",
            name: node.name,
            start: node.start,
            finish: node.finish,
            durationDays: node.durationDays,
            effort: node.effort,
            cost: node.cost,
            kind: rowKind(node),
            synthesized: node.record === null,
            counts: node.record !== null && !node.record.isSummary,
            hasChildren: node.children.length > 0,
            group: node.group,
        });
        flatten(node.children, node.key, level + 1, wbs, rows);
    }
}

export function totalsOf(rows: BaselineRow[]): BaselineTotals {
    const counted = rows.filter((row) => row.counts);
    return {
        tasks: counted.filter((row) => row.kind === "task").length,
        milestones: counted.filter((row) => row.kind === "milestone").length,
        summaries: rows.filter((row) => row.kind === "summary" && !row.group).length,
        start: earliest(counted.map((row) => row.start)),
        finish: latest(counted.map((row) => row.finish)),
        effort: sum(counted.map((row) => row.effort)),
        cost: sum(counted.map((row) => row.cost)),
    };
}

/**
 * Hierarchy of a baseline. The migrated baselines only hold leaf tasks and milestones, so the structure comes from the current task each
 * row points to: its ancestors in the plan become summaries named after the current task, with the earliest start, latest finish and
 * the sum of effort and cost of their children. A row that is itself a summary is used as it is. Order and WBS are those of the current
 * plan. Rows whose current task no longer exists go last, under a group named `orphanLabel`.
 */
export function buildView(
    records: BaselineTaskRecord[], plan: PlanTask[], orphanLabel: string, isWorking?: WorkingDayTest,
): BaselineView {
    const planById = new Map(plan.map((task) => [task.id, task] as const));
    const parents = parentMap(plan);
    const order = planOrder(plan, parents);
    const wbs = computeWbs(plan);
    const orderOf = (taskId: string): number => order.get(taskId) ?? NO_SEQUENCE;

    const byTask = new Map<string, Node>();
    const placed: Node[] = [];
    const orphans: Node[] = [];
    for (const record of records) {
        const task = planById.get(record.taskId);
        // A summary row takes the current name of its task; the others keep the name captured in the baseline.
        const name = task && record.isSummary ? task.name : record.name;
        const milestone = !record.isSummary && (record.isMilestone || task?.isMilestone === true);
        const node = newNode(`r:${record.id}`, record.taskId, name, record, orderOf(record.taskId), false, milestone);
        if (!task) {
            orphans.push(node);
            continue;
        }
        if (!byTask.has(task.id)) byTask.set(task.id, node);
        placed.push(node);
    }
    // Ancestors in the plan without a baseline row of their own become synthesized summaries.
    for (const taskId of [...byTask.keys()]) {
        let parentId = parents.get(taskId) ?? null;
        while (parentId !== null && !byTask.has(parentId)) {
            const parent = planById.get(parentId);
            if (!parent) break;
            const node = newNode(`t:${parent.id}`, parent.id, parent.name, null, orderOf(parent.id));
            byTask.set(parent.id, node);
            placed.push(node);
            parentId = parents.get(parent.id) ?? null;
        }
    }
    const top: Node[] = [];
    for (const node of placed) {
        const parentId = parents.get(node.taskId) ?? null;
        const owner = parentId === null ? undefined : byTask.get(parentId);
        if (owner && owner !== node) owner.children.push(node);
        else top.push(node);
    }
    sortNodes(top);

    if (orphans.length > 0) {
        const group = newNode("group", "", orphanLabel, null, NO_SEQUENCE, true);
        group.children = orphans.sort((a, b) => compareWbs(a.record?.wbs ?? "", b.record?.wbs ?? "") || a.name.localeCompare(b.name));
        top.push(group);
    }
    for (const node of top) resolve(node, isWorking);

    const rows: BaselineRow[] = [];
    flatten(top, null, 0, wbs, rows);
    return { rows, totals: totalsOf(rows) };
}

function matches(row: BaselineRow, needle: string): boolean {
    return row.name.toLowerCase().includes(needle) || row.wbs.toLowerCase().includes(needle) || row.baselineWbs.toLowerCase().includes(needle);
}

/** Rows to show with the hierarchy: without a search, those whose ancestors are all expanded; with it, the matches and their parents. */
export function visibleRows<T extends BaselineRow>(rows: T[], collapsed: Set<string>, query: string): T[] {
    const needle = query.trim().toLowerCase();
    if (needle === "") {
        const shown = new Set<string>();
        for (const row of rows) {
            if (row.parentKey === null || (shown.has(row.parentKey) && !collapsed.has(row.parentKey))) shown.add(row.key);
        }
        return rows.filter((row) => shown.has(row.key));
    }
    const byKey = new Map(rows.map((row) => [row.key, row] as const));
    const keep = new Set<string>();
    for (const row of rows) {
        if (!matches(row, needle)) continue;
        let current: T | undefined = row;
        while (current && !keep.has(current.key)) {
            keep.add(current.key);
            current = current.parentKey === null ? undefined : byKey.get(current.parentKey);
        }
    }
    return rows.filter((row) => keep.has(row.key));
}

/** Rows as a flat list (the hierarchy is lost): everything but the group of removed tasks, filtered by the search. */
export function flatRows(rows: BaselineRow[], query: string): BaselineRow[] {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => !row.group && (needle === "" || matches(row, needle)));
}

export type SortValue = string | number | null;

/** Sorted copy. Null values go last whatever the direction. With `natural`, text is compared as WBS codes. */
export function sortRows<T>(rows: T[], keyOf: (row: T) => SortValue, descending: boolean, natural: boolean): T[] {
    const direction = descending ? -1 : 1;
    return [...rows].sort((a, b) => {
        const left = keyOf(a);
        const right = keyOf(b);
        if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
        if (typeof left === "number" && typeof right === "number") return direction * (left - right);
        const x = String(left);
        const y = String(right);
        return direction * (natural ? compareWbs(x, y) : x.localeCompare(y, undefined, { numeric: true }));
    });
}

export type ScaleUnit = "month" | "quarter" | "year";

export interface ScaleLabels {
    locale: string;
    /** Text before the quarter number: "Q" or "T". */
    quarterPrefix: string;
}

export interface ScaleTick {
    /** First day of the period (YYYY-MM-DD). */
    date: string;
    label: string;
    yearStart: boolean;
    /** x of the first day of the period. Negative when the period starts before the range. */
    x: number;
    /** x of the centre of the part of the period that is inside the range, for the label. */
    labelX: number;
}

export interface TimeScale {
    unit: ScaleUnit;
    /** Width of the whole range in pixels. */
    width: number;
    ticks: ScaleTick[];
    /** Pixels of a day key from the start of the range. It grows with the date and is not clipped. */
    x: (key: string) => number;
    /** True when the day key falls inside the range. */
    contains: (key: string) => boolean;
}

const DAY_MS = 86400000;
const MONTH_DAYS = 30.4375;
const YEAR_DAYS = 365.25;
const PIXELS_PER_DAY: Record<ScaleUnit, number> = { month: 3, quarter: 1, year: 0.3 };
const HALF_PERIOD_DAYS: Record<ScaleUnit, number> = { month: 15, quarter: 46, year: 183 };
const MONTHS_PER_PERIOD: Record<ScaleUnit, number> = { month: 1, quarter: 3, year: 12 };
const MONTH_LIMIT = 18;
const YEAR_LIMIT = 5;

/** Scale for a plan from `min` to `max`: up to 18 months by month, up to 5 years by quarter, longer by year. */
export function defaultScale(min: string, max: string): ScaleUnit {
    const days = dayNumber(max) - dayNumber(min);
    if (days <= MONTH_LIMIT * MONTH_DAYS) return "month";
    return days <= YEAR_LIMIT * YEAR_DAYS ? "quarter" : "year";
}

/**
 * Time scale of the Gantt. The range goes from half a period before `min` to half a period after `max`. The ticks are the first
 * days of the periods that overlap the range, with their label; `x` is linear in the date, so it never goes backwards. The width is
 * the fixed pixels per day of the unit or `availableWidth`, whichever is larger.
 */
export function timeScale(
    min: string, max: string, unit: ScaleUnit, labels: ScaleLabels = { locale: "en", quarterPrefix: "Q" }, availableWidth = 0,
): TimeScale {
    const first = dayNumber(min);
    const last = Math.max(dayNumber(max), first);
    const start = first - HALF_PERIOD_DAYS[unit];
    const end = last + HALF_PERIOD_DAYS[unit];
    // The chart is at least as wide as the available space: the pixels per day grow when the range is short.
    const totalWidth = Math.max((end - start) * PIXELS_PER_DAY[unit], availableWidth);
    const perDay = totalWidth / (end - start);
    const x = (key: string): number => (dayNumber(key) - start) * perDay;
    const step = MONTHS_PER_PERIOD[unit];
    const monthName = new Intl.DateTimeFormat(labels.locale, { month: "short", timeZone: "UTC" });
    const origin = new Date(start * DAY_MS);
    let year = origin.getUTCFullYear();
    let month = Math.floor(origin.getUTCMonth() / step) * step;
    const ticks: ScaleTick[] = [];
    for (;;) {
        const day = Date.UTC(year, month, 1) / DAY_MS;
        if (day >= end) break;
        const next = Date.UTC(year, month + step, 1) / DAY_MS;
        const label = unit === "year"
            ? `${year}`
            : unit === "quarter" ? `${labels.quarterPrefix}${month / 3 + 1} ${year}` : `${monthName.format(new Date(day * DAY_MS)).replace(".", "")} ${year}`;
        const date = new Date(day * DAY_MS).toISOString().slice(0, 10);
        ticks.push({
            date,
            label,
            yearStart: month === 0,
            x: (day - start) * perDay,
            labelX: ((Math.max(day, start) + Math.min(next, end)) / 2 - start) * perDay,
        });
        month += step;
        if (month >= 12) { month -= 12; year++; }
    }
    return {
        unit,
        width: totalWidth,
        ticks,
        x,
        contains: (key) => {
            const day = dayNumber(key);
            return day >= start && day <= end;
        },
    };
}

/** Earliest start and latest finish of all the rows, or null when no row has dates. */
export function ganttRange(rows: BaselineRow[]): { min: string; max: string } | null {
    const min = earliest(rows.flatMap((row) => [row.start, row.finish]));
    const max = latest(rows.flatMap((row) => [row.start, row.finish]));
    return min === null || max === null ? null : { min, max };
}

/** Dates the bar of a row covers. A row with only one date uses it for both ends. Null when it has none. */
export function barSpan(row: BaselineRow): { start: string; finish: string } | null {
    return spanOf(row.start, row.finish);
}

/** Dates of a bar from a start and a finish. A single date is used for both ends. Null when there is none. */
export function spanOf(first: string | null, last: string | null): { start: string; finish: string } | null {
    const start = first ?? last;
    const finish = last ?? first;
    if (start === null || finish === null) return null;
    return { start, finish: finish < start ? start : finish };
}

/** Calendar days from start to finish, both included. Null when one of them is missing. */
export function calendarDays(start: string | null, finish: string | null): number | null {
    if (start === null || finish === null) return null;
    return Math.max(0, dayNumber(finish) - dayNumber(start) + 1);
}

export type CompareStatus = "new" | "removed" | "early" | "same" | "slight" | "late";
export type CompareFilter = "all" | "changed" | "late";

/** A finish more than this many working days later than the baseline is a delay; up to it, a slight delay. */
export const LATE_DAYS = 10;

/** Dates, effort and cost of one task on one side of the comparison. The cost is null when the side has none (the current plan). */
export interface CompareSide {
    start: string | null;
    finish: string | null;
    effort: number | null;
    cost: number | null;
}

/** A task of the target of the comparison (the current plan or another baseline). */
export interface CompareTarget extends CompareSide {
    key: string;
    taskId: string;
    name: string;
    kind: RowKind;
}

/** Row of the comparison. Its start and finish cover both sides, so the Gantt range and the search work as in a baseline. */
export interface ComparisonRow extends BaselineRow {
    status: CompareStatus;
    base: CompareSide | null;
    target: CompareSide | null;
    /** Working days from the baseline date to the target date. Positive is later. Null when a side or a date is missing. */
    startDays: number | null;
    finishDays: number | null;
    /** Target effort minus baseline effort, in hours. */
    effortDelta: number | null;
    /**
     * Cost and hours deviation (target minus baseline), its percent of the baseline value and the earned value (PM percent of the
     * baseline cost). A task uses its own two sides; a summary adds the values of its leaves and computes the percents on those sums.
     * A percent is null when the baseline value is 0.
     */
    costDelta: number | null;
    costDeltaPercent: number | null;
    hoursDelta: number | null;
    hoursDeltaPercent: number | null;
    earnedValue: number | null;
}

export interface CompareTotals {
    late: number;
    slight: number;
    early: number;
    same: number;
    added: number;
    removed: number;
    baseFinish: string | null;
    targetFinish: string | null;
    endWorkingDays: number | null;
    endCalendarDays: number | null;
}

export interface Comparison {
    rows: ComparisonRow[];
    totals: CompareTotals;
}

function isWeekday(key: string): boolean {
    const weekday = ((dayNumber(key) + 4) % 7 + 7) % 7;
    return weekday !== 0 && weekday !== 6;
}

/** Working days after `from` up to `to`, with sign: positive when `to` is later. Monday to Friday without `isWorking`. Null when a date is missing. */
export function workingDelta(from: string | null, to: string | null, isWorking?: WorkingDayTest): number | null {
    if (from === null || to === null) return null;
    if (from === to) return 0;
    const forward = from < to;
    const first = forward ? from : to;
    const second = forward ? to : from;
    const days = workingDays(first, second, isWorking) - ((isWorking ?? isWeekday)(first) ? 1 : 0);
    return forward ? days : -days;
}

/** Status of a task found on both sides, from the deviation of its finish. A missing deviation counts as unchanged. */
export function deviationStatus(finishDays: number | null): CompareStatus {
    if (finishDays === null || finishDays === 0) return "same";
    if (finishDays < 0) return "early";
    return finishDays > LATE_DAYS ? "late" : "slight";
}

/** Tasks of the current plan as the target of a comparison. A summary uses its own dates and effort. The plan has no cost per task. */
export function planTargets(plan: PlanTask[]): CompareTarget[] {
    return plan.map((task) => ({
        key: `t:${task.id}`,
        taskId: task.id,
        name: task.name,
        start: task.start,
        finish: task.finish,
        effort: task.effort,
        cost: null,
        kind: task.isSummary ? "summary" : task.isMilestone ? "milestone" : "task",
    }));
}

/** Rows of another baseline (its synthesized summaries included) as the target of a comparison. */
export function viewTargets(view: BaselineView): CompareTarget[] {
    return view.rows.filter((row) => !row.group).map((row) => ({
        key: row.key, taskId: row.taskId, name: row.name, start: row.start, finish: row.finish, effort: row.effort, cost: row.cost, kind: row.kind,
    }));
}

interface Entry {
    key: string;
    taskId: string;
    base: BaselineRow | null;
    target: CompareTarget | null;
    children: Entry[];
}

function side(source: CompareSide | null): CompareSide | null {
    return source === null ? null : { start: source.start, finish: source.finish, effort: source.effort, cost: source.cost };
}

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

/** Deviation of one value: target minus baseline, rounded to 2 decimals. Null when a side or a value is missing. */
function delta(base: number | null | undefined, target: number | null | undefined): number | null {
    return base === null || base === undefined || target === null || target === undefined ? null : round2(target - base);
}

/** Percent of the deviation over the baseline value. Null when one is missing or the baseline value is 0. */
export function deltaPercent(value: number | null, base: number | null): number | null {
    return value === null || base === null || base === 0 ? null : (value / base) * 100;
}

/** Earned value: PM percent (0-100) of the baseline cost, rounded to 2 decimals. Null when one is missing. */
export function earnedValue(percent: number | null | undefined, baseCost: number | null | undefined): number | null {
    return percent === null || percent === undefined || baseCost === null || baseCost === undefined ? null : round2((percent / 100) * baseCost);
}

/** Sums a summary adds up from its leaves: the deviations, the baseline values they were taken on, and the earned value. */
interface ValueSums {
    costDelta: number | null;
    costBase: number | null;
    hoursDelta: number | null;
    hoursBase: number | null;
    earnedValue: number | null;
}

function addTo(target: number | null, value: number | null): number | null {
    return value === null ? target : round2((target ?? 0) + value);
}

/**
 * Cost, hours and earned value of every row. A task or milestone uses its own deviations. A summary (or the group, or any row with children) adds those of its
 * leaves, at any depth, and its percents are the summed deviation over the summed baseline value of the leaves that have one.
 */
function applyValueSums(rows: ComparisonRow[]): void {
    const sums = new Map<string, ValueSums>();
    const empty = (): ValueSums => ({ costDelta: null, costBase: null, hoursDelta: null, hoursBase: null, earnedValue: null });
    // Rows come parent first, so going backwards every child is done before its parent.
    for (let index = rows.length - 1; index >= 0; index--) {
        const row = rows[index];
        let own: ValueSums;
        // A row with children adds its leaves even when its task is not flagged as a summary.
        if (row.kind === "summary" || row.group || row.hasChildren) {
            own = sums.get(row.key) ?? empty();
            row.costDelta = own.costDelta;
            row.hoursDelta = own.hoursDelta;
            row.earnedValue = own.earnedValue;
        } else {
            own = {
                costDelta: row.costDelta,
                costBase: row.costDelta === null ? null : row.base?.cost ?? null,
                hoursDelta: row.hoursDelta,
                hoursBase: row.hoursDelta === null ? null : row.base?.effort ?? null,
                earnedValue: row.earnedValue,
            };
        }
        row.costDeltaPercent = deltaPercent(row.costDelta, own.costBase);
        row.hoursDeltaPercent = deltaPercent(row.hoursDelta, own.hoursBase);
        if (row.parentKey === null) continue;
        const above = sums.get(row.parentKey) ?? empty();
        above.costDelta = addTo(above.costDelta, own.costDelta);
        above.costBase = addTo(above.costBase, own.costBase);
        above.hoursDelta = addTo(above.hoursDelta, own.hoursDelta);
        above.hoursBase = addTo(above.hoursBase, own.hoursBase);
        above.earnedValue = addTo(above.earnedValue, own.earnedValue);
        sums.set(row.parentKey, above);
    }
}

function comparisonRow(
    entry: Entry, parentKey: string | null, level: number, wbs: string, isWorking?: WorkingDayTest, percent: number | null = null,
): ComparisonRow {
    const { base, target } = entry;
    const baseSide = side(base);
    const targetSide = side(target);
    const startDays = base && target ? workingDelta(base.start, target.start, isWorking) : null;
    const finishDays = base && target ? workingDelta(base.finish, target.finish, isWorking) : null;
    const effortDelta = delta(base?.effort, target?.effort);
    const kind = target?.kind ?? base?.kind ?? "task";
    return {
        key: entry.key,
        parentKey,
        taskId: entry.taskId,
        level,
        wbs,
        baselineWbs: base?.baselineWbs ?? "",
        name: base?.name ?? target?.name ?? "",
        start: earliest([base?.start ?? null, target?.start ?? null]),
        finish: latest([base?.finish ?? null, target?.finish ?? null]),
        durationDays: null,
        effort: target?.effort ?? base?.effort ?? null,
        cost: null,
        kind,
        synthesized: false,
        counts: kind !== "summary",
        hasChildren: entry.children.length > 0,
        group: false,
        status: !base ? "new" : !target ? "removed" : deviationStatus(finishDays),
        base: baseSide,
        target: targetSide,
        startDays,
        finishDays,
        effortDelta,
        // Summaries get these from their leaves in applyValueSums.
        costDelta: delta(base?.cost, target?.cost),
        costDeltaPercent: null,
        hoursDelta: effortDelta,
        hoursDeltaPercent: null,
        earnedValue: earnedValue(percent, base?.cost),
    };
}

/**
 * Compares a baseline (`base`) with a target, task by task. They are paired by the current task they point to. A task only in the
 * target is New; one only in the base is Removed; the others take their status from the working days between the two finishes.
 * The hierarchy and the order are those of the current plan. Tasks outside the plan go last, in a group named `orphanLabel`.
 * `pmPercent` is the PM percent complete (0-100) by current task id, for the earned value; without it the earned value is empty.
 */
export function compareRows(
    base: BaselineView, targets: CompareTarget[], plan: PlanTask[], orphanLabel: string, isWorking?: WorkingDayTest,
    pmPercent?: ReadonlyMap<string, number | null>,
): Comparison {
    const planIds = new Set(plan.map((task) => task.id));
    const parents = parentMap(plan);
    const order = planOrder(plan, parents);
    const wbs = computeWbs(plan);
    const orderOf = (entry: Entry): number => order.get(entry.taskId) ?? NO_SEQUENCE;

    const entries: Entry[] = [];
    const byTask = new Map<string, Entry>();
    // When a task appears twice on one side, the first row is used.
    for (const row of base.rows) {
        if (row.group || (row.taskId !== "" && byTask.has(row.taskId))) continue;
        const entry: Entry = { key: row.key, taskId: row.taskId, base: row, target: null, children: [] };
        entries.push(entry);
        if (row.taskId !== "") byTask.set(row.taskId, entry);
    }
    for (const target of targets) {
        const found = target.taskId === "" ? undefined : byTask.get(target.taskId);
        if (found) {
            found.target ??= target;
            continue;
        }
        const key = target.taskId === "" ? `n:${target.key}` : `t:${target.taskId}`;
        const entry: Entry = { key, taskId: target.taskId, base: null, target, children: [] };
        entries.push(entry);
        if (target.taskId !== "") byTask.set(target.taskId, entry);
    }

    const top: Entry[] = [];
    const lost: Entry[] = [];
    for (const entry of entries) {
        if (entry.taskId === "" || !planIds.has(entry.taskId)) {
            lost.push(entry);
            continue;
        }
        const parentId = parents.get(entry.taskId) ?? null;
        const owner = parentId === null ? undefined : byTask.get(parentId);
        if (owner && owner !== entry) owner.children.push(entry);
        else top.push(entry);
    }
    const sortEntries = (list: Entry[]): void => {
        list.sort((a, b) => orderOf(a) - orderOf(b));
        for (const entry of list) sortEntries(entry.children);
    };
    sortEntries(top);
    lost.sort((a, b) => compareWbs(a.base?.baselineWbs ?? "", b.base?.baselineWbs ?? "")
        || (a.base?.name ?? a.target?.name ?? "").localeCompare(b.base?.name ?? b.target?.name ?? ""));

    const rows: ComparisonRow[] = [];
    const emit = (list: Entry[], parentKey: string | null, level: number, orphans: boolean): void => {
        for (const entry of list) {
            const percent = pmPercent?.get(entry.taskId) ?? null;
            rows.push(comparisonRow(entry, parentKey, level, orphans ? "" : wbs.get(entry.taskId) ?? "", isWorking, percent));
            emit(entry.children, entry.key, level + 1, orphans);
        }
    };
    emit(top, null, 0, false);
    if (lost.length > 0) {
        rows.push({
            key: "group", parentKey: null, taskId: "", level: 0, wbs: "", baselineWbs: "", name: orphanLabel, start: null, finish: null,
            durationDays: null, effort: null, cost: null, kind: "summary", synthesized: true, counts: false, hasChildren: true, group: true,
            status: "same", base: null, target: null, startDays: null, finishDays: null, effortDelta: null,
            costDelta: null, costDeltaPercent: null, hoursDelta: null, hoursDeltaPercent: null, earnedValue: null,
        });
        emit(lost, "group", 1, true);
    }
    applyValueSums(rows);
    return { rows, totals: compareTotals(rows, isWorking) };
}

/** Counters of the cards. Summaries and the group are left out: only tasks and milestones count. */
export function compareTotals(rows: ComparisonRow[], isWorking?: WorkingDayTest): CompareTotals {
    const counted = rows.filter((row) => row.counts);
    const count = (status: CompareStatus): number => counted.filter((row) => row.status === status).length;
    const baseFinish = latest(counted.map((row) => row.base?.finish ?? null));
    const targetFinish = latest(counted.map((row) => row.target?.finish ?? null));
    return {
        late: count("late"),
        slight: count("slight"),
        early: count("early"),
        same: count("same"),
        added: count("new"),
        removed: count("removed"),
        baseFinish,
        targetFinish,
        endWorkingDays: workingDelta(baseFinish, targetFinish, isWorking),
        endCalendarDays: baseFinish !== null && targetFinish !== null ? dayNumber(targetFinish) - dayNumber(baseFinish) : null,
    };
}

/** Rows that pass the filter, with their parents so the hierarchy stays. "changed" is everything but unchanged; "late" is slight plus late. */
export function filterComparison(rows: ComparisonRow[], filter: CompareFilter): ComparisonRow[] {
    if (filter === "all") return rows;
    const passes = (row: ComparisonRow): boolean => (filter === "changed" ? row.status !== "same" : row.status === "slight" || row.status === "late");
    const byKey = new Map(rows.map((row) => [row.key, row] as const));
    const keep = new Set<string>();
    for (const row of rows) {
        if (!row.counts || !passes(row)) continue;
        let current: ComparisonRow | undefined = row;
        while (current && !keep.has(current.key)) {
            keep.add(current.key);
            current = current.parentKey === null ? undefined : byKey.get(current.parentKey);
        }
    }
    return rows.filter((row) => keep.has(row.key));
}
