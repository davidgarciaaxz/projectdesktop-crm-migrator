import { BaselineInfo, BaselineTaskRecord, PlanTask, sortBaselines } from "./baseline";
import { CpLink, weekdayList } from "./criticalPath";
import { dayKey, guid, isGuid, num, text } from "./util";

const NEXT_LINK = "@odata.nextLink";
const MAX_PAGES = 500;

const BASELINE_SELECT = [
    "axz_projectbaselineid", "axz_name", "axz_baselinenumber", "axz_status", "axz_source", "axz_baselinedate", "createdon",
].join(",");

const BASELINE_TASK_SELECT = [
    "axz_projecttaskbaselineid", "axz_wbs", "axz_name", "axz_start", "axz_finish", "axz_duration", "axz_effort", "axz_totalcost",
    "axz_laborcost", "axz_materialcost", "axz_expensecost", "axz_fixedcost", "axz_issummary", "axz_ismilestone", "_axz_projecttaskid_value",
].join(",");

const PLAN_TASK_SELECT = [
    "msdyn_projecttaskid", "msdyn_subject", "_msdyn_parenttask_value", "msdyn_displaysequence", "msdyn_ismilestone",
    "msdyn_scheduledstart", "msdyn_scheduledend", "msdyn_effort", "msdyn_summary", "msdyn_duration",
].join(",");

/** The select of the critical path adds the percent of the project manager. It is apart so the comparison never depends on it. */
const CRITICAL_TASK_SELECT = [PLAN_TASK_SELECT, "axz_pmpercentcomplete"].join(",");

const DEPENDENCY_SELECT = "_msdyn_predecessortask_value,_msdyn_successortask_value,msdyn_projecttaskdependencylinktype";

/** The id goes into an OData filter: only a GUID is accepted. */
function checkedId(value: string): string {
    const id = guid(value);
    if (!isGuid(id)) throw new Error("Invalid record id.");
    return id;
}

/** All the rows of a query, following @odata.nextLink until the last page. */
async function allRecords(
    webAPI: ComponentFramework.WebApi, entity: string, options: string,
): Promise<ComponentFramework.WebApi.Entity[]> {
    const rows: ComponentFramework.WebApi.Entity[] = [];
    let query: string | null = options;
    for (let page = 0; query !== null; page++) {
        if (page >= MAX_PAGES) throw new Error(`The query of ${entity} has too many pages.`);
        const response: ComponentFramework.WebApi.RetrieveMultipleResponse = await webAPI.retrieveMultipleRecords(entity, query);
        rows.push(...response.entities);
        const link = (response as unknown as Record<string, unknown>)[NEXT_LINK] ?? response.nextLink;
        const next = typeof link === "string" ? link : "";
        const start = next.indexOf("?");
        query = next !== "" && start >= 0 ? next.substring(start) : null;
    }
    return rows;
}

/** Columns of the partial baselines (PMO OESIA 22/12/2026). Read only if they exist: otherwise the previous select is used. */
const BASELINE_PARTIAL_SELECT = [BASELINE_SELECT, "axz_baselinetype", "axz_changereference", "axz_description", "_axz_parentbaselineid_value"].join(",");

/** Active baselines of the project, highest number first. */
export async function loadBaselines(webAPI: ComponentFramework.WebApi, projectId: string): Promise<BaselineInfo[]> {
    const filter = `&$filter=_axz_projectid_value eq ${checkedId(projectId)} and statecode eq 0&$orderby=axz_baselinenumber desc`;
    let rows: ComponentFramework.WebApi.Entity[];
    try {
        rows = await allRecords(webAPI, "axz_projectbaseline", `?$select=${BASELINE_PARTIAL_SELECT}${filter}`);
    } catch {
        rows = await allRecords(webAPI, "axz_projectbaseline", `?$select=${BASELINE_SELECT}${filter}`);
    }
    return sortBaselines(rows.map((row) => ({
        id: guid(row.axz_projectbaselineid),
        name: text(row.axz_name),
        number: num(row.axz_baselinenumber),
        status: num(row.axz_status),
        source: num(row.axz_source),
        baselineDate: dayKey(row.axz_baselinedate),
        createdOn: dayKey(row.createdon),
        // Options are publisher prefix x 10000 + position: 1 = Partial.
        partial: (num(row.axz_baselinetype) ?? 0) % 10000 === 1,
        changeReference: text(row.axz_changereference),
        description: text(row.axz_description),
        parentId: guid(row._axz_parentbaselineid_value),
    })).filter((item) => item.id !== ""));
}

