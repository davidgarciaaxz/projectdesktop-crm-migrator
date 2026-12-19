import { DateRange, ResourceCalendarEvent } from "../models";
import { addDays, calculateMetrics, datesInRange, overlaps } from "../services/calendarAnalytics";

export type DayKind = "working" | "holiday" | "vacation" | "partialAbsence" | "absence" | "exception" | "nonWorking" | "unknown";
export type EventCategory = "holiday" | "vacation" | "absence" | "exception";

export interface DayInfo {
    date: Date;
    kind: DayKind;
    known: boolean;
    working: number;
    vacation: number;
    absence: number;
    availability?: number;
    name: string;
}

export interface UpcomingItem {
    category: EventCategory;
    name: string;
    first: Date;
    last: Date;
    hours: number;
}

const DAY_MS = 86400000;

export function eventCategory(kind: DayKind): EventCategory | undefined {
    switch (kind) {
        case "holiday": return "holiday";
        case "vacation": return "vacation";
        case "absence":
        case "partialAbsence": return "absence";
        case "exception": return "exception";
        default: return undefined;
    }
}

function bucketByDay(events: ResourceCalendarEvent[], range: DateRange): Map<number, ResourceCalendarEvent[]> {
    const buckets = new Map<number, ResourceCalendarEvent[]>();
    for (const event of events) {
        if (!overlaps(event, range)) continue;
        const first = Math.max(+event.start, +range.start);
        const last = Math.min(+event.end, +range.end);
        for (let day = Math.floor(first / DAY_MS) * DAY_MS; day < Math.max(last, first + 1); day += DAY_MS) {
            const list = buckets.get(day);
            if (list) list.push(event); else buckets.set(day, [event]);
        }
    }
    return buckets;
}

/** Classifies every day of the range with the types the control already calculates (presentation only). */
export function buildDayInfos(events: ResourceCalendarEvent[], range: DateRange): DayInfo[] {
    const buckets = bucketByDay(events, range);
    return datesInRange(range).map((date) => {
        const list = buckets.get(+date) ?? [];
        const { hours, availability } = calculateMetrics(list, { start: date, end: addDays(date, 1) });
        const titleOf = (type: ResourceCalendarEvent["type"]): string => list.find((event) => event.type === type && event.title)?.title ?? "";
        const has = (type: ResourceCalendarEvent["type"]): boolean => list.some((event) => event.type === type);
        let kind: DayKind;
        let name = "";
        if (has("businessClosure") && hours.working <= 0) { kind = "holiday"; name = titleOf("businessClosure"); }
        else if (hours.vacation > 0) { kind = "vacation"; name = titleOf("vacation"); }
        else if (hours.absence > 0) { kind = hours.working > 0 ? "partialAbsence" : "absence"; name = titleOf("absence"); }
        else if (has("exception")) { kind = "exception"; name = titleOf("exception"); }
        else if (hours.working > 0 || hours.break > 0) kind = "working";
        else if (list.length > 0 && list.every((event) => event.type === "unknown")) kind = "unknown";
        else kind = "nonWorking";
        return {
            date, kind, name, availability, working: hours.working, vacation: hours.vacation, absence: hours.absence,
            known: list.some((event) => event.type !== "unknown"),
        };
    });
}

/** Most frequent working hours per weekday (Monday first); undefined when the weekday has no working day. */
export function typicalWeek(infos: DayInfo[]): (number | undefined)[] {
    const counts: Map<number, number>[] = Array.from({ length: 7 }, () => new Map<number, number>());
    for (const info of infos) {
        if (info.kind !== "working" || info.working <= 0) continue;
        const hours = Math.round(info.working * 100) / 100;
        const bucket = counts[(info.date.getUTCDay() + 6) % 7];
        bucket.set(hours, (bucket.get(hours) ?? 0) + 1);
    }
    return counts.map((bucket) => [...bucket.entries()].sort((left, right) => right[1] - left[1] || right[0] - left[0])[0]?.[0]);
}

/** Holiday, vacation, time-off and exception days from `from` on, grouping consecutive days of the same type and name. */
export function upcomingEvents(infos: DayInfo[], from: Date): UpcomingItem[] {
    const items: UpcomingItem[] = [];
    for (const info of infos) {
        const category = eventCategory(info.kind);
        if (!category || info.date < from) continue;
        const last = items[items.length - 1];
        if (last && last.category === category && last.name === info.name && +addDays(last.last, 1) === +info.date) {
            last.last = info.date;
            last.hours += info.working;
        } else items.push({ category, name: info.name, first: info.date, last: info.date, hours: info.working });
    }
    return items;
}
