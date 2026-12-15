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

export function wbsMap(baseline: BaselineTask[] | null): Map<string, string> {
    const map = new Map<string, string>();
    for (const row of baseline ?? []) if (row.wbs !== "") map.set(row.taskId, row.wbs);
    return map;
}

export function wbsOf(map: Map<string, string>, taskId: string): string {
    return map.get(taskId) ?? NO_WBS;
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
            outlineLevel: 1, displaySequence: sequence, percent: 0, contractualDate: null, actualFinish: null, ...over,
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
}
