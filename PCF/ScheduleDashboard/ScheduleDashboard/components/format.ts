import { dayKey } from "../util";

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

export function formatNumber(locale: string, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    return numberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function formatSigned(locale: string, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    const body = formatNumber(locale, Math.abs(value), digits, dash);
    if (value > 0) return `+${body}`;
    if (value < 0) return `-${body}`;
    return body;
}

export function formatPercent(locale: string, value: number | null, dash: string): string {
    if (value === null) return dash;
    return `${numberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value)} %`;
}

export function formatDay(locale: string, value: string | null, dash: string): string {
    const day = dayKey(value);
    if (!day) return dash;
    const [year, month, date] = day.split("-").map(Number);
    try {
        // Day keys are date-only: build a local date and format in local time so the day never shifts.
        return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" })
            .format(new Date(year, (month ?? 1) - 1, date ?? 1));
    } catch {
        return day;
    }
}

/** MMM-YY of a yyyy-MM month in the locale (e.g. "jun-27", "Jun-27"); the month key itself when it cannot be formatted. */
export function formatMonthShort(locale: string, month: string | null, dash: string): string {
    if (month === null) return dash;
    const match = /^(\d{4})-(\d{2})/.exec(month);
    if (!match) return dash;
    try {
        const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
        const parts = new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit" }).formatToParts(date);
        const name = parts.find((part) => part.type === "month")?.value.replace(/\.$/, "") ?? "";
        const year = parts.find((part) => part.type === "year")?.value ?? "";
        return name !== "" && year !== "" ? `${name}-${year}` : month;
    } catch {
        return month;
    }
}
