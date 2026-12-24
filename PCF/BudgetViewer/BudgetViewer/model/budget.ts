/**
 * Budget figures of the panel. Pure functions (no Dataverse, no React) so they can be checked with sample numbers.
 * Amounts follow the standard Project Operations budget line:
 * - amount = msdyn_amount (budget without contingency), contingency = msdyn_budgetcontingency,
 *   budget = msdyn_budgetamount (with contingency), actual = msdyn_actualamount, forecast = msdyn_forecastamount.
 * - variance = budget with contingency − forecast (same meaning as msdyn_amountvariance).
 */
import { DAY_MS, DayKey, monthIndexOf, periodOfIndex, todayKey } from "./period";
import { BUDGET_STATUS, BudgetLine, BudgetMonth, BudgetVersion, CostType } from "./types";

/** Traffic light thresholds of the consumption to date (provisional, pending the PMO decision). */
export const AMBER_FROM = 0.8;
export const RED_ABOVE = 1;
/** Contingency consumed: amber above half of the contingency, red above all of it. */
export const CONTINGENCY_AMBER_ABOVE = 0.5;
/** Cents: differences below this are rounding. */
const EPS = 0.005;

export type Light = "red" | "amber" | "green";
export type LightReason = "consumptionOver" | "forecastOverCeiling" | "consumptionHigh" | "forecastOverBudget";
export type GroupMode = "type" | "task";

/** Today and the last closed month (the month before today's). */
export interface Cutoff {
    today: DayKey;
    /** Month index of today. */
    currentMonth: number;
    /** Last day of the month before today's: the budget "to date" counts the periods ending on or before it. */
    closedEnd: DayKey;
}

export function cutoffOf(now = new Date()): Cutoff {
    const today = todayKey(now);
    const currentMonth = monthIndexOf(today);
    return { today, currentMonth, closedEnd: periodOfIndex(currentMonth).start - DAY_MS };
}

/** Last day of a period: msdyn_enddate, or the end of its month when the detail has no end date. */
export const periodEnd = (month: BudgetMonth): DayKey => month.end ?? periodOfIndex(month.index).end;

/** Budget without contingency of the periods already closed (end on or before the last day of the previous month). */
export function budgetToDate(line: BudgetLine, cutoff: Cutoff): number {
    return line.months.reduce((total, month) => total + (periodEnd(month) <= cutoff.closedEnd ? month.amount : 0), 0);
}

/** a / b, undefined when b is 0 (shown as "—"). */
export function ratio(a: number, b: number): number | undefined {
    return Math.abs(b) < EPS ? undefined : a / b;
}

export interface Totals {
    amount: number;
    contingency: number;
    budget: number;
    actual: number;
    forecast: number;
    budgetToDate: number;
    /** budget with contingency − forecast; negative: the forecast exceeds the ceiling. */
    variance: number;
    /** Forecast above the budget without contingency (0 when it is within). */
    overrun: number;
    /** actual / budget to date. */
    consumptionToDate?: number;
    /** actual / budget without contingency. */
    actualShare?: number;
    /** overrun / contingency. */
    contingencyConsumed?: number;
}

export function totalsOf(lines: readonly BudgetLine[], cutoff: Cutoff): Totals {
    let amount = 0;
    let contingency = 0;
    let budget = 0;
    let actual = 0;
    let forecast = 0;
    let toDate = 0;
    for (const line of lines) {
        amount += line.amount;
        contingency += line.contingency;
        budget += line.budgetAmount;
        actual += line.actual;
        forecast += line.forecast;
        toDate += budgetToDate(line, cutoff);
    }
    const overrun = Math.max(0, forecast - amount);
    return {
        amount, contingency, budget, actual, forecast, budgetToDate: toDate,
        variance: budget - forecast,
        overrun: overrun < EPS ? 0 : overrun,
        consumptionToDate: ratio(actual, toDate),
        actualShare: ratio(actual, amount),
        contingencyConsumed: ratio(overrun < EPS ? 0 : overrun, contingency),
    };
}

/** Colour of a consumption: green below 80 %, amber from 80 % to 100 %, red above 100 %. */
export function consumptionLight(consumption: number | undefined): Light | undefined {
    if (consumption === undefined) return undefined;
    if (consumption > RED_ABOVE + 1e-9) return "red";
    return consumption >= AMBER_FROM - 1e-9 ? "amber" : "green";
}

