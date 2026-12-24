/**
 * Pure rules of the tiles: counts, traffic lights and warning pills. No Dataverse access here (see services/HubService.ts).
 */
import { DAY_MS, DayKey, monthOf, todayKey } from "./period";
import {
    BillingInfo, BudgetInfo, Dot, EvmRules, LogInfo, ProgressInfo, RiskInfo, TaskRow, TaskStats, TeamInfo, ThresholdRule, TileDataMap, TileKey,
    TileStates,
} from "./types";

/** Provisional CPI / SPI thresholds when axz_evmthreshold has no row for them: red < 0.9, amber < 1, green ≥ 1. */
export const DEFAULT_INDEX_RULE: ThresholdRule = { amber: 1, red: 0.9, higherIsBetter: true };
/** SV(t) in months: green ≥ 0, amber between −1 and 0, red below −1 month (same rule as EvmDashboard, PMO OESIA 22/12/2026). */
export const MONTHS_RULE: ThresholdRule = { amber: 0, red: -1, higherIsBetter: true };
/** Days of the assignment window (next four weeks, today included). */
export const ASSIGNMENT_DAYS = 28;
/** At most this many warning pills. */
export const MAX_PILLS = 5;

export const LOG_TYPE = { error: 913640000, warning: 913640001 } as const;
export const LOG_PENDING_OESIA = 913640001;
/** msdyn_invoicestatus of a milestone already invoiced (invoice created / posted), as ProjectBilling. */
export const INVOICED_STATUS: readonly number[] = [192350002, 192350003];
export const MILESTONE_READY = 192350001;
/** bookableresource.resourcetype of a generic resource (same rule as AssignmentLoad). */
export const GENERIC_RESOURCE_TYPE = 1;

export type Rag = "red" | "amber" | "green" | "neutral";

/** Same rule as EvmDashboard's rag(): limits may come in any order. */
export function rag(value: number | undefined, rule: ThresholdRule): Rag {
    if (value === undefined || !Number.isFinite(rule.amber) || !Number.isFinite(rule.red)) return "neutral";
    const hi = Math.max(rule.amber, rule.red);
    const lo = Math.min(rule.amber, rule.red);
    if (rule.higherIsBetter) {
        if (value >= hi) return "green";
        if (value >= lo) return "amber";
        return "red";
    }
    if (value <= lo) return "green";
    if (value <= hi) return "amber";
    return "red";
}

const ragDot = (value: Rag): Dot => (value === "neutral" ? "grey" : value);

function fold(value: string): string {
    return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export interface ThresholdRow {
    name: string;
    metricLabel: string;
    directionLabel: string;
    amber?: number;
    red?: number;
}

/** CPI and SPI rules of axz_evmthreshold (same matching as EvmDashboard's indexThresholds); defaults when missing. */
export function evmRules(rows: readonly ThresholdRow[]): EvmRules {
    let cpi: ThresholdRule | undefined;
    let spi: ThresholdRule | undefined;
    for (const row of rows) {
        const label = fold(`${row.name} ${row.metricLabel}`);
        if (row.amber === undefined || row.red === undefined || label.includes("tcpi") || label.includes("hora") || label.includes("hour")) continue;
        const direction = fold(row.directionLabel);
        const higherIsBetter = !(direction.includes("higher is worse") || direction.includes("mayor es peor"));
        const rule = { amber: row.amber, red: row.red, higherIsBetter };
        if (label.includes("cpi")) cpi = rule;
        else if (label.includes("spi")) spi = rule;
    }
    return { cpi: cpi ?? DEFAULT_INDEX_RULE, spi: spi ?? DEFAULT_INDEX_RULE, fromTable: cpi !== undefined };
}

/** CPI of one cost type = EV of the type / AC of the type (EvmDashboard's cpiOfType); undefined when AC is 0 or missing. */
export function cpiOfType(ev: number | undefined, ac: number | undefined): number | undefined {
    return ev === undefined || ac === undefined || ac === 0 ? undefined : ev / ac;
}

/** Leaf tasks, overdue, in progress this month and overdue milestones. */
export function taskStats(tasks: readonly TaskRow[], today: DayKey): TaskStats {
    const parents = new Set(tasks.map((task) => task.parentId).filter((id) => id !== ""));
    const month = monthOf(today);
    const stats: TaskStats = { leaf: 0, overdue: 0, inProgress: 0, inProgressIds: [], milestonesOverdue: 0 };
    for (const task of tasks) {
        if (task.summary || parents.has(task.id)) continue;
        const percent = task.percent ?? 0;
        stats.leaf += 1;
        const late = task.finish !== undefined && task.finish < today && percent < 100;
        if (late) stats.overdue += 1;
        if (late && task.milestone) stats.milestonesOverdue += 1;
        const inWindow = task.start !== undefined && task.start <= month.end && (task.finish === undefined || task.finish >= month.start);
        if ((inWindow && percent < 100) || (percent >= 1 && percent <= 99)) {
            stats.inProgress += 1;
            stats.inProgressIds.push(task.id);
        }
    }
    return stats;
}

export function progressInfo(percent: number | undefined, stats: TaskStats, updatedTaskIds: ReadonlySet<string>): ProgressInfo {
    const notUpdated = stats.inProgressIds.filter((id) => !updatedTaskIds.has(id)).length;
    return { percent, inProgress: stats.inProgress, notUpdated };
}

export interface TeamRow {
    resourceId: string;
}

/** Generic: the member has no bookable resource or its resource is generic (resourcetype 1). */
export function teamInfo(members: readonly TeamRow[], resourceTypes: ReadonlyMap<string, number | undefined>): TeamInfo {
    const generic = members.filter((member) => member.resourceId === "" || resourceTypes.get(member.resourceId) === GENERIC_RESOURCE_TYPE).length;
    return { total: members.length, generic, named: members.length - generic };
}

export interface PlannedChunk {
    startMs: number;
    endMs: number;
    hours: number;
}

/** msdyn_plannedwork: JSON array of { Start: "/Date(ms)/", End: "/Date(ms)/", Hours } (same parser as AssignmentLoad). */
export function parsePlannedWork(json: string): PlannedChunk[] {
    if (!json) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    const readMs = (value: unknown): number | undefined => {
        const match = typeof value === "string" ? /\/Date\((-?\d+)\)\//.exec(value) : null;
        return match ? Number(match[1]) : undefined;
    };
    const chunks: PlannedChunk[] = [];
    for (const item of parsed as unknown[]) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const startMs = readMs(row.Start);
        const endMs = readMs(row.End);
        const hours = typeof row.Hours === "number" ? row.Hours : Number.NaN;
        if (startMs === undefined || endMs === undefined || !Number.isFinite(hours) || hours <= 0) continue;
        chunks.push({ startMs, endMs, hours });
    }
    return chunks;
}

