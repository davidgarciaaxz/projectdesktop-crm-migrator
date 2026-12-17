import { BaselineInfo, BaselineTaskRecord, PlanTask, sortBaselines } from "./baseline";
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

/** Active baselines of the project, highest number first. */
export async function loadBaselines(webAPI: ComponentFramework.WebApi, projectId: string): Promise<BaselineInfo[]> {
    const rows = await allRecords(
        webAPI,
        "axz_projectbaseline",
        `?$select=${BASELINE_SELECT}&$filter=_axz_projectid_value eq ${checkedId(projectId)} and statecode eq 0&$orderby=axz_baselinenumber desc`,
    );
    return sortBaselines(rows.map((row) => ({
        id: guid(row.axz_projectbaselineid),
        name: text(row.axz_name),
        number: num(row.axz_baselinenumber),
        status: num(row.axz_status),
        source: num(row.axz_source),
        baselineDate: dayKey(row.axz_baselinedate),
        createdOn: dayKey(row.createdon),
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
    return rows.map((row) => ({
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
    })).filter((task) => task.id !== "");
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
