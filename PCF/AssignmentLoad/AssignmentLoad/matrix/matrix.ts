/**
 * Pure model of the team member x period matrix. Days use the DayKey convention of workload/compute.ts
 * (UTC midnight of the LOCAL calendar date); weeks start on Monday and months are calendar months.
 */
import {
    DAY_MS, DayKey, EPSILON, Level, WindowRange, buildWorkload, cellAmounts, dayKeyToLocalDate, daysBetween, distributeChunk, loadLevel, localDayKey,
} from "../workload/compute";
import { ProjectAssignment, ResourceLoad, TeamMember } from "../services/AssignmentLoadService";

export type ViewMode = "week" | "month";

export const WEEK_OPTIONS = [8, 13, 26];
export const DEFAULT_WEEKS = 13;
const WEEK_MS = 7 * DAY_MS;

export interface Period {
    start: DayKey;
    end: DayKey;
}

export interface GridWindow extends WindowRange {
    key: string;
    mode: ViewMode;
    periods: Period[];
}

export interface OtherProjectHours {
    projectId: string;
    name: string;
    hours: number;
}

export interface PeriodCell {
    period: Period;
    capacity: number;
    thisLoad: number;
    otherLoad: number;
    load: number;
    ratio?: number;
    level: Level;
    confirmed: number;
    proposed: number;
    assigned: number;
    unbooked: number;
    others: OtherProjectHours[];
}

export interface ResourceRow {
    load: ResourceLoad;
    member: TeamMember;
    cells: PeriodCell[];
    weeklyCapacity: number;
    thisTotal: number;
    otherTotal: number;
    assigned: number;
    booked: number;
    unbooked: number;
    overallocated: boolean;
    hasWarnings: boolean;
    capacityMissing: boolean;
}

export interface MatrixKpis {
    assigned: number;
    booked: number;
    unbooked: number;
    overallocated: number;
    resources: number;
    otherHours: number;
}

export interface TaskHours {
    taskId: string;
    name: string;
    hours: number;
}

export function todayKey(now: Date = new Date()): DayKey {
    return localDayKey(now.getTime());
}

