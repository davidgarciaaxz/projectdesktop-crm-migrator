import { ThresholdInput, dayKey, num, text } from "./metrics";
import { DEFAULT_CURRENCY, ProgramBundle, ProgramInfo, ProgramProject, SnapshotInput } from "./models";

const PAGE_CAP = 40;
const BATCH_SIZE = 50;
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

function currencyOf(row: Record<string, unknown>): string {
    const code = text(record(row.transactioncurrencyid).isocurrencycode).toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : "";
}

/** Active projects of the program and the most frequent currency among them. */
async function loadProjects(
    webAPI: ComponentFramework.WebApi, programId: string,
): Promise<{ projects: ProgramProject[]; currency: string }> {
    const query = `?$select=msdyn_projectid,msdyn_subject&$filter=_axz_programid_value eq ${programId} and statecode eq 0`
        + "&$expand=transactioncurrencyid($select=isocurrencycode)&$orderby=msdyn_subject asc";
    const rows = await allRecords(webAPI, "msdyn_project", query);
    const counts = new Map<string, number>();
    for (const row of rows) {
        const code = currencyOf(row);
        if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_CURRENCY;
    const projects = rows
        .map((row) => ({ id: guid(row.msdyn_projectid), name: text(row.msdyn_subject) }))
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

export async function loadProgramBundle(webAPI: ComponentFramework.WebApi, programId: string): Promise<ProgramBundle> {
    const [program, projectData, thresholds] = await Promise.all([
        loadProgramInfo(webAPI, programId),
        loadProjects(webAPI, programId),
        loadThresholds(webAPI),
    ]);
    const snapshots = projectData.projects.length > 0
        ? await loadSnapshots(webAPI, projectData.projects.map((project) => project.id))
        : [];
    return { program, projects: projectData.projects, snapshots, currency: projectData.currency, thresholds };
}
