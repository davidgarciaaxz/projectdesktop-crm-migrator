import { PersonWorkload } from "../data/model";
import { expandWorkingHours } from "./calendarCapacity";
import {
    AssignmentChunk, BookingEntry, DAY_MS, DayCell, DayKey, NO_PROJECT_ID, cellAmounts, daysBetween, distributeChunk, localDayKey, parsePlannedWork,
} from "./compute";

type Row = ComponentFramework.WebApi.Entity;

/** Today plus 27 days: 28 calendar days. */
export const PERIOD_DAYS = 28;

const BATCH_SIZE = 50;
const MAX_PARALLEL = 4;
const PAGE_SIZE = 5000;
// Same limit as the resource calendar viewer when it widens the capacity range to cover long assignments.
const MAX_EXTRA_DAYS = 366;

export interface OccupancyPerson {
    id: string;
    calendarId: string | null;
}

/** Reads every page of a query (same paging as the resource calendar viewer). */
async function retrieveAll(webApi: ComponentFramework.WebApi, entity: string, query: string): Promise<Row[]> {
    const rows: Row[] = [];
    let options: string | undefined = query;
    for (let page = 0; options && page < 200; page++) {
        const result = await webApi.retrieveMultipleRecords(entity, options, PAGE_SIZE);
        rows.push(...result.entities);
        const link: string | undefined = result.nextLink;
        const index = link ? link.indexOf("?") : -1;
        options = index >= 0 && link ? link.substring(index) : undefined;
    }
    return rows;
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error && "message" in error) return String((error as { message: unknown }).message);
    return String(error);
}

/** Runs the tasks with at most `limit` in flight. */
async function runLimited<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
    const results: T[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < tasks.length) {
            const index = next++;
            results[index] = await tasks[index]();
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
    return results;
}

function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
}

/** Load and capacity of one person over [from, to), with the load definition of the workload tab of the resource calendar viewer. */
function computeOccupancy(
    bookings: BookingEntry[], chunks: AssignmentChunk[], capacity: Map<DayKey, number>, from: DayKey, to: DayKey,
): { loadHours: number; capacityHours: number } {
    const cells = new Map<string, DayCell>();
    const cellOf = (projectId: string, day: DayKey): DayCell => {
        const key = `${projectId}|${day}`;
        let cell = cells.get(key);
        if (!cell) {
            cell = { conf: 0, prop: 0, asig: 0 };
            cells.set(key, cell);
        }
        return cell;
    };
    for (const booking of bookings) {
        if (booking.day < from || booking.day >= to) continue;
        const cell = cellOf(booking.projectId, booking.day);
        if (booking.proposed) cell.prop += booking.hours;
        else cell.conf += booking.hours;
    }
    for (const chunk of chunks) {
        for (const part of distributeChunk(chunk, (day) => capacity.get(day), from, to)) cellOf(chunk.projectId, part.day).asig += part.hours;
    }
    let loadHours = 0;
    for (const cell of cells.values()) loadHours += cellAmounts(cell).load;
    const capacityHours = daysBetween(from, to).reduce((total, day) => total + (capacity.get(day) ?? 0), 0);
    return { loadHours, capacityHours };
}

/**
 * Occupancy of the next 4 weeks of every person, keyed by resource id.
 * Dataverse calls: 1 (booking statuses) + 1 per 50 people for bookings + 1 per 50 people for assignments (plus extra pages above 5000 rows)
 * + 1 ExpandCalendar per distinct calendar. At most 4 run at the same time.
 */
