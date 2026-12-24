/**
 * Days are handled as "day keys": the UTC midnight (in ms) of a local calendar date, so that a date never moves when it is
 * formatted or compared (same convention as the other Axazure controls).
 */
export type DayKey = number;

export const DAY_MS = 86400000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar month: from its first to its last day (both included). */
export interface MonthPeriod {
    start: DayKey;
    end: DayKey;
    /** Last day as "yyyy-MM-dd" (value of a Date Only column such as axz_progressupdate.axz_periodend). */
    endIso: string;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function isoDay(day: DayKey): string {
    const date = new Date(day);
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Today (local date) as a day key. */
export function todayKey(now = new Date()): DayKey {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Month of a day key. */
export function monthOf(day: DayKey): MonthPeriod {
    const date = new Date(day);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0);
    return { start, end, endIso: isoDay(end) };
}

/** "yyyy-MM-dd" (Date Only column) as a day key; undefined if it is not a bare date. */
export function dateOnlyKey(value: unknown): DayKey | undefined {
    if (typeof value !== "string") return undefined;
    const match = DATE_ONLY.exec(value.slice(0, 10));
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : undefined;
}

/** Date-time column (UserLocal): the instant is converted to the user's local date. A bare date is kept as it is. */
export function localDayKey(value: unknown): DayKey | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    if (DATE_ONLY.test(value)) return dateOnlyKey(value);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Local midnight of a day key, as an instant (start of the assignment window). */
export function localInstant(day: DayKey): Date {
    const date = new Date(day);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
