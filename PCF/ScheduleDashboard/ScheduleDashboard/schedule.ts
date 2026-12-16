import { dayNumber } from "./util";

export const NO_WBS = "—";
export const LONG_OVERDUE_DAYS = 30;

/** Dates are day keys (YYYY-MM-DD) in the user's local calendar. */
export interface ProjectTask {
    id: string;
    name: string;
    start: string | null;
    end: string | null;
    isMilestone: boolean;
    isSummary: boolean;
    outlineLevel: number | null;
    displaySequence: number | null;
    /** Id of the parent task in the Project Operations hierarchy. Null for root tasks. */
    parentId: string | null;
    percent: number | null;
    contractualDate: string | null;
    actualFinish: string | null;
}

export interface BaselineTask {
    taskId: string;
    wbs: string;
    start: string | null;
    finish: string | null;
}

export interface OverdueItem {
    task: ProjectTask;
    days: number;
}

export interface ContractualItem {
    task: ProjectTask;
    contractualDate: string;
    days: number;
    reason: "slipped" | "overdue";
}

export interface SlippedItem {
    task: ProjectTask;
    baselineFinish: string;
    days: number;
}

export interface FinishSlip {
    days: number;
    baselineFinish: string;
    currentFinish: string;
}

function diff(later: string, earlier: string): number {
    return dayNumber(later) - dayNumber(earlier);
}

function percentOf(task: ProjectTask): number {
    return task.percent ?? 0;
}

function byDaysDesc<T extends { days: number; task: ProjectTask }>(items: T[]): T[] {
    return items.sort((a, b) => b.days - a.days || (a.task.displaySequence ?? 0) - (b.task.displaySequence ?? 0));
}

function overdue(tasks: ProjectTask[], today: string, eligible: (task: ProjectTask) => boolean): OverdueItem[] {
    const items: OverdueItem[] = [];
    for (const task of tasks) {
        if (!eligible(task) || task.end === null || percentOf(task) >= 100) continue;
        const days = diff(today, task.end);
        if (days > 0) items.push({ task, days });
    }
    return byDaysDesc(items);
}

export function overdueTasks(tasks: ProjectTask[], today: string): OverdueItem[] {
    return overdue(tasks, today, (task) => !task.isSummary && !task.isMilestone);
}

export function overdueMilestones(tasks: ProjectTask[], today: string): OverdueItem[] {
    return overdue(tasks, today, (task) => task.isMilestone);
}

/** Milestones with a contractual date that are late against it. Null when no milestone has a contractual date. */
export function contractualAtRisk(tasks: ProjectTask[], today: string): ContractualItem[] | null {
    const withDate = tasks.filter((task) => task.isMilestone && task.contractualDate !== null);
    if (withDate.length === 0) return null;
    const items: ContractualItem[] = [];
    for (const task of withDate) {
        const contractual = task.contractualDate!;
        const slip = task.end === null ? 0 : diff(task.end, contractual);
        const late = percentOf(task) < 100 ? diff(today, contractual) : 0;
        if (slip <= 0 && late <= 0) continue;
        items.push({ task, contractualDate: contractual, days: Math.max(slip, late), reason: slip > 0 ? "slipped" : "overdue" });
    }
    return byDaysDesc(items);
}

/** Non-summary tasks whose current finish is at least one day after the finish in the baseline. */
export function slippedTasks(tasks: ProjectTask[], baseline: BaselineTask[] | null): SlippedItem[] {
    if (!baseline) return [];
    const finishes = new Map<string, string>();
    for (const row of baseline) if (row.finish !== null) finishes.set(row.taskId, row.finish);
    const items: SlippedItem[] = [];
    for (const task of tasks) {
        const baselineFinish = finishes.get(task.id);
        if (task.isSummary || task.end === null || baselineFinish === undefined) continue;
        const days = diff(task.end, baselineFinish);
        if (days >= 1) items.push({ task, baselineFinish, days });
    }
    return byDaysDesc(items);
}

