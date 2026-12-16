const DAY_MS = 86400000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** 1970-01-01 was a Thursday: day number 0 maps to weekday 4 (0 = Sunday). */
const EPOCH_WEEKDAY = 4;

export function num(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export function text(value: unknown): string {
    return typeof value === "string" ? value : "";
}

export function guid(value: unknown): string {
    return typeof value === "string" ? value.replace(/[{}]/g, "").toLowerCase() : "";
}

export function isGuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function part(value: number): string {
    return String(value).padStart(2, "0");
}

/**
 * Day key (YYYY-MM-DD) in the user's local calendar. Dataverse sends date-time values in UTC, so they are converted to local time;
 * a value that is already a bare date is kept as it is. Null when empty or invalid.
 */
export function dayKey(value: unknown): string | null {
    if (typeof value !== "string" || value === "") return null;
    if (DATE_ONLY.test(value)) return value;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

/** Whole days since 1970-01-01 of a day key. */
export function dayNumber(key: string): number {
    const [year, month, day] = key.split("-").map(Number);
    return Math.round(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** Monday to Friday days between two day keys, both included. Zero when the finish is before the start. */
export function workingDays(start: string, finish: string): number {
    const first = dayNumber(start);
    const last = dayNumber(finish);
    let days = 0;
    for (let current = first; current <= last; current++) {
        const weekday = (current + EPOCH_WEEKDAY) % 7;
        if (weekday >= 1 && weekday <= 5) days++;
    }
    return days;
}

/** dd/mm/yyyy of a day key. */
export function formatDay(key: string | null, empty: string): string {
    if (key === null) return empty;
    const [year, month, day] = key.split("-");
    return `${day}/${month}/${year}`;
}

export function formatNumber(locale: string, value: number | null, digits: number, empty: string, fixed = false): string {
    if (value === null) return empty;
    return new Intl.NumberFormat(locale, { minimumFractionDigits: fixed ? digits : 0, maximumFractionDigits: digits }).format(value);
}

/** Replaces {0}, {1}... in a template. */
export function fill(template: string, ...values: string[]): string {
    return template.replace(/\{(\d+)\}/g, (match, index: string) => values[Number(index)] ?? match);
}
