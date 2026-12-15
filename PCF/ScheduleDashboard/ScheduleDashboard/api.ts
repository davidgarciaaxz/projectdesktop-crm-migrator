import { BaselineTask, ProjectTask } from "./schedule";
import { dayKey, guid, num, text } from "./util";

const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const PAGE_CAP = 40;

const TASK_SELECT = [
    "msdyn_projecttaskid", "msdyn_subject", "msdyn_scheduledstart", "msdyn_scheduledend", "msdyn_ismilestone", "msdyn_summary",
    "msdyn_outlinelevel", "msdyn_displaysequence", "axz_pmpercentcomplete", "axz_contractualdate", "axz_actualfinish",
].join(",");

const BASELINE_TASK_SELECT = "_axz_projecttaskid_value,axz_wbs,axz_start,axz_finish";

export interface BaselineInfo {
    id: string;
    name: string;
    date: string | null;
}

export interface ScheduleBundle {
    tasks: ProjectTask[];
    baseline: BaselineInfo | null;
    baselineTasks: BaselineTask[] | null;
}

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

async function allRecords(webAPI: ComponentFramework.WebApi, entity: string, query: string): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    let next = query;
    for (let page = 0; page < PAGE_CAP && next; page++) {
        const result = await webAPI.retrieveMultipleRecords(entity, next);
        rows.push(...result.entities.map(record));
        const link = result.nextLink ?? "";
        const mark = link.indexOf("?");
        next = mark >= 0 ? link.slice(mark) : "";
    }
    return rows;
}

async function currentBaseline(webAPI: ComponentFramework.WebApi, projectId: string): Promise<BaselineInfo | null> {
    try {
        const rows = await allRecords(
            webAPI,
            "axz_projectbaseline",
            `?$select=axz_name,axz_baselinenumber,axz_mppbaselinenumber,axz_status,axz_baselinedate&$filter=_axz_projectid_value eq ${projectId}`,
        );
        const approved = rows.filter((row) => {
            const status = num(row.axz_status);
            return status === BASELINE_COMPLETED || status === BASELINE_APPROVED;
        });
        approved.sort((a, b) => {
            const number = (num(b.axz_baselinenumber) ?? -1) - (num(a.axz_baselinenumber) ?? -1);
            if (number !== 0) return number;
            return (num(b.axz_mppbaselinenumber) ?? -1) - (num(a.axz_mppbaselinenumber) ?? -1);
        });
        const best = approved[0];
        if (!best) {
            console.warn(`ScheduleDashboard: no Completed or Approved baseline for project ${projectId}`);
            return null;
        }
        return { id: guid(best.axz_projectbaselineid), name: text(best.axz_name), date: dayKey(best.axz_baselinedate) };
    } catch (error) {
        console.warn(`ScheduleDashboard: baseline query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

async function tasksOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ProjectTask[]> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttask",
        `?$select=${TASK_SELECT}&$filter=_msdyn_project_value eq ${projectId}&$orderby=msdyn_displaysequence asc`,
    );
    return rows.map((row) => ({
        id: guid(row.msdyn_projecttaskid),
        name: text(row.msdyn_subject),
        start: dayKey(row.msdyn_scheduledstart),
        end: dayKey(row.msdyn_scheduledend),
        isMilestone: row.msdyn_ismilestone === true,
        isSummary: row.msdyn_summary === true,
        outlineLevel: num(row.msdyn_outlinelevel),
        displaySequence: num(row.msdyn_displaysequence),
        percent: num(row.axz_pmpercentcomplete),
        contractualDate: dayKey(row.axz_contractualdate),
        actualFinish: dayKey(row.axz_actualfinish),
    })).filter((task) => task.id !== "");
}

async function baselineTasksOf(webAPI: ComponentFramework.WebApi, baselineId: string): Promise<BaselineTask[]> {
    const rows = await allRecords(
        webAPI,
        "axz_projecttaskbaseline",
        `?$select=${BASELINE_TASK_SELECT}&$filter=_axz_projectbaselineid_value eq ${baselineId}`,
    );
    return rows.map((row) => ({
        taskId: guid(row._axz_projecttaskid_value),
        wbs: text(row.axz_wbs),
        start: dayKey(row.axz_start),
        finish: dayKey(row.axz_finish),
    })).filter((row) => row.taskId !== "");
}

export async function loadSchedule(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ScheduleBundle> {
    const [tasks, baseline] = await Promise.all([tasksOf(webAPI, projectId), currentBaseline(webAPI, projectId)]);
    const baselineTasks = baseline ? await baselineTasksOf(webAPI, baseline.id) : null;
    return { tasks, baseline, baselineTasks };
}
