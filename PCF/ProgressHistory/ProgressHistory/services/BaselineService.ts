/**
 * Current EVM baseline of the project, read with the same rules as the CalculateEvm plugin (AvancePM):
 * - baseline: axz_projectbaseline of the project with axz_status Completed (2) or Approved (4), highest axz_baselinenumber,
 *   then highest axz_mppbaselinenumber;
 * - BAC of a task: Σ axz_totalcost of its axz_projecttaskbaseline rows that are not summaries (axz_issummary);
 * - PV of a task up to a date: Σ axz_totalcost of the axz_projecttaskbaselineperiod months of those rows up to that date.
 *   At the last day of a month the plugin's prorated cutoff month counts in full, so whole months are added.
 */
import { calendarDayKey, monthIndexOf } from "../model/period";
import { BaselineData, BaselineMonth } from "../model/types";
import { Row, checkedId, guid, num, retrieveAll, text } from "./dataverse";

const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const TASK_SELECT = "axz_projecttaskbaselineid,_axz_projecttaskid_value,axz_totalcost";

async function baselineTasks(webApi: ComponentFramework.WebApi, baselineId: string): Promise<Row[]> {
    const filter = `&$filter=_axz_projectbaselineid_value eq ${baselineId}`;
    try {
        return await retrieveAll(webApi, "axz_projecttaskbaseline", `?$select=${TASK_SELECT},axz_issummary${filter}`);
    } catch {
        // Older baselines without axz_issummary: every row counts (as the plugin, which reads all columns).
        return await retrieveAll(webApi, "axz_projecttaskbaseline", `?$select=${TASK_SELECT}${filter}`);
    }
}

/** Undefined when the project has no Completed or Approved baseline. */
export async function loadBaseline(webApi: ComponentFramework.WebApi, projectId: string): Promise<BaselineData | undefined> {
    const headers = await retrieveAll(
        webApi,
        "axz_projectbaseline",
        `?$select=axz_projectbaselineid,axz_name,axz_baselinenumber,axz_mppbaselinenumber,axz_status&$filter=_axz_projectid_value eq ${checkedId(projectId)}`,
    );
    const best = headers
        .filter((row) => {
            const status = num(row.axz_status);
            return status === BASELINE_COMPLETED || status === BASELINE_APPROVED;
        })
        .sort((a, b) => (num(b.axz_baselinenumber) ?? -1) - (num(a.axz_baselinenumber) ?? -1)
            || (num(b.axz_mppbaselinenumber) ?? -1) - (num(a.axz_mppbaselinenumber) ?? -1))[0] as Row | undefined;
    if (!best) return undefined;
    const baselineId = checkedId(guid(best.axz_projectbaselineid));

    const taskRows = await baselineTasks(webApi, baselineId);
    const taskOfBaselineRow = new Map<string, string>();
    const bacByTask = new Map<string, number>();
    let bacTotal = 0;
    for (const row of taskRows) {
        if (row.axz_issummary === true) continue;
        const rowId = guid(row.axz_projecttaskbaselineid);
        const taskId = guid(row._axz_projecttaskid_value);
        const cost = num(row.axz_totalcost) ?? 0;
        taskOfBaselineRow.set(rowId, taskId);
        bacTotal += cost;
        if (taskId !== "") bacByTask.set(taskId, (bacByTask.get(taskId) ?? 0) + cost);
    }

    const periodRows = await retrieveAll(
        webApi,
        "axz_projecttaskbaselineperiod",
        `?$select=_axz_projecttaskbaselineid_value,axz_periodstart,axz_totalcost&$filter=_axz_projectbaselineid_value eq ${baselineId}`,
    );
    const months: BaselineMonth[] = [];
    for (const row of periodRows) {
        const taskId = taskOfBaselineRow.get(guid(row._axz_projecttaskbaselineid_value));
        const day = calendarDayKey(row.axz_periodstart);
        // Months of summary rows (or of unknown rows) are left out, as in the plugin.
        if (taskId === undefined || day === undefined) continue;
        months.push({ taskId, month: monthIndexOf(day), cost: num(row.axz_totalcost) ?? 0 });
    }
    return { id: baselineId, name: text(best.axz_name), bacByTask, bacTotal, months };
}
