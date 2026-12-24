import { DayKey } from "./period";

export type GetString = (key: string) => string;

/** One msdyn_projecttask of the project. Dates are local day keys (see period.ts). */
export interface TaskRecord {
    id: string;
    subject: string;
    parentId: string;
    outlineLevel?: number;
    displaySequence?: number;
    summary: boolean;
    milestone: boolean;
    start?: DayKey;
    finish?: DayKey;
    effort?: number;
    /** axz_pmpercentcomplete: physical progress of the project manager (0-100). */
    percent?: number;
}

export interface TaskLoad {
    tasks: TaskRecord[];
    /** msdyn_ismilestone could not be read: the query was repeated without it. */
    milestoneMissing: boolean;
}

/** One axz_progressupdate row (monthly progress history of a task). */
export interface HistoryRecord {
    id: string;
    taskId: string;
    /** axz_periodend as "yyyy-MM-dd". */
    periodEnd: string;
    previous?: number;
    newPercent?: number;
    comment: string;
    modifiedOn?: Date;
    modifiedBy: string;
}

/** One baseline month of a non-summary baseline task. taskId is empty when the baseline task has no linked project task. */
export interface BaselineMonth {
    taskId: string;
    /** year * 12 + month (0-11). */
    month: number;
    cost: number;
}

/** Current EVM baseline (Completed or Approved, highest number), same choice as the CalculateEvm plugin. */
export interface BaselineData {
    id: string;
    name: string;
    /** BAC per project task: Σ axz_totalcost of its non-summary baseline tasks. */
    bacByTask: Map<string, number>;
    /** Σ axz_totalcost of all non-summary baseline tasks (linked or not). */
    bacTotal: number;
    months: BaselineMonth[];
}

/** Planned value up to the end of a closing month. */
export interface PlannedValue {
    byTask: Map<string, number>;
    total: number;
}

/** Latest active axz_evmsnapshot of the project. */
export interface SnapshotInfo {
    ac: number;
    cutoff?: DayKey;
}

export interface LastSaved {
    when: Date;
    by: string;
    count: number;
    /** true: rows of the selected closing month; false: rows of the month before. */
    current: boolean;
}

export interface ProgressData {
    tasks: TaskRecord[];
    milestoneMissing: boolean;
    baseline?: BaselineData;
    baselineError?: string;
    /** History rows of the selected closing month, by task id. */
    current: Map<string, HistoryRecord>;
    /** Comments of the month before the selected one, by task id. */
    previousComments: Map<string, string>;
    historyError?: string;
    lastSaved?: LastSaved;
    snapshot?: SnapshotInfo;
    snapshotError?: string;
}
