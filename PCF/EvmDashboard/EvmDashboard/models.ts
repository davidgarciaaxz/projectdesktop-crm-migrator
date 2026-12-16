import type { EvmHeader, EvmTask, Notice, RiskInput, SnapshotHeader, ThresholdInput } from "./metrics";

export type { EvmHeader, EvmTask, Notice, RiskInput, SnapshotHeader, ThresholdInput };

export interface ExecuteResponse {
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
}

export interface LiveResult {
    header: EvmHeader;
    tasks: EvmTask[];
}

export interface CalculateOutcome {
    notice: Notice;
    live: LiveResult | null;
}

export interface PlanPoint {
    month: string;
    value: number;
    hours: number;
    labor: number;
    material: number;
}

export const DEFAULT_CURRENCY = "EUR";

export interface DashboardBundle {
    projectName: string;
    currency: string;
    contract: string;
    contractPrice: number | null;
    reserve: number | null;
    contractSigned: string | null;
    baselineName: string;
    baselineId: string | null;
    plan: PlanPoint[];
    snapshots: SnapshotHeader[];
    risks: RiskInput[];
    thresholds: ThresholdInput[];
}
