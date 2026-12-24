/**
 * Days are handled as "day keys": the UTC midnight (in ms) of a local calendar date, so that a date never moves when it is
 * formatted or compared (same convention as AssignmentLoad).
 */
export type DayKey = number;

export const DAY_MS = 86400000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A closing month: from its first to its last day (both included). */
export interface ClosingPeriod {
    /** "yyyy-MM". */
    key: string;
    year: number;
    /** 0-11. */
    month: number;
    /** year * 12 + month. */
    index: number;
    start: DayKey;
    end: DayKey;
    /** Last day as "yyyy-MM-dd" (axz_periodend). */
    endIso: string;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function isoDay(day: DayKey): string {
    const date = new Date(day);
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function periodOf(year: number, month: number): ClosingPeriod {
    const first = new Date(Date.UTC(year, month, 1));
    const y = first.getUTCFullYear();
    const m = first.getUTCMonth();
    const end = Date.UTC(y, m + 1, 0);
    return { key: `${y}-${pad(m + 1)}`, year: y, month: m, index: y * 12 + m, start: first.getTime(), end, endIso: isoDay(end) };
}

/** Closing month of today (local date). */
export function currentPeriod(now = new Date()): ClosingPeriod {
    return periodOf(now.getFullYear(), now.getMonth());
}

export function shiftPeriod(period: ClosingPeriod, months: number): ClosingPeriod {
    return periodOf(period.year, period.month + months);
}

export function monthIndexOf(day: DayKey): number {
    const date = new Date(day);
    return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/** "yyyy-MM-dd" as a day key; undefined if it is not a bare date. */
function dateOnly(value: string): DayKey | undefined {
    const match = DATE_ONLY.exec(value);
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : undefined;
}

/** Date-time column (UserLocal): the instant is converted to the user's local date. A bare date is kept as it is. */
export function localDayKey(value: unknown): DayKey | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    const bare = dateOnly(value);
    if (bare !== undefined) return bare;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Column that may be date-only, time-zone independent or user local (axz_periodstart of the baseline months): a value at
 * exactly 00:00:00 UTC is taken as the calendar day it names; any other instant is converted to the local date (the same
 * result as the CalculateEvm plugin, which converts UserLocal values with the time zone and keeps date-only values).
 */
export function calendarDayKey(value: unknown): DayKey | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    const bare = dateOnly(value);
    if (bare !== undefined) return bare;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    const utcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
    return utcMidnight
        ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
        : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}