export function contingencyLight(consumed: number | undefined): Light | undefined {
    if (consumed === undefined) return undefined;
    if (consumed > 1 + 1e-9) return "red";
    return consumed > CONTINGENCY_AMBER_ABOVE ? "amber" : "green";
}

export interface LightResult {
    light: Light;
    reasons: LightReason[];
}

/**
 * Traffic light of a line (or group): red if consumption to date > 100 % or forecast > budget with contingency; amber if
 * consumption to date is 80-100 % or forecast > budget without contingency; green otherwise.
 */
export function lightOf(consumption: number | undefined, forecast: number, amount: number, contingency: number): LightResult {
    const red: LightReason[] = [];
    if (consumption !== undefined && consumption > RED_ABOVE + 1e-9) red.push("consumptionOver");
    if (forecast > amount + contingency + EPS) red.push("forecastOverCeiling");
    if (red.length > 0) return { light: "red", reasons: red };
    const amber: LightReason[] = [];
    if (consumption !== undefined && consumption >= AMBER_FROM - 1e-9) amber.push("consumptionHigh");
    if (forecast > amount + EPS) amber.push("forecastOverBudget");
    return amber.length > 0 ? { light: "amber", reasons: amber } : { light: "green", reasons: [] };
}

export interface LineState {
    line: BudgetLine;
    budgetToDate: number;
    consumptionToDate?: number;
    variance: number;
    /** forecast − budget without contingency (sort key of the task grouping). */
    overBudget: number;
    light: Light;
    reasons: LightReason[];
}

export function lineState(line: BudgetLine, cutoff: Cutoff): LineState {
    const toDate = budgetToDate(line, cutoff);
    const consumption = ratio(line.actual, toDate);
    const { light, reasons } = lightOf(consumption, line.forecast, line.amount, line.contingency);
    return {
        line, budgetToDate: toDate, consumptionToDate: consumption, variance: line.budgetAmount - line.forecast,
        overBudget: line.forecast - line.amount, light, reasons,
    };
}

export const hasWarning = (state: LineState): boolean => state.light !== "green";

/** Lines whose consumption to date is above 100 %, highest first. */
export function overConsumed(states: readonly LineState[]): LineState[] {
    return states.filter((state) => state.consumptionToDate !== undefined && state.consumptionToDate > RED_ABOVE + 1e-9)
        .sort((a, b) => (b.consumptionToDate ?? 0) - (a.consumptionToDate ?? 0));
}

export interface LineGroup {
    key: string;
    label: string;
    costType?: CostType;
    states: LineState[];
    totals: Totals;
}

export interface GroupNames {
    /** Name of the cost type of a line (Labour, Expenses, Material or its formatted classification). */
    typeOf: (line: BudgetLine) => string;
    noTask: string;
}

const TYPE_ORDER: Record<CostType, number> = { time: 0, expense: 1, material: 2, other: 3 };

/**
 * Groups of the table. By cost type: Labour, Expenses, Material, then the other classifications, lines by start date.
 * By task: tasks sorted by Σ (forecast − budget without contingency), highest first, and the lines of each task the same way.
 */
export function groupLines(states: readonly LineState[], mode: GroupMode, cutoff: Cutoff, names: GroupNames): LineGroup[] {
    const groups = new Map<string, LineGroup>();
    for (const state of states) {
        const line = state.line;
        const key = mode === "type"
            ? (line.costType === "other" ? `other|${line.classLabel}` : line.costType)
            : (line.taskId || "");
        let group = groups.get(key);
        if (!group) {
            const label = mode === "type" ? names.typeOf(line) : (line.taskName || names.noTask);
            group = { key, label, costType: mode === "type" ? line.costType : undefined, states: [], totals: totalsOf([], cutoff) };
            groups.set(key, group);
        }
        group.states.push(state);
    }
    const list = Array.from(groups.values());
    for (const group of list) group.totals = totalsOf(group.states.map((state) => state.line), cutoff);
    if (mode === "type") {
        for (const group of list) {
            group.states.sort((a, b) => (a.line.start ?? 0) - (b.line.start ?? 0) || a.line.taskName.localeCompare(b.line.taskName));
        }
        return list.sort((a, b) => TYPE_ORDER[a.costType ?? "other"] - TYPE_ORDER[b.costType ?? "other"] || a.label.localeCompare(b.label));
    }
    for (const group of list) group.states.sort((a, b) => b.overBudget - a.overBudget);
    return list.sort((a, b) => (b.totals.forecast - b.totals.amount) - (a.totals.forecast - a.totals.amount) || a.label.localeCompare(b.label));
}

