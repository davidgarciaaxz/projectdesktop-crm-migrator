import { LevelOption, LevelValue, Person, Skill, SkillAssignment } from "../data/model";

/** Local storage key of the matrix preferences (shared by the matrix tab and the exports). */
export const MATRIX_PREFS_KEY = "axz_tse_matrix";

export type MatrixMode = "person" | "role";

export interface MatrixPrefs {
    mode: MatrixMode;
    /** Ids of the visible skill columns; null = all skills. */
    columns: string[] | null;
    /** Highlights the skills that have one expert or none. */
    highlightRisk: boolean;
}

export const DEFAULT_MATRIX_PREFS: MatrixPrefs = { mode: "person", columns: null, highlightRisk: false };

/** Minimum level counted as "expert" when the control property is empty or invalid. */
export const DEFAULT_EXPERT_LEVEL = 3;

export type MatrixRow =
    | { kind: "group"; key: string; roleName: string | null; count: number }
    | { kind: "person"; key: string; person: Person };

export type ExpertTone = "risk" | "watch" | "ok";

/** Assignments of each person by skill id. */
export type SkillLookup = Map<string, Map<string, SkillAssignment>>;

export interface LegendLevel {
    key: string;
    value: number;
    name: string;
    /** Representative level of the entry, used to pick its colour. */
    level: LevelValue;
}

/** Reads the stored preferences defensively: anything unexpected falls back to the defaults. */
export function parseMatrixPrefs(raw: string | null): MatrixPrefs {
    if (!raw) return DEFAULT_MATRIX_PREFS;
    try {
        const data = JSON.parse(raw) as Partial<Record<keyof MatrixPrefs, unknown>> | null;
        if (!data || typeof data !== "object") return DEFAULT_MATRIX_PREFS;
        const columns = Array.isArray(data.columns) ? data.columns.filter((item): item is string => typeof item === "string") : null;
        return { mode: data.mode === "role" ? "role" : "person", columns, highlightRisk: data.highlightRisk === true };
    } catch {
        return DEFAULT_MATRIX_PREFS;
    }
}

/** Drops stored column ids that no longer exist. */
export function sanitizeColumns(columns: string[] | null, skills: Skill[]): string[] | null {
    if (columns === null) return null;
    const known = new Set(skills.map((skill) => skill.id));
    return columns.filter((id) => known.has(id));
}

/** Visible columns: the selected skills (all when null) plus those of the skill conditions, which always go first. */
export function buildColumns(skills: Skill[], selected: string[] | null, conditionIds: string[]): Skill[] {
    const selectedSet = selected === null ? null : new Set(selected);
    const chosen = skills.filter((skill) => selectedSet === null || selectedSet.has(skill.id) || conditionIds.includes(skill.id));
    const first: Skill[] = [];
    for (const id of conditionIds) {
        const skill = chosen.find((item) => item.id === id);
        if (skill && !first.includes(skill)) first.push(skill);
    }
    return [...first, ...chosen.filter((skill) => !first.includes(skill))];
}

export function buildLookup(people: Person[]): SkillLookup {
    return new Map(people.map((person) => [person.id, new Map(person.skills.map((skill) => [skill.skillId, skill]))]));
}

/** Rank used to sort by a skill: not assigned (-1) < assigned without level (0) < level value. */
function levelRank(lookup: SkillLookup, personId: string, skillId: string): number {
    const assignment = lookup.get(personId)?.get(skillId);
    return assignment ? assignment.level?.value ?? 0 : -1;
}

/** By name, or by the level of one skill (highest first) and then by name. */
function orderPeople(people: Person[], lookup: SkillLookup, sortSkillId: string | null, locale: string): Person[] {
    const byName = (a: Person, b: Person): number => a.name.localeCompare(b.name, locale, { sensitivity: "base" });
    if (sortSkillId === null) return [...people].sort(byName);
    return [...people].sort((a, b) => levelRank(lookup, b.id, sortSkillId) - levelRank(lookup, a.id, sortSkillId) || byName(a, b));
}

/** Rows of the table. Grouped by role: a person with several roles appears in each group; people without role go last. */
export function buildRows(people: Person[], lookup: SkillLookup, mode: MatrixMode, sortSkillId: string | null, locale: string): MatrixRow[] {
    const ordered = orderPeople(people, lookup, sortSkillId, locale);
    if (mode === "person") return ordered.map((person) => ({ kind: "person", key: person.id, person }));
    const groups = new Map<string, { name: string; members: Person[] }>();
    const withoutRole: Person[] = [];
    for (const person of ordered) {
        if (person.roles.length === 0) withoutRole.push(person);
        for (const role of person.roles) {
            const group = groups.get(role.id);
            if (group) group.members.push(person);
            else groups.set(role.id, { name: role.name, members: [person] });
        }
    }
    const rows: MatrixRow[] = [];
    const addGroup = (key: string, roleName: string | null, members: Person[]): void => {
        rows.push({ kind: "group", key: `group:${key}`, roleName, count: members.length });
        for (const person of members) rows.push({ kind: "person", key: `${key}:${person.id}`, person });
    };
    const sortedGroups = Array.from(groups.entries()).sort((a, b) => a[1].name.localeCompare(b[1].name, locale, { sensitivity: "base" }));
    for (const [id, group] of sortedGroups) addGroup(id, group.name, group.members);
    if (withoutRole.length > 0) addGroup("no-role", null, withoutRole);
    return rows;
}

/**
 * People with a level of at least the expert level, per skill. It is counted over the list of distinct visible people,
 * so someone shown in two role groups is counted once.
 */
export function countExperts(people: Person[], skillIds: string[], expertLevel: number): Map<string, number> {
    const wanted = new Set(skillIds);
    const counts = new Map<string, number>(skillIds.map((id) => [id, 0]));
    for (const person of people) {
        for (const skill of person.skills) {
            if (wanted.has(skill.skillId) && skill.level !== null && skill.level.value >= expertLevel) {
                counts.set(skill.skillId, (counts.get(skill.skillId) ?? 0) + 1);
            }
        }
    }
    return counts;
}

export function expertTone(count: number): ExpertTone {
    if (count <= 1) return "risk";
    return count === 2 ? "watch" : "ok";
}

/** Level text of the experts row: "3 · Good" when the name of that value is unique, otherwise just the value. */
export function expertLabel(expertLevel: number, levels: LevelOption[], separator: string): string {
    const name = levels.find((level) => level.value === expertLevel)?.name;
    return name && !name.includes(" / ") ? `${expertLevel}${separator}${name}` : String(expertLevel);
}

/** Levels in use, one per value and scale (the same value and maximum always give the same colour). */
export function distinctLevels(people: Person[]): LegendLevel[] {
    const found = new Map<string, { value: number; max: number; names: Set<string>; level: LevelValue }>();
    for (const person of people) {
        for (const skill of person.skills) {
            const level = skill.level;
            if (!level) continue;
            const key = `${level.value}/${level.max}`;
            const entry = found.get(key);
            if (entry) entry.names.add(level.name);
            else found.set(key, { value: level.value, max: level.max, names: new Set([level.name]), level });
        }
    }
    return Array.from(found.entries())
        .map(([key, entry]) => ({ key, value: entry.value, name: Array.from(entry.names).join(" / "), level: entry.level, max: entry.max }))
        .sort((a, b) => a.value - b.value || a.max - b.max)
        .map(({ key, value, name, level }) => ({ key, value, name, level }));
}