/** Task rows of one baseline. Dates arrive in UTC and become local day keys. */
export async function loadBaselineTasks(webAPI: ComponentFramework.WebApi, baselineId: string): Promise<BaselineTaskRecord[]> {
    const rows = await allRecords(
        webAPI,
        "axz_projecttaskbaseline",
        `?$select=${BASELINE_TASK_SELECT}&$filter=_axz_projectbaselineid_value eq ${checkedId(baselineId)}`,
    );
    return rows.map((row, index) => ({
        id: guid(row.axz_projecttaskbaselineid) || `row${index}`,
        wbs: text(row.axz_wbs),
        name: text(row.axz_name),
        start: dayKey(row.axz_start),
        finish: dayKey(row.axz_finish),
        duration: num(row.axz_duration),
        effort: num(row.axz_effort),
        totalCost: num(row.axz_totalcost),
        laborCost: num(row.axz_laborcost),
        materialCost: num(row.axz_materialcost),
        expenseCost: num(row.axz_expensecost),
        fixedCost: num(row.axz_fixedcost),
        isSummary: row.axz_issummary === true,
        isMilestone: row.axz_ismilestone === true,
        taskId: guid(row._axz_projecttaskid_value),
    }));
}

/** Current tasks of the project: hierarchy (id, name, parent, order) and, for the comparison, their dates, effort and summary flag. */
export async function loadPlanTasks(webAPI: ComponentFramework.WebApi, projectId: string): Promise<PlanTask[]> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttask",
        `?$select=${PLAN_TASK_SELECT}&$filter=_msdyn_project_value eq ${checkedId(projectId)}&$orderby=msdyn_displaysequence asc`,
    );
    return rows.map(planTaskOf).filter((task) => task.id !== "");
}

function planTaskOf(row: ComponentFramework.WebApi.Entity): PlanTask {
    return {
        id: guid(row.msdyn_projecttaskid),
        name: text(row.msdyn_subject),
        parentId: guid(row._msdyn_parenttask_value) || null,
        displaySequence: num(row.msdyn_displaysequence),
        isMilestone: row.msdyn_ismilestone === true,
        start: dayKey(row.msdyn_scheduledstart),
        finish: dayKey(row.msdyn_scheduledend),
        effort: num(row.msdyn_effort),
        duration: num(row.msdyn_duration),
        isSummary: row.msdyn_summary === true,
    };
}

/** A task of the current plan with the data of the critical path. */
export interface CriticalPlanTask extends PlanTask {
    pmPercent: number | null;
}

/** Current tasks of the project for the critical path: the ones of the comparison plus the milestone flag of the extension and the percent. */
export async function loadCriticalTasks(webAPI: ComponentFramework.WebApi, projectId: string): Promise<CriticalPlanTask[]> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttask",
        `?$select=${CRITICAL_TASK_SELECT}&$filter=_msdyn_project_value eq ${checkedId(projectId)}&$orderby=msdyn_displaysequence asc`,
    );
    return rows.map((row) => {
        return { ...planTaskOf(row), pmPercent: num(row.axz_pmpercentcomplete) };
    }).filter((task) => task.id !== "");
}

/**
 * PM percent complete (0-100) of every current task, by task id, for the earned value of the comparison. It is a query of its own,
 * like the one of the critical path, so the comparison still loads when the extension column cannot be read.
 */
export async function loadPmPercents(webAPI: ComponentFramework.WebApi, projectId: string): Promise<Map<string, number | null>> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttask",
        `?$select=msdyn_projecttaskid,axz_pmpercentcomplete&$filter=_msdyn_project_value eq ${checkedId(projectId)}`,
    );
    const percents = new Map<string, number | null>();
    for (const row of rows) {
        const id = guid(row.msdyn_projecttaskid);
        if (id !== "") percents.set(id, num(row.axz_pmpercentcomplete));
    }
    return percents;
}

/** Active dependencies of the project. A link whose type is missing gets -1 and is ignored by the calculation. */
export async function loadDependencies(webAPI: ComponentFramework.WebApi, projectId: string): Promise<CpLink[]> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttaskdependency",
        `?$select=${DEPENDENCY_SELECT}&$filter=_msdyn_project_value eq ${checkedId(projectId)} and statecode eq 0`,
    );
    return rows.map((row) => ({
        pred: guid(row._msdyn_predecessortask_value),
        succ: guid(row._msdyn_successortask_value),
        type: num(row.msdyn_projecttaskdependencylinktype) ?? -1,
    }));
}

/** Name of the project for the Excel file name. An empty text when it cannot be read: the export still works. */
export async function loadProjectName(webAPI: ComponentFramework.WebApi, projectId: string): Promise<string> {
    try {
        const row = await webAPI.retrieveRecord("msdyn_project", checkedId(projectId), "?$select=msdyn_subject");
        return text(row.msdyn_subject);
    } catch (reason: unknown) {
        console.warn(`BaselineViewer: project name query failed: ${reason instanceof Error ? reason.message : String(reason)}`);
        return "";
    }
}

