import {
    BillingInput,
    ContractLineRecord,
    ContractRecord,
    EvmSnapshotRecord,
    MilestoneRecord,
    ProjectRecord,
    TaskRecord,
    progressScaleOf,
} from "./billing";
import { dayKey, guid, isGuid, num, parseDateOnly, text } from "./util";

const NEXT_LINK = "@odata.nextLink";
const MAX_PAGES = 500;
/** The Web API of the control already asks for the formatted values (Prefer: odata.include-annotations): they come in these keys. */
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const DEFAULT_CURRENCY = "EUR";
/** Contracts per query, so the filter stays short. */
const CONTRACT_CHUNK = 20;

const MILESTONE_BASE_SELECT = [
    "msdyn_contractlinescheduleofvalueid", "msdyn_name", "msdyn_milestonedate", "msdyn_amount", "msdyn_invoicestatus",
    "_msdyn_projecttask_value", "_msdyn_contract_value", "_msdyn_contractlineid_value",
].join(",");
/** Adds the SAP columns of the extension and the currency. Without them the standard select is used. */
const MILESTONE_SELECT = [MILESTONE_BASE_SELECT, "_transactioncurrencyid_value", "axz_sapposition", "axz_sapinvoicenumber"].join(",");

const LINE_SELECT = "salesorderdetailid,salesorderdetailname,extendedamount,msdyn_billingmethod,_salesorderid_value";

const CONTRACT_BASE_SELECT = "salesorderid,name,ordernumber,msdyn_psastate";
const CONTRACT_SELECT = [CONTRACT_BASE_SELECT, "axz_sapordernumber", "axz_customerordernumber", "axz_sappep"].join(",");

const PROJECT_BASE_SELECT = "msdyn_subject,msdyn_progress";
const PROJECT_SELECT = [PROJECT_BASE_SELECT, "axz_contractprice", "axz_contractnumber"].join(",");

const TASK_BASE_SELECT = "msdyn_projecttaskid,msdyn_subject,msdyn_progress,msdyn_finish";
const TASK_SELECT = [TASK_BASE_SELECT, "axz_pmpercentcomplete"].join(",");

const SNAPSHOT_SELECT = "axz_periodstart,axz_ev,axz_bac";

/** MaxValue of a numeric column from the metadata of the form (context.utils.getEntityMetadata). Null when it cannot be read. */
export type MaxValueReader = (entityName: string, attribute: string) => Promise<number | null>;

/** Everything the billing tab needs, plus the currency of the amounts. */
export interface BillingData extends BillingInput {
    currency: string;
}

function errorMessage(reason: unknown): string {
    return reason instanceof Error ? reason.message : String(reason);
}

/** The id goes into an OData filter: only a GUID is accepted. */
function checkedId(value: string): string {
    const id = guid(value);
    if (!isGuid(id)) throw new Error("Invalid record id.");
    return id;
}

