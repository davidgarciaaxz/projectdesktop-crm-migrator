import { CLASS_EXPENSE, CLASS_MATERIAL, EstimateRow, TYPE_COST } from "./model";

const ENTITY = "msdyn_estimateline";
const PAGE_SIZE = 5000;
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";

const SELECT = [
    "msdyn_estimatelineid", "msdyn_amount", "msdyn_startdatetime", "msdyn_enddatetime", "msdyn_transactionclassification",
    "msdyn_transactiontypecode", "msdyn_productdisplayname", "msdyn_writeinproductdescription", "msdyn_quantity", "msdyn_price",
    "_msdyn_task_value", "_msdyn_estimate_value",
].join(",");

type Entity = ComponentFramework.WebApi.Entity;

// Local calendar day: the UTC value "2027-06-22T22:00:00Z" is 23/06/2027 in Madrid.
function toLocalDay(value: unknown): Date | null {
    if (typeof value !== "string" || value === "") return null;
    const parsed = new Date(value);
    if (isNaN(parsed.getTime())) return null;
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

function toRow(entity: Entity, noTaskLabel: string): EstimateRow | null {
    const date = toLocalDay(entity.msdyn_startdatetime);
    if (date === null) return null;
    const classification = entity.msdyn_transactionclassification as number;
    return {
        id: entity.msdyn_estimatelineid as string,
        amount: Number(entity.msdyn_amount ?? 0),
        date,
        // TODO: repartir por msdyn_estimateperdaylines si endDate > date.
        endDate: toLocalDay(entity.msdyn_enddatetime),
        kind: classification === CLASS_MATERIAL ? "Material" : "Expense",
        isCost: entity.msdyn_transactiontypecode === TYPE_COST,
        product: (entity.msdyn_productdisplayname as string | null) ?? (entity.msdyn_writeinproductdescription as string | null) ?? "—",
        task: (entity["_msdyn_task_value" + FORMATTED] as string | undefined) ?? noTaskLabel,
        taskId: (entity._msdyn_task_value as string | null) ?? null,
        estimateId: (entity._msdyn_estimate_value as string | null) ?? null,
        quantity: Number(entity.msdyn_quantity ?? 0),
        price: Number(entity.msdyn_price ?? 0),
    };
}

export async function loadEstimateRows(webAPI: ComponentFramework.WebApi, projectId: string, noTaskLabel: string): Promise<EstimateRow[]> {
    if (!GUID_PATTERN.test(projectId)) throw new Error("Invalid project id");
    const classFilter = `msdyn_transactionclassification eq ${CLASS_MATERIAL} or msdyn_transactionclassification eq ${CLASS_EXPENSE}`;
    let options: string | undefined = `?$select=${SELECT}&$filter=_msdyn_project_value eq ${projectId} and (${classFilter})`;
    const rows: EstimateRow[] = [];
    while (options !== undefined) {
        const page: ComponentFramework.WebApi.RetrieveMultipleResponse = await webAPI.retrieveMultipleRecords(ENTITY, options, PAGE_SIZE);
        page.entities.forEach((entity) => {
            const row = toRow(entity, noTaskLabel);
            if (row !== null) rows.push(row);
        });
        const next: string | undefined = page.nextLink;
        options = next ? next.substring(next.indexOf("?")) : undefined;
    }
    return rows;
}
