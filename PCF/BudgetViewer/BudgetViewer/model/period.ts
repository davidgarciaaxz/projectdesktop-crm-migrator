/**
 * Days are handled as "day keys": the UTC midnight (in ms) of a local calendar date, so that a date never moves when it is
 * formatted or compared (same convention as the other Axazure controls).
 */
export type DayKey = number;

export const DAY_MS = 86400000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar month: from its first to its last day (both included). */
export interface MonthPeriod {
    /** "yyyy-MM". */
    key: string;
    year: number;
    /** 0-11. */
    month: number;
    /** year * 12 + month. */
    index: number;
    start: DayKey;
    end: DayKey;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function isoDay(day: DayKey): string {
    const date = new Date(day);
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function periodOf(year: number, month: number): MonthPeriod {
    const first = new Date(Date.UTC(year, month, 1));
    const y = first.getUTCFullYear();
    const m = first.getUTCMonth();
    return { key: `${y}-${pad(m + 1)}`, year: y, month: m, index: y * 12 + m, start: first.getTime(), end: Date.UTC(y, m + 1, 0) };
}

/** Month of a month index (year * 12 + month). */
export function periodOfIndex(index: number): MonthPeriod {
    return periodOf(Math.floor(index / 12), ((index % 12) + 12) % 12);
}

/** Month of today (local date). */
export function currentPeriod(now = new Date()): MonthPeriod {
    return periodOf(now.getFullYear(), now.getMonth());
}

export function monthIndexOf(day: DayKey): number {
    const date = new Date(day);
    return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/** Today (local date) as a day key. */
export function todayKey(now = new Date()): DayKey {
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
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