export function latestEnd(tasks: ProjectTask[]): string | null {
    let latest: string | null = null;
    for (const task of tasks) if (task.end !== null && (latest === null || task.end > latest)) latest = task.end;
    return latest;
}

export function latestBaselineFinish(baseline: BaselineTask[] | null): string | null {
    let latest: string | null = null;
    for (const row of baseline ?? []) if (row.finish !== null && (latest === null || row.finish > latest)) latest = row.finish;
    return latest;
}

/** Latest current finish minus latest baseline finish, in days. Null without a baseline. */
export function projectFinishSlip(tasks: ProjectTask[], baseline: BaselineTask[] | null): FinishSlip | null {
    const baselineFinish = latestBaselineFinish(baseline);
    const currentFinish = latestEnd(tasks);
    if (baselineFinish === null || currentFinish === null) return null;
    return { days: diff(currentFinish, baselineFinish), baselineFinish, currentFinish };
}

/**
 * WBS code of every task, computed from the parent/child hierarchy: children sorted by display sequence and numbered 1, 2, 3...
 * per level, joined with "." to the parent code. Tasks whose parent is not in the list count as roots. Cycles are ignored.
 */
export function computeWbs(tasks: ProjectTask[]): Map<string, string> {
    const ids = new Set(tasks.map((task) => task.id));
    const children = new Map<string, ProjectTask[]>();
    const roots: ProjectTask[] = [];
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
    const sequence = (task: ProjectTask): number => task.displaySequence ?? Number.MAX_SAFE_INTEGER;
    const bySequence = (a: ProjectTask, b: ProjectTask): number => sequence(a) - sequence(b);
    const codes = new Map<string, string>();
    const pending: { task: ProjectTask; code: string }[] = [];
    const enqueue = (list: ProjectTask[], prefix: string): void => {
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

/** WBS per task id: the computed one first and the baseline row (axz_wbs) as a fallback. */
export function wbsMap(baseline: BaselineTask[] | null, computed?: Map<string, string>): Map<string, string> {
    const map = new Map<string, string>();
    for (const row of baseline ?? []) if (row.wbs !== "") map.set(row.taskId, row.wbs);
    for (const [taskId, code] of computed ?? []) map.set(taskId, code);
    return map;
}

export function wbsOf(map: Map<string, string>, taskId: string): string {
    return map.get(taskId) ?? NO_WBS;
}

export type MilestoneStatus = "completed" | "overdue" | "atRisk" | "late" | "onTime";

export interface MilestoneRow {
    id: string;
    name: string;
    wbs: string;
    baselineDate: string | null;
    currentDate: string;
    contractualDate: string | null;
    percent: number;
    /** Current date minus baseline date in calendar days. Null without a baseline row. */
    deviationDays: number | null;
    status: MilestoneStatus;
    /** Completed milestone whose current date is at least one day after its baseline date. Status stays "completed". */
    completedLate: boolean;
}

function milestoneStatus(
    percent: number, currentDate: string, contractualDate: string | null, deviationDays: number | null, today: string,
): MilestoneStatus {
    if (percent >= 100) return "completed";
    if (currentDate < today) return "overdue";
    if (contractualDate !== null && currentDate > contractualDate) return "atRisk";
    if (deviationDays !== null && deviationDays > 0) return "late";
    return "onTime";
}

const STATUS_PRIORITY: Record<MilestoneStatus, number> = { overdue: 0, atRisk: 1, late: 2, onTime: 3, completed: 4 };

/** Assignee names of a task: up to two, then "Name1, Name2 +N". The dash when there are none. */
export function assigneesText(names: string[] | undefined, dash: string): string {
    const unique: string[] = [];
    for (const name of names ?? []) if (name !== "" && !unique.includes(name)) unique.push(name);
    if (unique.length === 0) return dash;
    if (unique.length <= 2) return unique.join(", ");
    return `${unique[0]}, ${unique[1]} +${unique.length - 2}`;
}

/** One row per milestone with a current finish date, sorted by status priority and then by that date. */
export function milestoneRows(
    tasks: ProjectTask[], baselineRows: BaselineTask[] | null, today: string, computedWbs?: Map<string, string>,
): MilestoneRow[] {
    const baseline = new Map<string, BaselineTask>();
    for (const row of baselineRows ?? []) baseline.set(row.taskId, row);
    const items: { row: MilestoneRow; sequence: number }[] = [];
    for (const task of tasks) {
        if (!task.isMilestone || task.end === null) continue;
        const source = baseline.get(task.id);
        const baselineDate = source?.finish ?? null;
        const percent = task.percent ?? 0;
        const deviationDays = baselineDate === null ? null : diff(task.end, baselineDate);
        const status = milestoneStatus(percent, task.end, task.contractualDate, deviationDays, today);
        const wbs = computedWbs?.get(task.id) ?? (source && source.wbs !== "" ? source.wbs : NO_WBS);
        items.push({
            row: {
                id: task.id, name: task.name, wbs, baselineDate, currentDate: task.end, contractualDate: task.contractualDate,
                percent, deviationDays, status, completedLate: status === "completed" && deviationDays !== null && deviationDays >= 1,
            },
            sequence: task.displaySequence ?? 0,
        });
    }
    items.sort((a, b) => (
        STATUS_PRIORITY[a.row.status] - STATUS_PRIORITY[b.row.status]
        || diff(a.row.currentDate, b.row.currentDate)
        || a.sequence - b.sequence
    ));
    return items.map((item) => item.row);
}

export type LinkType = "FS" | "SS" | "FF" | "SF";

/** Link type values of msdyn_projecttaskdependencylinktype. */
const LINK_TYPES: Record<number, LinkType> = { 0: "FF", 1: "FS", 2: "SF", 3: "SS" };

export interface TaskDependency {
    predecessorId: string;
    successorId: string;
    /** Raw option value of the link type. */
    linkType: number | null;
}

export interface ConflictEnd {
    id: string;
    wbs: string;
    name: string;
    /** The date that takes part in the comparison (start or finish, depending on the link type). */
    date: string;
}

export interface DependencyConflict {
    predecessor: ConflictEnd;
    successor: ConflictEnd;
    type: LinkType;
    /** Calendar days by which the successor date precedes what the link allows. Always at least 1. */
    days: number;
}

/**
 * Links whose successor starts or finishes before its predecessor allows, by at least one calendar day.
 * Completed successors (nothing left to fix) and links that involve a summary task are excluded. Sorted by overlap, largest first.
 */
export function dependencyConflicts(tasks: ProjectTask[], deps: TaskDependency[], wbs: Map<string, string>): DependencyConflict[] {
    const byId = new Map<string, ProjectTask>();
    for (const task of tasks) byId.set(task.id, task);
    const items: { conflict: DependencyConflict; sequence: number }[] = [];
    for (const dep of deps) {
        const type = dep.linkType === null ? undefined : LINK_TYPES[dep.linkType];
        const predecessor = byId.get(dep.predecessorId);
        const successor = byId.get(dep.successorId);
        if (type === undefined || !predecessor || !successor) continue;
        if (predecessor.isSummary || successor.isSummary || percentOf(successor) >= 100) continue;
        const predecessorDate = type === "FS" || type === "FF" ? predecessor.end : predecessor.start;
        const successorDate = type === "FS" || type === "SS" ? successor.start : successor.end;
        if (predecessorDate === null || successorDate === null) continue;
        const days = Math.ceil(diff(predecessorDate, successorDate));
        if (days < 1) continue;
        items.push({
            conflict: {
                predecessor: { id: predecessor.id, wbs: wbsOf(wbs, predecessor.id), name: predecessor.name, date: predecessorDate },
                successor: { id: successor.id, wbs: wbsOf(wbs, successor.id), name: successor.name, date: successorDate },
                type,
                days,
            },
            sequence: successor.displaySequence ?? 0,
        });
    }
    items.sort((a, b) => b.conflict.days - a.conflict.days || a.sequence - b.sequence);
    return items.map((item) => item.conflict);
}

/** Link type of a raw msdyn_projecttaskdependencylinktype value. Null when the value is empty or unknown. */
export function linkTypeOf(value: number | null): LinkType | null {
    return value === null ? null : LINK_TYPES[value] ?? null;
}

const SPANISH_LINK_TYPES: Record<LinkType, string> = { FS: "FC", SS: "CC", FF: "FF", SF: "CF" };

/** Link type code: FS/SS/FF/SF in English, FC/CC/FF/CF in Spanish. */
export function linkTypeLabel(type: LinkType, spanish: boolean): string {
    return spanish ? SPANISH_LINK_TYPES[type] : type;
}

/** Predecessors as "WBS type" separated by "; " (for example "1.2.3 FC; 1.2.4 CC"). */
export function predecessorsText(items: { wbs: string; type: LinkType }[], spanish: boolean): string {
    return items.map((item) => `${item.wbs} ${linkTypeLabel(item.type, spanish)}`).join("; ");
}

export const CSV_SEPARATOR = ";";

/** CSV field: wrapped in double quotes when it has the separator, a double quote or a line break (inner quotes doubled). */
export function csvField(value: string): string {
    return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

/** Free text for a CSV cell: a leading = + - @ or tab is prefixed with an apostrophe so Excel never reads it as a formula. */
export function csvText(value: string): string {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** Number with at most 2 decimals; decimal comma in Spanish, point otherwise. Empty for null. */
export function csvNumber(value: number | null, spanish: boolean): string {
    if (value === null || !Number.isFinite(value)) return "";
    const text = String(Math.round(value * 100) / 100);
    return spanish ? text.replace(".", ",") : text;
}

/** dd/MM/yyyy of a YYYY-MM-DD day key. Empty for null. */
export function csvDate(day: string | null): string {
    const match = day === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

/** One CSV line (no line break): every field quoted as needed and joined with the separator. */
export function csvLine(fields: string[]): string {
    return fields.map(csvField).join(CSV_SEPARATOR);
}

function check(condition: boolean, message: string): void {
    if (!condition) throw new Error(`schedule selfCheck failed: ${message}`);
}

export function selfCheck(): void {
    const today = "2026-06-15";
    let sequence = 0;
    const task = (over: Partial<ProjectTask>): ProjectTask => {
        sequence += 1;
        return {
            id: `t${sequence}`, name: `Task ${sequence}`, start: "2026-06-01", end: "2026-06-30", isMilestone: false, isSummary: false,
            outlineLevel: 1, displaySequence: sequence, parentId: null, percent: 0, contractualDate: null, actualFinish: null, ...over,
        };
    };

    const late = task({ end: "2026-06-10", percent: 50 });
    const done = task({ end: "2026-06-10", percent: 100 });
    const summary = task({ end: "2026-06-10", percent: 10, isSummary: true });
    const onTime = task({ end: "2026-06-15", percent: 0 });
    const overdueList = overdueTasks([late, done, summary, onTime], today);
    check(overdueList.length === 1 && overdueList[0].task.id === late.id, "overdue task at 50% must count and nothing else");
    check(overdueList[0].days === 5, "overdue days must be today minus finish");
    check(overdueTasks([done], today).length === 0, "task overdue at 100% must not count");
    check(overdueTasks([summary], today).length === 0, "summary task must not count");

    const milestone = task({ end: "2026-06-01", isMilestone: true, percent: 0 });
    check(overdueMilestones([milestone, late], today).length === 1, "overdue milestone must count");
    check(overdueTasks([milestone], today).length === 0, "milestone must not be an overdue task");

    check(contractualAtRisk([late, milestone], today) === null, "no contractual date must return null");
    const contractual = task({ end: "2026-07-10", isMilestone: true, contractualDate: "2026-07-01", percent: 0 });
    const risk = contractualAtRisk([contractual], today);
    check(risk !== null && risk.length === 1 && risk[0].days === 9, "milestone finishing after its contractual date must be at risk");
    const safe = task({ end: "2026-06-20", isMilestone: true, contractualDate: "2026-07-01", percent: 0 });
    const none = contractualAtRisk([safe], today);
    check(none !== null && none.length === 0, "milestone before its contractual date must not be at risk");

    const slipping = task({ end: "2026-06-10" });
    const same = task({ end: "2026-06-05" });
    const baseline: BaselineTask[] = [
        { taskId: slipping.id, wbs: "1.1", start: null, finish: "2026-06-05" },
        { taskId: same.id, wbs: "1.2", start: null, finish: "2026-06-05" },
    ];
    const slipped = slippedTasks([slipping, same], baseline);
    check(slipped.length === 1 && slipped[0].days === 5, "a 5-day slip must be reported as 5 days");
    check(wbsOf(wbsMap(baseline), slipping.id) === "1.1" && wbsOf(wbsMap(baseline), "x") === NO_WBS, "WBS must come from the baseline row");

    check(projectFinishSlip([slipping], null) === null, "project without baseline must return null");
    check(projectFinishSlip([slipping, same], []) === null, "empty baseline must return null");
    const finish = projectFinishSlip([slipping, same], baseline);
    check(finish !== null && finish.days === 5 && finish.baselineFinish === "2026-06-05", "finish deviation must be latest finish minus latest baseline finish");

    const ms = (over: Partial<ProjectTask>): ProjectTask => task({ isMilestone: true, ...over });
    const msDone = ms({ end: "2026-06-01", percent: 100 });
    const msOverdue = ms({ end: "2026-06-10", percent: 0 });
    const msRisk = ms({ end: "2026-07-10", contractualDate: "2026-07-01" });
    const msLate = ms({ end: "2026-07-20" });
    const msOnTime = ms({ end: "2026-07-25" });
    const msNoBaseline = ms({ end: "2026-08-01" });
    const msBaseline: BaselineTask[] = [
        { taskId: msDone.id, wbs: "2.1", start: null, finish: "2026-06-01" },
        { taskId: msOverdue.id, wbs: "2.2", start: null, finish: "2026-06-10" },
        { taskId: msRisk.id, wbs: "2.3", start: null, finish: "2026-07-05" },
        { taskId: msLate.id, wbs: "2.4", start: null, finish: "2026-07-15" },
        { taskId: msOnTime.id, wbs: "2.5", start: null, finish: "2026-07-25" },
    ];
    const msOverdueEarly = ms({ end: "2026-06-05", percent: 0 });
    msBaseline.push({ taskId: msOverdueEarly.id, wbs: "2.6", start: null, finish: "2026-06-05" });
    const rows = milestoneRows([msNoBaseline, msOnTime, msLate, late, msRisk, msOverdue, msDone, msOverdueEarly], msBaseline, today);
    check(rows.length === 7, "only milestones must produce a row");
    check(
        rows.map((row) => row.status).join() === "overdue,overdue,atRisk,late,onTime,onTime,completed",
        "milestones must be sorted overdue, atRisk, late, onTime, completed",
    );
    check(rows[0].id === msOverdueEarly.id && rows[1].id === msOverdue.id, "milestones of the same status must be sorted by ascending date");
    check(rows[4].id === msOnTime.id && rows[5].id === msNoBaseline.id, "on-time milestones must be sorted by ascending date");
    check(rows[6].status === "completed", "a milestone at 100% must be completed even when its date has passed");
    check(rows[1].status === "overdue" && rows[1].deviationDays === 0, "a past milestone below 100% must be overdue");
    check(rows[2].status === "atRisk" && rows[2].deviationDays === 5, "a milestone after its contractual date must be at risk");
    check(rows[3].status === "late" && rows[3].deviationDays === 5 && rows[3].wbs === "2.4", "a milestone after its baseline must be late");
    check(rows[4].status === "onTime" && rows[4].deviationDays === 0, "a milestone on its baseline date must be on time");
    check(rows[5].deviationDays === null && rows[5].wbs === NO_WBS && rows[5].baselineDate === null, "no baseline row must give null deviation");
    check(rows.every((row) => !row.completedLate), "no row of the first set is completed late");
    const msDoneLate = ms({ end: "2026-06-05", percent: 100 });
    const lateRows = milestoneRows([msDoneLate, msDone], [
        { taskId: msDoneLate.id, wbs: "3.1", start: null, finish: "2026-06-01" },
        { taskId: msDone.id, wbs: "3.2", start: null, finish: "2026-06-01" },
    ], today);
    check(lateRows.find((row) => row.id === msDoneLate.id)?.completedLate === true, "completed 4 days after baseline must be completed late");
    check(lateRows.find((row) => row.id === msDone.id)?.completedLate === false, "completed on its baseline date must not be completed late");
    check(assigneesText(undefined, "-") === "-" &&assigneesText([], "-") === "-", "no assignments must give the dash");
    check(assigneesText(["Ann", "Ann", "Bob"], "-") === "Ann, Bob", "assignee names must be unique");
    check(assigneesText(["Ann", "Bob", "Cy", "Di"], "-") === "Ann, Bob +2", "more than two assignees must show the count of the rest");
    check(milestoneRows([msRisk], null, today)[0].status === "atRisk", "contractual risk must not need a baseline");

    const wbsA = task({ displaySequence: 1 });
    const wbsB = task({ displaySequence: 2, parentId: wbsA.id });
    const wbsC = task({ displaySequence: 1, parentId: wbsA.id });
    const wbsD = task({ displaySequence: 1, parentId: wbsC.id });
    const wbsE = task({ displaySequence: 2 });
    const wbs = computeWbs([wbsA, wbsB, wbsC, wbsD, wbsE]);
    check(wbs.get(wbsA.id) === "1" && wbs.get(wbsC.id) === "1.1", "WBS of a root and of its first child by sequence");
    check(wbs.get(wbsD.id) === "1.1.1" && wbs.get(wbsB.id) === "1.2" && wbs.get(wbsE.id) === "2", "WBS must follow the hierarchy");
    const wbsF = task({ displaySequence: 1 });
    const wbsG = task({ displaySequence: 2, parentId: wbsF.id });
    wbsF.parentId = wbsG.id;
    check(computeWbs([wbsF, wbsG]).size === 0, "a cycle without a root must not loop");
    check(wbsOf(wbsMap(baseline, wbs), wbsB.id) === "1.2", "computed WBS must win over the baseline row");
    check(wbsOf(wbsMap(baseline, wbs), slipping.id) === "1.1", "baseline WBS must be the fallback");

    const link = (predecessor: ProjectTask, successor: ProjectTask, linkType: number): TaskDependency => (
        { predecessorId: predecessor.id, successorId: successor.id, linkType }
    );
    const depWbs = new Map<string, string>();
    const predTask = task({ start: "2026-06-01", end: "2026-06-10" });
    const succEarly = task({ start: "2026-06-07", end: "2026-06-20" });
    const fsConflicts = dependencyConflicts([predTask, succEarly], [link(predTask, succEarly, 1)], depWbs);
    check(fsConflicts.length === 1 && fsConflicts[0].days === 3 && fsConflicts[0].type === "FS", "FS with the successor 3 days early must give 3");
    check(fsConflicts[0].predecessor.date === "2026-06-10" && fsConflicts[0].successor.date === "2026-06-07", "FS must compare finish with start");
    const succSameDay = task({ start: "2026-06-10", end: "2026-06-20" });
    check(dependencyConflicts([predTask, succSameDay], [link(predTask, succSameDay, 1)], depWbs).length === 0, "FS on the same day must not conflict");
    const succDone = task({ start: "2026-06-07", end: "2026-06-20", percent: 100 });
    check(dependencyConflicts([predTask, succDone], [link(predTask, succDone, 1)], depWbs).length === 0, "completed successor must be excluded");
    const ssConflicts = dependencyConflicts([predTask, succEarly], [link(predTask, succEarly, 3)], depWbs);
    check(ssConflicts.length === 0, "SS with the successor starting after the predecessor must not conflict");
    const succBeforeStart = task({ start: "2026-05-29", end: "2026-06-20" });
    const ssBefore = dependencyConflicts([predTask, succBeforeStart], [link(predTask, succBeforeStart, 3)], depWbs);
    check(ssBefore.length === 1 && ssBefore[0].days === 3 && ssBefore[0].type === "SS", "SS must compare start with start");
    const succShort = task({ start: "2026-06-05", end: "2026-06-08" });
    const ffConflicts = dependencyConflicts([predTask, succShort], [link(predTask, succShort, 0)], depWbs);
    check(ffConflicts.length === 1 && ffConflicts[0].days === 2 && ffConflicts[0].type === "FF", "FF must compare finish with finish");
    const sfConflicts = dependencyConflicts([predTask, succShort], [link(predTask, succShort, 2)], depWbs);
    check(sfConflicts.length === 0, "SF with the successor finishing after the predecessor start must not conflict");
    const summaryPred = task({ start: "2026-06-01", end: "2026-06-10", isSummary: true });
    check(dependencyConflicts([summaryPred, succEarly], [link(summaryPred, succEarly, 1)], depWbs).length === 0, "summary predecessor must be excluded");
    const summarySucc = task({ start: "2026-06-07", end: "2026-06-20", isSummary: true });
    check(dependencyConflicts([predTask, summarySucc], [link(predTask, summarySucc, 1)], depWbs).length === 0, "summary successor must be excluded");
    const succLater = task({ start: "2026-06-09", end: "2026-06-20" });
    const sorted = dependencyConflicts(
        [predTask, succEarly, succLater], [link(predTask, succLater, 1), link(predTask, succEarly, 1)], depWbs,
    );
    check(sorted.length === 2 && sorted[0].days === 3 && sorted[1].days === 1, "conflicts must be sorted by overlap descending");

    check(linkTypeOf(1) === "FS" && linkTypeOf(3) === "SS" && linkTypeOf(99) === null && linkTypeOf(null) === null, "link type mapping");
    const predecessors: { wbs: string; type: LinkType }[] = [{ wbs: "1.2.3", type: "FS" }, { wbs: "1.2.4", type: "SS" }];
    check(predecessorsText(predecessors, true) === "1.2.3 FC; 1.2.4 CC", "Spanish predecessors must use FC/CC");
    check(predecessorsText(predecessors, false) === "1.2.3 FS; 1.2.4 SS", "English predecessors must use FS/SS");
    check(predecessorsText([{ wbs: "2", type: "SF" }, { wbs: "3", type: "FF" }], true) === "2 CF; 3 FF", "Spanish SF/FF must be CF/FF");
    check(predecessorsText([], true) === "", "no predecessors must give an empty text");
    check(csvLine(["a", "b", ""]) === "a;b;", "CSV line must be joined with semicolons and keep empty fields");
    check(csvLine(["a;b", "c"]) === "\"a;b\";c", "a field with a semicolon must be quoted");
    check(csvLine(["say \"hi\""]) === "\"say \"\"hi\"\"\"", "inner double quotes must be doubled");
    check(csvLine(["x\ny"]) === "\"x\ny\"", "a field with a line break must be quoted");
    check(csvNumber(1.5, true) === "1,5" && csvNumber(1.5, false) === "1.5" && csvNumber(null, true) === "", "decimal comma only in Spanish");
    check(csvNumber(2.456, true) === "2,46" && csvNumber(3, true) === "3", "CSV numbers must round to 2 decimals");
    check(csvDate("2026-06-05") === "05/06/2026" && csvDate(null) === "", "CSV dates must be dd/MM/yyyy");
    check(csvText("=SUM(A1)") === "'=SUM(A1)" && csvText("Plain") === "Plain", "formula-like text must be neutralised");
}
