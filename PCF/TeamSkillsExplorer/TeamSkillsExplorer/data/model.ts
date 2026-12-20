/** bookableresource.resourcetype value of generic resources (excluded: they do not represent people). */
export const GENERIC_RESOURCE_TYPE = 1;

/** characteristic.characteristictype value of certifications (the rest are shown as skills). */
export const CERTIFICATION_TYPE = 2;

export interface NamedItem {
    id: string;
    name: string;
}

export interface Skill extends NamedItem {
    isCertification: boolean;
}

/** Value of a rating model. `max` is the highest value of its own rating model, used to normalise colours. */
export interface LevelValue {
    id: string;
    name: string;
    value: number;
    modelId: string;
    max: number;
}

/** Level choice offered in the minimum level selector (one per distinct value; names of several models are joined). */
export interface LevelOption {
    value: number;
    name: string;
}

export interface SkillAssignment {
    skillId: string;
    name: string;
    isCertification: boolean;
    /** Null when the assignment has no rating value. */
    level: LevelValue | null;
}

/** Occupancy of the next 4 weeks of a person: calculated in the background after the main load. */
export type PersonWorkload =
    | { status: "loading" }
    | { status: "error"; message: string }
    | {
        status: "ready";
        loadHours: number;
        capacityHours: number;
        /** Rounded occupancy; null when the calendar has no working hours in the period ("No capacity"). */
        percent: number | null;
        periodStart: Date;
        /** Last day of the period (inclusive). */
        periodEnd: Date;
    };

export interface Person {
    id: string;
    /** Calendar of the resource (used for its capacity); null when it has none. */
    calendarId: string | null;
    workload: PersonWorkload;
    /** Name without the professional category suffix. */
    name: string;
    resourceType: number;
    roles: NamedItem[];
    /** Configured category code, or null ("No category"). */
    category: string | null;
    unitId: string | null;
    unitName: string | null;
    /** Sorted by level (highest first) and name. */
    skills: SkillAssignment[];
}

export interface TeamData {
    people: Person[];
    genericExcluded: number;
    roles: NamedItem[];
    /** Skills assigned to at least one of the loaded resources. */
    skills: Skill[];
    /** Every active skill (characteristic) of the organisation, assigned or not. */
    catalogue: Skill[];
    units: NamedItem[];
    categories: string[];
    resourceTypes: number[];
    levels: LevelOption[];
    hasRoleData: boolean;
    hasSkillData: boolean;
}
