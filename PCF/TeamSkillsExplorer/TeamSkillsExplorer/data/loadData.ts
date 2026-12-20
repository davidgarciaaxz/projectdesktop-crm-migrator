import { buildCategorySplitter, parseCategoryCodes } from "./category";
import {
    CERTIFICATION_TYPE, GENERIC_RESOURCE_TYPE, LevelOption, LevelValue, NamedItem, Person, Skill, SkillAssignment, TeamData,
} from "./model";

const PAGE_SIZE = 5000;
const ACTIVE = "statecode eq 0";

type Entity = ComponentFramework.WebApi.Entity;

function text(row: Entity, key: string): string {
    const value: unknown = row[key];
    return typeof value === "string" ? value : "";
}

function numeric(row: Entity, key: string): number | null {
    const value: unknown = row[key];
    return typeof value === "number" ? value : null;
}

/** Reads every page of an active-records query, following the next link until the end. */
async function fetchAll(webAPI: ComponentFramework.WebApi, entity: string, select: string[]): Promise<Entity[]> {
    const rows: Entity[] = [];
    let options: string | null = `?$select=${select.join(",")}&$filter=${ACTIVE}`;
    while (options) {
        const page = await webAPI.retrieveMultipleRecords(entity, options, PAGE_SIZE);
        for (const row of page.entities) rows.push(row);
        const queryStart = page.nextLink ? page.nextLink.indexOf("?") : -1;
        options = page.nextLink && queryStart >= 0 ? page.nextLink.substring(queryStart) : null;
    }
    return rows;
}

function byName<T extends NamedItem>(items: T[], locale: string): T[] {
    return items.sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: "base" }));
}

function addTo<T>(map: Map<string, T[]>, key: string, item: T): void {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
}

/** Level choices: one per distinct rating value, named after the real rating values (never fixed names). */
function levelOptions(ratings: Iterable<LevelValue>): LevelOption[] {
    const names = new Map<number, Set<string>>();
    for (const rating of ratings) {
        const set = names.get(rating.value);
        if (set) set.add(rating.name);
        else names.set(rating.value, new Set([rating.name]));
    }
    return Array.from(names.entries())
        .map(([value, set]) => ({ value, name: Array.from(set).join(" / ") }))
        .sort((a, b) => a.value - b.value);
}

/**
 * Loads roles, skills and levels of the given resources (ids of the dataset view) and crosses them in memory.
 * Generic resources are left out and only counted.
 */
