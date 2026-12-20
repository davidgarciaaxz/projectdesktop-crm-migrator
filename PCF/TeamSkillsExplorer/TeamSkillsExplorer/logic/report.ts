import { Person, Skill, TeamData } from "../data/model";
import { GetString, fill, readStored, resourceTypeLabel } from "../components/util";
import { FilterState, NO_CATEGORY_KEY, NO_UNIT_KEY, matchesFilters, sortPeople } from "./filters";
import { MATRIX_PREFS_KEY, MatrixRow, SkillLookup, buildColumns, buildLookup, buildRows, countExperts, parseMatrixPrefs, sanitizeColumns } from "./matrix";
import { RoleBar, SkillStat, TeamMapKpis, buildBubbles, buildKpis, buildRiskRows, buildRoleBars, buildSkillStats } from "./teamMap";

/** Number of skill columns of each block of the printed skills matrix. */
export const PRINT_MATRIX_BLOCK = 20;

export interface FilterLine {
    label: string;
    value: string;
}

export interface ReportInput {
    /** Data with the occupancy already merged into the people. */
    data: TeamData;
    filters: FilterState;
    search: string;
    expertLevel: number;
    locale: string;
    getString: GetString;
    generatedAt: Date;
}

/** Everything the Excel file and the PDF need, calculated over the current filtered list. */
export interface ReportModel {
    generatedAt: Date;
    expertLevel: number;
    freeCapacityThreshold: number;
    /** Filtered people in the order of the directory. */
    people: Person[];
    /** Filtered people by name (rows of the skills matrix). */
    matrixPeople: Person[];
    /** Visible columns of the skills matrix (the selection of the matrix tab). */
    columns: Skill[];
    lookup: SkillLookup;
    /** Distinct experts per visible column. */
    experts: Map<string, number>;
    /** Statistics of every catalogue skill over the filtered people. */
    stats: SkillStat[];
    kpis: TeamMapKpis;
    roleBars: RoleBar[];
    /** Skills at risk (0 or 1 experts). */
    riskRows: SkillStat[];
    /** Skills that at least one person has, most people first. */
    heldSkills: SkillStat[];
    filterLines: FilterLine[];
    /** Occupancy period (null while unknown). */
    period: { start: Date; end: Date } | null;
}

/** Human readable list of the filters and the search that are applied (empty when there are none). */
export function describeFilters(data: TeamData, filters: FilterState, search: string, getString: GetString): FilterLine[] {
    const lines: FilterLine[] = [];
    const query = search.trim();
    if (query !== "") lines.push({ label: getString("SearchLabel"), value: query });
    if (filters.roles.length > 0) {
        const names = filters.roles.map((id) => data.roles.find((role) => role.id === id)?.name ?? "");
        lines.push({ label: getString("FilterRole"), value: names.filter((name) => name !== "").join(", ") });
    }
    if (filters.skills.length > 0) {
        const items = filters.skills.map((condition) => {
            const name = data.skills.find((skill) => skill.id === condition.skillId)?.name ?? "";
            if (condition.minLevel === null) return `${name} (${getString("AnyLevel")})`;
            return fill(getString("SkillConditionMin"), name, String(condition.minLevel));
        });
        lines.push({ label: getString("FilterSkills"), value: items.join(", ") });
    }
    if (filters.categories.length > 0) {
        const items = filters.categories.map((key) => (key === NO_CATEGORY_KEY ? getString("NoCategory") : key));
        lines.push({ label: getString("FilterCategory"), value: items.join(", ") });
    }
    if (filters.unit !== "") {
        const unit = filters.unit === NO_UNIT_KEY ? getString("NoUnit") : data.units.find((item) => item.id === filters.unit)?.name ?? "";
        lines.push({ label: getString("FilterUnit"), value: unit });
    }
    if (filters.types.length > 0) {
        lines.push({ label: getString("FilterType"), value: filters.types.map((type) => resourceTypeLabel(type, getString)).join(", ") });
    }
    if (filters.onlyFreeCapacity) {
        lines.push({ label: getString("FilterWorkload"), value: fill(getString("FilterFreeCapacity"), String(filters.freeCapacityThreshold)) });
    }
    return lines;
}

function isPersonRow(row: MatrixRow): row is Extract<MatrixRow, { kind: "person" }> {
    return row.kind === "person";
}

export function buildReport(input: ReportInput): ReportModel {
    const { data, filters, search, expertLevel, locale, getString, generatedAt } = input;
    const people = sortPeople(data.people.filter((person) => matchesFilters(person, filters, search)), filters, locale);
    const lookup = buildLookup(people);
    const prefs = parseMatrixPrefs(readStored(MATRIX_PREFS_KEY));
    const conditionIds = filters.skills.map((condition) => condition.skillId);
    const columns = buildColumns(data.skills, sanitizeColumns(prefs.columns, data.skills), conditionIds);
    const matrixPeople = buildRows(people, lookup, "person", null, locale).filter(isPersonRow).map((row) => row.person);
    const stats = buildSkillStats(people, data.catalogue, expertLevel, locale);
    let period: ReportModel["period"] = null;
    for (const person of people) {
        const workload = person.workload;
        if (workload.status === "ready") {
            period = { start: workload.periodStart, end: workload.periodEnd };
            break;
        }
    }
    return {
        generatedAt,
        expertLevel,
        freeCapacityThreshold: filters.freeCapacityThreshold,
        people,
        matrixPeople,
        columns,
        lookup,
        experts: countExperts(people, columns.map((skill) => skill.id), expertLevel),
        stats,
        kpis: buildKpis(people, data, stats),
        roleBars: buildRoleBars(people, getString("NoRoles"), locale),
        riskRows: buildRiskRows(stats, locale),
        heldSkills: buildBubbles(stats, locale).map((bubble) => bubble.stat),
        filterLines: describeFilters(data, filters, search, getString),
        period,
    };
}

/** Occupancy figures of a person; null when they are not known (loading, error or no capacity). */
export function workloadFigures(person: Person): { percent: number | null; capacity: number | null; load: number | null } {
    const workload = person.workload;
    if (workload.status !== "ready") return { percent: null, capacity: null, load: null };
    return { percent: workload.percent, capacity: workload.capacityHours, load: workload.loadHours };
}

/** Skills of a person as "Name (3 · Good)", or "Name (No level)" when assigned without level. */
export function skillLabels(person: Person, separator: string, noLevel: string): string[] {
    return person.skills.map((skill) => `${skill.name} (${skill.level ? `${skill.level.value}${separator}${skill.level.name}` : noLevel})`);
}

/** Local date with the format of the user's locale. */
export function formatDay(locale: string, date: Date): string {
    try {
        return new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    } catch {
        return date.toLocaleDateString();
    }
}

export function formatPeriod(locale: string, period: ReportModel["period"], dash: string): string {
    return period ? `${formatDay(locale, period.start)} – ${formatDay(locale, period.end)}` : dash;
}

/** "No expert", "Single expert" or "OK" according to the number of experts of a skill. */
export function skillSituation(expertCount: number, getString: GetString): string {
    if (expertCount === 0) return getString("TeamMapNoExpert");
    return expertCount === 1 ? getString("TeamMapSingleExpert") : getString("SkillSituationOk");
}
