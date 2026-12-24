import { DayKey, periodOfIndex } from "../model/period";

export const EMPTY = "—";

export function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

/** Formatters of one locale, created once and shared by all the rows. */
export interface Formatters {
    money: (value: number | undefined) => string;
    /** Signed amount ("+1.000 €" / "−1.000 €"). */
    signedMoney: (value: number | undefined) => string;
    number: (value: number | undefined, digits?: number) => string;
    /** Ratio as a percentage (0.8 → "80 %"). */
    percent: (value: number | undefined) => string;
    /** Value already in percentage points (80 → "80 %"). */
    points: (value: number | undefined) => string;
    /** Thousands for the chart axis. */
    thousands: (value: number) => string;
    day: (value: DayKey | undefined) => string;
    dateTime: (value: Date) => string;
    /** Short month of a month index: "dic 26", "Dec 26". */
    month: (index: number) => string;
}

export function createFormatters(locale: string): Formatters {
    const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
    const thousands = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
    const dateTime = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const month = new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" });
    return {
        money: (value) => value === undefined ? EMPTY : money.format(value),
        signedMoney: (value) => {
            if (value === undefined) return EMPTY;
            const text = money.format(Math.abs(value));
            if (Math.round(value) === 0) return text;
            return `${value < 0 ? "−" : "+"}${text}`;
        },
        number: (value, digits = 1) => value === undefined ? EMPTY : new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value),
        percent: (value) => value === undefined ? EMPTY : percent.format(value),
        points: (value) => value === undefined ? EMPTY : percent.format(value / 100),
        thousands: (value) => thousands.format(value / 1000),
        day: (value) => value === undefined ? EMPTY : day.format(new Date(value)),
        dateTime: (value) => dateTime.format(value),
        month: (index) => month.format(new Date(periodOfIndex(index).start)).replace(/\./g, ""),
    };
}
