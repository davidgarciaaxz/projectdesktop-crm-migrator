import { dayKey } from "../metrics";

export function formatMoney(formatting: ComponentFramework.Formatting, value: number | null, dash: string): string {
    if (value === null) return dash;
    const api = formatting as ComponentFramework.Formatting & { formatCurrency?: (amount: number, precision?: number) => string };
    try {
        if (typeof api.formatCurrency === "function") return api.formatCurrency(value, 2);
    } catch {
        // formatDecimal below
    }
    return formatting.formatDecimal(value, 2);
}

export function formatNumber(formatting: ComponentFramework.Formatting, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    return formatting.formatDecimal(value, digits);
}

export function formatSigned(formatting: ComponentFramework.Formatting, value: number | null, digits: number, dash: string): string {
    if (value === null) return dash;
    const body = formatting.formatDecimal(Math.abs(value), digits);
    if (value > 0) return `+${body}`;
    if (value < 0) return `-${body}`;
    return body;
}

export function formatPercent(formatting: ComponentFramework.Formatting, value: number | null, dash: string): string {
    if (value === null) return dash;
    return `${formatting.formatDecimal(value, 2)} %`;
}

export function formatDay(formatting: ComponentFramework.Formatting, value: string | null, dash: string): string {
    const day = dayKey(value);
    if (!day) return dash;
    const [year, month, date] = day.split("-").map(Number);
    try {
        return formatting.formatDateShort(new Date(year, (month ?? 1) - 1, date ?? 1));
    } catch {
        return day;
    }
}

export function formatMonth(month: string, locale: string): string {
    const [year, part] = month.split("-").map(Number);
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(year, (part ?? 1) - 1, 1));
}
