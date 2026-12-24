/**
 * Data access of the AssignmentLoad control: project team, this project's assignments (task detail) and, per resource,
 * the workload across all projects through the reused loadWorkload (bookings + assignments + calendar capacity).
 */
import { ResourceCalendarData } from "../models";
import { AssignmentChunk, WindowRange, parsePlannedWork } from "../workload/compute";
import { LoadWarning, WorkloadInputs, clearWorkload, loadWorkload, retrieveAll, toWarning } from "../workload/loadData";
import { CalendarExpansionService } from "./CalendarExpansionService";
import { ResourceCalendarService, normalizeGuid } from "./ResourceCalendarService";

/** Same limit as ProjectCalendarViewer: at most four resources are loaded at the same time. */
export const MAX_PARALLEL_CALLS = 4;
/** bookableresource.resourcetype of a generic resource (same rule as ProjectCalendarViewer's TeamCalendarService). */
export const GENERIC_RESOURCE_TYPE = 1;
const CATEGORY = /(?:(?:^|[\s\-_.])(IS|IJ|OP)|\(\s*(IS|IJ|OP)\s*\)|\[\s*(IS|IJ|OP)\s*\])\s*$/i;
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const BATCH = 50;

export interface TeamMember {
    id: string;
    name: string;
    category?: string;
    generic: boolean;
}

export interface TeamLoad {
    members: TeamMember[];
    hasAssignments: boolean;
    warnings: LoadWarning[];
}

export interface ProjectAssignment {
    resourceId: string;
    taskId: string;
    taskName: string;
    chunks: AssignmentChunk[];
}

export interface ResourceLoad {
    member: TeamMember;
    inputs: WorkloadInputs;
    hasCalendar: boolean;
    calendarError: boolean;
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

export class AssignmentLoadService {
    private readonly calendars: ResourceCalendarService;
    private readonly calendarCache = new Map<string, Promise<ResourceCalendarData>>();
    private readonly assignmentCache = new Map<string, Promise<ProjectAssignment[]>>();

    public constructor(private readonly webApi: ComponentFramework.WebApi, private readonly expansion: CalendarExpansionService) {
        this.calendars = new ResourceCalendarService(webApi);
    }

    /** Empties every cache (resource calendars, workloads, project assignments and calendar expansions). */
    public clear(): void {
        this.calendarCache.clear();
        this.assignmentCache.clear();
        this.expansion.clear();
        clearWorkload();
    }

    /** Distinct bookable resources of the project team: named resources by name, then generic resources. */
    public async loadTeam(projectId: string): Promise<TeamLoad> {
        const id = normalizeGuid(projectId);
        const warnings: LoadWarning[] = [];
        const teamRows = await retrieveAll(this.webApi, "msdyn_projectteam",
            "?$select=msdyn_name,_msdyn_bookableresourceid_value"
            + `&$filter=_msdyn_project_value eq ${id} and _msdyn_bookableresourceid_value ne null`);
        const found = new Map<string, { memberName?: string; formatted?: string }>();
        for (const row of teamRows) {
            const resourceId = guidOrUndefined(row._msdyn_bookableresourceid_value);
            if (!resourceId || found.has(resourceId)) continue;
            found.set(resourceId, { memberName: text(row.msdyn_name), formatted: text(row[`_msdyn_bookableresourceid_value${FORMATTED}`]) });
        }

        const details = new Map<string, { name?: string; type?: number }>();
        const ids = [...found.keys()];
        for (let index = 0; index < ids.length; index += BATCH) {
            const filter = ids.slice(index, index + BATCH).map((resourceId) => `bookableresourceid eq ${resourceId}`).join(" or ");
            try {
                const rows = await retrieveAll(this.webApi, "bookableresource", `?$select=bookableresourceid,name,resourcetype&$filter=${filter}`);
                for (const row of rows) {
                    const resourceId = guidOrUndefined(row.bookableresourceid);
                    const type: unknown = row.resourcetype;
                    if (resourceId) details.set(resourceId, { name: text(row.name), type: typeof type === "number" ? type : undefined });
                }
            } catch (error: unknown) {
                warnings.push(toWarning(error));
            }
        }

        const members = ids.map((resourceId): TeamMember => {
            const source = found.get(resourceId);
            const detail = details.get(resourceId);
            const name = firstFilled(detail?.name, source?.formatted, source?.memberName) ?? resourceId;
            const category = categoryOf(name, source?.memberName ?? "", source?.formatted ?? "");
            return { id: resourceId, name, category, generic: detail?.type === GENERIC_RESOURCE_TYPE };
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

    /** Loads every resource (at most MAX_PARALLEL_CALLS at a time) for the window; a failing resource does not stop the others. */
    public loadResources(members: readonly TeamMember[], window: WindowRange, onProgress: LoadProgress): Promise<ResourceLoad[]> {
        let done = 0;
        onProgress(done, members.length);
        return mapLimited(members, MAX_PARALLEL_CALLS, async (member) => {
            const result = await this.loadResource(member, window);
            done += 1;
            onProgress(done, members.length);
            return result;
        });
    }

    private async loadResource(member: TeamMember, window: WindowRange): Promise<ResourceLoad> {
        let data: ResourceCalendarData;
        let calendarError = false;
        try {
            data = await this.calendarOf(member.id);
        } catch {
            calendarError = true;
            data = { resource: { bookableresourceid: member.id, name: member.name }, tree: [], warnings: [], nestedCalendarCount: 0 };
        }
        try {
            const inputs = await loadWorkload(this.webApi, member.id, window, data, this.expansion);
            return { member, inputs, hasCalendar: data.calendar !== undefined, calendarError };
        } catch (error: unknown) {
            const inputs: WorkloadInputs = {
                bookings: [], chunks: [], names: new Map<string, string>(), capacity: new Map<number, number>(), holidays: new Map<number, string>(),
                warnings: [{ kind: toWarning(error).kind, message: messageOf(error) }], calendarFailed: true,
            };
            return { member, inputs, hasCalendar: data.calendar !== undefined, calendarError };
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

    private async readProjectAssignments(projectId: string, window: WindowRange): Promise<ProjectAssignment[]> {
        const fromIso = window.fromDate.toISOString();
        const toIso = window.toDate.toISOString();
        const rows = await retrieveAll(this.webApi, "msdyn_resourceassignment",
            "?$select=msdyn_plannedwork,_msdyn_taskid_value,_msdyn_bookableresourceid_value"
            + `&$filter=_msdyn_projectid_value eq ${projectId} and statecode eq 0 and msdyn_start lt ${toIso} and msdyn_finish gt ${fromIso}`);
        const taskNames = new Map<string, string>();
        const assignments: ProjectAssignment[] = [];
        for (const row of rows) {
            const resourceId = guidOrUndefined(row._msdyn_bookableresourceid_value);
            if (!resourceId) continue;
            const taskId = guidOrUndefined(row._msdyn_taskid_value) ?? "";
            const formatted = text(row[`_msdyn_taskid_value${FORMATTED}`]);
            if (taskId && formatted) taskNames.set(taskId, formatted);
            const chunks = parsePlannedWork(text(row.msdyn_plannedwork), projectId);
            if (chunks.length > 0) assignments.push({ resourceId, taskId, taskName: "", chunks });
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
