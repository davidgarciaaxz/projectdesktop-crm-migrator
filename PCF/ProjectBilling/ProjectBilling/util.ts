const DAY_MS = 86400000;
const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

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
 * Day key (YYYY-MM-DD) of a date-only column. The digits are read as they come, without any time zone conversion, so the day never
 * moves. Null when empty or invalid.
 */
export function parseDateOnly(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const match = DATE_PREFIX.exec(value.trim());
    if (!match) return null;
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${match[1]}-${match[2]}-${match[3]}`;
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

/** Day key of today in the local calendar. */
export function todayKey(now = new Date()): string {
    return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}`;
}

/** Whole days since 1970-01-01 of a day key. */
export function dayNumber(key: string): number {
    const [year, month, day] = key.split("-").map(Number);
    return Math.round(Date.UTC(year, month - 1, day) / DAY_MS);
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

/** Amount in the given ISO currency, with 2 decimals. Falls back to a plain number when the currency code is not valid. */
export function formatMoney(locale: string, currency: string, value: number | null, empty: string): string {
    if (value === null) return empty;
    try {
        return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    } catch {
        return formatNumber(locale, value, 2, empty, true);
    }
}

/** A 0-100 value as a percentage of the locale, with up to 1 decimal. */
export function formatPercent(locale: string, value: number | null, empty: string): string {
    if (value === null) return empty;
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(value / 100);
}

/** "Jan 2027" of a month key (YYYY-MM) in the locale. */
export function formatMonth(locale: string, month: string | null, empty: string): string {
    if (month === null) return empty;
    const [year, index] = month.split("-").map(Number);
    if (!Number.isFinite(year) || !Number.isFinite(index)) return empty;
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(year, index - 1, 1));
}

/** Replaces {0}, {1}... in a template. */
export function fill(template: string, ...values: string[]): string {
    return template.replace(/\{(\d+)\}/g, (match, index: string) => values[Number(index)] ?? match);
}

function maxValueOfAttribute(attribute: unknown): number | null {
    if (attribute === null || typeof attribute !== "object") return null;
    const direct = num((attribute as { MaxValue?: unknown }).MaxValue);
    if (direct !== null) return direct;
    const descriptor = (attribute as { attributeDescriptor?: unknown }).attributeDescriptor;
    if (descriptor === null || typeof descriptor !== "object") return null;
    return num((descriptor as { MaxValue?: unknown }).MaxValue);
}

/**
 * MaxValue of a numeric attribute in the result of context.utils.getEntityMetadata. The attributes come as a collection with get(name)
 * (model-driven apps) or as a plain object by logical name. Null when it is not there.
 */
export function maxValueOf(metadata: unknown, attribute: string): number | null {
    if (metadata === null || typeof metadata !== "object") return null;
    const attributes = (metadata as { Attributes?: unknown }).Attributes;
    if (attributes === null || typeof attributes !== "object") return null;
    const getter = (attributes as { get?: unknown }).get;
    if (typeof getter === "function") {
        const found = maxValueOfAttribute((getter as (name: string) => unknown).call(attributes, attribute));
        if (found !== null) return found;
    }
    return maxValueOfAttribute((attributes as Record<string, unknown>)[attribute]);
}
