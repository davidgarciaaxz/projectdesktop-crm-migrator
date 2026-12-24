/**
 * Current EVM baseline of the project, read with the same rules as the CalculateEvm plugin (AvancePM) and the other EVM controls:
 * - baseline: axz_projectbaseline of the project with axz_status Completed (2) or Approved (4), highest axz_baselinenumber,
 *   then highest axz_mppbaselinenumber;
 * - BAC: Σ axz_totalcost of its axz_projecttaskbaseline rows that are not summaries (axz_issummary).
 * The budget panel only needs the project BAC, so the monthly rows (axz_projecttaskbaselineperiod) are not read.
 */
import { BaselineInfo } from "../model/types";
import { Row, checkedId, guid, num, retrieveAll, text } from "./dataverse";

const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const TASK_SELECT = "axz_projecttaskbaselineid,axz_totalcost";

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
export async function loadBaseline(webApi: ComponentFramework.WebApi, projectId: string): Promise<BaselineInfo | undefined> {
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
    let bacTotal = 0;
    for (const row of taskRows) {
        if (row.axz_issummary === true) continue;
        bacTotal += num(row.axz_totalcost) ?? 0;
    }
    return { id: baselineId, name: text(best.axz_name), bacTotal };
}
