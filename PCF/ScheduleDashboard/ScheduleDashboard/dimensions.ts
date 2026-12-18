import { TrendSnapshot } from "./schedule";

export interface PortfolioDimension {
    key: string;
    column: string;
    labelEn: string;
    labelEs: string;
}

/** Grouping dimensions of the portfolio table. Adding one is adding a line here (the column must be in the view). */
export const PORTFOLIO_DIMENSIONS: PortfolioDimension[] = [
    { key: "portfolio", column: "axz_portfolioid", labelEn: "Portfolio", labelEs: "Portfolio" },
    { key: "company", column: "axz_companyid", labelEn: "Company", labelEs: "Sociedad" },
    { key: "sector", column: "axz_sectorid", labelEn: "Sector", labelEs: "Sector" },
    { key: "domain", column: "axz_domainid", labelEn: "Domain", labelEs: "Dominio" },
    { key: "subdomain", column: "axz_subdomainid", labelEn: "Subdomain", labelEs: "Subdominio" },
    { key: "projectManager", column: "msdyn_projectmanager", labelEn: "Project manager", labelEs: "Jefe de proyecto" },
];

export type DimensionValue = { id: string; name: string } | null;

export const UNASSIGNED_KEY = "__unassigned__";
export const UNASSIGNED_NAME = "(Sin asignar)";

export interface ProjectGroup<T> {
    key: string;
    name: string;
    projects: T[];
}

/** Groups by value id, sorted by name; the group without value ("(Sin asignar)") is always last. Project order is kept inside each group. */
export function groupProjects<T>(projects: T[], getValue: (project: T) => DimensionValue): ProjectGroup<T>[] {
    const groups = new Map<string, ProjectGroup<T>>();
    for (const project of projects) {
        const value = getValue(project);
        const key = value ? value.id : UNASSIGNED_KEY;
        let group = groups.get(key);
        if (!group) {
            group = { key, name: value ? value.name : UNASSIGNED_NAME, projects: [] };
            groups.set(key, group);
        }
        group.projects.push(project);
    }
    return [...groups.values()].sort(compareEntries);
}

/** Selected keys per dimension key: value id or UNASSIGNED_KEY. A dimension without selection does not filter. */
export type DimensionFilters = Record<string, string[]>;

export interface DimensionOption {
    key: string;
    name: string;
    count: number;
}

/** Sorted by name, the "(Sin asignar)" entry always last. */
function compareEntries(a: { key: string; name: string }, b: { key: string; name: string }): number {
    if (a.key === UNASSIGNED_KEY) return b.key === UNASSIGNED_KEY ? 0 : 1;
    if (b.key === UNASSIGNED_KEY) return -1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/** Distinct values of one dimension present in the list, with the number of projects of each; "(Sin asignar)" only if some project has none. */
export function dimensionOptions<T>(projects: T[], dimKey: string, getDims: (project: T) => Record<string, DimensionValue>): DimensionOption[] {
    const options = new Map<string, DimensionOption>();
    for (const project of projects) {
        const value = getDims(project)[dimKey] ?? null;
        const key = value ? value.id : UNASSIGNED_KEY;
        const option = options.get(key);
        if (option) option.count++;
        else options.set(key, { key, name: value ? value.name : UNASSIGNED_NAME, count: 1 });
    }
    return [...options.values()].sort(compareEntries);
}

/** OR inside a dimension, AND between dimensions. */
export function applyDimensionFilters<T>(
    projects: T[],
    filters: DimensionFilters,
    getDims: (project: T) => Record<string, DimensionValue>,
): T[] {
    const active = Object.entries(filters).filter(([, keys]) => keys.length > 0);
    if (active.length === 0) return projects;
    return projects.filter((project) => {
        const dims = getDims(project);
        return active.every(([dimKey, keys]) => {
            const value = dims[dimKey] ?? null;
            return keys.includes(value ? value.id : UNASSIGNED_KEY);
        });
    });
}

/** Cost values of the latest EVM snapshot of a project. */
export interface SnapshotValues {
    pv: number;
    ev: number;
    ac: number;
}

/** Latest active snapshot (most recent cutoff, then month) of each project; null values count as 0. */
export function lastSnapshotByProject(snapshots: TrendSnapshot[]): Map<string, SnapshotValues> {
    const best = new Map<string, { order: string; values: SnapshotValues }>();
    for (const snapshot of snapshots) {
        const order = `${snapshot.cutoff ?? ""}|${snapshot.periodStart}`;
        const current = best.get(snapshot.projectId);
        if (!current || order > current.order) {
            best.set(snapshot.projectId, { order, values: { pv: snapshot.pv ?? 0, ev: snapshot.ev ?? 0, ac: snapshot.ac ?? 0 } });
        }
    }
    const result = new Map<string, SnapshotValues>();
    for (const [projectId, entry] of best) result.set(projectId, entry.values);
    return result;
}

export interface SummaryProject {
    id: string;
    lastSpi: number | null;
    lastCpi: number | null;
    lastCutoff: string | null;
    tasks: number | null;
    milestones: number | null;
}

export interface GroupSummary {
    count: number;
    overdueTasks: number;
    overdueMilestones: number;
    /** Projects without a last EVM cutoff (same rule as the "Projects without EVM snapshot" card). */
    withoutCutoff: number;
    spi: number | null;
    cpi: number | null;
    /** True when the snapshots were not available and spi/cpi are the simple average of the last values of each project. */
    approx: boolean;
    /** Projects with a snapshot (with approx, projects with a last CPI or SPI). */
    projectsWithSnapshot: number;
}

function average(values: number[]): number | null {
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Pure: summary of a group. SPI = ΣEV/ΣPV over the projects with PV > 0; CPI = ΣEV/ΣAC over the projects with AC > 0 (same rule as the
 * Trend tab). Without snapshots (null) it falls back to the simple average of the last CPI/SPI of each project and sets approx.
 */
export function groupSummary(projects: SummaryProject[], lastSnapshotByProject: Map<string, SnapshotValues> | null): GroupSummary {
    let overdueTasks = 0;
    let overdueMilestones = 0;
    let withoutCutoff = 0;
    let evPlanned = 0;
    let pv = 0;
    let evCosted = 0;
    let ac = 0;
    let withSnapshot = 0;
    for (const project of projects) {
        overdueTasks += project.tasks ?? 0;
        overdueMilestones += project.milestones ?? 0;
        if (project.lastCutoff === null) withoutCutoff++;
        const snapshot = lastSnapshotByProject?.get(project.id);
        if (!snapshot) continue;
        withSnapshot++;
        if (snapshot.pv > 0) {
            pv += snapshot.pv;
            evPlanned += snapshot.ev;
        }
        if (snapshot.ac > 0) {
            ac += snapshot.ac;
            evCosted += snapshot.ev;
        }
    }
    const base = { count: projects.length, overdueTasks, overdueMilestones, withoutCutoff };
    if (lastSnapshotByProject === null) {
        const spis = projects.flatMap((project) => (project.lastSpi === null ? [] : [project.lastSpi]));
        const cpis = projects.flatMap((project) => (project.lastCpi === null ? [] : [project.lastCpi]));
        const withValue = projects.filter((project) => project.lastSpi !== null || project.lastCpi !== null).length;
        return { ...base, spi: average(spis), cpi: average(cpis), approx: true, projectsWithSnapshot: withValue };
    }
    return {
        ...base,
        spi: pv > 0 ? evPlanned / pv : null,
        cpi: ac > 0 ? evCosted / ac : null,
        approx: false,
        projectsWithSnapshot: withSnapshot,
    };
}
