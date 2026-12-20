/**
 * Copied from ResourceCalendarViewer services/CalendarExpansionService.ts (ExpandCalendar request and response parsing),
 * services/calendarRuleMappings.ts (time block classification), services/CalendarRuleNormalizer.ts (normalizeExpanded: date parsing)
 * and services/calendarAnalytics.ts (dailyMetrics: working hours per day) – keep in sync.
 * Reduced to what the occupancy needs: working hours per day, keyed by the UTC midnight of each day (same as workload/compute.ts).
 */
import { DAY_MS, DayKey } from "./compute";

interface ExecuteResponse {
    ok: boolean;
    json(): Promise<unknown>;
}

interface ExecuteRequest {
    getMetadata(): {
        boundParameter: string;
        operationName: string;
        operationType: number;
        parameterTypes: Record<string, { typeName: string; structuralProperty: number }>;
    };
}

interface TimeBlock {
    Start: string;
    End: string;
    TimeCode?: string | number;
    SubCode?: string | number;
    IsActivity?: boolean;
}

const TIME_CODES: Record<string, number> = { Available: 0, Busy: 1, Unavailable: 2, Filter: 3 };
const SUB_CODES: Record<string, number> = { Unspecified: 0, Schedulable: 1 };
const HOUR_MS = 3600000;

class ExpandCalendarRequest implements ExecuteRequest {
    public readonly entity: { id: string; entityType: string };
    public readonly Start: string;
    public readonly End: string;

    public constructor(calendarId: string, start: Date, end: Date) {
        this.entity = { id: calendarId.replace(/[{}]/g, "").toLowerCase(), entityType: "calendar" };
        this.Start = start.toISOString();
        this.End = end.toISOString();
    }

    public getMetadata(): ReturnType<ExecuteRequest["getMetadata"]> {
        return {
            boundParameter: "entity", operationName: "ExpandCalendar", operationType: 1,
            parameterTypes: {
                entity: { typeName: "mscrm.calendar", structuralProperty: 5 },
                Start: { typeName: "Edm.DateTimeOffset", structuralProperty: 1 },
                End: { typeName: "Edm.DateTimeOffset", structuralProperty: 1 },
            },
        };
    }
}

async function executeInModelDrivenApp(request: ExecuteRequest): Promise<ExecuteResponse> {
    const host = globalThis as unknown as { Xrm?: { WebApi?: { online?: { execute?: (request: ExecuteRequest) => Promise<ExecuteResponse> } } } };
    const online = host.Xrm?.WebApi?.online;
    if (!online?.execute) throw new Error("Calendar expansion requires an online model-driven app");
    return online.execute(request);
}

function enumValue(value: number | string | undefined, values: Record<string, number>): number | undefined {
    if (typeof value === "number") return value;
    if (value === undefined) return undefined;
    if (/^\d+$/.test(value)) return Number(value);
    const name = value.includes("'") ? value.split("'")[1] : value;
    return values[name];
}

/** Working block: available time, unspecified or schedulable (the "working" type of the calendar viewer). */
function isWorking(block: TimeBlock): boolean {
    if (block.IsActivity === true) return false;
    const timecode = enumValue(block.TimeCode, TIME_CODES);
    const subcode = enumValue(block.SubCode, SUB_CODES);
    return timecode === TIME_CODES.Available && (subcode === SUB_CODES.Unspecified || subcode === SUB_CODES.Schedulable);
}

function parseDate(value?: string): Date | undefined {
    if (!value || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return undefined;
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
}

async function expand(calendarId: string, start: Date, end: Date): Promise<TimeBlock[]> {
    const response = await executeInModelDrivenApp(new ExpandCalendarRequest(calendarId, start, end));
    if (!response.ok) throw new Error("Dataverse calendar expansion failed");
    const body = await response.json();
    if (!body || typeof body !== "object" || !("result" in body) || !Array.isArray(body.result)) {
        throw new Error("Invalid calendar expansion response");
    }
    return (body.result as unknown[]).map((value) => {
        if (!value || typeof value !== "object") throw new Error("Invalid calendar time block");
        const row = value as Record<string, unknown>;
        if (typeof row.Start !== "string" || typeof row.End !== "string") throw new Error("Invalid calendar time block dates");
        return {
            Start: row.Start,
            End: row.End,
            TimeCode: typeof row.TimeCode === "string" || typeof row.TimeCode === "number" ? row.TimeCode : undefined,
            SubCode: typeof row.SubCode === "string" || typeof row.SubCode === "number" ? row.SubCode : undefined,
            IsActivity: typeof row.IsActivity === "boolean" ? row.IsActivity : undefined,
        };
    });
}

/** Working hours of every day in [from, to) (days without working blocks are 0): union of the working intervals clipped to each UTC day. */
function workingHoursPerDay(blocks: TimeBlock[], from: DayKey, to: DayKey): Map<DayKey, number> {
    const intervals: [number, number][] = [];
    for (const block of blocks) {
        if (!isWorking(block)) continue;
        const start = parseDate(block.Start);
        const end = parseDate(block.End);
        if (!start || !end || end <= start || +start >= to || +end <= from) continue;
        intervals.push([+start, +end]);
    }
    intervals.sort((left, right) => left[0] - right[0]);
    const merged: [number, number][] = [];
    for (const interval of intervals) {
        const last = merged[merged.length - 1];
        if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
        else merged.push([interval[0], interval[1]]);
    }
    const hours = new Map<DayKey, number>();
    for (let day = from; day < to; day += DAY_MS) hours.set(day, 0);
    for (const [start, end] of merged) {
        for (let day = from + Math.floor((Math.max(start, from) - from) / DAY_MS) * DAY_MS; day < to && day < end; day += DAY_MS) {
            const overlap = Math.min(end, day + DAY_MS) - Math.max(start, day);
            if (overlap > 0) hours.set(day, (hours.get(day) ?? 0) + overlap / HOUR_MS);
        }
    }
    return hours;
}

// One expansion per distinct calendar and range, shared by every person that uses it (and by later calls in the same session).
const cache = new Map<string, Promise<Map<DayKey, number>>>();

export function expandWorkingHours(calendarId: string, from: DayKey, to: DayKey): Promise<Map<DayKey, number>> {
    const key = `${calendarId.replace(/[{}]/g, "").toLowerCase()}|${from}|${to}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const pending = expand(calendarId, new Date(from), new Date(to)).then((blocks) => workingHoursPerDay(blocks, from, to));
    cache.set(key, pending);
    pending.catch(() => {
        if (cache.get(key) === pending) cache.delete(key);
    });
    return pending;
}
