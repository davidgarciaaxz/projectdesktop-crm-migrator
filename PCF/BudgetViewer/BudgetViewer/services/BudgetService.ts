/**
 * Data access of the BudgetViewer control (read only): project, budget versions (msdyn_budget), their totals, the cost lines
 * of the selected version (msdyn_budgetline), their monthly distribution (msdyn_budgetlinedetail) and the EVM baseline BAC.
 */
import { compareVersions } from "../model/budget";
import { dateOnlyKey, localDayKey, periodOf } from "../model/period";
import { BudgetHeader, BudgetLine, BudgetMonth, BudgetVersion, CostType, LineLoad, ProjectInfo } from "../model/types";
import { loadBaseline } from "./BaselineService";
import { FORMATTED, Row, checkedId, guid, instant, mapLimited, messageOf, num, retrieveAll, text } from "./dataverse";

/** msdyn_module of cost lines (the budget also has revenue lines). */
const MODULE_COST = 192350000;
const CLASSIFICATION: Partial<Record<number, CostType>> = { 192350000: "time", 192350001: "expense", 192350002: "material" };
/** Ids per OR filter of the detail query (keeps the URL short). */
const DETAIL_CHUNK = 20;
const MAX_PARALLEL_READS = 4;

const PROJECT_SELECT = "msdyn_subject,_msdyn_budget_value";
const PROJECT_APPROVED = "axz_approvedbudget,axz_approvedbudgetdate";
const BUDGET_SELECT = [
    "msdyn_budgetid", "msdyn_name", "msdyn_budgetversion", "msdyn_budgetminorversion", "statuscode", "msdyn_budgetapproveddate",
    "_msdyn_budgetapprovedrejectedby_value", "msdyn_budgetperiodinterval", "createdon",
].join(",");
const LINE_COLUMNS = [
    "msdyn_budgetlineid", "msdyn_transactionclassification", "_msdyn_task_value", "_msdyn_resourcecategory_value",
    "_msdyn_bookableresource_value", "msdyn_startdatetime", "msdyn_enddatetime", "msdyn_quantity", "msdyn_amount", "msdyn_budgetcontingency",
    "msdyn_budgetamount", "msdyn_actualamount", "msdyn_forecastamount", "modifiedon",
];
/** Read when they exist; the query is repeated without them otherwise. */
const LINE_OPTIONAL = ["msdyn_forecastamountwithcontingency", "msdyn_amountvariance", "msdyn_consumptionpercent", "msdyn_description"];
const DETAIL_SELECT = [
    "msdyn_budgetlinedetailid", "_msdyn_budgetline_value", "msdyn_year", "msdyn_month", "msdyn_startdate", "msdyn_enddate", "msdyn_amount",
    "msdyn_actualamount", "msdyn_forecastamount", "msdyn_quantity",
].join(",");

const formatted = (row: Row, column: string): string => text(row[`${column}${FORMATTED}`]);

function versionOf(row: Row): BudgetVersion {
    return {
        id: guid(row.msdyn_budgetid),
        name: text(row.msdyn_name),
        major: num(row.msdyn_budgetversion),
        minor: num(row.msdyn_budgetminorversion),
        status: num(row.statuscode),
        statusLabel: formatted(row, "statuscode"),
        approvedOn: localDayKey(row.msdyn_budgetapproveddate),
        approvedBy: formatted(row, "_msdyn_budgetapprovedrejectedby_value"),
        interval: formatted(row, "msdyn_budgetperiodinterval"),
        createdOn: instant(row.createdon),
    };
}