export async function loadTeamData(
    webAPI: ComponentFramework.WebApi,
    resourceIds: string[],
    categoryCodes: string,
    locale: string,
): Promise<TeamData> {
    const [resources, units, roleLinks, roleRows, skillLinks, skillRows, ratingRows] = await Promise.all([
        fetchAll(webAPI, "bookableresource", [
            "bookableresourceid", "name", "resourcetype", "_msdyn_organizationalunit_value", "_calendarid_value",
        ]),
        fetchAll(webAPI, "msdyn_organizationalunit", ["msdyn_organizationalunitid", "msdyn_name"]),
        fetchAll(webAPI, "bookableresourcecategoryassn", ["_resource_value", "_resourcecategory_value"]),
        fetchAll(webAPI, "bookableresourcecategory", ["bookableresourcecategoryid", "name"]),
        fetchAll(webAPI, "bookableresourcecharacteristic", ["_resource_value", "_characteristic_value", "_ratingvalue_value"]),
        fetchAll(webAPI, "characteristic", ["characteristicid", "name", "characteristictype"]),
        fetchAll(webAPI, "ratingvalue", ["ratingvalueid", "name", "value", "_ratingmodel_value"]),
    ]);

    const wanted = new Set(resourceIds);
    const splitCategory = buildCategorySplitter(parseCategoryCodes(categoryCodes));
    const unitNames = new Map(units.map((row) => [text(row, "msdyn_organizationalunitid"), text(row, "msdyn_name")]));
    const roleNames = new Map(roleRows.map((row) => [text(row, "bookableresourcecategoryid"), text(row, "name")]));

    const skills = new Map<string, Skill>();
    for (const row of skillRows) {
        const id = text(row, "characteristicid");
        skills.set(id, { id, name: text(row, "name"), isCertification: numeric(row, "characteristictype") === CERTIFICATION_TYPE });
    }

    // The level comes only from the rating value; its scale maximum is the highest value of its own rating model.
    const ratings = new Map<string, LevelValue>();
    const modelMax = new Map<string, number>();
    for (const row of ratingRows) {
        const id = text(row, "ratingvalueid");
        const value = numeric(row, "value");
        if (value === null) continue;
        const modelId = text(row, "_ratingmodel_value");
        ratings.set(id, { id, name: text(row, "name"), value, modelId, max: value });
        modelMax.set(modelId, Math.max(modelMax.get(modelId) ?? value, value));
    }
    for (const rating of ratings.values()) rating.max = modelMax.get(rating.modelId) ?? rating.value;

    const rolesByResource = new Map<string, NamedItem[]>();
    for (const row of roleLinks) {
        const resourceId = text(row, "_resource_value");
        const roleId = text(row, "_resourcecategory_value");
        const name = roleNames.get(roleId);
        if (!wanted.has(resourceId) || name === undefined) continue;
        const list = rolesByResource.get(resourceId);
        if (!list?.some((role) => role.id === roleId)) addTo(rolesByResource, resourceId, { id: roleId, name });
    }

    // One assignment per skill and resource: when it is repeated, the highest level is kept.
    const skillsByResource = new Map<string, Map<string, SkillAssignment>>();
    for (const row of skillLinks) {
        const resourceId = text(row, "_resource_value");
        const skill = skills.get(text(row, "_characteristic_value"));
        if (!wanted.has(resourceId) || !skill) continue;
        const level = ratings.get(text(row, "_ratingvalue_value")) ?? null;
        const own = skillsByResource.get(resourceId) ?? new Map<string, SkillAssignment>();
        const previous = own.get(skill.id);
        if (!previous || (level?.value ?? -1) > (previous.level?.value ?? -1)) {
            own.set(skill.id, { skillId: skill.id, name: skill.name, isCertification: skill.isCertification, level });
        }
        skillsByResource.set(resourceId, own);
    }

    let genericExcluded = 0;
    const people: Person[] = [];
    for (const row of resources) {
        const id = text(row, "bookableresourceid");
        if (!wanted.has(id)) continue;
        const resourceType = numeric(row, "resourcetype") ?? 0;
        if (resourceType === GENERIC_RESOURCE_TYPE) {
            genericExcluded++;
            continue;
        }
        const split = splitCategory(text(row, "name"));
        const unitId = text(row, "_msdyn_organizationalunit_value") || null;
        const assignments = Array.from(skillsByResource.get(id)?.values() ?? []).sort(
            (a, b) => (b.level?.value ?? -1) - (a.level?.value ?? -1) || a.name.localeCompare(b.name, locale, { sensitivity: "base" }),
        );
        people.push({
            id,
            calendarId: text(row, "_calendarid_value") || null,
            workload: { status: "loading" },
            name: split.name,
            resourceType,
            roles: byName(rolesByResource.get(id) ?? [], locale),
            category: split.category,
            unitId,
            unitName: unitId ? unitNames.get(unitId) ?? null : null,
            skills: assignments,
        });
    }
    people.sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: "base" }));

    const roles = new Map<string, NamedItem>();
    const usedSkills = new Map<string, Skill>();
    const usedUnits = new Map<string, NamedItem>();
    const categories = new Set<string>();
    const resourceTypes = new Set<number>();
    for (const person of people) {
        for (const role of person.roles) roles.set(role.id, role);
        for (const skill of person.skills) {
            const known = skills.get(skill.skillId);
            if (known) usedSkills.set(known.id, known);
        }
        if (person.unitId && person.unitName) usedUnits.set(person.unitId, { id: person.unitId, name: person.unitName });
        if (person.category) categories.add(person.category);
        resourceTypes.add(person.resourceType);
    }

    return {
        people,
        genericExcluded,
        roles: byName(Array.from(roles.values()), locale),
        skills: byName(Array.from(usedSkills.values()), locale),
        catalogue: byName(Array.from(skills.values()), locale),
        units: byName(Array.from(usedUnits.values()), locale),
        categories: Array.from(categories).sort((a, b) => a.localeCompare(b, locale)),
        resourceTypes: Array.from(resourceTypes).sort((a, b) => a - b),
        levels: levelOptions(ratings.values()),
        hasRoleData: roles.size > 0,
        hasSkillData: usedSkills.size > 0,
    };
}
