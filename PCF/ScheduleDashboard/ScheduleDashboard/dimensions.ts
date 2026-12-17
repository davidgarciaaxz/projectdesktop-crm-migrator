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
    return [...groups.values()].sort((a, b) => {
        if (a.key === UNASSIGNED_KEY) return b.key === UNASSIGNED_KEY ? 0 : 1;
        if (b.key === UNASSIGNED_KEY) return -1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
}
