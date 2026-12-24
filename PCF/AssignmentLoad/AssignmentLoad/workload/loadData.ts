/**
 * Copied from ResourceCalendarViewer (same queries and rules). Changes: retrieveAll, toWarning and loadCapacity are exported,
 * the booking statuses are read once per session and clearWorkload() empties the caches.
 */
import { CalendarRuleNormalizer } from "../services/CalendarRuleNormalizer";
import { CalendarExpansionService } from "../services/CalendarExpansionService";
import { dailyMetrics, overlaps } from "../services/calendarAnalytics";
import { ResourceCalendarData } from "../models";
import {
    AssignmentChunk, BookingEntry, DAY_MS, DayKey, NO_PROJECT_ID, WindowRange, localDayKey, parsePlannedWork,
} from "./compute";

type Row = ComponentFramework.WebApi.Entity;

export interface LoadWarning { kind: "forbidden" | "error"; message: string }

export interface WorkloadInputs {
    bookings: BookingEntry[];
    chunks: AssignmentChunk[];
    names: Map<string, string>;
    capacity: Map<DayKey, number>;
    holidays: Map<DayKey, string>;
    warnings: LoadWarning[];
    calendarFailed: boolean;
}

const PROJECT_NAME_ANNOTATION = "_msdyn_projectid_value@OData.Community.Display.V1.FormattedValue";
const MAX_EXTRA_DAYS = 366;
const cache = new Map<string, WorkloadInputs>();

export function workloadKey(resourceId: string, window: WindowRange): string {
    return `${resourceId}|${window.fromDate.toISOString()}|${window.toDate.toISOString()}`;
}

export function getCachedWorkload(key: string): WorkloadInputs | undefined {
    return cache.get(key);
}

export function invalidateWorkload(resourceId: string): void {
    for (const key of [...cache.keys()]) if (key.startsWith(`${resourceId}|`)) cache.delete(key);
}

let statusRows: Promise<Row[]> | undefined;

export function clearWorkload(): void {
    cache.clear();
    statusRows = undefined;
}

export async function retrieveAll(webApi: ComponentFramework.WebApi, entity: string, query: string): Promise<Row[]> {
    const rows: Row[] = [];
    let options: string | undefined = query;
    for (let page = 0; options && page < 200; page++) {
        const result = await webApi.retrieveMultipleRecords(entity, options, 5000);
        rows.push(...result.entities);
        const link: string | undefined = result.nextLink;
        const index = link ? link.indexOf("?") : -1;
        options = index >= 0 && link ? link.substring(index) : undefined;
    }
    return rows;
}

/** Booking statuses are the same for every resource: read them once (a failed read is retried next time). */
async function loadStatuses(webApi: ComponentFramework.WebApi): Promise<Row[]> {
    const pending = statusRows ?? retrieveAll(webApi, "bookingstatus", "?$select=bookingstatusid,name,status");
    statusRows = pending;
    try {
        return await pending;
    } catch (error: unknown) {
        if (statusRows === pending) statusRows = undefined;
        throw error;
    }
}

export function toWarning(error: unknown): LoadWarning {
    const message = error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : String(error);
    const code = typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code) : "";
    return /403|privilege|prvRead|access is denied|permission/i.test(`${code} ${message}`) ? { kind: "forbidden", message } : { kind: "error", message };
}

async function guarded<T>(task: () => Promise<T>, fallback: T, warnings: LoadWarning[]): Promise<T> {
    try { return await task(); } catch (error: unknown) { warnings.push(toWarning(error)); return fallback; }
}

async function loadProjectNames(webApi: ComponentFramework.WebApi, ids: string[], names: Map<string, string>): Promise<void> {
    for (let index = 0; index < ids.length; index += 50) {
        const filter = ids.slice(index, index + 50).map((id) => `msdyn_projectid eq ${id}`).join(" or ");
        try {
            for (const row of await retrieveAll(webApi, "msdyn_project", `?$select=msdyn_projectid,msdyn_subject&$filter=${filter}`)) {
                names.set(String(row.msdyn_projectid).toLowerCase(), String(row.msdyn_subject ?? ""));
            }
        } catch { /* Names are cosmetic: the id is shown when they cannot be read. */ }
    }
}

