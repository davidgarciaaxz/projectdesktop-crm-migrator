/** Pure workload calculations. Days are keyed by the UTC midnight of the LOCAL calendar date (same convention as the control's today()). */
export type DayKey = number;

export const DAY_MS = 86400000;
export const GREEN_MAX = 1.0;
export const AMBER_MAX = 1.2;
export const EPSILON = 0.01;
export const IMPOSSIBLE_HOURS = 24;
export const CALENDAR_SUSPECT_HOURS = 12;
export const NO_PROJECT_ID = "";
export const PROJECT_PALETTE = ["#0F6CBD", "#107C10", "#C239B3", "#CA5010", "#8764B8", "#038387", "#986F0B", "#C4314B"];

export type Level = "none" | "green" | "amber" | "red";
export type Severity = "red" | "amber" | "info";
export type NoticeKind = "impossible" | "over" | "high" | "unbooked" | "nonWorking" | "proposed" | "calendar";

export interface BookingEntry { day: DayKey; projectId: string; hours: number; proposed: boolean }
export interface AssignmentChunk { projectId: string; startMs: number; endMs: number; hours: number }
export interface DayCell { conf: number; prop: number; asig: number }
export interface DayAmounts { reserved: number; load: number; unbooked: number }

export interface ProjectRow {
    projectId: string;
    name: string;
    cells: Map<DayKey, DayCell>;
    total: number;
    unbooked: number;
}

export interface DayTotals {
    day: DayKey;
    capacity: number;
    conf: number;
    prop: number;
    asig: number;
    load: number;
    unbooked: number;
    ratio?: number;
    level: Level;
    holiday?: string;
}

export interface PeriodSummary {
    capacity: number;
    confirmed: number;
    proposed: number;
    assigned: number;
    unbooked: number;
    occupancy?: number;
    alertDays: number;
}

export interface Notice {
    kind: NoticeKind;
    severity: Severity;
    firstDay: DayKey;
    lastDay: DayKey;
    projects: string[];
    projectName?: string;
    hours?: number;
    maxRatio?: number;
    maxDay?: DayKey;
    ranges?: { first: DayKey; last: DayKey }[];
    count?: number;
}

export interface Workload {
    days: DayKey[];
    rows: ProjectRow[];
    totals: DayTotals[];
    summary: PeriodSummary;
    notices: Notice[];
}

export interface WorkloadInput {
    from: DayKey;
    to: DayKey;
    bookings: BookingEntry[];
    chunks: AssignmentChunk[];
    capacity: Map<DayKey, number>;
    holidays: Map<DayKey, string>;
    names: Map<string, string>;
    noProjectName: string;
}

