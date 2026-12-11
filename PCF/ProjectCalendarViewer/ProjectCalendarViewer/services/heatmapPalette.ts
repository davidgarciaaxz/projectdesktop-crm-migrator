import { ProjectCalendarDay } from "../models";

export const heatmapColors = {
    holiday: "#C00000",
    weekend: "#EDEBE9",
    hoursLow: "#9DC3E6",
    hoursHigh: "#2E75B6",
    differentShift: "#F4B183",
};

const MIN_SHIFT_SPAN_DAYS = 30;

export interface DifferentShift {
    hours: number;
    start: Date;
    end: Date;
}

/**
 * Finds a non-dominant hours value that only appears inside one continuous period longer than 30 days
 * (e.g. the summer intensive working day). Working days of other values never fall inside that period.
 */
export function detectDifferentShift(days: ProjectCalendarDay[]): DifferentShift | undefined {
    const stats = new Map<number, { count: number; first: number; last: number }>();
    days.forEach((day, index) => {
        if (day.type !== "working") return;
        const current = stats.get(day.hours);
        if (current) {
            current.count += 1;
            current.last = index;
        } else {
            stats.set(day.hours, { count: 1, first: index, last: index });
        }
    });
    if (stats.size < 2) return undefined;
    const dominant = [...stats.entries()].reduce((best, entry) => (entry[1].count > best[1].count ? entry : best))[0];
    let result: DifferentShift | undefined;
    let longest = 0;
    for (const [hours, { first, last }] of stats) {
        const span = last - first + 1;
        if (hours === dominant || span <= MIN_SHIFT_SPAN_DAYS || span <= longest) continue;
        const isolated = days.slice(first, last + 1).every((day) => day.type !== "working" || day.hours === hours);
        if (!isolated) continue;
        longest = span;
        result = { hours, start: days[first].date, end: days[last].date };
    }
    return result;
}

/** Heatmap colour of a day; shared by the on-screen heatmap and the Excel export. */
export function dayColor(day: ProjectCalendarDay, hoursColors: Map<number, string>): string {
    if (day.type === "holiday") return heatmapColors.holiday;
    if (day.type === "working") return hoursColors.get(day.hours) ?? heatmapColors.hoursHigh;
    return heatmapColors.weekend;
}

function parseHex(color: string): [number, number, number] {
    return [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];
}

function interpolate(ratio: number): string {
    const from = parseHex(heatmapColors.hoursLow);
    const to = parseHex(heatmapColors.hoursHigh);
    const channels = from.map((value, index) => Math.round(value + (to[index] - value) * ratio));
    return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Colour per distinct working-hours value: blue scale min..max, orange for the different-shift value. */
export function buildHoursColors(days: ProjectCalendarDay[], shift: DifferentShift | undefined): Map<number, string> {
    const values = [...new Set(days.filter((day) => day.type === "working").map((day) => day.hours))].sort((a, b) => a - b);
    const scaled = values.filter((value) => value !== shift?.hours);
    const min = scaled[0];
    const max = scaled[scaled.length - 1];
    const colors = new Map<number, string>();
    for (const value of values) {
        if (value === shift?.hours) colors.set(value, heatmapColors.differentShift);
        else colors.set(value, max === min ? heatmapColors.hoursHigh : interpolate((value - min) / (max - min)));
    }
    return colors;
}

const LIGHT_TEXT = "#FFFFFF";
const DARK_TEXT = "#323130";

function relativeLuminance(color: string): number {
    const [red, green, blue] = parseHex(color).map((channel) => {
        const ratio = channel / 255;
        return ratio <= 0.03928 ? ratio / 12.92 : Math.pow((ratio + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** White on dark backgrounds, dark grey on light ones (whichever gives the higher WCAG contrast). */
export function readableTextColor(background: string): string {
    const luminance = relativeLuminance(background);
    const contrastWithWhite = 1.05 / (luminance + 0.05);
    const contrastWithDark = (luminance + 0.05) / (relativeLuminance(DARK_TEXT) + 0.05);
    return contrastWithWhite >= contrastWithDark ? LIGHT_TEXT : DARK_TEXT;
}
