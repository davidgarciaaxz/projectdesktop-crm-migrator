import { DayKey } from "./period";

export type GetString = (key: string) => string;

/** Traffic light of a tile; "none": the tile has no status (information only). */
export type Dot = "red" | "amber" | "green" | "grey" | "none";

/** Threshold of an EVM index (same shape as EvmDashboard's ThresholdRule). */
export interface ThresholdRule {
    amber: number;
    red: number;
    higherIsBetter: boolean;
}

/** One msdyn_projecttask, with only what the tiles need. */
export interface TaskRow {
    id: string;
    parentId: string;
    summary: boolean;
    milestone: boolean;
    start?: DayKey;
    finish?: DayKey;
    /** axz_pmpercentcomplete (0-100). */
    percent?: number;
}

/** Leaf task counts (leaf: not a summary and without child tasks, as in ProgressEntry). */
export interface TaskStats {
    leaf: number;
    /** Leaf tasks whose scheduled finish is before today and whose progress is below 100 %. */
    overdue: number;
    /** Leaf tasks being worked on this month (ProgressEntry «In progress» filter, with today's progress). */
    inProgress: number;
    /** Ids of the in-progress leaf tasks. */
    inProgressIds: string[];
    /** Milestones (msdyn_ismilestone) whose finish is before today and whose progress is below 100 %. */
    milestonesOverdue: number;
}

export interface ProgressInfo {
    /** msdyn_project.axz_pmpercentcomplete. */
    percent?: number;
    inProgress: number;
    /** In-progress leaf tasks without an axz_progressupdate row of the current month. */
    notUpdated: number;
}

/** Latest active axz_evmsnapshot of the project. */
export interface EvmSnapshot {
    periodStart?: DayKey;
    cutoff?: DayKey;
    bac?: number;
    ac?: number;
    cpi?: number;
    spi?: number;
    eac?: number;
    etc?: number;
    eacPlan?: number;
    etcPlan?: number;
    svtMonths?: number;
    acLabor?: number;
    acMaterial?: number;
    evLabor?: number;
    evMaterial?: number;
}

export interface EvmRules {
    cpi: ThresholdRule;
    spi: ThresholdRule;
    /** True when the CPI rule comes from axz_evmthreshold, false when the provisional constants are used. */
    fromTable: boolean;
}

export interface EvmInfo {
    snapshot?: EvmSnapshot;
    rules: EvmRules;
}

export interface ScheduleInfo {
    svtMonths?: number;
    /** Undefined when the tasks could not be read. */
    milestonesOverdue?: number;
    hasSnapshot: boolean;
}

export interface ForecastInfo {
    /** Pending cost: ETC of the snapshot (plan ETC first), else EAC − AC. */
    pending?: number;
    eac?: number;
    ac?: number;
    cutoff?: DayKey;
}

export interface BaselineInfo {
    name: string;
    number?: number;
    date?: DayKey;
}

export interface BudgetInfo {
    hasBudget: boolean;
    approved?: number;
    approvedDate?: DayKey;
    /** Σ msdyn_forecastamount of the active cost lines of the current budget. */
    forecast?: number;
}

export interface BillingInfo {
    total: number;
    pending: number;
    pendingAmount: number;
    /** Pending milestones whose date is before today. */
    overdue: number;
    ready: number;
}

export interface TeamInfo {
    total: number;
    generic: number;
    named: number;
}

export interface AssignmentInfo {
    hours: number;
    members: number;
    from: DayKey;
    /** Last day of the window (included). */
    to: DayKey;
}

export interface RiskInfo {
    open: number;
    /** High or critical (probability band × impact level ≥ 10, as RiskMatrix). */
    high: number;
    showstoppers: number;
}

export interface LogInfo {
    errors: number;
    warnings: number;
    pendingOesia: number;
}

/** Data of each tile. execution and calendar have no data source in this version (navigation only). */
export interface TileDataMap {
    tasks: TaskStats;
    execution: null;
    baseline: BaselineInfo | null;
    progress: ProgressInfo;
    evm: EvmInfo;
    schedule: ScheduleInfo;
    budget: BudgetInfo;
    forecast: ForecastInfo;
    billing: BillingInfo;
    team: TeamInfo;
    assignments: AssignmentInfo;
    calendar: null;
    risks: RiskInfo;
    log: LogInfo;
}

export type TileKey = keyof TileDataMap;

export type TileState<T> = { status: "loading" } | { status: "loaded"; data: T } | { status: "error"; error: string };

export type TileStates = { [K in TileKey]?: TileState<TileDataMap[K]> };

export type TileLoaders = { [K in TileKey]: () => Promise<TileDataMap[K]> };
