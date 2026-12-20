import { dayKey } from "../metrics";
import { DEFAULT_CURRENCY } from "../models";

const numberFormats = new Map<string, Intl.NumberFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
    const key = `${locale}|${JSON.stringify(options)}`;
    let cached = numberFormats.get(key);
    if (!cached) {
        cached = new Intl.NumberFormat(locale, options);
        numberFormats.set(key, cached);
    }
    return cached;
}

function decimal(locale: string, value: number, digits: number): string {
    return numberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function formatMoney(locale: string, currency: string, value: number | null, dash: string, digits = 2): string {
    if (value === null) return dash;
    try {
        return numberFormat(locale, { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
    } catch {
        // Invalid currency code: fall back to the default one.
        return numberFormat(locale, { style: "currency", currency: DEFAULT_CURRENCY, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
    }
}

export function formatNumber(locale: string, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    return decimal(locale, value, digits);
}

export function formatSigned(locale: string, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    const body = decimal(locale, Math.abs(value), digits);
    if (value > 0) return `+${body}`;
    if (value < 0) return `-${body}`;
    return body;
}

export function formatPercent(locale: string, value: number | null, dash: string): string {
    if (value === null) return dash;
    return `${decimal(locale, value, 2)} %`;
}

export function formatDay(locale: string, value: string | null, dash: string): string {
    const day = dayKey(value);
    if (!day) return dash;
    const [year, month, date] = day.split("-").map(Number);
    try {
        // Cut-off dates are date-only: build a local date and format in local time so the day never shifts.
        return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" })
            .format(new Date(year, (month ?? 1) - 1, date ?? 1));
    } catch {
        return day;
    }
}

export function formatMonth(month: string, locale: string): string {
    const [year, part] = month.split("-").map(Number);
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(year, (part ?? 1) - 1, 1));
}
