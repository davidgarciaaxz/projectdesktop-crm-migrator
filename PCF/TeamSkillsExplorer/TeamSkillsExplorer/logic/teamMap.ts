import { LevelValue, Person, Skill, TeamData } from "../data/model";
import { FilterState, NO_CATEGORY_KEY, categoryKey } from "./filters";
import { ExpertTone, expertTone } from "./matrix";

export const BUBBLE_MIN = 48;
export const BUBBLE_MAX = 120;

export interface TeamMapKpis {
    /** People in the filtered list. */
    resources: number;
    genericExcluded: number;
    /** Roles with at least one person in the list. */
    roles: number;
    /** Skills with at least one person in the list. */
    skills: number;
    /** Active skills of the catalogue. */
    catalogue: number;
    /** Catalogue skills with 0 or 1 people at the expert level or above. */
    atRisk: number;
    /** Occupancy % of the people in the list that have capacity (total load / total capacity); null when it cannot be calculated. */
    workload: number | null;
    /** People of the list above 100 %. */
    workloadAbove: number;
    /** loading: some data is still being calculated; error: nothing could be calculated; none: nobody has capacity. */
    workloadStatus: "loading" | "error" | "none" | "ready";
}

export interface SkillHolder {
    person: Person;
    level: LevelValue | null;
    expert: boolean;
}

export interface SkillStat {
    skill: Skill;
    /** People with the skill, highest level first and then by name. */
    holders: SkillHolder[];
    expertCount: number;
    /** Mean of the levels of the holders that have one; null when none has. */
    average: number | null;
}

export interface SkillBubble {
    stat: SkillStat;
    size: number;
    tone: ExpertTone;
}

export interface RoleBar {
    /** Null = people without role. */
    id: string | null;
    name: string;
    count: number;
}

export interface CategoryCount {
    key: string;
    /** Null = "No category". */
    code: string | null;
    count: number;
}

export function isExpert(level: LevelValue | null, expertLevel: number): boolean {
    return level !== null && level.value >= expertLevel;
}

/** Statistics of every catalogue skill over the given (already filtered) people. */
export function buildSkillStats(people: Person[], catalogue: Skill[], expertLevel: number, locale: string): SkillStat[] {
    const stats = new Map<string, SkillStat>(catalogue.map((skill) => [skill.id, { skill, holders: [], expertCount: 0, average: null }]));
    for (const person of people) {
        for (const assignment of person.skills) {
            const stat = stats.get(assignment.skillId);
            if (!stat) continue;
            const expert = isExpert(assignment.level, expertLevel);
            stat.holders.push({ person, level: assignment.level, expert });
            if (expert) stat.expertCount++;
        }
    }
    const byLevelThenName = (a: SkillHolder, b: SkillHolder): number => (b.level?.value ?? -1) - (a.level?.value ?? -1)
        || a.person.name.localeCompare(b.person.name, locale, { sensitivity: "base" });
    for (const stat of stats.values()) {
        stat.holders.sort(byLevelThenName);
        const levels = stat.holders.map((holder) => holder.level?.value).filter((value): value is number => value !== undefined);
        stat.average = levels.length > 0 ? levels.reduce((sum, value) => sum + value, 0) / levels.length : null;
    }
    return Array.from(stats.values());
}

function buildWorkloadKpi(people: Person[]): Pick<TeamMapKpis, "workload" | "workloadAbove" | "workloadStatus"> {
    let load = 0;
    let capacity = 0;
    let above = 0;
    let loading = false;
    let failed = false;
    for (const person of people) {
        const workload = person.workload;
        if (workload.status === "loading") loading = true;
        else if (workload.status === "error") failed = true;
        else if (workload.percent !== null) {
            load += workload.loadHours;
            capacity += workload.capacityHours;
            if (workload.percent > 100) above++;
        }
    }
    if (loading) return { workload: null, workloadAbove: 0, workloadStatus: "loading" };
    if (capacity > 0) return { workload: Math.round((load / capacity) * 100), workloadAbove: above, workloadStatus: "ready" };
    return { workload: null, workloadAbove: 0, workloadStatus: failed ? "error" : "none" };
}

