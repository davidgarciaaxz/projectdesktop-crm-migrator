import { DayKey } from "../model/period";

export const EMPTY = "—";

export function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

/** Formatters of one locale, created once. */
export interface Formatters {
    money: (value: number | undefined) => string;
    /** Index such as CPI or SPI, two decimals. */
    ratio: (value: number | undefined) => string;
    /** Signed number with one decimal ("−2,0", "+0,5"). */
    signed: (value: number | undefined) => string;
    integer: (value: number) => string;
    /** Value already in percentage points (42 → "42 %"). */
    points: (value: number | undefined) => string;
    day: (value: DayKey | undefined) => string;
}

export function createFormatters(locale: string): Formatters {
    const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
    const ratio = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const oneDecimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
    const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
    return {
        money: (value) => (value === undefined ? EMPTY : money.format(value)),
        ratio: (value) => (value === undefined ? EMPTY : ratio.format(value)),
        signed: (value) => {
            if (value === undefined) return EMPTY;
            const text = oneDecimal.format(Math.abs(value));
            if (Math.abs(value) < 0.05) return text;
            return `${value < 0 ? "−" : "+"}${text}`;
        },
        integer: (value) => integer.format(value),
        points: (value) => (value === undefined ? EMPTY : percent.format(value / 100)),
        day: (value) => (value === undefined ? EMPTY : day.format(new Date(value))),
    };
}