const isWeekend = (day: DayKey): boolean => {
    const weekday = new Date(day).getUTCDay();
    return weekday === 0 || weekday === 6;
};

/** Hours of a chunk inside [from, to]: spread evenly over its weekdays (all its days if it has none). */
export function hoursInWindow(chunk: PlannedChunk, from: DayKey, to: DayKey): number {
    const first = todayKey(new Date(chunk.startMs));
    const last = chunk.endMs > chunk.startMs ? todayKey(new Date(chunk.endMs - 1)) : first;
    const days: DayKey[] = [];
    for (let day = first; day <= last; day += DAY_MS) days.push(day);
    const weekdays = days.filter((day) => !isWeekend(day));
    const spread = weekdays.length > 0 ? weekdays : days;
    if (spread.length === 0) return 0;
    const share = chunk.hours / spread.length;
    return spread.filter((day) => day >= from && day <= to).length * share;
}

export interface RiskRow {
    probability?: number;
    impactLabel: string;
    showstopper: boolean;
}

const IMPACT_LEVELS: Record<string, number> = {
    "very low": 1, low: 2, medium: 3, high: 4, "very high": 5,
    "muy bajo": 1, bajo: 2, medio: 3, alto: 4, "muy alto": 5,
    "muy baja": 1, baja: 2, media: 3, alta: 4, "muy alta": 5,
};

/** Score = probability band (1-5, every 20 %) × impact level (1-5), as RiskMatrix; undefined when either is unknown. */
export function riskScore(probability: number | undefined, impactLabel: string): number | undefined {
    if (probability === undefined || probability < 0 || probability > 100) return undefined;
    const band = probability <= 20 ? 1 : probability <= 40 ? 2 : probability <= 60 ? 3 : probability <= 80 ? 4 : 5;
    const impact = IMPACT_LEVELS[impactLabel.trim().toLocaleLowerCase()];
    return impact === undefined ? undefined : band * impact;
}

/** High: score ≥ 10 (RiskMatrix severity High 10-16 or Critical 17-25). */
export function riskInfo(rows: readonly RiskRow[]): RiskInfo {
    let high = 0;
    let showstoppers = 0;
    for (const row of rows) {
        if ((riskScore(row.probability, row.impactLabel) ?? 0) >= 10) high += 1;
        if (row.showstopper) showstoppers += 1;
    }
    return { open: rows.length, high, showstoppers };
}

export interface LogRow {
    type?: number;
    status?: number;
}

