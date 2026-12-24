import { ClosingPeriod, DAY_MS, DayKey } from "../model/period";

export const EMPTY = "—";

export function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

/** Formatters of one locale, created once and shared by all the rows. */
export interface Formatters {
    money: (value: number | undefined) => string;
    number: (value: number | undefined, digits?: number) => string;
    ratio: (value: number | undefined) => string;
    day: (value: DayKey | undefined) => string;
    dateTime: (value: Date) => string;
    month: (period: ClosingPeriod) => string;
}

export function createFormatters(locale: string): Formatters {
    const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
    const ratio = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const day = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
    const dateTime = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
    return {
        money: (value) => value === undefined ? EMPTY : money.format(value),
        number: (value, digits = 1) => value === undefined ? EMPTY : new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value),
        ratio: (value) => value === undefined ? EMPTY : ratio.format(value),
        day: (value) => value === undefined ? EMPTY : day.format(new Date(value)),
        dateTime: (value) => dateTime.format(value),
        month: (period) => {
            const text = month.format(new Date(period.start));
            return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
        },
    };
}

/** Last day of the month before the closing month (the date of the saved progress). */
export const dayBefore = (period: ClosingPeriod): DayKey => period.start - DAY_MS;
