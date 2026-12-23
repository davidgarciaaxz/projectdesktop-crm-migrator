import { BaselineTask, EarnedValueSnapshot, ProjectTask, TaskDependency, TrendSnapshot } from "./schedule";
import { dayKey, guid, num, text } from "./util";

const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const PAGE_CAP = 40;

const TASK_SELECT = [
    "msdyn_projecttaskid", "msdyn_subject", "msdyn_scheduledstart", "msdyn_scheduledend", "msdyn_ismilestone", "msdyn_summary",
    "msdyn_outlinelevel", "msdyn_displaysequence", "_msdyn_parenttask_value", "axz_pmpercentcomplete", "axz_contractualdate", "axz_actualfinish",
].join(",");

const BASELINE_TASK_SELECT = "_axz_projecttaskid_value,axz_wbs,axz_start,axz_finish";

const DEPENDENCY_SELECT = "_msdyn_predecessortask_value,_msdyn_successortask_value,msdyn_projecttaskdependencylinktype";

const ASSIGNMENT_SELECT = "_msdyn_taskid_value,_msdyn_bookableresourceid_value,_msdyn_projectteamid_value";
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const TEAM_MEMBER_NAME_KEY = `_msdyn_projectteamid_value${FORMATTED}`;
const RESOURCE_NAME_KEY = `_msdyn_bookableresourceid_value${FORMATTED}`;

export interface BaselineInfo {
    id: string;
    name: string;
    date: string | null;
}

export interface ScheduleBundle {
    tasks: ProjectTask[];
    baseline: BaselineInfo | null;
    baselineTasks: BaselineTask[] | null;
    /** Resource names per task id. Empty when the assignments could not be loaded. */
    assignees: Map<string, string[]>;
    /** Cutoff date (day key) of the last EVM snapshot of the project. Null when it has none or could not be read. */
    lastCutoffDate: string | null;
    /** Active task dependencies of the project. Null when they could not be loaded. */
    dependencies: TaskDependency[] | null;
}

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