export async function loadOccupancy(
    webApi: ComponentFramework.WebApi, people: OccupancyPerson[], now: Date = new Date(),
): Promise<Map<string, PersonWorkload>> {
    const periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const periodEndExclusive = new Date(now.getFullYear(), now.getMonth(), now.getDate() + PERIOD_DAYS);
    const periodLast = new Date(now.getFullYear(), now.getMonth(), now.getDate() + PERIOD_DAYS - 1);
    const from = localDayKey(+periodStart);
    const to = localDayKey(+periodEndExclusive);
    const fromIso = periodStart.toISOString();
    const toIso = periodEndExclusive.toISOString();

    const statuses = await retrieveAll(webApi, "bookingstatus", "?$select=bookingstatusid,status");
    const statusById = new Map(statuses.map((row) => [String(row.bookingstatusid).toLowerCase(), Number(row.status)]));
    const bookingsByPerson = new Map<string, BookingEntry[]>();
    const chunksByPerson = new Map<string, AssignmentChunk[]>();
    const projectOf = (row: Row): string => (row._msdyn_projectid_value ? String(row._msdyn_projectid_value).toLowerCase() : NO_PROJECT_ID);

    const ids = people.map((person) => person.id);
    const tasks: (() => Promise<void>)[] = [];
    for (let index = 0; index < ids.length; index += BATCH_SIZE) {
        const batch = ids.slice(index, index + BATCH_SIZE);
        const oneOf = (field: string): string => `(${batch.map((id) => `${field} eq ${id}`).join(" or ")})`;
        tasks.push(async () => {
            const rows = await retrieveAll(webApi, "bookableresourcebooking",
                "?$select=_resource_value,starttime,duration,_msdyn_projectid_value,_bookingstatus_value"
                + `&$filter=${oneOf("_resource_value")} and statecode eq 0 and starttime lt ${toIso} and endtime gt ${fromIso}`);
            for (const row of rows) {
                const status = statusById.get(String(row._bookingstatus_value ?? "").toLowerCase());
                const startMs = Date.parse(String(row.starttime));
                const minutes = Number(row.duration);
                if (status === 3 || !Number.isFinite(startMs) || !Number.isFinite(minutes) || minutes <= 0) continue;
                addTo(bookingsByPerson, String(row._resource_value).toLowerCase(),
                    { day: localDayKey(startMs), projectId: projectOf(row), hours: minutes / 60, proposed: status === 1 });
            }
        });
        tasks.push(async () => {
            const rows = await retrieveAll(webApi, "msdyn_resourceassignment",
                "?$select=_msdyn_bookableresourceid_value,msdyn_plannedwork,_msdyn_projectid_value"
                + `&$filter=${oneOf("_msdyn_bookableresourceid_value")} and statecode eq 0 and msdyn_start lt ${toIso} and msdyn_finish gt ${fromIso}`);
            for (const row of rows) {
                const chunks = parsePlannedWork(row.msdyn_plannedwork as string | undefined, projectOf(row));
                for (const chunk of chunks) addTo(chunksByPerson, String(row._msdyn_bookableresourceid_value).toLowerCase(), chunk);
            }
        });
    }
    await runLimited(tasks, MAX_PARALLEL);

    // One expansion per distinct calendar. Its range covers the period and the assignments of the people that use it.
    const extents = new Map<string, { start: DayKey; end: DayKey }>();
    for (const person of people) {
        if (!person.calendarId) continue;
        const extent = extents.get(person.calendarId) ?? { start: from, end: to };
        for (const chunk of chunksByPerson.get(person.id) ?? []) {
            extent.start = Math.min(extent.start, localDayKey(chunk.startMs));
            extent.end = Math.max(extent.end, localDayKey(Math.max(chunk.startMs, chunk.endMs - 1)) + DAY_MS);
        }
        extents.set(person.calendarId, extent);
    }
    const capacities = new Map<string, Map<DayKey, number>>();
    const failures = new Map<string, string>();
    await runLimited([...extents.entries()].map(([calendarId, extent]) => async () => {
        const start = Math.max(extent.start, from - MAX_EXTRA_DAYS * DAY_MS);
        const end = Math.min(extent.end, to + MAX_EXTRA_DAYS * DAY_MS);
        try {
            capacities.set(calendarId, await expandWorkingHours(calendarId, start, end));
        } catch (error: unknown) {
            failures.set(calendarId, errorMessage(error));
        }
    }), MAX_PARALLEL);

    const result = new Map<string, PersonWorkload>();
    for (const person of people) {
        const failure = person.calendarId ? failures.get(person.calendarId) : undefined;
        if (failure !== undefined) {
            result.set(person.id, { status: "error", message: failure });
            continue;
        }
        const capacity = (person.calendarId ? capacities.get(person.calendarId) : undefined) ?? new Map<DayKey, number>();
        const { loadHours, capacityHours } = computeOccupancy(
            bookingsByPerson.get(person.id) ?? [], chunksByPerson.get(person.id) ?? [], capacity, from, to,
        );
        result.set(person.id, {
            status: "ready",
            loadHours,
            capacityHours,
            percent: capacityHours > 0 ? Math.round((loadHours / capacityHours) * 100) : null,
            periodStart,
            periodEnd: periodLast,
        });
    }
    return result;
}
