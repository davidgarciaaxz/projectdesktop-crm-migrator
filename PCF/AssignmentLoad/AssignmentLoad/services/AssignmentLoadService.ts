/**
 * Data access of the AssignmentLoad control: project team members, this project's assignments (per team member) and,
 * per distinct NAMED bookable resource, the workload across all projects through the reused loadWorkload (bookings +
 * assignments + calendar capacity). Generic team members only use this project's assignments and their own calendar
 * (or a standard 40 h week).
 */
import { ResourceCalendarData } from "../models";
import { AssignmentChunk, DayKey, EPSILON, WindowRange, daysBetween, isWeekend, parsePlannedWork } from "../workload/compute";
import { LoadWarning, WorkloadInputs, clearWorkload, loadCapacity, loadWorkload, retrieveAll, toWarning } from "../workload/loadData";
import { CalendarExpansionService } from "./CalendarExpansionService";
import { ResourceCalendarService, normalizeGuid } from "./ResourceCalendarService";

/** Same limit as ProjectCalendarViewer: at most four resources are loaded at the same time. */
export const MAX_PARALLEL_CALLS = 4;
/** bookableresource.resourcetype of a generic resource (same rule as ProjectCalendarViewer's TeamCalendarService). */
export const GENERIC_RESOURCE_TYPE = 1;
/** Standard capacity of a generic team member without a readable calendar: Monday to Friday, 8 h per day (40 h/week). */
export const STANDARD_HOURS_PER_DAY = 8;
const CATEGORY = /(?:(?:^|[\s\-_.])(IS|IJ|OP)|\(\s*(IS|IJ|OP)\s*\)|\[\s*(IS|IJ|OP)\s*\])\s*$/i;
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const BATCH = 50;

type Row = ComponentFramework.WebApi.Entity;

/** One project team member (msdyn_projectteam). Generic: its bookable resource is generic or it has none. */
export interface TeamMember {
    id: string;
    name: string;
    category?: string;
    generic: boolean;
    resourceId?: string;
    calendarId?: string;
}

export interface TeamLoad {
    members: TeamMember[];
    hasAssignments: boolean;
    warnings: LoadWarning[];
}

/** One assignment of THIS project; memberId is the team member it is attributed to (undefined: not in the team). */
export interface ProjectAssignment {
    teamMemberId?: string;
    resourceId?: string;
    memberId?: string;
    taskId: string;
    taskName: string;
    chunks: AssignmentChunk[];
}

/** Where the capacity of a row comes from: the bookable resource calendar, the team member calendar or the standard week. */
export type CapacitySource = "resource" | "member" | "standard";

export interface ResourceLoad {
    member: TeamMember;
    inputs: WorkloadInputs;
    hasCalendar: boolean;
    calendarError: boolean;
    capacitySource: CapacitySource;
}

export interface MembersLoad {
    loads: ResourceLoad[];
    /** Undefined when this project's assignments could not be read. */
    assignments?: ProjectAssignment[];
}

interface NamedLoad {
    inputs: WorkloadInputs;
    hasCalendar: boolean;
    calendarError: boolean;
}

interface DayCapacity {
    capacity: Map<DayKey, number>;
    holidays: Map<DayKey, string>;
}

export type LoadProgress = (done: number, total: number) => void;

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

