export function formatNumber(value: number, locale: string): string {
    const isSpanish = locale === "es-ES";
    const [integer, fraction] = (Math.round(value * 100) / 100).toString().split(".");
    const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, isSpanish ? "." : ",");
    return fraction ? `${grouped}${isSpanish ? "," : "."}${fraction}` : grouped;
}

export function formatHours(value: number, locale: string, unit: string): string {
    return `${formatNumber(value, locale)} ${unit}`;
}

function pad(value: number): string {
    return value.toString().padStart(2, "0");
}

export function formatDayMonth(date: Date): string {
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
}

/** "3–23 Aug", "28 Jul–3 Aug" or "8 Dec" for a single day. */
export function formatDayRange(start: Date, end: Date, monthNames: string[]): string {
    const month = (date: Date): string => monthNames[date.getMonth()] ?? "";
    if (start.getTime() === end.getTime()) return `${start.getDate()} ${month(start)}`;
    if (start.getMonth() === end.getMonth()) return `${start.getDate()}–${end.getDate()} ${month(end)}`;
    return `${start.getDate()} ${month(start)}–${end.getDate()} ${month(end)}`;
}

export function formatLongDate(date: Date, locale: string): string {
    return date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function formatShortWeekday(date: Date, locale: string): string {
    return date.toLocaleDateString(locale, { weekday: "short" });
}

export function fillTemplate(template: string, value: string): string {
    return template.replace("{0}", value);
}