/** Calendar of the project (msdyn_project.msdyn_calendarid, a GUID kept as text). An empty text when the project has none. */
export async function loadProjectCalendarId(webAPI: ComponentFramework.WebApi, projectId: string): Promise<string> {
    const row = await webAPI.retrieveRecord("msdyn_project", checkedId(projectId), "?$select=msdyn_calendarid");
    const id = guid(row.msdyn_calendarid);
    return isGuid(id) ? id : "";
}

interface XrmLike {
    Utility?: { getGlobalContext?: () => { getClientUrl?: () => string } };
}

/** Organization url, from Xrm.Utility.getGlobalContext() of the form (or of its parent window). */
function clientUrl(): string {
    const hosts: unknown[] = [window];
    try { hosts.push(window.parent); } catch { /* a cross-origin parent is left out */ }
    for (const host of hosts) {
        try {
            const url = (host as { Xrm?: XrmLike }).Xrm?.Utility?.getGlobalContext?.().getClientUrl?.();
            if (typeof url === "string" && url !== "") return url.replace(/\/+$/, "");
        } catch { /* try the next host */ }
    }
    return window.location.origin;
}

interface TimeInfoRow {
    Start?: string | null;
    End?: string | null;
    TimeCode?: number | string | null;
    SubCode?: number | string | null;
}

const CALENDAR_CHUNK_MONTHS = 12;
const TIME_AVAILABLE = 0;
const SUBCODE_UNSPECIFIED = -1;
const SUBCODE_SCHEDULABLE = 0;

/**
 * True for a block that is available working time (the rule of CalculateEvmPlugin): TimeCode Available and SubCode Unspecified or
 * Schedulable. The Web API sends the enum names ("Available", "Schedulable"); the numbers (0, -1 and 0) are accepted too.
 * A missing SubCode counts as unspecified.
 */
export function isAvailableBlock(timeCode: number | string | null | undefined, subCode: number | string | null | undefined): boolean {
    const codeOk = timeCode === TIME_AVAILABLE || (typeof timeCode === "string" && timeCode.trim().toLowerCase() === "available");
    if (!codeOk) return false;
    if (subCode === null || subCode === undefined) return true;
    if (typeof subCode === "number") return subCode === SUBCODE_UNSPECIFIED || subCode === SUBCODE_SCHEDULABLE;
    const name = subCode.trim().toLowerCase();
    return name === "unspecified" || name === "schedulable";
}
const workingDaysCache = new Map<string, Promise<Set<string>>>();

/** Day key `months` months after `key`. */
export function addMonths(key: string, months: number): string {
    const [year, month, day] = key.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1 + months, day));
    return date.toISOString().slice(0, 10);
}

function localMidnight(key: string, offsetDays: number): Date {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day + offsetDays);
}

/** Working days of one ExpandCalendar call: the days that have an available block (the rule of CalculateEvmPlugin). */
async function expandCalendar(calendarId: string, from: string, to: string): Promise<Set<string>> {
    // A day before and a day after, so a block that crosses midnight in the user's time zone is not cut.
    const start = localMidnight(from, -1).toISOString();
    const end = localMidnight(to, 2).toISOString();
    const url = `${clientUrl()}/api/data/v9.2/calendars(${calendarId})/Microsoft.Dynamics.CRM.ExpandCalendar(Start=@s,End=@e)`
        + `?@s=${encodeURIComponent(start)}&@e=${encodeURIComponent(end)}`;
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", "OData-Version": "4.0" }, credentials: "same-origin" });
    if (!response.ok) throw new Error(`ExpandCalendar failed (${response.status}).`);
    const body = (await response.json()) as { result?: TimeInfoRow[]; value?: TimeInfoRow[] };
    const blocks = body.result ?? body.value;
    if (!Array.isArray(blocks)) throw new Error("ExpandCalendar returned no blocks.");
    const days = new Set<string>();
    for (const block of blocks) {
        if (!isAvailableBlock(block.TimeCode, block.SubCode)) continue;
        const first = new Date(block.Start ?? "");
        const last = new Date(block.End ?? "");
        if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()) || last <= first) continue;
        for (let day = new Date(first.getFullYear(), first.getMonth(), first.getDate()); day < last; day.setDate(day.getDate() + 1)) {
            days.add(dayKey(day.toISOString()) ?? "");
        }
    }
    days.delete("");
    return days;
}

/**
 * Working days (day keys YYYY-MM-DD) of a calendar between two day keys, both included. ExpandCalendar is asked in chunks of at most
 * 12 months and the results are joined. The answer is cached per calendar and range while the control is open. It fails when the call
 * fails or the calendar has no working day in the range: the caller then uses Monday to Friday.
 */