function text(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

function guidOrUndefined(value: unknown): string | undefined {
    const raw = text(value);
    if (!raw) return undefined;
    try {
        return normalizeGuid(raw);
    } catch {
        return undefined;
    }
}

function firstFilled(...values: (string | undefined)[]): string | undefined {
    return values.find((value): value is string => value !== undefined && value.trim().length > 0)?.trim();
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : toWarning(error).message;
}

/** Category suffix IS / IJ / OP at the end of the resource or team member name. */
export function categoryOf(...names: string[]): string | undefined {
    for (const name of names) {
        const match = CATEGORY.exec(name.trim());
        if (!match) continue;
        const value = [match[1], match[2], match[3]].find((group): group is string => typeof group === "string" && group.length > 0);
        if (value) return value.toUpperCase();
    }
    return undefined;
}

function windowKey(window: WindowRange): string {
    return `${window.fromDate.toISOString()}|${window.toDate.toISOString()}`;
}

/** Standard week of the window: 8 h Monday to Friday, 0 h on Saturday and Sunday (holidays are not considered). */
export function standardCapacity(window: WindowRange): Map<DayKey, number> {
    const capacity = new Map<DayKey, number>();
    for (const day of daysBetween(window.from, window.to)) capacity.set(day, isWeekend(day) ? 0 : STANDARD_HOURS_PER_DAY);
    return capacity;
}

/**
 * Attributes each assignment to a team member: by its project team member (_msdyn_projectteamid_value) or, when that is
 * empty or not in the team, by its bookable resource if exactly one team member has that resource.
 */
export function assignToMembers(assignments: readonly ProjectAssignment[], members: readonly TeamMember[]): ProjectAssignment[] {
    const ids = new Set(members.map((member) => member.id));
    const byResource = new Map<string, string | null>();
    for (const member of members) {
        if (member.resourceId) byResource.set(member.resourceId, byResource.has(member.resourceId) ? null : member.id);
    }
    return assignments.map((assignment): ProjectAssignment => {
        let memberId: string | undefined;
        if (assignment.teamMemberId && ids.has(assignment.teamMemberId)) memberId = assignment.teamMemberId;
        else if (assignment.resourceId) memberId = byResource.get(assignment.resourceId) ?? undefined;
        return { ...assignment, memberId };
    });
}

function emptyInputs(warnings: LoadWarning[], calendarFailed: boolean): WorkloadInputs {
    return {
        bookings: [], chunks: [], names: new Map<string, string>(), capacity: new Map<DayKey, number>(), holidays: new Map<DayKey, string>(),
        warnings, calendarFailed,
    };
}

export class AssignmentLoadService {
    private readonly calendars: ResourceCalendarService;
    private readonly calendarCache = new Map<string, Promise<ResourceCalendarData>>();
    private readonly memberCalendarCache = new Map<string, Promise<ResourceCalendarData>>();
    private readonly memberCapacityCache = new Map<string, Promise<DayCapacity | undefined>>();
    private readonly assignmentCache = new Map<string, Promise<ProjectAssignment[]>>();

    public constructor(private readonly webApi: ComponentFramework.WebApi, private readonly expansion: CalendarExpansionService) {
        this.calendars = new ResourceCalendarService(webApi);
    }

    /** Empties every cache (calendars, member capacities, workloads, project assignments and calendar expansions). */
    public clear(): void {
        this.calendarCache.clear();
        this.memberCalendarCache.clear();
        this.memberCapacityCache.clear();
        this.assignmentCache.clear();
        this.expansion.clear();
        clearWorkload();
    }

    /** Team members of the project (one row each): named members by name, then generic members by name. */
    public async loadTeam(projectId: string): Promise<TeamLoad> {
        const id = normalizeGuid(projectId);
        const warnings: LoadWarning[] = [];
        const teamRows = await this.readTeamRows(id);
        const seen = new Set<string>();
        const raw: { id: string; name?: string; resourceId?: string; resourceName?: string; calendarId?: string }[] = [];
        for (const row of teamRows) {
            const memberId = guidOrUndefined(row.msdyn_projectteamid);
            if (!memberId || seen.has(memberId)) continue;
            seen.add(memberId);
            raw.push({
                id: memberId, name: text(row.msdyn_name), resourceId: guidOrUndefined(row._msdyn_bookableresourceid_value),
                resourceName: text(row[`_msdyn_bookableresourceid_value${FORMATTED}`]), calendarId: guidOrUndefined(row.msdyn_calendarid),
            });
        }

        const types = new Map<string, number | undefined>();
        const resourceIds = [...new Set(raw.flatMap((member) => (member.resourceId ? [member.resourceId] : [])))];
        for (let index = 0; index < resourceIds.length; index += BATCH) {
            const filter = resourceIds.slice(index, index + BATCH).map((resourceId) => `bookableresourceid eq ${resourceId}`).join(" or ");
            try {
                const rows = await retrieveAll(this.webApi, "bookableresource", `?$select=bookableresourceid,resourcetype&$filter=${filter}`);
                for (const row of rows) {
                    const resourceId = guidOrUndefined(row.bookableresourceid);
                    const type: unknown = row.resourcetype;
                    if (resourceId) types.set(resourceId, typeof type === "number" ? type : undefined);
                }
            } catch (error: unknown) {
                warnings.push(toWarning(error));
            }
        }

        const members = raw.map((member): TeamMember => {
            const name = firstFilled(member.name, member.resourceName) ?? member.id;
            const generic = member.resourceId === undefined || types.get(member.resourceId) === GENERIC_RESOURCE_TYPE;
            return {
                id: member.id, name, category: categoryOf(name, member.resourceName ?? ""), generic, resourceId: member.resourceId,
                calendarId: generic ? member.calendarId : undefined,
            };
        }).sort((left, right) => Number(left.generic) - Number(right.generic) || left.name.localeCompare(right.name));

        let hasAssignments = true;
        try {
            const probe = await this.webApi.retrieveMultipleRecords("msdyn_resourceassignment",
                `?$select=msdyn_resourceassignmentid&$filter=_msdyn_projectid_value eq ${id} and statecode eq 0`, 1);
            hasAssignments = probe.entities.length > 0;
        } catch (error: unknown) {
            warnings.push(toWarning(error));
        }
        return { members, hasAssignments, warnings };
    }

    /** Assignments of THIS project that overlap the window, one item per assignment with its task and planned work. */
    public loadProjectAssignments(projectId: string, window: WindowRange): Promise<ProjectAssignment[]> {
        const id = normalizeGuid(projectId);
        const key = `${id}|${windowKey(window)}`;
        const cached = this.assignmentCache.get(key);
        if (cached) return cached;
        const pending = this.readProjectAssignments(id, window);
        this.assignmentCache.set(key, pending);
        pending.catch(() => { if (this.assignmentCache.get(key) === pending) this.assignmentCache.delete(key); });
        return pending;
    }

    /**
     * Loads every team member for the window. Heavy loading (bookings and assignments of all projects plus calendar) runs once
     * per distinct NAMED bookable resource; generic members only need this project's assignments and their own calendar.
     * At most MAX_PARALLEL_CALLS jobs run at the same time and a failing job does not stop the others.
     */
    public async loadMembers(projectId: string, members: readonly TeamMember[], window: WindowRange, onProgress: LoadProgress): Promise<MembersLoad> {
        const id = normalizeGuid(projectId);
        const readAssignments = async (): Promise<ProjectAssignment[] | undefined> => {
            try {
                return assignToMembers(await this.loadProjectAssignments(id, window), members);
            } catch {
                return undefined;
            }
        };
        const assignmentsTask = readAssignments();

        const named = new Map<string, NamedLoad>();
        const memberCapacities = new Map<string, DayCapacity | undefined>();
        const resourceIds = [...new Set(members.flatMap((member) => (!member.generic && member.resourceId ? [member.resourceId] : [])))];
        const calendarIds = [...new Set(members.flatMap((member) => (member.generic && member.calendarId ? [member.calendarId] : [])))];
        const jobs: (() => Promise<void>)[] = [
            ...resourceIds.map((resourceId) => async (): Promise<void> => {
                const name = members.find((member) => member.resourceId === resourceId)?.name ?? resourceId;
                named.set(resourceId, await this.loadNamed(resourceId, name, window));
            }),
            ...calendarIds.map((calendarId) => async (): Promise<void> => {
                const users = new Set(members.filter((member) => member.calendarId === calendarId).map((member) => member.id));
                const chunks = ((await assignmentsTask) ?? []).filter((item) => item.memberId !== undefined && users.has(item.memberId))
                    .flatMap((item) => item.chunks);
                memberCapacities.set(calendarId, await this.memberCapacity(calendarId, window, chunks));
            }),
        ];
        let done = 0;
        onProgress(done, jobs.length);
        await mapLimited(jobs, MAX_PARALLEL_CALLS, async (job) => {
            await job();
            done += 1;
            onProgress(done, jobs.length);
        });

        const assignments = await assignmentsTask;
        const own = new Map<string, AssignmentChunk[]>();
        for (const assignment of assignments ?? []) {
            if (assignment.memberId === undefined) continue;
            const list = own.get(assignment.memberId);
            if (list) list.push(...assignment.chunks);
            else own.set(assignment.memberId, [...assignment.chunks]);
        }

        const loads = members.map((member): ResourceLoad => {
            const chunks = own.get(member.id) ?? [];
            if (member.generic) {
                const calendar = member.calendarId ? memberCapacities.get(member.calendarId) : undefined;
                const inputs: WorkloadInputs = {
                    ...emptyInputs([], false), chunks,
                    capacity: calendar?.capacity ?? standardCapacity(window), holidays: calendar?.holidays ?? new Map<DayKey, string>(),
                };
                return { member, inputs, hasCalendar: true, calendarError: false, capacitySource: calendar ? "member" : "standard" };
            }
            const base = member.resourceId ? named.get(member.resourceId) : undefined;
            if (!base) return { member, inputs: emptyInputs([], true), hasCalendar: false, calendarError: true, capacitySource: "resource" };
            // The other projects come from the resource; the hours of THIS project are the member's own assignments.
            const inputs: WorkloadInputs = assignments
                ? { ...base.inputs, chunks: [...base.inputs.chunks.filter((chunk) => chunk.projectId !== id), ...chunks] }
                : base.inputs;
            return { member, inputs, hasCalendar: base.hasCalendar, calendarError: base.calendarError, capacitySource: "resource" };
        });
        return { loads, assignments };
    }

    /** msdyn_calendarid (own calendar of the team member) is read when the column exists; otherwise the team is read without it. */
    private async readTeamRows(projectId: string): Promise<Row[]> {
        const select = "?$select=msdyn_projectteamid,msdyn_name,_msdyn_bookableresourceid_value";
        const filter = `&$filter=_msdyn_project_value eq ${projectId}`;
        try {
            return await retrieveAll(this.webApi, "msdyn_projectteam", `${select},msdyn_calendarid${filter}`);
        } catch {
            return retrieveAll(this.webApi, "msdyn_projectteam", `${select}${filter}`);
        }
    }

    private async loadNamed(resourceId: string, name: string, window: WindowRange): Promise<NamedLoad> {
        let data: ResourceCalendarData;
        let calendarError = false;
        try {
            data = await this.calendarOf(resourceId);
        } catch {
            calendarError = true;
            data = { resource: { bookableresourceid: resourceId, name }, tree: [], warnings: [], nestedCalendarCount: 0 };
        }
        try {
            const inputs = await loadWorkload(this.webApi, resourceId, window, data, this.expansion);
            return { inputs, hasCalendar: data.calendar !== undefined, calendarError };
        } catch (error: unknown) {
            const inputs = emptyInputs([{ kind: toWarning(error).kind, message: messageOf(error) }], true);
            return { inputs, hasCalendar: data.calendar !== undefined, calendarError };
        }
    }

    /** The calendar tree of a resource does not depend on the window: it is read once per resource. */
    private calendarOf(resourceId: string): Promise<ResourceCalendarData> {
        const cached = this.calendarCache.get(resourceId);
        if (cached) return cached;
        const pending = this.calendars.load(resourceId);
        this.calendarCache.set(resourceId, pending);
        pending.catch(() => { if (this.calendarCache.get(resourceId) === pending) this.calendarCache.delete(resourceId); });
        return pending;
    }

    private memberCalendarOf(calendarId: string): Promise<ResourceCalendarData> {
        const cached = this.memberCalendarCache.get(calendarId);
        if (cached) return cached;
        const pending = this.calendars.loadCalendar(calendarId, { bookableresourceid: calendarId, name: "", _calendarid_value: calendarId });
        this.memberCalendarCache.set(calendarId, pending);
        pending.catch(() => { if (this.memberCalendarCache.get(calendarId) === pending) this.memberCalendarCache.delete(calendarId); });
        return pending;
    }

    /** Capacity from the team member's own calendar, or undefined (standard week) when it cannot be read or has no working hours. */
    private memberCapacity(calendarId: string, window: WindowRange, chunks: AssignmentChunk[]): Promise<DayCapacity | undefined> {
        const key = `${calendarId}|${windowKey(window)}`;
        const cached = this.memberCapacityCache.get(key);
        if (cached) return cached;
        const pending = this.readMemberCapacity(calendarId, window, chunks);
        this.memberCapacityCache.set(key, pending);
        return pending;
    }

    private async readMemberCapacity(calendarId: string, window: WindowRange, chunks: AssignmentChunk[]): Promise<DayCapacity | undefined> {
        try {
            const data = await this.memberCalendarOf(calendarId);
            if (!data.calendar) return undefined;
            const result = await loadCapacity(data, this.expansion, window, chunks);
            const total = daysBetween(window.from, window.to).reduce((sum, day) => sum + (result.capacity.get(day) ?? 0), 0);
            return total > EPSILON ? result : undefined;
        } catch {
            return undefined;
        }
    }

    private async readProjectAssignments(projectId: string, window: WindowRange): Promise<ProjectAssignment[]> {
        const fromIso = window.fromDate.toISOString();
        const toIso = window.toDate.toISOString();
        const rows = await retrieveAll(this.webApi, "msdyn_resourceassignment",
            "?$select=msdyn_plannedwork,_msdyn_taskid_value,_msdyn_bookableresourceid_value,_msdyn_projectteamid_value"
            + `&$filter=_msdyn_projectid_value eq ${projectId} and statecode eq 0 and msdyn_start lt ${toIso} and msdyn_finish gt ${fromIso}`);
        const taskNames = new Map<string, string>();
        const assignments: ProjectAssignment[] = [];
        for (const row of rows) {
            const teamMemberId = guidOrUndefined(row._msdyn_projectteamid_value);
            const resourceId = guidOrUndefined(row._msdyn_bookableresourceid_value);
            if (!teamMemberId && !resourceId) continue;
            const taskId = guidOrUndefined(row._msdyn_taskid_value) ?? "";
            const formatted = text(row[`_msdyn_taskid_value${FORMATTED}`]);
            if (taskId && formatted) taskNames.set(taskId, formatted);
            const chunks = parsePlannedWork(text(row.msdyn_plannedwork), projectId);
            if (chunks.length > 0) assignments.push({ teamMemberId, resourceId, taskId, taskName: "", chunks });
        }
        const missing = [...new Set(assignments.map((item) => item.taskId))].filter((taskId) => taskId && !taskNames.has(taskId));
        for (let index = 0; index < missing.length; index += BATCH) {
            const filter = missing.slice(index, index + BATCH).map((taskId) => `msdyn_projecttaskid eq ${taskId}`).join(" or ");
            try {
                for (const row of await retrieveAll(this.webApi, "msdyn_projecttask", `?$select=msdyn_projecttaskid,msdyn_subject&$filter=${filter}`)) {
                    const taskId = guidOrUndefined(row.msdyn_projecttaskid);
                    const subject = text(row.msdyn_subject);
                    if (taskId && subject) taskNames.set(taskId, subject);
                }
            } catch { /* Names are cosmetic: the task id is shown when they cannot be read. */ }
        }
        return assignments.map((item) => ({ ...item, taskName: taskNames.get(item.taskId) ?? item.taskId }));
    }
}
