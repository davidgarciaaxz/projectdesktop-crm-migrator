import { ThresholdInput } from "./metrics";

export const DEFAULT_CURRENCY = "EUR";

/** program: form of axz_program (projects of the program). portfolio: form of axz_portfolio (all projects of the portfolio). */
export type DashboardMode = "program" | "portfolio";

/** Forecast at completion shown in the Budget tab: EAC of the latest EVM snapshot, or the project's financial forecast. */
export type ForecastSource = "eac" | "financial";

/** Header data of the record the dashboard is on (a program or a portfolio; a portfolio has no parent portfolio). */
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
    /** Program of the project (portfolio mode only; empty without program). */
    programId: string;
    programName: string;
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

/** Active EVM snapshot reduced to the columns of the trend. Dates are yyyy-MM-dd. */
export interface TrendSnapshotInput {
    projectId: string;
    periodStart: string | null;
    cutoffDate: string | null;
    pv: number | null;
    ev: number | null;
    ac: number | null;
    cpi: number | null;
    spi: number | null;
}

/** Open project risk (msdyn_projectrisk, statecode 0), as ScheduleDashboard reads it. */
export interface RiskInput {
    id: string;
    projectId: string;
    subject: string;
    /** msdyn_riskprobability (0-100); null when empty. */
    probability: number | null;
    /** axz_impact level 1 (very low) to 5 (very high); null when empty or out of range. */
    impactLevel: number | null;
    owner: string;
}

/** Data of the "Trend and risks" tab. Loaded lazily by the tab. */
export interface TrendData {
    snapshots: TrendSnapshotInput[];
    risks: RiskInput[];
}

export interface ProgramBundle {
    mode: DashboardMode;
    program: ProgramInfo;
    projects: ProgramProject[];
    snapshots: SnapshotInput[];
    currency: string;
    thresholds: ThresholdInput[];
}
