import { isGuid } from "./api";

// Logic copied (not imported) from PCF/ProjectFinancialForecast/src/dataService.ts so both controls give the same cost total.
const ENTITY = "msdyn_estimateline";
const PAGE_SIZE = 5000;
const CLASS_MATERIAL = 192350002;
const CLASS_EXPENSE = 192350001;
const TYPE_COST = 192350000;
const MEASURE_COST = 1;
const GRANULARITY_MONTH = 1;
const FORECAST_FUNCTION = "Microsoft.Dynamics.CRM.axz_GetFinancialForecast";
const PERIOD_PATTERN = /^\d{4}-\d{2}$/;
export const MAX_PARALLEL_PROJECTS = 4;

/** Financial forecast (cost) of one project: labour from the plan + materials and expenses estimate lines. */
export interface ProjectForecast {
    total: number;
    /** Error of the labour API when it failed (the total then only has materials and expenses); null otherwise. */
    labourError: string | null;
}

interface LabourItem {
    period?: string | null;
    amount?: number | string | null;
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function amountOf(value: unknown): number {
    const amount = Number(value ?? 0);
    return Number.isFinite(amount) ? amount : 0;
}

async function readErrorMessage(response: Response): Promise<string> {
    try {
        const body = (await response.json()) as { error?: { message?: string } };
        if (body.error?.message) return body.error.message;
    } catch {
        // The body is not JSON; fall back to the HTTP status.
    }
    return `HTTP ${response.status} ${response.statusText}`.trim();
}

/** Whole-project planned labour cost: sum of the amount of every monthly row returned by axz_GetFinancialForecast (Measure = 1). */
async function loadLabourTotal(projectId: string): Promise<number> {
    // context.webAPI does not support functions, so the bound function is called with a same-origin fetch.
    const url = `/api/data/v9.2/msdyn_projects(${projectId})/${FORECAST_FUNCTION}(Measure=${MEASURE_COST},Granularity=${GRANULARITY_MONTH})`;
    const response = await fetch(url, {
        method: "GET",
        headers: { "Accept": "application/json", "OData-Version": "4.0", "OData-MaxVersion": "4.0" },
        credentials: "same-origin",
    });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const body = (await response.json()) as { ResultJson?: string };
    if (typeof body.ResultJson !== "string" || body.ResultJson === "") return 0;
    const rows = (JSON.parse(body.ResultJson) as { rows?: LabourItem[] }).rows ?? [];
    return rows.reduce((sum, item) => (PERIOD_PATTERN.test(item.period ?? "") ? sum + amountOf(item.amount) : sum), 0);
}

function hasStartDate(value: unknown): boolean {
    return typeof value === "string" && value !== "" && !isNaN(new Date(value).getTime());
}

/** Materials and expenses: cost estimate lines of the project (msdyn_amount), skipping lines without start date like the reference control. */
async function loadMaterialsTotal(webAPI: ComponentFramework.WebApi, projectId: string): Promise<number> {
    const classFilter = `msdyn_transactionclassification eq ${CLASS_MATERIAL} or msdyn_transactionclassification eq ${CLASS_EXPENSE}`;
    const select = "msdyn_amount,msdyn_startdatetime,msdyn_transactiontypecode";
    let options: string | undefined = `?$select=${select}&$filter=_msdyn_project_value eq ${projectId} and (${classFilter})`;
    let total = 0;
    while (options !== undefined) {
        const page: ComponentFramework.WebApi.RetrieveMultipleResponse = await webAPI.retrieveMultipleRecords(ENTITY, options, PAGE_SIZE);
        for (const entity of page.entities) {
            if (hasStartDate(entity.msdyn_startdatetime) && entity.msdyn_transactiontypecode === TYPE_COST) total += amountOf(entity.msdyn_amount);
        }
        const next: string | undefined = page.nextLink;
        options = next ? next.substring(next.indexOf("?")) : undefined;
    }
    return total;
}

async function loadProjectForecast(webAPI: ComponentFramework.WebApi, projectId: string): Promise<ProjectForecast> {
    if (!isGuid(projectId)) throw new Error("Invalid project id");
    const labour = loadLabourTotal(projectId).then(
        (total) => ({ total, error: null as string | null }),
        (error: unknown) => ({ total: 0, error: errorText(error) }),
    );
    const [labourResult, materials] = await Promise.all([labour, loadMaterialsTotal(webAPI, projectId)]);
    return { total: labourResult.total + materials, labourError: labourResult.error };
}

/**
 * Financial forecast of each project, at most MAX_PARALLEL_PROJECTS at a time. A labour API failure only marks the project;
 * a failure reading the estimate lines rejects the whole load.
 */
export async function loadFinancialForecasts(
    webAPI: ComponentFramework.WebApi, projectIds: string[], onProgress: (done: number, total: number) => void, isCancelled: () => boolean,
): Promise<Map<string, ProjectForecast>> {
    const result = new Map<string, ProjectForecast>();
    let next = 0;
    let done = 0;
    let failure: unknown = null;
    const worker = async (): Promise<void> => {
        while (failure === null && !isCancelled() && next < projectIds.length) {
            const projectId = projectIds[next++];
            try {
                result.set(projectId, await loadProjectForecast(webAPI, projectId));
                done += 1;
                onProgress(done, projectIds.length);
            } catch (error) {
                failure = error ?? new Error("Unknown error");
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_PROJECTS, projectIds.length) }, () => worker()));
    if (failure !== null) throw failure instanceof Error ? failure : new Error(errorText(failure));
    return result;
}
