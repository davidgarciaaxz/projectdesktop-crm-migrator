import { ThresholdInput, dayKey, num, text } from "./metrics";
import {
    DEFAULT_CURRENCY, DashboardMode, MilestoneInput, ProgramBundle, ProgramInfo, ProgramProject, RiskInput, ScheduleData, SnapshotInput, TrendData, TrendSnapshotInput,
} from "./models";
import { windowEnd, windowStart } from "./programTrend";

const PAGE_CAP = 40;
const BATCH_SIZE = 50;
const SCHEDULE_BATCH_SIZE = 20;
const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const MILESTONE_SELECT = "msdyn_projecttaskid,_msdyn_project_value,msdyn_subject,msdyn_scheduledend,axz_pmpercentcomplete,axz_contractualdate";
const TREND_SELECT = "_axz_projectid_value,axz_periodstart,axz_cutoffdate,axz_pv,axz_ev,axz_ac,axz_cpi,axz_spi";
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const MIN_IMPACT = 1;
const MAX_IMPACT = 5;
// Same entity and filter as ScheduleDashboard (open risks); falls back to fewer columns when the environment lacks axz_impact.
const RISK_SELECTS = [
    "msdyn_subject,msdyn_riskprobability,axz_impact,_ownerid_value,_msdyn_project_value",
    "msdyn_subject,msdyn_riskprobability,_ownerid_value,_msdyn_project_value",
];
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SNAPSHOT_SELECT = [
    "_axz_projectid_value", "axz_periodstart", "axz_cutoffdate", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_eac", "axz_vac",
    "axz_cpi", "axz_spi", "axz_percentcomplete",
].join(",");

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function formatted(row: Record<string, unknown>, attribute: string): string {
    const lookup = row[`_${attribute}_value@OData.Community.Display.V1.FormattedValue`];
    const direct = row[`${attribute}@OData.Community.Display.V1.FormattedValue`];
    return text(lookup) || text(direct);
}

export function guid(value: unknown): string {
    return text(value).replace(/[{}]/g, "").toLowerCase();
}

