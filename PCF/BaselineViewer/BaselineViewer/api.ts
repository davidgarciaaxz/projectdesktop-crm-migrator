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