export function mondayOf(day: DayKey): DayKey {
    return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

export function monthStartOf(day: DayKey): DayKey {
    const date = new Date(day);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export function nextMonthStart(monthStart: DayKey): DayKey {
    const date = new Date(monthStart);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/** ISO 8601 week number of the week that contains the day. */
export function isoWeek(day: DayKey): number {
    const weekday = (new Date(day).getUTCDay() + 6) % 7;
    const thursday = day + (3 - weekday) * DAY_MS;
    const yearStart = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1);
    return Math.floor((thursday - yearStart) / WEEK_MS) + 1;
}

/** Valid window length in weeks (1 to 52); anything else falls back to the default. */
export function normalizeWeeks(value: number | null | undefined): number {
    if (value === null || value === undefined || !Number.isFinite(value)) return DEFAULT_WEEKS;
    const weeks = Math.round(value);
    return weeks >= 1 && weeks <= 52 ? weeks : DEFAULT_WEEKS;
}

/**
 * Window of `weeks` weeks starting on Monday of the current week, moved `offset` windows. In month view it is widened
 * to the whole calendar months it touches, so every column is a complete month.
 */
export function buildGridWindow(mode: ViewMode, weeks: number, offset: number, now: Date = new Date()): GridWindow {
    const weekFrom = mondayOf(todayKey(now)) + offset * weeks * WEEK_MS;
    const weekTo = weekFrom + weeks * WEEK_MS;
    const periods: Period[] = [];
    let from = weekFrom;
    let to = weekTo;
    if (mode === "week") {
        for (let start = weekFrom; start < weekTo; start += WEEK_MS) periods.push({ start, end: start + WEEK_MS });
    } else {
        from = monthStartOf(weekFrom);
        to = nextMonthStart(monthStartOf(weekTo - DAY_MS));
        for (let start = from; start < to; start = nextMonthStart(start)) periods.push({ start, end: nextMonthStart(start) });
    }
    return { key: `${mode}|${from}|${to}`, mode, periods, from, to, fromDate: dayKeyToLocalDate(from), toDate: dayKeyToLocalDate(to) };
}

function emptyCell(period: Period, capacity: number): PeriodCell {
    return {
        period, capacity, thisLoad: 0, otherLoad: 0, load: 0, level: "none", confirmed: 0, proposed: 0, assigned: 0, unbooked: 0, others: [],
    };
}

/**
 * Aggregates the workload of one team member by period. Load = max(confirmed + proposed, assigned) per project and day
 * (cellAmounts), added up over the days of the period; colours with the same thresholds as the resource panel (loadLevel).
 * Named members include all projects of their bookable resource; generic members only have this project's assignments,
 * so they never get hours without booking or hours in other projects.
 */
export function buildResourceRow(load: ResourceLoad, grid: GridWindow, projectId: string, noProjectName: string): ResourceRow {
    const { inputs } = load;
    const generic = load.member.generic;
    const workload = buildWorkload({
        from: grid.from, to: grid.to, bookings: inputs.bookings, chunks: inputs.chunks, capacity: inputs.capacity,
        holidays: inputs.holidays, names: inputs.names, noProjectName,
    });
    const capacityByDay = new Map<DayKey, number>(workload.totals.map((day): [DayKey, number] => [day.day, day.capacity]));
    const cells = grid.periods.map((period): PeriodCell => {
        const days = daysBetween(period.start, period.end);
        const cell = emptyCell(period, days.reduce((sum, day) => sum + (capacityByDay.get(day) ?? 0), 0));
        for (const row of workload.rows) {
            let confirmed = 0;
            let proposed = 0;
            let assigned = 0;
            let rowLoad = 0;
            for (const day of days) {
                const dayCell = row.cells.get(day);
                if (!dayCell) continue;
                confirmed += dayCell.conf;
                proposed += dayCell.prop;
                assigned += dayCell.asig;
                rowLoad += cellAmounts(dayCell).load;
            }
            if (row.projectId === projectId) {
                cell.confirmed = confirmed;
                cell.proposed = proposed;
                cell.assigned = assigned;
                cell.thisLoad = rowLoad;
            } else if (rowLoad > EPSILON) {
                cell.otherLoad += rowLoad;
                cell.others.push({ projectId: row.projectId, name: row.name, hours: rowLoad });
            }
        }
        cell.others.sort((left, right) => right.hours - left.hours || left.name.localeCompare(right.name));
        const gap = cell.assigned - (cell.confirmed + cell.proposed);
        cell.unbooked = !generic && gap > EPSILON ? gap : 0;
        cell.load = cell.thisLoad + cell.otherLoad;
        cell.level = loadLevel(cell.load, cell.capacity);
        if (cell.load > EPSILON && cell.capacity > 0) cell.ratio = cell.load / cell.capacity;
        return cell;
    });
    const sum = (pick: (cell: PeriodCell) => number): number => cells.reduce((acc, cell) => acc + pick(cell), 0);
    const windowWeeks = (grid.to - grid.from) / WEEK_MS;
    const thisTotal = sum((cell) => cell.thisLoad);
    const otherTotal = sum((cell) => cell.otherLoad);
    const unbooked = sum((cell) => cell.unbooked);
    const overallocated = cells.some((cell) => cell.level === "amber" || cell.level === "red");
    return {
        load, member: load.member, cells,
        weeklyCapacity: windowWeeks > 0 ? sum((cell) => cell.capacity) / windowWeeks : 0,
        thisTotal, otherTotal, assigned: sum((cell) => cell.assigned), booked: sum((cell) => cell.confirmed + cell.proposed), unbooked,
        overallocated,
        hasWarnings: overallocated || (!generic && (unbooked > EPSILON || otherTotal > EPSILON)),
        capacityMissing: !load.hasCalendar || load.calendarError || load.inputs.calendarFailed,
    };
}

/**
 * KPIs of the matrix. Assigned and overallocated count every row (named and generic). Without booking counts named members;
 * booked and hours in other projects belong to the bookable resource, so they are counted once per distinct named resource.
 */
export function buildKpis(rows: readonly ResourceRow[]): MatrixKpis {
    const sum = (list: readonly ResourceRow[], pick: (row: ResourceRow) => number): number => list.reduce((acc, row) => acc + pick(row), 0);
    const named = rows.filter((row) => !row.member.generic);
    const seen = new Set<string>();
    const perResource = named.filter((row) => {
        const key = row.member.resourceId ?? row.member.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    return {
        assigned: sum(rows, (row) => row.assigned), booked: sum(perResource, (row) => row.booked), unbooked: sum(named, (row) => row.unbooked),
        overallocated: rows.filter((row) => row.overallocated).length, resources: rows.length, otherHours: sum(perResource, (row) => row.otherTotal),
    };
}

/** Hours of THIS project per task for one team member and period, spread with the same rule as the workload (distributeChunk). */
export function taskHours(assignments: readonly ProjectAssignment[], load: ResourceLoad, period: Period): TaskHours[] {
    const capacity = load.inputs.capacity;
    const byTask = new Map<string, TaskHours>();
    for (const assignment of assignments) {
        if (assignment.memberId !== load.member.id) continue;
        let hours = 0;
        for (const chunk of assignment.chunks) {
            for (const part of distributeChunk(chunk, (day) => capacity.get(day), period.start, period.end)) hours += part.hours;
        }
        if (hours <= EPSILON) continue;
        const current = byTask.get(assignment.taskId);
        if (current) current.hours += hours;
        else byTask.set(assignment.taskId, { taskId: assignment.taskId, name: assignment.taskName, hours });
    }
    return [...byTask.values()].sort((left, right) => right.hours - left.hours || left.name.localeCompare(right.name));
}
