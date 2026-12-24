import { GetString } from "../models";
import { DAY_MS, DayKey } from "../workload/compute";
import { GridWindow, Period, isoWeek } from "../matrix/matrix";

export function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

export function formatNumber(value: number, locale: string, digits = 1): string {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
}

export function formatHours(value: number, locale: string, getString: GetString): string {
    return template(getString("hoursValue"), formatNumber(value, locale));
}

export function formatPercent(ratio: number, locale: string): string {
    return `${formatNumber(ratio * 100, locale, 0)} %`;
}

/** DayKeys are UTC midnights of local dates, so they are formatted in UTC. */
export function formatDay(day: DayKey, locale: string, options: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit" }): string {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(day));
}

export function formatRange(first: DayKey, last: DayKey, locale: string): string {
    const options: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
    return `${formatDay(first, locale, options)} – ${formatDay(last, locale, options)}`;
}

/** Column title: "W50" (week) or "Dec 26" (month). */
export function periodTitle(period: Period, grid: GridWindow, locale: string, getString: GetString): string {
    if (grid.mode === "week") return template(getString("weekShort"), String(isoWeek(period.start)));
    const text = formatDay(period.start, locale, { month: "short", year: "2-digit" });
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** Column subtitle: first day of the week, or nothing in month view. */
export function periodSubtitle(period: Period, grid: GridWindow, locale: string): string {
    return grid.mode === "week" ? formatDay(period.start, locale) : "";
}

export function lastDayOf(period: Period): DayKey {
    return period.end - DAY_MS;
}