export function logInfo(rows: readonly LogRow[]): LogInfo {
    return {
        errors: rows.filter((row) => row.type === LOG_TYPE.error).length,
        warnings: rows.filter((row) => row.type === LOG_TYPE.warning).length,
        pendingOesia: rows.filter((row) => row.status === LOG_PENDING_OESIA).length,
    };
}

export interface MilestoneRow {
    amount?: number;
    date?: DayKey;
    status?: number;
}

export function billingInfo(rows: readonly MilestoneRow[], today: DayKey): BillingInfo {
    const pending = rows.filter((row) => row.status === undefined || !INVOICED_STATUS.includes(row.status));
    return {
        total: rows.length,
        pending: pending.length,
        pendingAmount: pending.reduce((total, row) => total + (row.amount ?? 0), 0),
        overdue: pending.filter((row) => row.date !== undefined && row.date < today).length,
        ready: pending.filter((row) => row.status === MILESTONE_READY).length,
    };
}

export function budgetOver(budget: BudgetInfo): boolean | undefined {
    if (!budget.hasBudget || budget.approved === undefined || budget.forecast === undefined) return undefined;
    return budget.forecast > budget.approved;
}

const DOTS: { [K in TileKey]: (data: TileDataMap[K]) => Dot } = {
    tasks: (stats) => (stats.leaf === 0 ? "grey" : stats.overdue > 0 ? "amber" : "green"),
    execution: () => "none",
    baseline: (baseline) => (baseline === null ? "amber" : "green"),
    progress: (info) => (info.inProgress === 0 ? "grey" : info.notUpdated > 0 ? "amber" : "green"),
    evm: (info) => (info.snapshot ? ragDot(rag(info.snapshot.cpi, info.rules.cpi)) : "grey"),
    schedule: (info) => {
        if (info.svtMonths !== undefined) return ragDot(rag(info.svtMonths, MONTHS_RULE));
        if (info.milestonesOverdue === undefined) return "grey";
        return info.milestonesOverdue > 0 ? "amber" : "green";
    },
    budget: (budget) => {
        const over = budgetOver(budget);
        return over === undefined ? "grey" : over ? "red" : "green";
    },
    forecast: () => "grey",
    billing: (info) => (info.pending === 0 ? "grey" : info.overdue > 0 ? "amber" : "green"),
    team: () => "grey",
    assignments: () => "grey",
    calendar: () => "none",
    risks: (info) => {
        if (info.open === 0) return "green";
        return info.high > 0 || info.showstoppers > 0 ? "red" : "amber";
    },
    log: (info) => (info.errors > 0 ? "red" : info.warnings > 0 ? "amber" : "green"),
};

/** Traffic light of a loaded tile. */
export function dotOf<K extends TileKey>(key: K, data: TileDataMap[K]): Dot {
    return DOTS[key](data);
}

export type PillTone = "error" | "warning" | "ok";

/** Warning pill: text key of the resx (with "one|many" forms), its number, and the tile it opens. */
export interface Pill {
    tone: PillTone;
    tile: TileKey;
    key: string;
    count?: number;
    ratio?: number;
}

function loaded<K extends TileKey>(states: TileStates, key: K): TileDataMap[K] | undefined {
    const state = states[key];
    return state?.status === "loaded" ? state.data : undefined;
}

/** Pills from the loaded tiles (hidden or failed tiles give none): red first, then amber, then green; at most MAX_PILLS. */
export function pillsOf(states: TileStates): Pill[] {
    const pills: Pill[] = [];
    const log = loaded(states, "log");
    if (log && log.errors > 0) pills.push({ tone: "error", tile: "log", key: "pillLogErrors", count: log.errors });
    const evm = loaded(states, "evm");
    const cpi = evm?.snapshot?.cpi;
    if (evm && cpi !== undefined && rag(cpi, evm.rules.cpi) === "red") pills.push({ tone: "error", tile: "evm", key: "pillCpi", ratio: cpi });
    const budget = loaded(states, "budget");
    const over = budget ? budgetOver(budget) : undefined;
    if (over === true) pills.push({ tone: "error", tile: "budget", key: "pillOverBudget" });
    const progress = loaded(states, "progress");
    if (progress && progress.notUpdated > 0) pills.push({ tone: "warning", tile: "progress", key: "pillNotUpdated", count: progress.notUpdated });
    const tasks = loaded(states, "tasks");
    if (tasks && tasks.overdue > 0) pills.push({ tone: "warning", tile: "tasks", key: "pillOverdue", count: tasks.overdue });
    if (over === false) pills.push({ tone: "ok", tile: "budget", key: "pillWithinBudget" });
    return pills.slice(0, MAX_PILLS);
}

/** "1 task|{0} tasks": the first form when count is 1, the second otherwise. */
export function plural(text: string, count: number): string {
    const [one, many] = text.split("|");
    return count === 1 || many === undefined ? one : many;
}
