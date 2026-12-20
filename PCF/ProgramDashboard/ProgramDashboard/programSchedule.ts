import { MilestoneInput, ProgramProject, ScheduleData } from "./models";

/**
 * Status of a milestone. Classification precedence (as in ScheduleDashboard): completed, overdue, atRisk, late, onTime;
 * noBaseline is added here for milestones that have no baseline date and are neither completed nor overdue nor at risk.
 */
export type MilestoneStatus = "completed" | "overdue" | "atRisk" | "late" | "onTime" | "noBaseline";

export type StatusTone = "green" | "amber" | "red" | "neutral";

export interface MilestoneRow {
    id: string;
    projectId: string;
    projectName: string;
    /** Position of the project in the program list (same order as the Summary table). */
    projectIndex: number;
    name: string;
    baselineDate: string | null;
    forecastDate: string;
    /** Forecast finish minus baseline finish in calendar days; null without baseline. */
    deviationDays: number | null;
    status: MilestoneStatus;
    /** Completed milestone that finished at least one day after its baseline date (shown in amber). */
    completedLate: boolean;
}

export interface MilestoneCounts {
    total: number;
    delayed: number;
    overdue: number;
}

export interface AxisTick {
    day: string;
    kind: "year" | "quarter" | "month";
    year: number;
    /** 1-4 for quarter ticks. */
    quarter: number;
    /** 1-12. */
    month: number;
}

export interface TimelineRange {
    min: string;
    max: string;
}

const QUARTER_AXIS_MAX_MONTHS = 24;
const MS_PER_DAY = 86400000;
const TIMELINE_STATUS_PRIORITY: Record<MilestoneStatus, number> = {
    overdue: 0, atRisk: 1, late: 2, noBaseline: 3, onTime: 4, completed: 5,
};

function pad(value: number): string {
    return value < 10 ? `0${value}` : String(value);
}

/** Local calendar date of `now` as yyyy-MM-dd. */
export function todayKey(now: Date = new Date()): string {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whole days since 1970-01-01 of a yyyy-MM-dd key, calendar based (no time zone or DST effects). */
export function dayNumber(day: string): number {
    const [year, month, date] = day.split("-").map(Number);
    return Math.round(Date.UTC(year, (month ?? 1) - 1, date ?? 1) / MS_PER_DAY);
}

/** Calendar days from `earlier` to `later` (negative when `later` is before `earlier`). */
export function daysBetween(later: string, earlier: string): number {
    return dayNumber(later) - dayNumber(earlier);
}

export function classifyMilestone(
    percent: number, forecast: string, contractual: string | null, deviationDays: number | null, today: string,
): MilestoneStatus {
    if (percent >= 100) return "completed";
    if (forecast < today) return "overdue";
    if (contractual !== null && forecast > contractual) return "atRisk";
    if (deviationDays === null) return "noBaseline";
    return deviationDays >= 1 ? "late" : "onTime";
}

export function statusTone(status: MilestoneStatus, completedLate: boolean): StatusTone {
    if (status === "overdue") return "red";
    if (status === "late" || status === "atRisk" || completedLate) return "amber";
    if (status === "onTime" || status === "completed") return "green";
    return "neutral";
}

export function isDelayed(row: MilestoneRow): boolean {
    return row.status === "late" || row.status === "atRisk" || row.status === "overdue";
}

function toRow(input: MilestoneInput, project: ProgramProject, index: number, baseline: Map<string, string>, today: string): MilestoneRow {
    const baselineDate = baseline.get(input.id) ?? null;
    const deviationDays = baselineDate === null ? null : daysBetween(input.forecastFinish, baselineDate);
    const status = classifyMilestone(input.percent ?? 0, input.forecastFinish, input.contractualDate, deviationDays, today);
    return {
        id: input.id,
        projectId: project.id,
        projectName: project.name,
        projectIndex: index,
        name: input.name,
        baselineDate,
        forecastDate: input.forecastFinish,
        deviationDays,
        status,
        completedLate: status === "completed" && deviationDays !== null && deviationDays >= 1,
    };
}

/** One row per milestone of the program projects, sorted by forecast date ascending (then project order and name). */
export function buildMilestoneRows(projects: ProgramProject[], data: ScheduleData, today: string): MilestoneRow[] {
    const index = new Map(projects.map((project, position) => [project.id, position]));
    const rows: MilestoneRow[] = [];
    for (const milestone of data.milestones) {
        const position = index.get(milestone.projectId);
        if (position === undefined) continue;
        rows.push(toRow(milestone, projects[position], position, data.baselineFinish, today));
    }
    return rows.sort((a, b) => a.forecastDate.localeCompare(b.forecastDate) || a.projectIndex - b.projectIndex || a.name.localeCompare(b.name));
}

export function countMilestones(rows: MilestoneRow[]): MilestoneCounts {
    return {
        total: rows.length,
        delayed: rows.filter(isDelayed).length,
        overdue: rows.filter((row) => row.status === "overdue").length,
    };
}

export function statusRank(status: MilestoneStatus): number {
    return TIMELINE_STATUS_PRIORITY[status];
}

/** Min start to max finish of the program (milestones outside the project dates widen the range). Null when there are no dates. */
export function timelineRange(projects: ProgramProject[], rows: MilestoneRow[]): TimelineRange | null {
    const days: string[] = [];
    for (const project of projects) {
        if (project.start !== null) days.push(project.start);
        if (project.finish !== null) days.push(project.finish);
    }
    for (const row of rows) days.push(row.forecastDate);
    if (days.length === 0) return null;
    days.sort();
    return { min: days[0], max: days[days.length - 1] };
}

function monthSpan(range: TimelineRange): number {
    const [minYear, minMonth] = range.min.split("-").map(Number);
    const [maxYear, maxMonth] = range.max.split("-").map(Number);
    return (maxYear - minYear) * 12 + (maxMonth - minMonth);
}

function monthStarts(range: TimelineRange, step: number, kind: AxisTick["kind"]): AxisTick[] {
    const ticks: AxisTick[] = [];
    const [minYear, minMonth] = range.min.split("-").map(Number);
    // First month start >= range.min that is aligned to the step (January for years, Jan/Apr/Jul/Oct for quarters).
    let index = minYear * 12 + (minMonth - 1);
    if (range.min.slice(8) !== "01") index += 1;
    while (index % step !== 0) index += 1;
    for (; ; index += step) {
        const year = Math.floor(index / 12);
        const month = (index % 12) + 1;
        const day = `${year}-${pad(month)}-01`;
        if (day > range.max) break;
        ticks.push({ day, kind, year, quarter: Math.floor((month - 1) / 3) + 1, month });
    }
    return ticks;
}

/** Year ticks (January 1st); quarter ticks when the span is under 24 months; month ticks as a last resort for very short spans. */
export function axisTicks(range: TimelineRange): AxisTick[] {
    if (monthSpan(range) >= QUARTER_AXIS_MAX_MONTHS) return monthStarts(range, 12, "year");
    const quarters = monthStarts(range, 3, "quarter");
    return quarters.length >= 2 ? quarters : monthStarts(range, 1, "month");
}