function lineOf(row: Row): BudgetLine {
    const classification = num(row.msdyn_transactionclassification);
    return {
        id: guid(row.msdyn_budgetlineid),
        costType: (classification === undefined ? undefined : CLASSIFICATION[classification]) ?? "other",
        classLabel: formatted(row, "msdyn_transactionclassification"),
        taskId: guid(row._msdyn_task_value),
        taskName: formatted(row, "_msdyn_task_value"),
        role: formatted(row, "_msdyn_resourcecategory_value"),
        resource: formatted(row, "_msdyn_bookableresource_value"),
        description: text(row.msdyn_description),
        start: localDayKey(row.msdyn_startdatetime),
        end: localDayKey(row.msdyn_enddatetime),
        quantity: num(row.msdyn_quantity),
        amount: num(row.msdyn_amount) ?? 0,
        contingency: num(row.msdyn_budgetcontingency) ?? 0,
        budgetAmount: num(row.msdyn_budgetamount) ?? 0,
        actual: num(row.msdyn_actualamount) ?? 0,
        forecast: num(row.msdyn_forecastamount) ?? 0,
        forecastWithContingency: num(row.msdyn_forecastamountwithcontingency),
        standardVariance: num(row.msdyn_amountvariance),
        standardConsumption: num(row.msdyn_consumptionpercent),
        modifiedOn: instant(row.modifiedon),
        months: [],
    };
}

/** Month of a detail: its start date (Date Only); else msdyn_year and msdyn_month (1-12). */
function monthOf(row: Row): BudgetMonth | undefined {
    const start = dateOnlyKey(row.msdyn_startdate) ?? localDayKey(row.msdyn_startdate);
    const end = dateOnlyKey(row.msdyn_enddate) ?? localDayKey(row.msdyn_enddate);
    let index: number | undefined;
    if (start !== undefined) {
        const date = new Date(start);
        index = date.getUTCFullYear() * 12 + date.getUTCMonth();
    } else {
        const year = num(row.msdyn_year);
        const month = num(row.msdyn_month);
        if (year !== undefined && month !== undefined && month >= 1 && month <= 12) index = periodOf(year, month - 1).index;
    }
    if (index === undefined) return undefined;
    return {
        index, start, end,
        amount: num(row.msdyn_amount) ?? 0,
        actual: num(row.msdyn_actualamount) ?? 0,
        forecast: num(row.msdyn_forecastamount) ?? 0,
        quantity: num(row.msdyn_quantity) ?? 0,
    };
}

/** Adds a period to the months of a line (details of the same month are added up). */
function addMonth(months: Map<number, BudgetMonth>, month: BudgetMonth): void {
    const existing = months.get(month.index);
    if (!existing) {
        months.set(month.index, month);
        return;
    }
    existing.amount += month.amount;
    existing.actual += month.actual;
    existing.forecast += month.forecast;
    existing.quantity += month.quantity;
    if (month.start !== undefined && (existing.start === undefined || month.start < existing.start)) existing.start = month.start;
    if (month.end !== undefined && (existing.end === undefined || month.end > existing.end)) existing.end = month.end;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
    const result: T[][] = [];
    for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
    return result;
}

export class BudgetService {
    private readonly webApi: ComponentFramework.WebApi;

    constructor(webApi: ComponentFramework.WebApi) {
        this.webApi = webApi;
    }

    /** Project name, current budget and approved budget (axz_ columns are optional: the read is repeated without them). */
    public async loadProject(projectId: string): Promise<ProjectInfo> {
        const id = checkedId(projectId);
        let row: Row;
        try {
            row = await this.webApi.retrieveRecord("msdyn_project", id, `?$select=${PROJECT_SELECT},${PROJECT_APPROVED}`);
        } catch {
            row = await this.webApi.retrieveRecord("msdyn_project", id, `?$select=${PROJECT_SELECT}`);
        }
        return {
            name: text(row.msdyn_subject),
            currentBudgetId: guid(row._msdyn_budget_value),
            approvedBudget: num(row.axz_approvedbudget),
            approvedBudgetDate: localDayKey(row.axz_approvedbudgetdate),
        };
    }

    /** Budget versions of the project, newest first. */
    public async loadVersions(projectId: string): Promise<BudgetVersion[]> {
        const rows = await retrieveAll(this.webApi, "msdyn_budget", `?$select=${BUDGET_SELECT}&$filter=_msdyn_project_value eq ${checkedId(projectId)}`);
        return rows.map(versionOf).filter((version) => version.id !== "").sort(compareVersions);
    }

