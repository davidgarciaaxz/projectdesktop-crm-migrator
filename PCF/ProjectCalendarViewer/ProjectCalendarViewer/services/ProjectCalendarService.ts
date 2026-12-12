import {
    CalendarRuleNode, CalendarTimeBlockDto, ProjectCalendarDay, ProjectCalendarException, ProjectCalendarYear, ResourceCalendarEvent,
    ResourceCalendarEventType,
} from "../models";
import { CalendarExpansionService } from "./CalendarExpansionService";
import { CalendarRuleNormalizer } from "./CalendarRuleNormalizer";
import { CalendarTreeService, normalizeGuid, object, text } from "./CalendarTreeService";

export const MAX_PARALLEL_CALLS = 4;
const MS_PER_HOUR = 3600000;
const MS_PER_DAY = 86400000;
const MINUTES_PER_DAY = 1440;
const DEFAULT_EXCEPTION_LABEL = "Non-working day";
const GENERIC_EXCEPTION_DESCRIPTION = "Not Working";
const WORK_HOUR_TEMPLATE_ANNOTATION = "_msdyn_workhourtemplate_value@OData.Community.Display.V1.FormattedValue";
const NON_WORKING_TYPES: ReadonlySet<ResourceCalendarEventType> = new Set<ResourceCalendarEventType>([
    "nonWorking", "businessClosure", "vacation", "absence", "exception",
]);

export async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await task(items[index]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
    return results;
}

function dayIndex(time: number, year: number): number {
    const date = new Date(time);
    return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(year, 0, 1)) / 86400000);
}

function unionMilliseconds(intervals: [number, number][]): number {
    const sorted = [...intervals].sort((left, right) => left[0] - right[0]);
    let total = 0;
    let currentStart = 0;
    let currentEnd = 0;
    sorted.forEach(([start, end], index) => {
        if (index === 0 || start > currentEnd) {
            total += currentEnd - currentStart;
            currentStart = start;
            currentEnd = end;
        } else {
            currentEnd = Math.max(currentEnd, end);
        }
    });
    return total + currentEnd - currentStart;
}

interface NonWorkingException {
    /** Day index (0-based) from January 1st of the year; may be negative or beyond the year. */
    firstIndex: number;
    lastIndex: number;
    label: string;
}

/** Non-working exceptions: rank 0, daily pattern and positive duration. Dates are handled as UTC date-only to avoid shifting the day. */
function nonWorkingExceptionsOf(tree: CalendarRuleNode[], year: number): NonWorkingException[] {
    const yearStartUtc = Date.UTC(year, 0, 1);
    const result: NonWorkingException[] = [];
    for (const { rule } of tree) {
        if (rule.rank !== 0 || !rule.pattern?.startsWith("FREQ=DAILY") || !rule.duration || rule.duration <= 0 || !rule.starttime) continue;
        const start = new Date(rule.starttime);
        if (Number.isNaN(start.getTime())) continue;
        const firstIndex = Math.round((Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()) - yearStartUtc) / MS_PER_DAY);
        const description = rule.description?.trim();
        const label = rule.name?.trim()
            || (description && description !== GENERIC_EXCEPTION_DESCRIPTION ? description : "")
            || DEFAULT_EXCEPTION_LABEL;
        result.push({ firstIndex, lastIndex: firstIndex + Math.ceil(rule.duration / MINUTES_PER_DAY) - 1, label });
    }
    return result;
}

function holidayNameOf(event: ResourceCalendarEvent): string {
    const name = event.rawRule?.name?.trim() || event.rawRule?.description?.trim() || event.rawTimeBlock?.DisplayText?.trim();
    return name ?? "";
}

export class ProjectCalendarService {
    private readonly trees: CalendarTreeService;
    private readonly normalizer = new CalendarRuleNormalizer();

    public constructor(public readonly webAPI: ComponentFramework.WebApi, public readonly expansion: CalendarExpansionService) {
        this.trees = new CalendarTreeService(webAPI);
    }

    public async load(projectId: string, year: number): Promise<ProjectCalendarYear> {
        const response: unknown = await this.webAPI.retrieveRecord("msdyn_project", normalizeGuid(projectId), "?$select=msdyn_subject,msdyn_calendarid,_msdyn_workhourtemplate_value");
        const project = object(response);
        const projectName = text(project.msdyn_subject) ?? "";
        // msdyn_calendarid is a text column holding the calendar GUID (not a lookup).
        const calendarId = (text(project.msdyn_calendarid) ?? "").replace(/[{}]/g, "").trim().toLowerCase();
        if (!calendarId) throw new Error("The project has no calendar assigned (msdyn_calendarid is empty).");
        const templateName = text(project[WORK_HOUR_TEMPLATE_ANNOTATION])?.trim();
        const empty: ProjectCalendarYear = {
            projectName, calendarName: "", year, days: [], monthlyHours: new Array<number>(12).fill(0), totalHours: 0, workingDays: 0,
            nonWorkingDays: 0, exceptions: [],
        };
        const normalizedCalendarId = normalizeGuid(calendarId);
        const { calendar, tree } = await this.trees.loadTree(normalizedCalendarId);
        // Display name: work hour template, else calendar name, else calendar description (empty = caller shows "unnamed").
        const calendarName = templateName || calendar?.name?.trim() || calendar?.description?.trim() || "";
        if (tree.length === 0) return { ...empty, calendarName };

        this.expansion.clear();
        const calendarYear = await expandCalendarYear(this.expansion, this.normalizer, tree, normalizedCalendarId, year, MAX_PARALLEL_CALLS);
        return { ...calendarYear, projectName, calendarName };
    }
}

