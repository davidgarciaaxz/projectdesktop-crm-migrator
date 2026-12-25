import {
    DEFAULT_CURRENCY,
    DashboardBundle,
    ExecuteResponse,
    PlanPoint,
    RiskInput,
    SnapshotHeader,
    ThresholdInput,
    EvmTask,
    EvmHeader,
    LiveResult,
    CalculateOutcome,
} from "./models";
import {
    classifyStatus,
    dayKey,
    monthKey,
    num,
    parseForecast,
    parseResultJson,
    reportingMonthIso,
    text,
} from "./metrics";

const SOURCE_MANUAL = 913640000;
const SOURCE_AUTOMATIC = 913640001;
const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
const PAGE_CAP = 40;

const SNAPSHOT_SELECT = [
    "axz_name", "axz_periodstart", "axz_cutoffdate", "axz_bac", "axz_pv", "axz_ev", "axz_ac",
    "axz_acopening", "axz_acprojectops", "axz_aclabor", "axz_acmaterial", "axz_acexpense", "axz_acoutsidebaseline", "axz_spi", "axz_cpi", "axz_eac", "axz_etc", "axz_vac",
    "axz_tcpi", "axz_percentcomplete", "axz_bachours", "axz_pvhours", "axz_evhours", "axz_achours",
    "axz_spihours", "axz_cpihours", "axz_source", "_axz_projectbaselineid_value",
].join(",");

/** PMO OESIA 22/12/2026 columns (EvmSchemaSetup). Read only if they exist: otherwise the previous select is used. */
const SNAPSHOT_SELECT_PLAN = [
    SNAPSHOT_SELECT,
    "axz_etcplan", "axz_eacplan", "axz_vacplan", "axz_vaccpi", "axz_esmonths", "axz_atmonths", "axz_svtmonths", "axz_pdmonths",
    "axz_eactmonths", "axz_vactmonths", "axz_eactesmonths", "axz_vactesmonths", "axz_scd", "axz_eact", "axz_forecastjson",
].join(",");

/** A.19 (24/12/2026): EV by cost type for CPI of labor and material. Read only if the columns exist. */
const SNAPSHOT_SELECT_TYPE = [SNAPSHOT_SELECT_PLAN, "axz_evlabor", "axz_evmaterial"].join(",");

const PLAN_SELECT = [
    "axz_periodstart", "axz_totalcost", "axz_effort", "axz_laborcost", "axz_materialcost", "axz_expensecost", "axz_fixedcost",
].join(",");

const LINE_SELECT = [
    "axz_name", "axz_wbs", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_sv", "axz_cv",
    "axz_percentcomplete", "axz_bachours", "axz_pvhours", "axz_evhours", "axz_achours",
    "_axz_projecttaskbaselineid_value",
].join(",");

interface NavigateOptions {
    target?: number;
    position?: number;
    width?: { value: number; unit: string };
    height?: { value: number; unit: string };
}

interface XrmHost {
    Xrm?: {
        Utility?: { getGlobalContext?: () => { getClientUrl?: () => string } };
        WebApi?: { online?: { execute?: (request: ExecuteRequest) => Promise<ExecuteResponse> } };
        Navigation?: { navigateTo?: (page: unknown, options?: NavigateOptions) => Promise<unknown> };
    };
}

interface ExecuteRequest {
    getMetadata(): {
        boundParameter: string;
        operationName: string;
        operationType: number;
        parameterTypes: Record<string, { typeName: string; structuralProperty: number }>;
    };
}

export interface CalculateRequest {
    save: boolean;
    month: string;
    /** Optional cutoff (ISO date-time) sent as CutoffDate; omitted when not informed. */
    cutoffDate?: string | null;
}

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function formatted(row: Record<string, unknown>, attribute: string): string {
    const lookup = row[`_${attribute}_value@OData.Community.Display.V1.FormattedValue`];
    const direct = row[`${attribute}@OData.Community.Display.V1.FormattedValue`];
    return text(lookup) || text(direct);
}