export function loadWorkingDays(calendarId: string, from: string, to: string): Promise<Set<string>> {
    const cacheKey = `${calendarId}|${from}|${to}`;
    const cached = workingDaysCache.get(cacheKey);
    if (cached) return cached;
    const run = async (): Promise<Set<string>> => {
        const id = guid(calendarId);
        if (!isGuid(id)) throw new Error("Invalid calendar id.");
        const days = new Set<string>();
        for (let chunk = from; chunk <= to; chunk = addMonths(chunk, CALENDAR_CHUNK_MONTHS)) {
            const next = addMonths(chunk, CALENDAR_CHUNK_MONTHS);
            const last = next <= to ? next : to;
            for (const day of await expandCalendar(id, chunk, last)) days.add(day);
        }
        if (days.size === 0) throw new Error("The calendar has no working days in the range.");
        return days;
    };
    const promise = run();
    workingDaysCache.set(cacheKey, promise);
    promise.catch(() => workingDaysCache.delete(cacheKey));
    return promise;
}

/** Everything the critical path needs: tasks, links and the sorted working days (project calendar, or Monday to Friday when it fails). */
export interface CriticalInput {
    tasks: CriticalPlanTask[];
    links: CpLink[];
    days: string[];
    calendarFallback: boolean;
}

const CALENDAR_MARGIN = 1;

export async function loadCriticalInput(webAPI: ComponentFramework.WebApi, projectId: string, calendarId: string): Promise<CriticalInput> {
    const [tasks, links] = await Promise.all([loadCriticalTasks(webAPI, projectId), loadDependencies(webAPI, projectId)]);
    const dates = tasks.flatMap((task) => [task.start, task.finish]).filter((date): date is string => date !== null).sort();
    if (dates.length === 0) return { tasks, links, days: [], calendarFallback: false };
    const from = addMonths(dates[0], -CALENDAR_MARGIN);
    const to = addMonths(dates[dates.length - 1], CALENDAR_MARGIN);
    if (calendarId !== "") {
        try {
            const days = Array.from(await loadWorkingDays(calendarId, from, to)).sort();
            return { tasks, links, days, calendarFallback: false };
        } catch (reason: unknown) {
            console.warn(`BaselineViewer: project calendar could not be expanded: ${reason instanceof Error ? reason.message : String(reason)}`);
        }
    }
    return { tasks, links, days: weekdayList(from, to), calendarFallback: true };
}

/**
 * First value of the options of axz_projectbaseline.axz_baselinetype. The options are created as publisher prefix x 10000 + position
 * (0 Complete, 1 Partial; axz_freezescope 0 Dates and cost, 1 Dates only, 2 Cost only), so the prefix is read from the metadata.
 */
export async function loadBaselineOptionBase(): Promise<number> {
    const url = `${clientUrl()}/api/data/v9.2/EntityDefinitions(LogicalName='axz_projectbaseline')/Attributes(LogicalName='axz_baselinetype')`
        + "/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)";
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json", "OData-Version": "4.0" }, credentials: "same-origin" });
    if (!response.ok) throw new Error(`The baseline type column could not be read (${response.status}).`);
    const body = (await response.json()) as { OptionSet?: { Options?: { Value?: number }[] } };
    const values = (body.OptionSet?.Options ?? []).map((option) => option.Value).filter((value): value is number => typeof value === "number");
    if (values.length === 0) throw new Error("The baseline type column has no options.");
    return Math.min(...values);
}

export interface NewBaseline {
    projectId: string;
    name: string;
    description: string;
    changeReference: string;
    /** Null = complete baseline (the capture of MultipleBaseLine). */
    partial: { optionBase: number; scope: number; scopeJson: string } | null;
}

/** Creates the header; the plugins generate the rows asynchronously. Returns the id of the new baseline. */
export async function createBaseline(webAPI: ComponentFramework.WebApi, input: NewBaseline): Promise<string> {
    const data: Record<string, unknown> = {
        axz_name: input.name,
        "axz_projectid@odata.bind": `/msdyn_projects(${checkedId(input.projectId)})`,
    };
    if (input.description !== "") data.axz_description = input.description;
    if (input.changeReference !== "") data.axz_changereference = input.changeReference;
    if (input.partial) {
        data.axz_baselinetype = input.partial.optionBase + 1;
        data.axz_freezescope = input.partial.optionBase + input.partial.scope;
        data.axz_scopejson = input.partial.scopeJson;
    }
    const created = await webAPI.createRecord("axz_projectbaseline", data);
    return guid(created.id);
}

/** Status of a baseline being generated: 1 Creating, 2 Completed, 3 Failed; and the error message. */
export async function baselineStatus(webAPI: ComponentFramework.WebApi, id: string): Promise<{ status: number | null; message: string }> {
    const row = await webAPI.retrieveRecord("axz_projectbaseline", checkedId(id), "?$select=axz_status,axz_errormessage");
    return { status: num(row.axz_status), message: text(row.axz_errormessage) };
}