/** Splits every block across the user's local days and classifies each day of the year. */
export function buildCalendarYear(events: ResourceCalendarEvent[], tree: CalendarRuleNode[], year: number): ProjectCalendarYear {
    const dayStarts = [new Date(year, 0, 1)];
    while (dayStarts[dayStarts.length - 1].getFullYear() === year) {
        const last = dayStarts[dayStarts.length - 1];
        dayStarts.push(new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1));
    }
    const dayCount = dayStarts.length - 1;
    const workingIntervals = Array.from({ length: dayCount }, () => [] as [number, number][]);
    const holidayNames = new Array<string | undefined>(dayCount).fill(undefined);
    const yearStart = dayStarts[0].getTime();
    const yearEnd = dayStarts[dayCount].getTime();

    for (const event of events) {
        const isWorking = event.type === "working";
        if (!isWorking && !NON_WORKING_TYPES.has(event.type)) continue;
        const start = Math.max(event.start.getTime(), yearStart);
        const end = Math.min(event.end.getTime(), yearEnd);
        if (end <= start) continue;
        const name = isWorking ? "" : holidayNameOf(event);
        for (let index = dayIndex(start, year); index < dayCount && dayStarts[index].getTime() < end; index += 1) {
            const from = Math.max(start, dayStarts[index].getTime());
            const to = Math.min(end, dayStarts[index + 1].getTime());
            if (to <= from) continue;
            if (isWorking) workingIntervals[index].push([from, to]);
            else if (name && !holidayNames[index]) holidayNames[index] = name;
        }
    }

    const exceptions: ProjectCalendarException[] = [];
    for (const exception of nonWorkingExceptionsOf(tree, year)) {
        const first = Math.max(exception.firstIndex, 0);
        const last = Math.min(exception.lastIndex, dayCount - 1);
        if (first > last) continue;
        let affectedWorkingDays = 0;
        for (let index = first; index <= last; index += 1) {
            const weekday = dayStarts[index].getDay();
            if (weekday === 0 || weekday === 6) continue;
            affectedWorkingDays += 1;
            if (!holidayNames[index]) holidayNames[index] = exception.label;
        }
        exceptions.push({ start: dayStarts[first], end: dayStarts[last], label: exception.label, workingDays: affectedWorkingDays });
    }
    exceptions.sort((left, right) => left.start.getTime() - right.start.getTime());

    const days: ProjectCalendarDay[] = [];
    let nonWorkingDays = 0;
    const monthlyHours = new Array<number>(12).fill(0);
    let workingDays = 0;
    for (let index = 0; index < dayCount; index += 1) {
        const date = dayStarts[index];
        const hours = Math.round(unionMilliseconds(workingIntervals[index]) / MS_PER_HOUR * 100) / 100;
        const isWeekend = date.getDay() === 0 || date.getDay() === 6;
        const name = holidayNames[index];
        if (hours > 0) {
            days.push({ date, hours, type: "working" });
            workingDays += 1;
            monthlyHours[date.getMonth()] += hours;
        } else if (isWeekend) {
            days.push({ date, hours: 0, type: "weekend" });
        } else if (name) {
            days.push({ date, hours: 0, type: "holiday", holidayName: name });
            nonWorkingDays += 1;
        } else {
            days.push({ date, hours: 0, type: "nonworking" });
        }
    }
    const roundedMonthly = monthlyHours.map((value) => Math.round(value * 100) / 100);
    const totalHours = Math.round(roundedMonthly.reduce((sum, value) => sum + value, 0) * 100) / 100;
    return { projectName: "", calendarName: "", year, days, monthlyHours: roundedMonthly, totalHours, workingDays, nonWorkingDays, exceptions };
}

/** Expands a calendar month by month and converts it into hours per day. Shared by the project and the team comparison. */
export async function expandCalendarYear(
    expansion: CalendarExpansionService, normalizer: CalendarRuleNormalizer, tree: CalendarRuleNode[], calendarId: string, year: number,
    parallelCalls: number,
): Promise<ProjectCalendarYear> {
    const months = Array.from({ length: 12 }, (_, month) => ({ start: new Date(year, month, 1), end: new Date(year, month + 1, 1) }));
    const blocksPerMonth = await mapLimited(months, parallelCalls, (range) => expansion.expand(calendarId, range));
    const events = new Map<string, ResourceCalendarEvent>();
    blocksPerMonth.forEach((blocks: CalendarTimeBlockDto[], month) => {
        const result = normalizer.normalizeExpanded(blocks, tree, months[month], calendarId);
        for (const event of result.events) events.set(event.id, event);
    });
    return buildCalendarYear([...events.values()], tree, year);
}