export async function allRecords(webAPI: ComponentFramework.WebApi, entity: string, query: string): Promise<Record<string, unknown>[]> {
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
        parentId: guid(row._msdyn_parenttask_value) || null,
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

/** Project team member names per task (bookable resource name when the member is missing). A failed query is logged and leaves the map empty so the rest of the panel keeps working. */
async function assigneesOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<Map<string, string[]>> {
    const byTask = new Map<string, string[]>();
    try {
        const rows = await allRecords(
            webAPI,
            "msdyn_resourceassignment",
            `?$select=${ASSIGNMENT_SELECT}&$filter=_msdyn_projectid_value eq ${projectId}`,
        );
        for (const row of rows) {
            const taskId = guid(row._msdyn_taskid_value);
            const name = text(row[TEAM_MEMBER_NAME_KEY]) || text(row[RESOURCE_NAME_KEY]);
            if (taskId === "" || name === "") continue;
            const names = byTask.get(taskId);
            if (names) names.push(name);
            else byTask.set(taskId, [name]);
        }
    } catch (error) {
        console.warn(`ScheduleDashboard: assignments query failed: ${error instanceof Error ? error.message : String(error)}`);
        byTask.clear();
    }
    return byTask;
}

/** Cutoff date of the project's last EVM snapshot. A failed query is logged and treated as "no snapshot yet". */
async function lastCutoffOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<string | null> {
    try {
        const row = record(await webAPI.retrieveRecord("msdyn_project", projectId, "?$select=axz_lastcutoffdate"));
        return dayKey(row.axz_lastcutoffdate);
    } catch (error) {
        console.warn(`ScheduleDashboard: cutoff date query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

/** Active dependencies of the project. A failed query is logged once and returns null so the rest of the panel keeps working. */
async function dependenciesOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<TaskDependency[] | null> {
    try {
        const rows = await allRecords(
            webAPI,
            "msdyn_projecttaskdependency",
            `?$select=${DEPENDENCY_SELECT}&$filter=_msdyn_project_value eq ${projectId} and statecode eq 0`,
        );
        return rows.map((row) => ({
            predecessorId: guid(row._msdyn_predecessortask_value),
            successorId: guid(row._msdyn_successortask_value),
            linkType: num(row.msdyn_projecttaskdependencylinktype),
        })).filter((dependency) => dependency.predecessorId !== "" && dependency.successorId !== "");
    } catch (error) {
        console.warn(`ScheduleDashboard: dependencies query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

export interface OverdueCounts {
    tasks: number;
    milestones: number;
}

function overdueFetchXml(milestone: boolean, today: string): string {
    return [
        "<fetch aggregate=\"true\"><entity name=\"msdyn_projecttask\">",
        "<attribute name=\"msdyn_projecttaskid\" alias=\"total\" aggregate=\"count\" />",
        "<attribute name=\"msdyn_project\" alias=\"project\" groupby=\"true\" />",
        "<filter type=\"and\">",
        "<condition attribute=\"msdyn_summary\" operator=\"eq\" value=\"0\" />",
        `<condition attribute="msdyn_ismilestone" operator="eq" value="${milestone ? 1 : 0}" />`,
        `<condition attribute="msdyn_scheduledend" operator="lt" value="${today}" />`,
        "<filter type=\"or\">",
        "<condition attribute=\"axz_pmpercentcomplete\" operator=\"lt\" value=\"100\" />",
        "<condition attribute=\"axz_pmpercentcomplete\" operator=\"null\" />",
        "</filter></filter></entity></fetch>",
    ].join("");
}

async function countsByProject(webAPI: ComponentFramework.WebApi, milestone: boolean, today: string): Promise<Map<string, number>> {
    const result = await webAPI.retrieveMultipleRecords("msdyn_projecttask", `?fetchXml=${encodeURIComponent(overdueFetchXml(milestone, today))}`);
    const byProject = new Map<string, number>();
    for (const entity of result.entities) {
        const row = record(entity);
        const projectId = guid(row.project);
        if (projectId !== "") byProject.set(projectId, num(row.total) ?? 0);
    }
    return byProject;
}

/**
 * Overdue tasks and milestones per project id, as of `today` (YYYY-MM-DD). Security roles already limit the rows.
 * Null when either query fails, so the list shows no counters and keeps working.
 */
export async function loadOverdueCounts(webAPI: ComponentFramework.WebApi, today: string): Promise<Map<string, OverdueCounts> | null> {
    try {
        const [tasks, milestones] = await Promise.all([countsByProject(webAPI, false, today), countsByProject(webAPI, true, today)]);
        const merged = new Map<string, OverdueCounts>();
        for (const id of new Set([...tasks.keys(), ...milestones.keys()])) {
            merged.set(id, { tasks: tasks.get(id) ?? 0, milestones: milestones.get(id) ?? 0 });
        }
        return merged;
    } catch (error) {
        console.warn(`ScheduleDashboard: overdue counts query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

export interface EvmSnapshot {
    projectId: string;
    /** Day key (YYYY-MM-DD) of the snapshot month. */
    periodStart: string;
    cpi: number | null;
    spi: number | null;
    /** Day key of the cutoff date: breaks ties between snapshots of the same month. */
    cutoff?: string | null;
    /** Earned value figures of the snapshot. Undefined when only CPI/SPI could be read. */
    figures?: EarnedValueSnapshot;
}

export interface EvmDelta {
    cpi: number | null;
    spi: number | null;
    /** Day key of the previous snapshot, for the tooltip. Null when the project has fewer than two snapshots. */
    previousMonth: string | null;
    /** Earned value figures of the latest snapshot (the one of cpi/spi). Null when they could not be read. */
    latest: EarnedValueSnapshot | null;
}

function difference(latest: number | null, previous: number | null): number | null {
    return latest === null || previous === null ? null : latest - previous;
}

/** Pure: CPI/SPI change between the two most recent snapshots of each project. Projects with a single snapshot get null deltas. */
export function computeEvmDeltas(snapshots: EvmSnapshot[]): Map<string, EvmDelta> {
    const byProject = new Map<string, EvmSnapshot[]>();
    for (const snapshot of snapshots) {
        const list = byProject.get(snapshot.projectId);
        if (list) list.push(snapshot);
        else byProject.set(snapshot.projectId, [snapshot]);
    }
    const deltas = new Map<string, EvmDelta>();
    for (const [projectId, list] of byProject) {
        list.sort((a, b) => b.periodStart.localeCompare(a.periodStart) || (b.cutoff ?? "").localeCompare(a.cutoff ?? ""));
        const [latest, previous] = list;
        const figures = latest.figures ?? null;
        deltas.set(projectId, previous
            ? { cpi: difference(latest.cpi, previous.cpi), spi: difference(latest.spi, previous.spi), previousMonth: previous.periodStart, latest: figures }
            : { cpi: null, spi: null, previousMonth: null, latest: figures });
    }
    return deltas;
}

const DELTA_SELECT = "_axz_projectid_value,axz_periodstart,axz_cpi,axz_spi";
const EARNED_VALUE_SELECT = [DELTA_SELECT, "axz_cutoffdate", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_eac", "axz_vac"].join(",");
/** PMO OESIA 22/12/2026 columns (EvmSchemaSetup): main EAC of the plan and Earned Schedule in months. */
const EARNED_SCHEDULE_SELECT = [
    EARNED_VALUE_SELECT, "axz_eacplan", "axz_vacplan", "axz_esmonths", "axz_atmonths", "axz_svtmonths", "axz_pdmonths", "axz_eactmonths",
    "axz_vactmonths",
].join(",");
/** Widest select first: each failure (environment without the columns) retries with the previous, narrower one. */
const EVM_SNAPSHOT_SELECTS = [`${EARNED_SCHEDULE_SELECT},axz_scd,axz_eact`, EARNED_SCHEDULE_SELECT, EARNED_VALUE_SELECT, DELTA_SELECT];

/** yyyy-MM of a Dataverse date (date-only columns axz_scd / axz_eact). */
function monthOf(value: unknown): string | null {
    const day = dayKey(value);
    return day === null ? null : day.slice(0, 7);
}

function figuresOf(row: Record<string, unknown>, periodStart: string, select: string): EarnedValueSnapshot | undefined {
    if (select === DELTA_SELECT) return undefined;
    return {
        periodStart,
        cutoff: dayKey(row.axz_cutoffdate),
        bac: num(row.axz_bac),
        pv: num(row.axz_pv),
        ev: num(row.axz_ev),
        ac: num(row.axz_ac),
        cpi: num(row.axz_cpi),
        spi: num(row.axz_spi),
        eac: num(row.axz_eacplan) ?? num(row.axz_eac),
        vac: num(row.axz_vacplan) ?? num(row.axz_vac),
        esMonths: num(row.axz_esmonths),
        atMonths: num(row.axz_atmonths),
        svtMonths: num(row.axz_svtmonths),
        pdMonths: num(row.axz_pdmonths),
        eactMonths: num(row.axz_eactmonths),
        vactMonths: num(row.axz_vactmonths),
        scd: monthOf(row.axz_scd),
        eact: monthOf(row.axz_eact),
    };
}

/**
 * CPI/SPI change versus the previous monthly EVM snapshot and earned value figures of the latest one, per project id.
 * Falls back to fewer columns when the environment lacks the new ones. Null when every query fails (the columns then show a dash).
 */
export async function loadEvmDeltas(webAPI: ComponentFramework.WebApi): Promise<Map<string, EvmDelta> | null> {
    let lastError: unknown = null;
    for (const select of EVM_SNAPSHOT_SELECTS) {
        try {
            const rows = await allRecords(webAPI, "axz_evmsnapshot", `?$select=${select}&$filter=statecode eq 0&$orderby=axz_periodstart desc`);
            const snapshots: EvmSnapshot[] = [];
            for (const row of rows) {
                const projectId = guid(row._axz_projectid_value);
                const periodStart = dayKey(row.axz_periodstart);
                if (projectId === "" || periodStart === null) continue;
                snapshots.push({
                    projectId,
                    periodStart,
                    cpi: num(row.axz_cpi),
                    spi: num(row.axz_spi),
                    cutoff: dayKey(row.axz_cutoffdate),
                    figures: figuresOf(row, periodStart, select),
                });
            }
            return computeEvmDeltas(snapshots);
        } catch (error) {
            lastError = error;
        }
    }
    console.warn(`ScheduleDashboard: EVM snapshots query failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    return null;
}

const TREND_SELECT = [
    "_axz_projectid_value", "axz_periodstart", "axz_cutoffdate", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_eac",
    "axz_bachours", "axz_pvhours", "axz_evhours", "axz_achours",
].join(",");

/**
 * Active monthly EVM snapshots of every project the user can read (the caller keeps the ones of the portfolio).
 * Null when the query fails, so the tab shows the error and the rest of the panel keeps working.
 */
export async function loadEvmTrend(webAPI: ComponentFramework.WebApi): Promise<TrendSnapshot[] | null> {
    try {
        const rows = await allRecords(webAPI, "axz_evmsnapshot", `?$select=${TREND_SELECT}&$filter=statecode eq 0`);
        const snapshots: TrendSnapshot[] = [];
        for (const row of rows) {
            const projectId = guid(row._axz_projectid_value);
            const periodStart = dayKey(row.axz_periodstart);
            if (projectId === "" || periodStart === null) continue;
            snapshots.push({
                projectId,
                periodStart,
                cutoff: dayKey(row.axz_cutoffdate),
                bac: num(row.axz_bac),
                pv: num(row.axz_pv),
                ev: num(row.axz_ev),
                ac: num(row.axz_ac),
                eac: num(row.axz_eac),
                bacHours: num(row.axz_bachours),
                pvHours: num(row.axz_pvhours),
                evHours: num(row.axz_evhours),
                acHours: num(row.axz_achours),
            });
        }
        return snapshots;
    } catch (error) {
        console.warn(`ScheduleDashboard: EVM trend query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

export interface PortfolioRisk {
    id: string;
    projectId: string;
    subject: string;
    probability: number | null;
    /** Impact level 1 (very low) to 5 (very high). Null when the risk has no impact. */
    impactLevel: number | null;
    impactLabel: string;
    showstopper: boolean;
    owner: string;
    mitigation: string;
}

const RISK_SELECTS = [
    "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,axz_impact,axz_isshowstopper,_ownerid_value,_msdyn_project_value",
    "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,axz_impact,_ownerid_value,_msdyn_project_value",
    "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,_ownerid_value,_msdyn_project_value",
];
const OWNER_NAME_KEY = `_ownerid_value${FORMATTED}`;
const IMPACT_NAME_KEY = `axz_impact${FORMATTED}`;
const MIN_IMPACT = 1;
const MAX_IMPACT = 5;

/**
 * Open risks (statecode 0) of every project the user can read; the caller keeps the ones of the portfolio.
 * Falls back to fewer columns when the environment lacks the custom ones. Null when every query fails (one warning per load).
 */
export async function loadOpenRisks(webAPI: ComponentFramework.WebApi): Promise<PortfolioRisk[] | null> {
    let lastError: unknown = null;
    for (const select of RISK_SELECTS) {
        try {
            const rows = await allRecords(webAPI, "msdyn_projectrisk", `?$select=${select}&$filter=statecode eq 0`);
            return rows.map((row) => {
                const level = num(row.axz_impact);
                return {
                    id: guid(row.msdyn_projectriskid),
                    projectId: guid(row._msdyn_project_value),
                    subject: text(row.msdyn_subject),
                    probability: num(row.msdyn_riskprobability),
                    impactLevel: level !== null && level >= MIN_IMPACT && level <= MAX_IMPACT ? level : null,
                    impactLabel: text(row[IMPACT_NAME_KEY]),
                    showstopper: row.axz_isshowstopper === true,
                    owner: text(row[OWNER_NAME_KEY]),
                    mitigation: text(row.msdyn_mitigationplan),
                };
            }).filter((risk) => risk.id !== "" && risk.projectId !== "");
        } catch (error) {
            lastError = error;
        }
    }
    console.warn(`ScheduleDashboard: risks query failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    return null;
}

export async function loadSchedule(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ScheduleBundle> {
    const [tasks, baseline, assignees, lastCutoffDate, dependencies] = await Promise.all([
        tasksOf(webAPI, projectId), currentBaseline(webAPI, projectId), assigneesOf(webAPI, projectId), lastCutoffOf(webAPI, projectId),
        dependenciesOf(webAPI, projectId),
    ]);
    const baselineTasks = baseline ? await baselineTasksOf(webAPI, baseline.id) : null;
    return { tasks, baseline, baselineTasks, assignees, lastCutoffDate, dependencies };
}
