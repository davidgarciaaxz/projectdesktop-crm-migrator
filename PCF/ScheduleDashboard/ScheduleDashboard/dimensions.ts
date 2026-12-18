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