function formatted(row: ComponentFramework.WebApi.Entity, field: string): string {
    return text(row[`${field}${FORMATTED}`]);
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

/** Runs the query with the columns of the extension; if it fails (columns not created yet), runs it again with the standard ones. */
async function withFallback<T>(full: () => Promise<T>, standard: () => Promise<T>, what: string): Promise<T> {
    try {
        return await full();
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: ${what} query with extension columns failed, retrying without them: ${errorMessage(reason)}`);
        return standard();
    }
}

function milestoneOf(row: ComponentFramework.WebApi.Entity): MilestoneRecord {
    return {
        id: guid(row.msdyn_contractlinescheduleofvalueid),
        name: text(row.msdyn_name),
        date: parseDateOnly(row.msdyn_milestonedate),
        amount: num(row.msdyn_amount),
        invoiceStatus: num(row.msdyn_invoicestatus),
        invoiceStatusLabel: formatted(row, "msdyn_invoicestatus"),
        taskId: guid(row._msdyn_projecttask_value),
        taskName: formatted(row, "_msdyn_projecttask_value"),
        contractId: guid(row._msdyn_contract_value),
        contractName: formatted(row, "_msdyn_contract_value"),
        contractLineId: guid(row._msdyn_contractlineid_value),
        sapPosition: text(row.axz_sapposition),
        sapInvoiceNumber: text(row.axz_sapinvoicenumber),
    };
}

/** Active billing milestones of the project, and the currency of the first one that has it. */
async function loadMilestones(webAPI: ComponentFramework.WebApi, projectId: string): Promise<{ milestones: MilestoneRecord[]; currencyId: string }> {
    const filter = `&$filter=_msdyn_project_value eq ${projectId} and statecode eq 0`;
    const rows = await withFallback(
        () => allRecords(webAPI, "msdyn_contractlinescheduleofvalue", `?$select=${MILESTONE_SELECT}${filter}`),
        () => allRecords(webAPI, "msdyn_contractlinescheduleofvalue", `?$select=${MILESTONE_BASE_SELECT}${filter}`),
        "milestone",
    );
    const currencyId = rows.map((row) => guid(row._transactioncurrencyid_value)).find((id) => id !== "") ?? "";
    return { milestones: rows.map(milestoneOf).filter((item) => item.id !== ""), currencyId };
}

/** Contract lines (salesorderdetail) of the project. */
async function loadContractLines(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ContractLineRecord[]> {
    const rows = await allRecords(webAPI, "salesorderdetail", `?$select=${LINE_SELECT}&$filter=_msdyn_project_value eq ${projectId}`);
    return rows.map((row) => ({
        id: guid(row.salesorderdetailid),
        name: text(row.salesorderdetailname),
        amount: num(row.extendedamount),
        billingMethod: num(row.msdyn_billingmethod),
        billingMethodLabel: formatted(row, "msdyn_billingmethod"),
        contractId: guid(row._salesorderid_value),
        contractName: formatted(row, "_salesorderid_value"),
    })).filter((line) => line.id !== "");
}

function contractOf(row: ComponentFramework.WebApi.Entity): ContractRecord {
    return {
        id: guid(row.salesorderid),
        name: text(row.name),
        orderNumber: text(row.ordernumber),
        stateLabel: formatted(row, "msdyn_psastate"),
        sapOrderNumber: text(row.axz_sapordernumber),
        customerOrderNumber: text(row.axz_customerordernumber),
        sapPep: text(row.axz_sappep),
    };
}

/** Project contracts (salesorder) by id. Empty when they cannot be read: the tab still works without their data. */
async function loadContracts(webAPI: ComponentFramework.WebApi, ids: string[]): Promise<ContractRecord[]> {
    const valid = Array.from(new Set(ids.filter(isGuid)));
    const contracts: ContractRecord[] = [];
    try {
        for (let start = 0; start < valid.length; start += CONTRACT_CHUNK) {
            const filter = `&$filter=${valid.slice(start, start + CONTRACT_CHUNK).map((id) => `salesorderid eq ${id}`).join(" or ")}`;
            const rows = await withFallback(
                () => allRecords(webAPI, "salesorder", `?$select=${CONTRACT_SELECT}${filter}`),
                () => allRecords(webAPI, "salesorder", `?$select=${CONTRACT_BASE_SELECT}${filter}`),
                "contract",
            );
            contracts.push(...rows.map(contractOf));
        }
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: contract query failed: ${errorMessage(reason)}`);
        return [];
    }
    return contracts.filter((contract) => contract.id !== "");
}

