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