function guid(value: unknown): string {
    return text(value).replace(/[{}]/g, "").toLowerCase();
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

function headerFromSnapshot(row: Record<string, unknown>): EvmHeader {
    return {
        reportingMonth: monthKey(row.axz_periodstart),
        cutoffDate: dayKey(row.axz_cutoffdate),
        baselineName: formatted(row, "axz_projectbaselineid"),
        bac: num(row.axz_bac),
        pv: num(row.axz_pv),
        ev: num(row.axz_ev),
        ac: num(row.axz_ac),
        acOpening: num(row.axz_acopening),
        acProjectOps: num(row.axz_acprojectops),
        acLabor: num(row.axz_aclabor),
        acMaterial: num(row.axz_acmaterial),
        acExpense: num(row.axz_acexpense),
        acOutsideBaseline: num(row.axz_acoutsidebaseline),
        evLabor: num(row.axz_evlabor),
        evMaterial: num(row.axz_evmaterial),
        etc: num(row.axz_etc),
        eac: num(row.axz_eac),
        vac: num(row.axz_vac),
        tcpi: num(row.axz_tcpi),
        spi: num(row.axz_spi),
        cpi: num(row.axz_cpi),
        percentComplete: num(row.axz_percentcomplete),
        bacHours: num(row.axz_bachours),
        pvHours: num(row.axz_pvhours),
        evHours: num(row.axz_evhours),
        acHours: num(row.axz_achours),
        spiHours: num(row.axz_spihours),
        cpiHours: num(row.axz_cpihours),
        etcPlan: num(row.axz_etcplan),
        eacPlan: num(row.axz_eacplan),
        vacPlan: num(row.axz_vacplan),
        vacCpi: num(row.axz_vaccpi),
        esMonths: num(row.axz_esmonths),
        atMonths: num(row.axz_atmonths),
        svtMonths: num(row.axz_svtmonths),
        pdMonths: num(row.axz_pdmonths),
        eactMonths: num(row.axz_eactmonths),
        vactMonths: num(row.axz_vactmonths),
        eactEsMonths: num(row.axz_eactesmonths),
        vactEsMonths: num(row.axz_vactesmonths),
        scd: monthKey(row.axz_scd),
        eact: monthKey(row.axz_eact),
        forecast: parseForecast(row.axz_forecastjson),
        warnings: [],
    };
}

function sourceOf(row: Record<string, unknown>): { source: SnapshotHeader["source"]; label: string } {
    const label = formatted(row, "axz_source");
    const value = num(row.axz_source);
    if (value === SOURCE_AUTOMATIC) return { source: "automatic", label };
    if (value === SOURCE_MANUAL) return { source: "manual", label };
    return { source: "other", label };
}

interface ProjectInfo {
    name: string;
    currency: string;
    contract: string;
    contractPrice: number | null;
    reserve: number | null;
    contractSigned: string | null;
}

const CURRENCY_EXPAND = "&$expand=transactioncurrencyid($select=isocurrencycode)";

function currencyOf(row: Record<string, unknown>): string {
    const code = text(record(row.transactioncurrencyid).isocurrencycode).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY;
}

async function projectInfo(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ProjectInfo> {
    const selects = [
        `msdyn_subject,axz_contractnumber,axz_contractprice,axz_reserve,axz_contractsigndate${CURRENCY_EXPAND}`,
        `msdyn_subject,axz_contractnumber${CURRENCY_EXPAND}`,
        `msdyn_subject${CURRENCY_EXPAND}`,
        "msdyn_subject",
    ];
    for (const select of selects) {
        try {
            const row = record(await webAPI.retrieveRecord("msdyn_project", projectId, `?$select=${select}`));
            return {
                name: text(row.msdyn_subject),
                currency: currencyOf(row),
                contract: text(row.axz_contractnumber),
                contractPrice: num(row.axz_contractprice),
                reserve: num(row.axz_reserve),
                contractSigned: dayKey(row.axz_contractsigndate),
            };
        } catch {
            // Older environments lack the 14/12 contract columns.
        }
    }
    return { name: "", currency: DEFAULT_CURRENCY, contract: "", contractPrice: null, reserve: null, contractSigned: null };
}

async function thresholds(webAPI: ComponentFramework.WebApi): Promise<ThresholdInput[]> {
    try {
        const rows = await allRecords(webAPI, "axz_evmthreshold", "?$select=axz_name,axz_metric,axz_direction,axz_amberlimit,axz_redlimit&$filter=statecode eq 0");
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

async function risks(webAPI: ComponentFramework.WebApi, projectId: string): Promise<RiskInput[]> {
    const filter = `_msdyn_project_value eq ${projectId} and statecode eq 0`;
    const selects = [
        "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,axz_impact,axz_isshowstopper,_ownerid_value",
        "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,axz_impact,_ownerid_value",
        "msdyn_subject,msdyn_mitigationplan,msdyn_riskprobability,_ownerid_value",
    ];
    let rows: Record<string, unknown>[] | undefined;
    for (const select of selects) {
        try {
            rows = await allRecords(webAPI, "msdyn_projectrisk", `?$select=${select}&$filter=${filter}`);
            break;
        } catch {
            rows = undefined;
        }
    }
    if (!rows) return [];
    return rows.map((row) => ({
        id: guid(row.msdyn_projectriskid),
        subject: text(row.msdyn_subject),
        action: text(row.msdyn_mitigationplan),
        owner: formatted(row, "ownerid"),
        probability: num(row.msdyn_riskprobability),
        impactLabel: formatted(row, "axz_impact"),
        showstopper: row.axz_isshowstopper === true,
    }));
}

async function currentBaseline(webAPI: ComponentFramework.WebApi, projectId: string): Promise<{ id: string; name: string } | null> {
    try {
        const rows = await allRecords(
            webAPI,
            "axz_projectbaseline",
            `?$select=axz_name,axz_baselinenumber,axz_mppbaselinenumber,axz_status&$filter=_axz_projectid_value eq ${projectId}`,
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
            console.warn(`EvmDashboard: no Completed or Approved baseline for project ${projectId}`);
            return null;
        }
        return { id: guid(best.axz_projectbaselineid), name: text(best.axz_name) };
    } catch (error) {
        console.warn(`EvmDashboard: baseline query failed: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    }
}

async function plan(webAPI: ComponentFramework.WebApi, projectId: string, baselineId: string): Promise<PlanPoint[]> {
    try {
        const rows = await allRecords(
            webAPI,
            "axz_projecttaskbaselineperiod",
            `?$select=${PLAN_SELECT}&$filter=_axz_projectid_value eq ${projectId} and _axz_projectbaselineid_value eq ${baselineId}`,
        );
        if (rows.length === 0) console.warn(`EvmDashboard: no baseline periods for project ${projectId} and baseline ${baselineId}`);
        return rows.flatMap((row) => {
            const month = monthKey(row.axz_periodstart);
            const value = num(row.axz_totalcost) ?? 0;
            const hours = num(row.axz_effort) ?? 0;
            const labor = num(row.axz_laborcost) ?? 0;
            const material = num(row.axz_materialcost) ?? 0;
            return month ? [{ month, value, hours, labor, material }] : [];
        });
    } catch (error) {
        console.warn(`EvmDashboard: baseline periods query failed: ${error instanceof Error ? error.message : String(error)}`);
        return [];
    }
}

async function readSnapshots(webAPI: ComponentFramework.WebApi, projectId: string, select: string): Promise<SnapshotHeader[]> {
    const rows = await allRecords(
        webAPI,
        "axz_evmsnapshot",
        `?$select=${select}&$filter=_axz_projectid_value eq ${projectId} and statecode eq 0&$orderby=axz_periodstart desc`,
    );
    return rows.map((row) => {
        const source = sourceOf(row);
        return {
            id: guid(row.axz_evmsnapshotid),
            source: source.source,
            sourceLabel: source.label,
            header: headerFromSnapshot(row),
            baselineId: guid(row._axz_projectbaselineid_value),
        };
    }).filter((row) => row.id !== "");
}

async function snapshots(webAPI: ComponentFramework.WebApi, projectId: string): Promise<SnapshotHeader[]> {
    try {
        return await readSnapshots(webAPI, projectId, SNAPSHOT_SELECT_TYPE);
    } catch {
        // EV-by-type columns not created yet in this environment.
    }
    try {
        return await readSnapshots(webAPI, projectId, SNAPSHOT_SELECT_PLAN);
    } catch {
        // New columns not created yet in this environment.
    }
    try {
        return await readSnapshots(webAPI, projectId, SNAPSHOT_SELECT);
    } catch {
        return readSnapshots(webAPI, projectId, "axz_periodstart,axz_cutoffdate,axz_bac,axz_pv,axz_ev,axz_ac,axz_spi,axz_cpi,axz_percentcomplete,axz_source,_axz_projectbaselineid_value");
    }
}

export async function loadDashboard(webAPI: ComponentFramework.WebApi, projectId: string): Promise<DashboardBundle> {
    const [project, limits, riskRows, baseline, snapshotRows] = await Promise.all([
        projectInfo(webAPI, projectId),
        thresholds(webAPI),
        risks(webAPI, projectId),
        currentBaseline(webAPI, projectId),
        snapshots(webAPI, projectId),
    ]);
    return {
        projectName: project.name,
        currency: project.currency,
        contract: project.contract,
        contractPrice: project.contractPrice,
        reserve: project.reserve,
        contractSigned: project.contractSigned,
        baselineName: baseline?.name ?? "",
        baselineId: baseline?.id ?? null,
        plan: baseline ? await plan(webAPI, projectId, baseline.id) : [],
        snapshots: snapshotRows,
        risks: riskRows,
        thresholds: limits,
    };
}

export async function loadLines(webAPI: ComponentFramework.WebApi, snapshotId: string): Promise<EvmTask[]> {
    const rows = await allRecords(
        webAPI,
        "axz_evmsnapshotline",
        `?$select=${LINE_SELECT}&$filter=_axz_evmsnapshotid_value eq ${snapshotId}`,
    );
    return rows.map((row) => {
        const bac = num(row.axz_bac);
        const pv = num(row.axz_pv);
        const ev = num(row.axz_ev);
        const ac = num(row.axz_ac);
        const baselineId = guid(row._axz_projecttaskbaselineid_value);
        return {
            wbs: text(row.axz_wbs),
            name: text(row.axz_name),
            outsideBaseline: baselineId === "",
            bac, pv, ev, ac,
            cv: num(row.axz_cv),
            sv: num(row.axz_sv),
            percent: num(row.axz_percentcomplete),
            bacHours: num(row.axz_bachours),
            pvHours: num(row.axz_pvhours),
            evHours: num(row.axz_evhours),
            acHours: num(row.axz_achours),
        };
    });
}

export interface MonthlyBaselineRow {
    wbs: string;
    task: string;
    /** yyyy-MM */
    month: string;
    labor: number | null;
    material: number | null;
    expense: number | null;
    fixedCost: number;
    residualCost: number;
    total: number | null;
    hours: number | null;
}

const MONTHLY_SELECT = [
    "axz_periodstart", "axz_laborcost", "axz_materialcost", "axz_expensecost", "axz_fixedcost", "axz_residualcost", "axz_totalcost", "axz_effort",
    "_axz_projecttaskbaselineid_value",
].join(",");

/** Baseline a saved snapshot was calculated against. Null when the snapshot has none. */
export async function loadSnapshotBaselineId(webAPI: ComponentFramework.WebApi, snapshotId: string): Promise<string | null> {
    const row = record(await webAPI.retrieveRecord("axz_evmsnapshot", snapshotId, "?$select=_axz_projectbaselineid_value"));
    return guid(row._axz_projectbaselineid_value) || null;
}

/**
 * Monthly baseline cost per task (axz_projecttaskbaselineperiod) of one baseline, loaded on demand when the user exports.
 * Two paged queries: the periods (the task name comes from the lookup's formatted value) and the WBS of the baseline tasks.
 * Rejects when a query fails, so the caller can report it.
 */
export async function loadMonthlyBaseline(
    webAPI: ComponentFramework.WebApi, projectId: string, baselineId: string,
): Promise<MonthlyBaselineRow[]> {
    const [periods, taskBaselines] = await Promise.all([
        allRecords(
            webAPI,
            "axz_projecttaskbaselineperiod",
            `?$select=${MONTHLY_SELECT}&$filter=_axz_projectid_value eq ${projectId} and _axz_projectbaselineid_value eq ${baselineId}`,
        ),
        allRecords(webAPI, "axz_projecttaskbaseline", `?$select=axz_wbs&$filter=_axz_projectbaselineid_value eq ${baselineId}`),
    ]);
    const wbsByTask = new Map<string, string>();
    for (const row of taskBaselines) wbsByTask.set(guid(row.axz_projecttaskbaselineid), text(row.axz_wbs));
    return periods.flatMap((row) => {
        const month = monthKey(row.axz_periodstart);
        if (!month) return [];
        const taskId = guid(row._axz_projecttaskbaselineid_value);
        return [{
            wbs: wbsByTask.get(taskId) ?? "",
            task: formatted(row, "axz_projecttaskbaselineid"),
            month,
            labor: num(row.axz_laborcost),
            material: num(row.axz_materialcost),
            expense: num(row.axz_expensecost),
            fixedCost: num(row.axz_fixedcost) ?? 0,
            residualCost: num(row.axz_residualcost) ?? 0,
            total: num(row.axz_totalcost),
            hours: num(row.axz_effort),
        }];
    });
}

function pick(body: Record<string, unknown>, name: string): unknown {
    if (name in body) return body[name];
    const key = Object.keys(body).find((item) => item.toLowerCase() === name.toLowerCase());
    return key ? body[key] : undefined;
}

async function errorText(response: Response): Promise<string> {
    try {
        const body: unknown = await response.json();
        const row = record(body);
        const error = record(row.error);
        return text(error.message) || text(row.message) || `HTTP ${response.status}`;
    } catch {
        return `HTTP ${response.status}`;
    }
}

export async function calculateEvm(projectId: string, input: CalculateRequest): Promise<CalculateOutcome> {
    const clientUrl = (globalThis as unknown as XrmHost).Xrm?.Utility?.getGlobalContext?.().getClientUrl?.();
    if (!clientUrl) throw new Error("axz_CalculateEVM requires a model-driven app");
    const payload: Record<string, unknown> = { ReportingMonth: reportingMonthIso(input.month), SaveSnapshot: input.save, Source: 1, SkipIfExists: false };
    if (input.cutoffDate) payload.CutoffDate = input.cutoffDate;
    const response = await fetch(`${clientUrl}/api/data/v9.2/msdyn_projects(${projectId})/Microsoft.Dynamics.CRM.axz_CalculateEVM`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(await errorText(response));
    const body = record(await response.json());
    const status = text(pick(body, "Status"));
    const message = text(pick(body, "Message"));
    const notice = classifyStatus(status, message);
    const json = text(pick(body, "ResultJson"));
    const parsed = json ? parseResultJson(json) : null;
    const live: LiveResult | null = parsed;
    if (notice.code === "calculated" && !live) return { notice: { code: "raw", text: message || status }, live: null };
    return { notice, live };
}

export async function openSnapshotList(projectId: string): Promise<void> {
    const xrm = (globalThis as unknown as XrmHost).Xrm;
    const navigation = xrm?.Navigation;
    if (!navigation?.navigateTo) throw new Error("Navigation is not available");
    let relationship: string | undefined;
    try {
        const url = xrm?.Utility?.getGlobalContext?.().getClientUrl?.();
        if (url) {
            const response = await fetch(
                `${url}/api/data/v9.2/EntityDefinitions(LogicalName='axz_evmsnapshot')/ManyToOneRelationships?$select=SchemaName,ReferencingAttribute&$filter=ReferencingAttribute eq 'axz_projectid'`,
                { headers: { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" }, credentials: "same-origin" },
            );
            if (response.ok) {
                const body = record(await response.json());
                const values = Array.isArray(body.value) ? body.value : [];
                const first = record(values[0]);
                relationship = text(first.SchemaName) || undefined;
            }
        }
    } catch {
        relationship = undefined;
    }
    const filtered = {
        pageType: "entitylist",
        entityName: "axz_evmsnapshot",
        relationship: relationship ? {
            attributeName: "axz_projectid",
            name: relationship,
            navigationPropertyName: relationship,
            relationshipType: 0,
            roleType: 1,
        } : undefined,
        parentRecord: relationship ? { id: projectId, entityType: "msdyn_project" } : undefined,
    };
    try {
        await navigation.navigateTo(filtered, { target: 2, position: 1, width: { value: 80, unit: "%" }, height: { value: 80, unit: "%" } });
    } catch {
        await navigation.navigateTo({ pageType: "entitylist", entityName: "axz_evmsnapshot" }, { target: 2, position: 1, width: { value: 80, unit: "%" }, height: { value: 80, unit: "%" } });
    }
}

export async function openSnapshot(snapshotId: string): Promise<void> {
    const navigation = (globalThis as unknown as XrmHost).Xrm?.Navigation;
    if (!navigation?.navigateTo) throw new Error("Navigation is not available");
    await navigation.navigateTo(
        { pageType: "entityrecord", entityName: "axz_evmsnapshot", entityId: snapshotId },
        { target: 2, position: 1, width: { value: 80, unit: "%" }, height: { value: 80, unit: "%" } },
    );
}

// ---------- "What changed" tab (read only) ----------

/** Snapshot line of the "What changed" tab: the line plus the task and baseline-task keys used to match two closings. */
export interface ChangeLine {
    taskId: string;
    baselineTaskId: string;
    wbs: string;
    name: string;
    bac: number | null;
    ev: number | null;
    ac: number | null;
    percent: number | null;
    /** axz_plannedfinish (yyyy-MM-dd): finish of the task when the closing was calculated; null on older closings or without the column. */
    plannedFinish: string | null;
}

/** axz_progressupdate row ("Avance del mes" history). periodEnd is yyyy-MM-dd. */
export interface ProgressNote {
    taskId: string;
    periodEnd: string;
    previous: number | null;
    newPercent: number | null;
    comment: string;
}

/** Current finish of a project task next to its finish in a baseline. Dates are yyyy-MM-dd. */
export interface FinishRow {
    taskId: string;
    wbs: string;
    name: string;
    milestone: boolean;
    currentFinish: string | null;
    baselineFinish: string | null;
}

const CHANGE_LINE_SELECT = [
    "axz_name", "axz_wbs", "axz_bac", "axz_ev", "axz_ac", "axz_percentcomplete", "_axz_projecttaskbaselineid_value",
].join(",");

/** Date-time as the user's local day (msdyn_scheduledend is stored in UTC); date-only values are kept as they are. */
function localDay(value: unknown): string | null {
    const raw = text(value);
    if (!/T\d{2}:/.test(raw)) return dayKey(raw);
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return dayKey(raw);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Lines of one snapshot with their task (_axz_projecttaskid_value) and baseline task keys. */
async function changeLineRows(webAPI: ComponentFramework.WebApi, snapshotId: string, select: string): Promise<Record<string, unknown>[]> {
    const query = (columns: string): string => `?$select=${columns}&$filter=_axz_evmsnapshotid_value eq ${snapshotId}`;
    try {
        return await allRecords(webAPI, "axz_evmsnapshotline", query(`${select},_axz_projecttaskid_value`));
    } catch {
        // Without the task lookup the lines are matched by baseline task (and WBS).
        return allRecords(webAPI, "axz_evmsnapshotline", query(select));
    }
}

/** Lines of one snapshot, with axz_plannedfinish when the column exists (environments without it are read without it). */
export async function loadChangeLines(webAPI: ComponentFramework.WebApi, snapshotId: string): Promise<ChangeLine[]> {
    let rows: Record<string, unknown>[];
    try {
        rows = await changeLineRows(webAPI, snapshotId, `${CHANGE_LINE_SELECT},axz_plannedfinish`);
    } catch {
        // axz_plannedfinish is created before the AvancePM version that fills it; an environment may not have it yet.
        rows = await changeLineRows(webAPI, snapshotId, CHANGE_LINE_SELECT);
    }
    return rows.map((row) => ({
        taskId: guid(row._axz_projecttaskid_value),
        baselineTaskId: guid(row._axz_projecttaskbaselineid_value),
        wbs: text(row.axz_wbs),
        name: text(row.axz_name),
        bac: num(row.axz_bac),
        ev: num(row.axz_ev),
        ac: num(row.axz_ac),
        percent: num(row.axz_percentcomplete),
        plannedFinish: dayKey(row.axz_plannedfinish),
    }));
}

/** Project tasks flagged as milestones (msdyn_ismilestone), for the schedule table compared with the previous closing. */
export async function loadMilestoneIds(webAPI: ComponentFramework.WebApi, projectId: string): Promise<string[]> {
    const tasks = await projectTasks(webAPI, projectId);
    return tasks.filter((task) => task.msdyn_ismilestone === true).map((task) => guid(task.msdyn_projecttaskid)).filter((id) => id !== "");
}

/** "Avance del mes" history of the project with axz_periodend in (after, until]. Dates are yyyy-MM-dd. */
export async function loadProgressNotes(
    webAPI: ComponentFramework.WebApi, projectId: string, after: string | null, until: string,
): Promise<ProgressNote[]> {
    const from = after ? ` and axz_periodend gt ${after}` : "";
    const rows = await allRecords(
        webAPI,
        "axz_progressupdate",
        `?$select=_axz_taskid_value,axz_periodend,axz_previouspercent,axz_newpercent,axz_comment&$filter=_axz_projectid_value eq ${projectId}${from} and axz_periodend le ${until}`,
    );
    return rows.flatMap((row) => {
        const taskId = guid(row._axz_taskid_value);
        const periodEnd = dayKey(row.axz_periodend);
        return taskId && periodEnd ? [{
            taskId,
            periodEnd,
            previous: num(row.axz_previouspercent),
            newPercent: num(row.axz_newpercent),
            comment: text(row.axz_comment),
        }] : [];
    });
}

async function projectTasks(webAPI: ComponentFramework.WebApi, projectId: string): Promise<Record<string, unknown>[]> {
    const base = "msdyn_projecttaskid,msdyn_subject,msdyn_scheduledend,msdyn_summary";
    const filter = `&$filter=_msdyn_project_value eq ${projectId} and statecode eq 0`;
    try {
        return await allRecords(webAPI, "msdyn_projecttask", `?$select=${base},msdyn_ismilestone${filter}`);
    } catch {
        // msdyn_ismilestone is optional (same fallback as ProgressEntry).
        return allRecords(webAPI, "msdyn_projecttask", `?$select=${base}${filter}`);
    }
}

async function baselineTaskRows(webAPI: ComponentFramework.WebApi, baselineId: string): Promise<Record<string, unknown>[]> {
    const base = "axz_wbs,axz_name,axz_finish,axz_ismilestone,_axz_projecttaskid_value";
    const filter = `&$filter=_axz_projectbaselineid_value eq ${baselineId}`;
    try {
        return await allRecords(webAPI, "axz_projecttaskbaseline", `?$select=${base},axz_issummary${filter}`);
    } catch {
        // Older baselines without axz_issummary.
        return allRecords(webAPI, "axz_projecttaskbaseline", `?$select=${base}${filter}`);
    }
}

/**
 * Current finish (msdyn_scheduledend) of the active, non-summary project tasks next to their finish in the baseline (axz_finish of
 * axz_projecttaskbaseline). Only tasks present in both are returned.
 */
export async function loadFinishes(webAPI: ComponentFramework.WebApi, projectId: string, baselineId: string): Promise<FinishRow[]> {
    const [tasks, baseline] = await Promise.all([projectTasks(webAPI, projectId), baselineTaskRows(webAPI, baselineId)]);
    const byTask = new Map<string, Record<string, unknown>>();
    for (const row of baseline) {
        const taskId = guid(row._axz_projecttaskid_value);
        if (taskId && row.axz_issummary !== true) byTask.set(taskId, row);
    }
    return tasks.flatMap((task) => {
        const taskId = guid(task.msdyn_projecttaskid);
        const planned = byTask.get(taskId);
        if (!planned || task.msdyn_summary === true) return [];
        return [{
            taskId,
            wbs: text(planned.axz_wbs),
            name: text(task.msdyn_subject) || text(planned.axz_name),
            milestone: task.msdyn_ismilestone === true || planned.axz_ismilestone === true,
            currentFinish: localDay(task.msdyn_scheduledend),
            baselineFinish: dayKey(planned.axz_finish),
        }];
    });
}

/** Project task as read by ProjectHub's «Avance del mes» tile (services/HubService.ts tasks()). Days are yyyy-MM-dd (user's local day). */
export interface MonthTask {
    id: string;
    parentId: string;
    summary: boolean;
    start: string | null;
    finish: string | null;
    percent: number | null;
}

/** «Month progress reported» inputs: current project tasks and the tasks with an axz_progressupdate row of A's month. */
export interface MonthProgressData {
    tasks: MonthTask[];
    informedTaskIds: string[];
}

/**
 * Same queries as ProjectHub (HubService.tasks / updatedTasks): every msdyn_projecttask of the project (no statecode filter) with
 * axz_pmpercentcomplete, and the axz_progressupdate rows whose axz_periodend is the last day of the month.
 */
export async function loadMonthProgress(webAPI: ComponentFramework.WebApi, projectId: string, monthEnd: string): Promise<MonthProgressData> {
    const [tasks, updates] = await Promise.all([
        allRecords(
            webAPI,
            "msdyn_projecttask",
            `?$select=msdyn_projecttaskid,_msdyn_parenttask_value,msdyn_summary,msdyn_scheduledstart,msdyn_scheduledend,axz_pmpercentcomplete&$filter=_msdyn_project_value eq ${projectId}`,
        ),
        allRecords(webAPI, "axz_progressupdate", `?$select=_axz_taskid_value&$filter=_axz_projectid_value eq ${projectId} and axz_periodend eq ${monthEnd}`),
    ]);
    return {
        tasks: tasks.map((row) => ({
            id: guid(row.msdyn_projecttaskid),
            parentId: guid(row._msdyn_parenttask_value),
            summary: row.msdyn_summary === true,
            start: localDay(row.msdyn_scheduledstart),
            finish: localDay(row.msdyn_scheduledend),
            percent: num(row.axz_pmpercentcomplete),
        })),
        informedTaskIds: updates.map((row) => guid(row._axz_taskid_value)).filter((id) => id !== ""),
    };
}