/** Name, contract price and progress of the project. Empty values when it cannot be read. */
async function loadProject(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ProjectRecord> {
    try {
        const row = await withFallback(
            () => webAPI.retrieveRecord("msdyn_project", projectId, `?$select=${PROJECT_SELECT}`),
            () => webAPI.retrieveRecord("msdyn_project", projectId, `?$select=${PROJECT_BASE_SELECT}`),
            "project",
        );
        return {
            name: text(row.msdyn_subject),
            contractPrice: num(row.axz_contractprice),
            contractNumber: text(row.axz_contractnumber),
            progress: num(row.msdyn_progress),
        };
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: project query failed: ${errorMessage(reason)}`);
        return { name: "", contractPrice: null, contractNumber: "", progress: null };
    }
}

/** Tasks of the project with their progress. */
async function loadTasks(webAPI: ComponentFramework.WebApi, projectId: string): Promise<TaskRecord[]> {
    const filter = `&$filter=_msdyn_project_value eq ${projectId}`;
    const rows = await withFallback(
        () => allRecords(webAPI, "msdyn_projecttask", `?$select=${TASK_SELECT}${filter}`),
        () => allRecords(webAPI, "msdyn_projecttask", `?$select=${TASK_BASE_SELECT}${filter}`),
        "task",
    );
    return rows.map((row) => ({
        id: guid(row.msdyn_projecttaskid),
        name: text(row.msdyn_subject),
        progress: num(row.msdyn_progress),
        pmPercent: num(row.axz_pmpercentcomplete),
        finish: dayKey(row.msdyn_finish),
    })).filter((task) => task.id !== "");
}

/** Latest EVM snapshot of the project. Null when there is none or it cannot be read. */
async function loadLatestSnapshot(webAPI: ComponentFramework.WebApi, projectId: string): Promise<EvmSnapshotRecord | null> {
    try {
        const response = await webAPI.retrieveMultipleRecords(
            "axz_evmsnapshot",
            `?$select=${SNAPSHOT_SELECT}&$filter=_axz_projectid_value eq ${projectId}&$orderby=axz_periodstart desc&$top=1`,
        );
        const row = response.entities[0];
        if (!row) return null;
        return { periodStart: dayKey(row.axz_periodstart), ev: num(row.axz_ev), bac: num(row.axz_bac) };
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: EVM snapshot query failed: ${errorMessage(reason)}`);
        return null;
    }
}

/** ISO code of a currency (transactioncurrency). EUR when there is none or it cannot be read. */
async function loadCurrency(webAPI: ComponentFramework.WebApi, currencyId: string): Promise<string> {
    if (!isGuid(currencyId)) return DEFAULT_CURRENCY;
    try {
        const row = await webAPI.retrieveRecord("transactioncurrency", currencyId, "?$select=isocurrencycode");
        const code = text(row.isocurrencycode).trim().toUpperCase();
        return /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY;
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: currency query failed: ${errorMessage(reason)}`);
        return DEFAULT_CURRENCY;
    }
}

async function safeMaxValue(readMax: MaxValueReader, entityName: string, attribute: string): Promise<number | null> {
    try {
        return await readMax(entityName, attribute);
    } catch (reason: unknown) {
        console.warn(`ProjectBilling: metadata of ${entityName}.${attribute} could not be read: ${errorMessage(reason)}`);
        return null;
    }
}

/**
 * Reads the billing data of a project: milestones, contract lines and contracts, project, tasks and the latest EVM snapshot. The
 * scale of msdyn_progress (fraction or 0-100) comes from the MaxValue of the metadata; without metadata it is guessed from the values.
 */
export async function loadBillingData(webAPI: ComponentFramework.WebApi, projectId: string, readMax: MaxValueReader): Promise<BillingData> {
    const id = checkedId(projectId);
    const [milestoneResult, lines, project, tasks, snapshot, taskMax, projectMax] = await Promise.all([
        loadMilestones(webAPI, id),
        loadContractLines(webAPI, id),
        loadProject(webAPI, id),
        loadTasks(webAPI, id),
        loadLatestSnapshot(webAPI, id),
        safeMaxValue(readMax, "msdyn_projecttask", "msdyn_progress"),
        safeMaxValue(readMax, "msdyn_project", "msdyn_progress"),
    ]);
    const contractIds = [...lines.map((line) => line.contractId), ...milestoneResult.milestones.map((item) => item.contractId)];
    const [contracts, currency] = await Promise.all([
        loadContracts(webAPI, contractIds),
        loadCurrency(webAPI, milestoneResult.currencyId),
    ]);
    return {
        project,
        milestones: milestoneResult.milestones,
        lines,
        contracts,
        tasks,
        snapshot,
        taskScale: progressScaleOf(taskMax, tasks.map((task) => task.progress)),
        // Without the metadata of the project, the scale of the tasks is the best guess (same column in both tables).
        projectScale: progressScaleOf(projectMax ?? taskMax, [project.progress]),
        currency,
    };
}
