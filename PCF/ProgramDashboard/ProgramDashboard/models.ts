import { ThresholdInput } from "./metrics";

export const DEFAULT_CURRENCY = "EUR";

export interface ProgramInfo {
    name: string;
    code: string;
    portfolio: string;
    company: string;
    owner: string;
}

export interface ProgramProject {
    id: string;
    name: string;
    /** Scheduled start (yyyy-MM-dd); null when the project has no dates. */
    start: string | null;
    /** Scheduled finish (yyyy-MM-dd); null when the project has no dates. */
    finish: string | null;
}

/** Active milestone task of a program project. Dates are yyyy-MM-dd. */
export interface MilestoneInput {
    id: string;
    projectId: string;
    name: string;
    /** Current (forecast) finish: msdyn_scheduledend. */
    forecastFinish: string;
    /** axz_pmpercentcomplete (0-100); null when empty. */
    percent: number | null;
    /** axz_contractualdate; a forecast after it makes the milestone "at risk". */
    contractualDate: string | null;
}

/** Milestones of the program plus the baseline finish dates of the current baseline of each project. */
export interface ScheduleData {
    milestones: MilestoneInput[];
    /** Baseline finish (yyyy-MM-dd) by task id. A milestone missing here has no baseline date. */
    baselineFinish: Map<string, string>;
}

/** Active EVM snapshot of a project. Dates are yyyy-MM-dd (date-only columns). */
export interface SnapshotInput {
    projectId: string;
    periodStart: string | null;
    cutoffDate: string | null;
    bac: number | null;
    pv: number | null;
    ev: number | null;
    ac: number | null;
    eac: number | null;
    vac: number | null;
    cpi: number | null;
    spi: number | null;
    percentComplete: number | null;
}

export interface ProgramBundle {
    program: ProgramInfo;
    projects: ProgramProject[];
    snapshots: SnapshotInput[];
    currency: string;
    thresholds: ThresholdInput[];
}