export function buildKpis(people: Person[], data: TeamData, stats: SkillStat[]): TeamMapKpis {
    const roleIds = new Set<string>();
    for (const person of people) {
        for (const role of person.roles) roleIds.add(role.id);
    }
    return {
        resources: people.length,
        genericExcluded: data.genericExcluded,
        roles: roleIds.size,
        skills: stats.filter((stat) => stat.holders.length > 0).length,
        catalogue: data.catalogue.length,
        atRisk: stats.filter((stat) => stat.expertCount <= 1).length,
        ...buildWorkloadKpi(people),
    };
}

/** One bar per role (a person with several roles counts in each), most people first; people without role go last. */
export function buildRoleBars(people: Person[], noRoleName: string, locale: string): RoleBar[] {
    const bars = new Map<string, RoleBar>();
    let withoutRole = 0;
    for (const person of people) {
        if (person.roles.length === 0) withoutRole++;
        for (const role of person.roles) {
            const bar = bars.get(role.id);
            if (bar) bar.count++;
            else bars.set(role.id, { id: role.id, name: role.name, count: 1 });
        }
    }
    const sorted = Array.from(bars.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, locale, { sensitivity: "base" }));
    if (withoutRole > 0) sorted.push({ id: null, name: noRoleName, count: withoutRole });
    return sorted;
}

/** People per professional category in the configured order, "No category" last; empty categories are left out. */
export function buildCategoryCounts(people: Person[], categories: string[]): CategoryCount[] {
    const counts = new Map<string, number>();
    for (const person of people) counts.set(categoryKey(person), (counts.get(categoryKey(person)) ?? 0) + 1);
    return [...categories, NO_CATEGORY_KEY]
        .filter((key) => (counts.get(key) ?? 0) > 0)
        .map((key) => ({ key, code: key === NO_CATEGORY_KEY ? null : key, count: counts.get(key) ?? 0 }));
}

/** Bubbles of the skills that someone has: most people first, then by name. Size grows with the square root of the people. */
export function buildBubbles(stats: SkillStat[], locale: string): SkillBubble[] {
    const held = stats.filter((stat) => stat.holders.length > 0);
    const maxCount = Math.max(1, ...held.map((stat) => stat.holders.length));
    return held
        .sort((a, b) => b.holders.length - a.holders.length || a.skill.name.localeCompare(b.skill.name, locale, { sensitivity: "base" }))
        .map((stat) => ({
            stat,
            size: Math.round(BUBBLE_MIN + (BUBBLE_MAX - BUBBLE_MIN) * Math.sqrt(stat.holders.length / maxCount)),
            tone: expertTone(stat.expertCount),
        }));
}

/** Skills at risk (0 or 1 experts): first those with none, then those with one, then by name. */
export function buildRiskRows(stats: SkillStat[], locale: string): SkillStat[] {
    return stats
        .filter((stat) => stat.expertCount <= 1)
        .sort((a, b) => a.expertCount - b.expertCount || a.skill.name.localeCompare(b.skill.name, locale, { sensitivity: "base" }));
}

/** Average with one decimal in the format of the user's locale. */
export function formatAverage(value: number, locale: string): string {
    try {
        return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
    } catch {
        return value.toFixed(1);
    }
}

export function withRole(filters: FilterState, roleId: string): FilterState {
    return filters.roles.includes(roleId) ? filters : { ...filters, roles: [...filters.roles, roleId] };
}

export function withCategory(filters: FilterState, key: string): FilterState {
    return filters.categories.includes(key) ? filters : { ...filters, categories: [...filters.categories, key] };
}

/** Sets the condition of a skill (an existing condition on the same skill is replaced). */
export function withSkill(filters: FilterState, skillId: string, minLevel: number | null): FilterState {
    const others = filters.skills.filter((condition) => condition.skillId !== skillId);
    return { ...filters, skills: [...others, { skillId, minLevel }] };
}