/** One month of the cumulative chart. actual and forecast are undefined where their line is not drawn. */
export interface ChartPoint {
    index: number;
    budget: number;
    actual?: number;
    forecast?: number;
}

/**
 * Cumulative curves from the first to the last month of the monthly distribution:
 * - budget: Σ amount of the details (without contingency);
 * - actual: Σ actual of the details, up to today's month;
 * - forecast: the actual up to the last closed month, then + the forecast of the details of the later months.
 */
export function buildChart(lines: readonly BudgetLine[], cutoff: Cutoff): ChartPoint[] {
    const byMonth = new Map<number, BudgetMonth>();
    for (const line of lines) {
        for (const month of line.months) {
            const sum = byMonth.get(month.index) ?? { index: month.index, amount: 0, actual: 0, forecast: 0, quantity: 0 };
            sum.amount += month.amount;
            sum.actual += month.actual;
            sum.forecast += month.forecast;
            byMonth.set(month.index, sum);
        }
    }
    if (byMonth.size === 0) return [];
    const indexes = Array.from(byMonth.keys());
    const first = Math.min(...indexes);
    const last = Math.max(...indexes);
    const lastClosed = cutoff.currentMonth - 1;
    const points: ChartPoint[] = [];
    let budget = 0;
    let actual = 0;
    let forecast = 0;
    for (let index = first; index <= last; index++) {
        const month = byMonth.get(index);
        budget += month?.amount ?? 0;
        if (index <= cutoff.currentMonth) actual += month?.actual ?? 0;
        if (index <= lastClosed) forecast = actual;
        else forecast += month?.forecast ?? 0;
        points.push({
            index,
            budget,
            actual: index <= cutoff.currentMonth ? actual : undefined,
            forecast: index >= lastClosed ? forecast : undefined,
        });
    }
    return points;
}

/** The version in force: the project's current budget; else the latest approved; else the newest. */
export function defaultVersion(versions: readonly BudgetVersion[], currentBudgetId: string): BudgetVersion | undefined {
    const current = versions.find((version) => version.id === currentBudgetId);
    if (current) return current;
    const approved = versions.filter((version) => version.status === BUDGET_STATUS.approved)
        .sort((a, b) => (b.approvedOn ?? 0) - (a.approvedOn ?? 0))[0] as BudgetVersion | undefined;
    return approved ?? versions[0];
}

/** Newest first: major, then minor version, then creation. */
export function compareVersions(a: BudgetVersion, b: BudgetVersion): number {
    return (b.major ?? -1) - (a.major ?? -1) || (b.minor ?? -1) - (a.minor ?? -1)
        || (b.createdOn?.getTime() ?? 0) - (a.createdOn?.getTime() ?? 0);
}

/** "draft" (Draft or In review), "notCurrent" (any other version that is not the one in force) or undefined. */
export function versionWarning(selected: BudgetVersion, inForce: BudgetVersion | undefined): "draft" | "notCurrent" | undefined {
    if (selected.status === BUDGET_STATUS.draft || selected.status === BUDGET_STATUS.inReview) return "draft";
    if (selected.id !== inForce?.id || selected.status !== BUDGET_STATUS.approved) return "notCurrent";
    return undefined;
}

/** Latest modification of the lines (Recalculate variance updates actuals and forecast on them). */
export function linesModifiedOn(lines: readonly BudgetLine[]): Date | undefined {
    let latest: Date | undefined;
    for (const line of lines) {
        if (line.modifiedOn && (!latest || line.modifiedOn.getTime() > latest.getTime())) latest = line.modifiedOn;
    }
    return latest;
}

/** Rounded to cents (Excel). */
export const cents = (value: number): number => Math.round(value * 100) / 100;