export function localDayKey(ms: number): DayKey {
    const date = new Date(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

export function dayKeyToLocalDate(day: DayKey): Date {
    const date = new Date(day);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export interface WindowRange { from: DayKey; to: DayKey; fromDate: Date; toDate: Date }

export function computeWindow(fromToday: boolean, months: number, now: Date = new Date()): WindowRange {
    const fromDate = fromToday ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const toDate = fromToday ? new Date(fromDate.getFullYear(), fromDate.getMonth() + months, 1)
        : new Date(fromDate.getFullYear(), fromDate.getMonth() + months, fromDate.getDate());
    return { from: localDayKey(+fromDate), to: localDayKey(+toDate), fromDate, toDate };
}

export function daysBetween(from: DayKey, to: DayKey): DayKey[] {
    const days: DayKey[] = [];
    for (let day = from; day < to; day += DAY_MS) days.push(day);
    return days;
}

export function isWeekend(day: DayKey): boolean {
    const weekday = new Date(day).getUTCDay();
    return weekday === 0 || weekday === 6;
}

/** Parses msdyn_plannedwork: [{"Start":"/Date(ms)/","End":"/Date(ms)/","Hours":n}]. Anything invalid or empty yields no chunks. */
export function parsePlannedWork(json: string | null | undefined, projectId: string): AssignmentChunk[] {
    if (!json) return [];
    let parsed: unknown;
    try { parsed = JSON.parse(json); } catch { return []; }
    if (!Array.isArray(parsed)) return [];
    const readMs = (value: unknown): number | undefined => {
        const match = typeof value === "string" ? /\/Date\((-?\d+)\)\//.exec(value) : null;
        return match ? Number(match[1]) : undefined;
    };
    const chunks: AssignmentChunk[] = [];
    for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const startMs = readMs(row.Start);
        const endMs = readMs(row.End);
        const hours = typeof row.Hours === "number" ? row.Hours : Number.NaN;
        if (startMs === undefined || endMs === undefined || !Number.isFinite(hours) || hours <= 0) continue;
        chunks.push({ projectId, startMs, endMs, hours });
    }
    return chunks;
}

/** Splits a chunk over the local days of [Start, End) with capacity > 0 (fallback Mon-Fri, then all days), then clips to [from, to). */
export function distributeChunk(
    chunk: AssignmentChunk, capacityOf: (day: DayKey) => number | undefined, from: DayKey, to: DayKey,
): { day: DayKey; hours: number }[] {
    const first = localDayKey(chunk.startMs);
    const last = chunk.endMs > chunk.startMs ? localDayKey(chunk.endMs - 1) : first;
    let days: DayKey[];
    if (first >= last) {
        days = [first];
    } else {
        const all = daysBetween(first, last + DAY_MS);
        const withCapacity = all.filter((day) => (capacityOf(day) ?? (isWeekend(day) ? 0 : 1)) > 0);
        const weekdays = all.filter((day) => !isWeekend(day));
        days = withCapacity.length > 0 ? withCapacity : weekdays.length > 0 ? weekdays : all;
    }
    const share = chunk.hours / days.length;
    return days.filter((day) => day >= from && day < to).map((day) => ({ day, hours: share }));
}

export function cellAmounts(cell: DayCell): DayAmounts {
    const reserved = cell.conf + cell.prop;
    return { reserved, load: Math.max(reserved, cell.asig), unbooked: cell.asig - reserved > EPSILON ? cell.asig - reserved : 0 };
}

export function loadLevel(load: number, capacity: number): Level {
    if (load <= EPSILON) return "none";
    if (capacity <= 0) return "red";
    const ratio = load / capacity;
    return ratio <= GREEN_MAX + 1e-9 ? "green" : ratio <= AMBER_MAX + 1e-9 ? "amber" : "red";
}

function groupDays(days: DayKey[], skippable: (day: DayKey) => boolean): { first: DayKey; last: DayKey; days: DayKey[] }[] {
    const groups: { first: DayKey; last: DayKey; days: DayKey[] }[] = [];
    for (const day of [...days].sort((left, right) => left - right)) {
        const current = groups[groups.length - 1];
        let continues = current !== undefined;
        for (let between = current ? current.last + DAY_MS : 0; continues && between < day; between += DAY_MS) {
            if (!skippable(between)) continues = false;
        }
        if (current && continues) { current.last = day; current.days.push(day); } else groups.push({ first: day, last: day, days: [day] });
    }
    return groups;
}

export function buildWorkload(input: WorkloadInput): Workload {
    const { from, to, capacity } = input;
    const days = daysBetween(from, to);
    const projects = new Map<string, Map<DayKey, DayCell>>();
    const cellOf = (projectId: string, day: DayKey): DayCell => {
        let cells = projects.get(projectId);
        if (!cells) { cells = new Map(); projects.set(projectId, cells); }
        let cell = cells.get(day);
        if (!cell) { cell = { conf: 0, prop: 0, asig: 0 }; cells.set(day, cell); }
        return cell;
    };
    for (const booking of input.bookings) {
        if (booking.day < from || booking.day >= to) continue;
        const cell = cellOf(booking.projectId, booking.day);
        if (booking.proposed) cell.prop += booking.hours; else cell.conf += booking.hours;
    }
    for (const chunk of input.chunks) {
        for (const part of distributeChunk(chunk, (day) => capacity.get(day), from, to)) cellOf(chunk.projectId, part.day).asig += part.hours;
    }
    const rows: ProjectRow[] = [...projects.entries()].map(([projectId, cells]) => {
        let total = 0;
        let unbooked = 0;
        for (const cell of cells.values()) { const amounts = cellAmounts(cell); total += amounts.load; unbooked += amounts.unbooked; }
        const name = projectId === NO_PROJECT_ID ? input.noProjectName : input.names.get(projectId) ?? projectId;
        return { projectId, name, cells, total, unbooked };
    }).sort((left, right) => right.total - left.total || left.name.localeCompare(right.name));

    const totals: DayTotals[] = days.map((day) => {
        const result: DayTotals = { day, capacity: capacity.get(day) ?? 0, conf: 0, prop: 0, asig: 0, load: 0, unbooked: 0, level: "none", holiday: input.holidays.get(day) };
        for (const row of rows) {
            const cell = row.cells.get(day);
            if (!cell) continue;
            const amounts = cellAmounts(cell);
            result.conf += cell.conf; result.prop += cell.prop; result.asig += cell.asig;
            result.load += amounts.load; result.unbooked += amounts.unbooked;
        }
        result.level = loadLevel(result.load, result.capacity);
        if (result.load > EPSILON && result.capacity > 0) result.ratio = result.load / result.capacity;
        return result;
    });
    const sum = (pick: (day: DayTotals) => number): number => totals.reduce((acc, day) => acc + pick(day), 0);
    const totalCapacity = sum((day) => day.capacity);
    const summary: PeriodSummary = {
        capacity: totalCapacity, confirmed: sum((day) => day.conf), proposed: sum((day) => day.prop), assigned: sum((day) => day.asig),
        unbooked: sum((day) => day.unbooked), occupancy: totalCapacity > 0 ? sum((day) => day.load) / totalCapacity : undefined,
        alertDays: totals.filter((day) => day.level === "amber" || day.level === "red").length,
    };
    return { days, rows, totals, summary, notices: buildNotices(rows, totals) };
}

const SEVERITY_ORDER: Record<Severity, number> = { red: 0, amber: 1, info: 2 };

function buildNotices(rows: ProjectRow[], totals: DayTotals[]): Notice[] {
    const notices: Notice[] = [];
    const byDay = new Map(totals.map((day) => [day.day, day]));
    const noCapacity = (day: DayKey): boolean => (byDay.get(day)?.capacity ?? 0) <= 0;
    const involved = (days: DayKey[]): string[] => rows.filter((row) => days.some((day) => {
        const cell = row.cells.get(day);
        return cell !== undefined && cellAmounts(cell).load > EPSILON;
    })).map((row) => row.name);

    const overloadGroups = (kind: "over" | "high", severity: Severity, match: (day: DayTotals) => boolean): void => {
        for (const group of groupDays(totals.filter(match).map((day) => day.day), noCapacity)) {
            const peak = group.days.map((day) => byDay.get(day)).reduce((best, day) => (day && (!best || (day.ratio ?? 0) > (best.ratio ?? 0)) ? day : best), undefined as DayTotals | undefined);
            notices.push({ kind, severity, firstDay: group.first, lastDay: group.last, projects: involved(group.days), maxRatio: peak?.ratio, maxDay: peak?.day });
        }
    };
    for (const row of rows) {
        const impossible = [...row.cells.entries()].map(([day, cell]) => ({ day, load: cellAmounts(cell).load })).filter((item) => item.load > IMPOSSIBLE_HOURS);
        if (impossible.length === 0) continue;
        const groups = groupDays(impossible.map((item) => item.day), noCapacity);
        const peak = impossible.reduce((best, item) => (item.load > best.load ? item : best));
        notices.push({ kind: "impossible", severity: "red", firstDay: groups[0].first, lastDay: groups[groups.length - 1].last, projects: [row.name],
            projectName: row.name, hours: peak.load, maxDay: peak.day, count: impossible.length, ranges: groups.map((group) => ({ first: group.first, last: group.last })) });
    }
    overloadGroups("over", "red", (day) => day.level === "red" && day.capacity > 0);
    overloadGroups("high", "amber", (day) => day.level === "amber");

    for (const row of rows) {
        const loadDays = [...row.cells.entries()].map(([day, cell]) => ({ day, ...cellAmounts(cell), cell }));
        const unbookedDays = loadDays.filter((item) => item.unbooked > 0).map((item) => item.day).sort((left, right) => left - right);
        if (unbookedDays.length > 0) {
            notices.push({ kind: "unbooked", severity: "amber", firstDay: unbookedDays[0], lastDay: unbookedDays[unbookedDays.length - 1],
                projects: [row.name], projectName: row.name, hours: row.unbooked });
        }
        const offDays = loadDays.filter((item) => item.load > EPSILON && (byDay.get(item.day)?.capacity ?? 0) <= 0);
        for (const group of groupDays(offDays.map((item) => item.day), () => false)) {
            const hours = offDays.filter((item) => group.days.includes(item.day)).reduce((acc, item) => acc + item.load, 0);
            notices.push({ kind: "nonWorking", severity: "red", firstDay: group.first, lastDay: group.last, projects: [row.name], projectName: row.name, hours });
        }
        const proposedDays = loadDays.filter((item) => item.cell.prop > EPSILON).sort((left, right) => left.day - right.day);
        if (proposedDays.length > 0) {
            notices.push({ kind: "proposed", severity: "info", firstDay: proposedDays[0].day, lastDay: proposedDays[proposedDays.length - 1].day,
                projects: [row.name], projectName: row.name, hours: proposedDays.reduce((acc, item) => acc + item.cell.prop, 0) });
        }
    }
    const kindRank = (notice: Notice): number => (notice.kind === "impossible" ? 0 : 1);
    notices.sort((left, right) => SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] || kindRank(left) - kindRank(right) || left.firstDay - right.firstDay);
    const workingDays = totals.filter((day) => day.capacity > 0);
    const averageCapacity = workingDays.length > 0 ? workingDays.reduce((acc, day) => acc + day.capacity, 0) / workingDays.length : 0;
    if (averageCapacity > CALENDAR_SUSPECT_HOURS) {
        notices.push({ kind: "calendar", severity: "info", firstDay: workingDays[0].day, lastDay: workingDays[workingDays.length - 1].day, projects: [], hours: averageCapacity });
    }
    return notices;
}