export function isGuid(value: string): boolean {
    return GUID_PATTERN.test(value);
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

async function loadProgramInfo(webAPI: ComponentFramework.WebApi, programId: string): Promise<ProgramInfo> {
    const select = "axz_name,axz_code,_axz_portfolioid_value,_axz_companyid_value,_ownerid_value";
    const row = record(await webAPI.retrieveRecord("axz_program", programId, `?$select=${select}`));
    return {
        name: text(row.axz_name),
        code: text(row.axz_code),
        portfolio: formatted(row, "axz_portfolioid"),
        company: formatted(row, "axz_companyid"),
        owner: formatted(row, "ownerid"),
    };
}

async function loadPortfolioInfo(webAPI: ComponentFramework.WebApi, portfolioId: string): Promise<ProgramInfo> {
    const select = "axz_name,axz_code,_axz_companyid_value,_ownerid_value";
    const row = record(await webAPI.retrieveRecord("axz_portfolio", portfolioId, `?$select=${select}`));
    return {
        name: text(row.axz_name),
        code: text(row.axz_code),
        portfolio: "",
        company: formatted(row, "axz_companyid"),
        owner: formatted(row, "ownerid"),
    };
}

function currencyOf(row: Record<string, unknown>): string {
    const code = text(record(row.transactioncurrencyid).isocurrencycode).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : "";
}

/** Active projects of the program (or of the portfolio, with or without program) and the most frequent currency among them. */
async function loadProjects(
    webAPI: ComponentFramework.WebApi, mode: DashboardMode, recordId: string,
): Promise<{ projects: ProgramProject[]; currency: string }> {
    const portfolio = mode === "portfolio";
    const owner = portfolio ? "_axz_portfolioid_value" : "_axz_programid_value";
    const columns = `msdyn_projectid,msdyn_subject,msdyn_scheduledstart,msdyn_finish${portfolio ? ",_axz_programid_value" : ""}`;
    const query = `?$select=${columns}&$filter=${owner} eq ${recordId} and statecode eq 0`
        + "&$expand=transactioncurrencyid($select=isocurrencycode)&$orderby=msdyn_subject asc";
    const rows = await allRecords(webAPI, "msdyn_project", query);
    const counts = new Map<string, number>();
    for (const row of rows) {
        const code = currencyOf(row);
        if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_CURRENCY;
    const projects = rows
        .map((row) => ({
            id: guid(row.msdyn_projectid),
            name: text(row.msdyn_subject),
            programId: portfolio ? guid(row._axz_programid_value) : "",
            programName: portfolio ? formatted(row, "axz_programid") : "",
            start: dayKey(row.msdyn_scheduledstart),
            finish: dayKey(row.msdyn_finish),
        }))
        .filter((project) => isGuid(project.id));
    return { projects, currency };
}

async function loadThresholds(webAPI: ComponentFramework.WebApi): Promise<ThresholdInput[]> {
    try {
        const select = "axz_name,axz_metric,axz_direction,axz_amberlimit,axz_redlimit";
        const rows = await allRecords(webAPI, "axz_evmthreshold", `?$select=${select}&$filter=statecode eq 0`);
        return rows.map((row) => ({
            name: text(row.axz_name),
            metricLabel: formatted(row, "axz_metric") || text(row.axz_name),
            directionLabel: formatted(row, "axz_direction"),
            amber: num(row.axz_amberlimit),
            red: num(row.axz_redlimit),
        }));
    } catch {
        return [];
    }
}

function chunk<T>(items: T[], size: number): T[][] {
    const batches: T[][] = [];
    for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
    return batches;
}

/** Active snapshots of all the projects in one query (one query per 50 projects), newest period first. */
async function loadSnapshots(webAPI: ComponentFramework.WebApi, projectIds: string[]): Promise<SnapshotInput[]> {
    const batches = await Promise.all(chunk(projectIds, BATCH_SIZE).map((ids) => {
        const projects = ids.map((id) => `_axz_projectid_value eq ${id}`).join(" or ");
        const query = `?$select=${SNAPSHOT_SELECT}&$filter=(${projects}) and statecode eq 0&$orderby=axz_periodstart desc`;
        return allRecords(webAPI, "axz_evmsnapshot", query);
    }));
    return batches.flat().map((row) => ({
        projectId: guid(row._axz_projectid_value),
        periodStart: dayKey(row.axz_periodstart),
        cutoffDate: dayKey(row.axz_cutoffdate),
        bac: num(row.axz_bac),
        pv: num(row.axz_pv),
        ev: num(row.axz_ev),
        ac: num(row.axz_ac),
        eac: num(row.axz_eac),
        vac: num(row.axz_vac),
        cpi: num(row.axz_cpi),
        spi: num(row.axz_spi),
        percentComplete: num(row.axz_percentcomplete),
    }));
}

function orFilter(attribute: string, ids: string[]): string {
    return `(${ids.map((id) => `${attribute} eq ${id}`).join(" or ")})`;
}

/** Runs one query per chunk of ids (20 per query) and concatenates the rows. */
async function inChunks(
    webAPI: ComponentFramework.WebApi, entity: string, ids: string[], buildQuery: (batch: string[]) => string,
): Promise<Record<string, unknown>[]> {
    const batches = await Promise.all(chunk(ids, SCHEDULE_BATCH_SIZE).map((batch) => allRecords(webAPI, entity, buildQuery(batch))));
    return batches.flat();
}

/** Active milestone tasks (msdyn_ismilestone, as in ScheduleDashboard) that have a finish date. */
async function loadMilestones(webAPI: ComponentFramework.WebApi, projectIds: string[]): Promise<MilestoneInput[]> {
    const rows = await inChunks(webAPI, "msdyn_projecttask", projectIds, (batch) => (
        `?$select=${MILESTONE_SELECT}&$filter=${orFilter("_msdyn_project_value", batch)} and msdyn_ismilestone eq true and statecode eq 0`
    ));
    const milestones: MilestoneInput[] = [];
    for (const row of rows) {
        const forecastFinish = dayKey(row.msdyn_scheduledend);
        const id = guid(row.msdyn_projecttaskid);
        const projectId = guid(row._msdyn_project_value);
        if (id === "" || projectId === "" || forecastFinish === null) continue;
        milestones.push({
            id, projectId, name: text(row.msdyn_subject), forecastFinish, percent: num(row.axz_pmpercentcomplete),
            contractualDate: dayKey(row.axz_contractualdate),
        });
    }
    return milestones;
}

/** Current baseline of each project: highest axz_baselinenumber (then MPP number) among Completed or Approved ones. */
async function loadCurrentBaselineIds(webAPI: ComponentFramework.WebApi, projectIds: string[]): Promise<string[]> {
    const rows = await inChunks(webAPI, "axz_projectbaseline", projectIds, (batch) => (
        `?$select=axz_baselinenumber,axz_mppbaselinenumber,axz_status,_axz_projectid_value&$filter=${orFilter("_axz_projectid_value", batch)}`
    ));
    const best = new Map<string, Record<string, unknown>>();
    const rank = (row: Record<string, unknown>): number[] => [num(row.axz_baselinenumber) ?? -1, num(row.axz_mppbaselinenumber) ?? -1];
    for (const row of rows) {
        const status = num(row.axz_status);
        const projectId = guid(row._axz_projectid_value);
        if (projectId === "" || (status !== BASELINE_COMPLETED && status !== BASELINE_APPROVED)) continue;
        const current = best.get(projectId);
        const [number, mpp] = rank(row);
        const [currentNumber, currentMpp] = current ? rank(current) : [-2, -2];
        if (!current || number > currentNumber || (number === currentNumber && mpp > currentMpp)) best.set(projectId, row);
    }
    return [...best.values()].map((row) => guid(row.axz_projectbaselineid)).filter((id) => isGuid(id));
}

/** Baseline finish by task id for the given baselines (same join as ScheduleDashboard: axz_projecttaskbaseline.axz_projecttaskid). */
async function loadBaselineFinish(webAPI: ComponentFramework.WebApi, baselineIds: string[]): Promise<Map<string, string>> {
    const rows = await inChunks(webAPI, "axz_projecttaskbaseline", baselineIds, (batch) => (
        `?$select=_axz_projecttaskid_value,axz_finish&$filter=${orFilter("_axz_projectbaselineid_value", batch)}`
    ));
    const finishes = new Map<string, string>();
    for (const row of rows) {
        const taskId = guid(row._axz_projecttaskid_value);
        const finish = dayKey(row.axz_finish);
        if (taskId !== "" && finish !== null) finishes.set(taskId, finish);
    }
    return finishes;
}

/** Milestones and current-baseline finish dates of the program projects. Loaded lazily by the schedule tab. */
export async function loadProgramSchedule(webAPI: ComponentFramework.WebApi, projectIds: string[]): Promise<ScheduleData> {
    if (projectIds.length === 0) return { milestones: [], baselineFinish: new Map() };
    const [milestones, baselineIds] = await Promise.all([
        loadMilestones(webAPI, projectIds), loadCurrentBaselineIds(webAPI, projectIds),
    ]);
    const baselineFinish = milestones.length > 0 && baselineIds.length > 0
        ? await loadBaselineFinish(webAPI, baselineIds)
        : new Map<string, string>();
    return { milestones, baselineFinish };
}

/** Active snapshots of the last months (window ending at `endMonth`) of the program projects. */
async function loadTrendSnapshots(webAPI: ComponentFramework.WebApi, projectIds: string[], endMonth: string): Promise<TrendSnapshotInput[]> {
    const period = `axz_periodstart ge ${windowStart(endMonth)} and axz_periodstart lt ${windowEnd(endMonth)}`;
    const rows = await inChunks(webAPI, "axz_evmsnapshot", projectIds, (batch) => (
        `?$select=${TREND_SELECT}&$filter=${orFilter("_axz_projectid_value", batch)} and statecode eq 0 and ${period}`
    ));
    return rows.map((row) => ({
        projectId: guid(row._axz_projectid_value),
        periodStart: dayKey(row.axz_periodstart),
        cutoffDate: dayKey(row.axz_cutoffdate),
        pv: num(row.axz_pv),
        ev: num(row.axz_ev),
        ac: num(row.axz_ac),
        cpi: num(row.axz_cpi),
        spi: num(row.axz_spi),
    })).filter((snapshot) => snapshot.projectId !== "" && snapshot.periodStart !== null);
}

/** Open risks (msdyn_projectrisk, statecode 0) of the program projects. Throws the last error when every column set fails. */
async function loadRisks(webAPI: ComponentFramework.WebApi, projectIds: string[]): Promise<RiskInput[]> {
    let lastError: unknown = null;
    for (const select of RISK_SELECTS) {
        try {
            const rows = await inChunks(webAPI, "msdyn_projectrisk", projectIds, (batch) => (
                `?$select=${select}&$filter=${orFilter("_msdyn_project_value", batch)} and statecode eq 0`
            ));
            return rows.map((row) => {
                const level = num(row.axz_impact);
                return {
                    id: guid(row.msdyn_projectriskid),
                    projectId: guid(row._msdyn_project_value),
                    subject: text(row.msdyn_subject),
                    probability: num(row.msdyn_riskprobability),
                    impactLevel: level !== null && level >= MIN_IMPACT && level <= MAX_IMPACT ? level : null,
                    owner: text(row[`_ownerid_value${FORMATTED}`]),
                };
            }).filter((risk) => risk.id !== "" && risk.projectId !== "");
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Monthly snapshots (last 6 months up to `endMonth`, yyyy-MM) and open risks of the program projects. Loaded lazily by the trend tab. */
export async function loadProgramTrend(webAPI: ComponentFramework.WebApi, projectIds: string[], endMonth: string | null): Promise<TrendData> {
    if (projectIds.length === 0) return { snapshots: [], risks: [] };
    const [snapshots, risks] = await Promise.all([
        endMonth === null ? Promise.resolve([]) : loadTrendSnapshots(webAPI, projectIds, endMonth),
        loadRisks(webAPI, projectIds),
    ]);
    return { snapshots, risks };
}

export async function loadProgramBundle(webAPI: ComponentFramework.WebApi, mode: DashboardMode, recordId: string): Promise<ProgramBundle> {
    const [program, projectData, thresholds] = await Promise.all([
        mode === "portfolio" ? loadPortfolioInfo(webAPI, recordId) : loadProgramInfo(webAPI, recordId),
        loadProjects(webAPI, mode, recordId),
        loadThresholds(webAPI),
    ]);
    const snapshots = projectData.projects.length > 0
        ? await loadSnapshots(webAPI, projectData.projects.map((project) => project.id))
        : [];
    return { mode, program, projects: projectData.projects, snapshots, currency: projectData.currency, thresholds };
}
