/**
 * Copied from ResourceCalendarViewer workload/compute.ts – keep in sync.
 * Only the pieces needed for the occupancy figure: day keys, planned work parsing, chunk distribution and the daily load of a project cell.
 * Days are keyed by the UTC midnight of the LOCAL calendar date.
 */
export type DayKey = number;

export const DAY_MS = 86400000;
export const EPSILON = 0.01;
export const NO_PROJECT_ID = "";

export interface BookingEntry { day: DayKey; projectId: string; hours: number; proposed: boolean }
export interface AssignmentChunk { projectId: string; startMs: number; endMs: number; hours: number }
export interface DayCell { conf: number; prop: number; asig: number }
export interface DayAmounts { reserved: number; load: number; unbooked: number }

export function localDayKey(ms: number): DayKey {
    const date = new Date(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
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

/** Daily load of one project: the greater of the reserved hours (confirmed + proposed) and the assigned hours. */
export function cellAmounts(cell: DayCell): DayAmounts {
    const reserved = cell.conf + cell.prop;
    return { reserved, load: Math.max(reserved, cell.asig), unbooked: cell.asig - reserved > EPSILON ? cell.asig - reserved : 0 };
}
