import { Person, TeamData } from "../data/model";

export const NO_CATEGORY_KEY = "__no_category__";
export const NO_UNIT_KEY = "__no_unit__";

export interface SkillCondition {
    skillId: string;
    /** Minimum rating value; null = any level (the skill only has to be assigned). */
    minLevel: number | null;
}

export interface FilterState {
    roles: string[];
    /** All conditions must be met (AND). */
    skills: SkillCondition[];
    categories: string[];
    /** Organizational unit id, NO_UNIT_KEY or "" for all. */
    unit: string;
    types: number[];
    /** Only people whose occupancy of the next 4 weeks is below the threshold (no data, no capacity or error exclude the person). */
    onlyFreeCapacity: boolean;
    /** Occupancy % below which a person has free capacity. Comes from the control property, it is not stored. */
    freeCapacityThreshold: number;
}

export type FilterGroup = "roles" | "skills" | "categories" | "unit" | "types";

export const DEFAULT_FREE_CAPACITY_THRESHOLD = 85;

export const EMPTY_FILTERS: FilterState = {
    roles: [], skills: [], categories: [], unit: "", types: [], onlyFreeCapacity: false, freeCapacityThreshold: DEFAULT_FREE_CAPACITY_THRESHOLD,
};

export function hasActiveFilters(filters: FilterState): boolean {
    return filters.roles.length > 0 || filters.skills.length > 0 || filters.categories.length > 0
        || filters.unit !== "" || filters.types.length > 0 || filters.onlyFreeCapacity;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Reads the stored filters defensively: anything unexpected falls back to the empty filter. */
export function parseFilters(raw: string | null): FilterState {
    if (!raw) return EMPTY_FILTERS;
    try {
        const data = JSON.parse(raw) as Partial<Record<keyof FilterState, unknown>> | null;
        if (!data || typeof data !== "object") return EMPTY_FILTERS;
        const skills: SkillCondition[] = [];
        if (Array.isArray(data.skills)) {
            for (const item of data.skills as unknown[]) {
                const condition = item as Partial<SkillCondition> | null;
                if (condition && typeof condition.skillId === "string") {
                    skills.push({ skillId: condition.skillId, minLevel: typeof condition.minLevel === "number" ? condition.minLevel : null });
                }
            }
        }
        return {
            roles: stringList(data.roles),
            skills,
            categories: stringList(data.categories),
            unit: typeof data.unit === "string" ? data.unit : "",
            types: Array.isArray(data.types) ? data.types.filter((item): item is number => typeof item === "number") : [],
            onlyFreeCapacity: data.onlyFreeCapacity === true,
            freeCapacityThreshold: DEFAULT_FREE_CAPACITY_THRESHOLD,
        };
    } catch {
        return EMPTY_FILTERS;
    }
}

/** Drops stored selections that no longer exist in the loaded data (a deleted role or skill would hide everybody). */
export function sanitizeFilters(filters: FilterState, data: TeamData): FilterState {
    const roleIds = new Set(data.roles.map((role) => role.id));
    const skillIds = new Set(data.skills.map((skill) => skill.id));
    const unitIds = new Set(data.units.map((unit) => unit.id));
    const categories = new Set([...data.categories, NO_CATEGORY_KEY]);
    const types = new Set(data.resourceTypes);
    const unit = filters.unit === "" || filters.unit === NO_UNIT_KEY || unitIds.has(filters.unit) ? filters.unit : "";
    return {
        roles: filters.roles.filter((id) => roleIds.has(id)),
        skills: filters.skills.filter((condition) => skillIds.has(condition.skillId)),
        categories: filters.categories.filter((code) => categories.has(code)),
        unit,
        types: filters.types.filter((type) => types.has(type)),
        onlyFreeCapacity: filters.onlyFreeCapacity,
        freeCapacityThreshold: filters.freeCapacityThreshold,
    };
}

export function categoryKey(person: Person): string {
    return person.category ?? NO_CATEGORY_KEY;
}

export function unitKey(person: Person): string {
    return person.unitId ?? NO_UNIT_KEY;
}

/** True when the occupancy is known, the person has capacity and the occupancy is below the threshold. */
export function hasFreeCapacity(person: Person, threshold: number): boolean {
    return person.workload.status === "ready" && person.workload.percent !== null && person.workload.percent < threshold;
}

export function meetsCondition(person: Person, condition: SkillCondition): boolean {
    const assignment = person.skills.find((skill) => skill.skillId === condition.skillId);
    if (!assignment) return false;
    if (condition.minLevel === null) return true;
    return assignment.level !== null && assignment.level.value >= condition.minLevel;
}

function matchesSearch(person: Person, query: string): boolean {
    if (!query) return true;
    return person.name.toLowerCase().includes(query)
        || person.roles.some((role) => role.name.toLowerCase().includes(query))
        || person.skills.some((skill) => skill.name.toLowerCase().includes(query));
}

/** True when the person passes the search and every filter group, except the optional group to leave out (for counters). */
export function matchesFilters(person: Person, filters: FilterState, search: string, skip?: FilterGroup): boolean {
    const query = search.trim().toLowerCase();
    if (!matchesSearch(person, query)) return false;
    if (skip !== "roles" && filters.roles.length > 0 && !person.roles.some((role) => filters.roles.includes(role.id))) return false;
    if (skip !== "skills" && !filters.skills.every((condition) => meetsCondition(person, condition))) return false;
    if (skip !== "categories" && filters.categories.length > 0 && !filters.categories.includes(categoryKey(person))) return false;
    if (skip !== "unit" && filters.unit !== "" && unitKey(person) !== filters.unit) return false;
    if (skip !== "types" && filters.types.length > 0 && !filters.types.includes(person.resourceType)) return false;
    if (filters.onlyFreeCapacity && !hasFreeCapacity(person, filters.freeCapacityThreshold)) return false;
    return true;
}

/** Number of people per option of a group, with all the other filters applied. Keys are those of the group's options. */
export function countGroup(people: Person[], filters: FilterState, search: string, group: FilterGroup): Map<string, number> {
    const counts = new Map<string, number>();
    const bump = (key: string): void => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    for (const person of people) {
        if (!matchesFilters(person, filters, search, group)) continue;
        if (group === "roles") person.roles.forEach((role) => bump(role.id));
        else if (group === "categories") bump(categoryKey(person));
        else if (group === "unit") bump(unitKey(person));
        else if (group === "types") bump(String(person.resourceType));
    }
    return counts;
}

/** Sum of the levels of the skills used in the conditions (no level counts as 0). */
export function conditionScore(person: Person, conditions: SkillCondition[]): number {
    let score = 0;
    for (const condition of conditions) {
        score += person.skills.find((skill) => skill.skillId === condition.skillId)?.level?.value ?? 0;
    }
    return score;
}

/** Default order: by the sum of the levels of the filtered skills (highest first) when there are conditions, then by name. */
export function sortPeople(people: Person[], filters: FilterState, locale: string): Person[] {
    const byName = (a: Person, b: Person): number => a.name.localeCompare(b.name, locale, { sensitivity: "base" });
    if (filters.skills.length === 0) return [...people].sort(byName);
    const scores = new Map(people.map((person) => [person.id, conditionScore(person, filters.skills)]));
    return [...people].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || byName(a, b));
}