    /** Σ msdyn_budgetamount of the active cost lines of each version, in one aggregate query grouped by budget. */
    public async loadTotals(budgetIds: readonly string[]): Promise<Map<string, number>> {
        const totals = new Map<string, number>();
        if (budgetIds.length === 0) return totals;
        const values = budgetIds.map((id) => `<value>${checkedId(id)}</value>`).join("");
        const fetchXml = "<fetch aggregate=\"true\"><entity name=\"msdyn_budgetline\">"
            + "<attribute name=\"msdyn_budgetamount\" alias=\"total\" aggregate=\"sum\" />"
            + "<attribute name=\"msdyn_budget\" alias=\"budget\" groupby=\"true\" />"
            + `<filter><condition attribute="statecode" operator="eq" value="0" /><condition attribute="msdyn_module" operator="eq" value="${MODULE_COST}" />`
            + `<condition attribute="msdyn_budget" operator="in">${values}</condition></filter></entity></fetch>`;
        const result = await this.webApi.retrieveMultipleRecords("msdyn_budgetline", `?fetchXml=${encodeURIComponent(fetchXml)}`);
        for (const row of result.entities) {
            const id = guid(row.budget);
            if (id !== "") totals.set(id, num(row.total) ?? 0);
        }
        return totals;
    }

    /** Project, versions with their totals and EVM baseline. Only the project and the versions are required. */
    public async loadHeader(projectId: string): Promise<BudgetHeader> {
        const [project, versions, baseline] = await Promise.all([
            this.loadProject(projectId),
            this.loadVersions(projectId),
            this.guarded(() => loadBaseline(this.webApi, projectId)),
        ]);
        const totals = await this.guarded(() => this.loadTotals(versions.map((version) => version.id)));
        for (const version of versions) version.total = totals.value?.get(version.id) ?? (totals.value ? 0 : undefined);
        return { project, versions, totalsError: totals.error, baseline: baseline.value, baselineError: baseline.error };
    }

    /** Active cost lines of a version with their monthly distribution. The lines are required; the details add a warning. */
    public async loadLines(budgetId: string): Promise<LineLoad> {
        const query = (columns: string[]): string =>
            `?$select=${columns.join(",")}&$filter=_msdyn_budget_value eq ${checkedId(budgetId)} and statecode eq 0 and msdyn_module eq ${MODULE_COST}`;
        let rows: Row[];
        try {
            rows = await retrieveAll(this.webApi, "msdyn_budgetline", query([...LINE_COLUMNS, ...LINE_OPTIONAL]));
        } catch {
            rows = await retrieveAll(this.webApi, "msdyn_budgetline", query(LINE_COLUMNS));
        }
        const lines = rows.map(lineOf).filter((line) => line.id !== "");
        const details = await this.guarded(() => this.loadDetails(lines.map((line) => line.id)));
        const byLine = new Map<string, Map<number, BudgetMonth>>();
        for (const [lineId, month] of details.value ?? []) {
            let months = byLine.get(lineId);
            if (!months) {
                months = new Map<number, BudgetMonth>();
                byLine.set(lineId, months);
            }
            addMonth(months, month);
        }
        for (const line of lines) {
            line.months = Array.from(byLine.get(line.id)?.values() ?? []).sort((a, b) => a.index - b.index);
        }
        return { budgetId, lines, detailsError: details.error };
    }

    /** msdyn_budgetlinedetail rows of the lines, as (line id, month) pairs. */
    private async loadDetails(lineIds: readonly string[]): Promise<[string, BudgetMonth][]> {
        const pages = await mapLimited(chunks(lineIds, DETAIL_CHUNK), MAX_PARALLEL_READS, (ids) => {
            const filter = ids.map((id) => `_msdyn_budgetline_value eq ${checkedId(id)}`).join(" or ");
            return retrieveAll(this.webApi, "msdyn_budgetlinedetail", `?$select=${DETAIL_SELECT}&$filter=(${filter})`);
        });
        const result: [string, BudgetMonth][] = [];
        for (const row of pages.flat()) {
            const month = monthOf(row);
            const lineId = guid(row._msdyn_budgetline_value);
            if (month && lineId !== "") result.push([lineId, month]);
        }
        return result;
    }

    private async guarded<T>(task: () => Promise<T>): Promise<{ value?: T; error?: string }> {
        try {
            return { value: await task() };
        } catch (error: unknown) {
            return { error: messageOf(error) };
        }
    }
}