/** Working hours per day of a calendar over the window, widened to the span of the chunks (at most one extra year each way). */
export async function loadCapacity(
    data: ResourceCalendarData, expansion: CalendarExpansionService, window: WindowRange, chunks: AssignmentChunk[],
): Promise<{ capacity: Map<DayKey, number>; holidays: Map<DayKey, string> }> {
    const capacity = new Map<DayKey, number>();
    const holidays = new Map<DayKey, string>();
    if (!data.calendar) return { capacity, holidays };
    let start = window.from;
    let end = window.to;
    for (const chunk of chunks) {
        start = Math.min(start, localDayKey(chunk.startMs));
        end = Math.max(end, localDayKey(Math.max(chunk.startMs, chunk.endMs - 1)) + DAY_MS);
    }
    start = Math.max(start, window.from - MAX_EXTRA_DAYS * DAY_MS);
    end = Math.min(end, window.to + MAX_EXTRA_DAYS * DAY_MS);
    const range = { start: new Date(start), end: new Date(end) };
    const blocks = await expansion.expand(data.calendar.calendarid, range);
    const events = new CalendarRuleNormalizer().normalizeExpanded(blocks, data.tree, range, data.calendar.calendarid).events;
    for (const { date, metrics } of dailyMetrics(events, range)) {
        const day = +date;
        capacity.set(day, metrics.hours.working);
        if (metrics.hours.working > 0 && metrics.exceptions === 0) continue;
        const dayRange = { start: date, end: new Date(day + DAY_MS) };
        const named = events.find((event) => event.title && ["businessClosure", "exception", "nonWorking", "vacation", "absence"].includes(event.type)
            && overlaps(event, dayRange));
        if (named) holidays.set(day, named.title);
    }
    return { capacity, holidays };
}

export async function loadWorkload(
    webApi: ComponentFramework.WebApi, resourceId: string, window: WindowRange, data: ResourceCalendarData, expansion: CalendarExpansionService,
): Promise<WorkloadInputs> {
    const key = workloadKey(resourceId, window);
    const cached = cache.get(key);
    if (cached) return cached;
    const warnings: LoadWarning[] = [];
    const fromIso = window.fromDate.toISOString();
    const toIso = window.toDate.toISOString();
    const [statuses, bookingRows, assignmentRows] = await Promise.all([
        guarded(() => loadStatuses(webApi), [], warnings),
        guarded(() => retrieveAll(webApi, "bookableresourcebooking",
            "?$select=starttime,endtime,duration,_msdyn_projectid_value,_bookingstatus_value"
            + `&$filter=_resource_value eq ${resourceId} and statecode eq 0 and starttime lt ${toIso} and endtime gt ${fromIso}`), [], warnings),
        guarded(() => retrieveAll(webApi, "msdyn_resourceassignment",
            "?$select=msdyn_start,msdyn_finish,msdyn_effort,msdyn_plannedwork,msdyn_committype,_msdyn_projectid_value,_msdyn_taskid_value"
            + `&$filter=_msdyn_bookableresourceid_value eq ${resourceId} and statecode eq 0 and msdyn_start lt ${toIso} and msdyn_finish gt ${fromIso}`),
        [], warnings),
    ]);
    const statusById = new Map(statuses.map((row) => [String(row.bookingstatusid).toLowerCase(), Number(row.status)]));
    const names = new Map<string, string>();
    const projectOf = (row: Row): string => {
        const id = row._msdyn_projectid_value ? String(row._msdyn_projectid_value).toLowerCase() : NO_PROJECT_ID;
        const formatted: unknown = row[PROJECT_NAME_ANNOTATION];
        if (id && typeof formatted === "string" && formatted) names.set(id, formatted);
        return id;
    };
    const bookings: BookingEntry[] = [];
    for (const row of bookingRows) {
        const status = statusById.get(String(row._bookingstatus_value ?? "").toLowerCase());
        const startMs = Date.parse(String(row.starttime));
        const minutes = Number(row.duration);
        if (status === 3 || !Number.isFinite(startMs) || !Number.isFinite(minutes) || minutes <= 0) continue;
        bookings.push({ day: localDayKey(startMs), projectId: projectOf(row), hours: minutes / 60, proposed: status === 1 });
    }
    const chunks = assignmentRows.flatMap((row) => parsePlannedWork(row.msdyn_plannedwork as string | undefined, projectOf(row)));
    await loadProjectNames(webApi, [...new Set([...bookings, ...chunks].map((item) => item.projectId))]
        .filter((id) => id !== NO_PROJECT_ID && !names.has(id)), names);

    let calendarFailed = false;
    const { capacity, holidays } = await loadCapacity(data, expansion, window, chunks).catch(() => {
        calendarFailed = true;
        return { capacity: new Map<DayKey, number>(), holidays: new Map<DayKey, string>() };
    });
    const result: WorkloadInputs = { bookings, chunks, names, capacity, holidays, warnings, calendarFailed };
    if (!calendarFailed) cache.set(key, result);
    return result;
}
