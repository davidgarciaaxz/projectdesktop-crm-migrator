import { ProgramSummary, ProjectRow, SnapshotStatus, safeRatio } from "./programMetrics";

export interface BudgetRow {
    projectId: string;
    name: string;
    status: SnapshotStatus;
    /** yyyy-MM of the snapshot used; null without snapshot. */
    snapshotMonth: string | null;
    /** BAC of the latest snapshot. */
    budget: number | null;
    /** AC of the latest snapshot. */
    actual: number | null;
    /** AC / BAC as a percentage; null when BAC is 0 or missing (or AC is missing). */
    consumedPercent: number | null;
    /** EAC of the latest snapshot; null when missing. */
    forecast: number | null;
    /** BAC − EAC (same as the Summary tab). Negative = overrun. */
    deviation: number | null;
    /** EAC > BAC. */
    overBudget: boolean;
}

export interface BudgetTotals {
    /** Σ BAC over projects with snapshot. */
    budget: number;
    /** Σ AC over projects with snapshot. */
    actual: number;
    /** Σ AC / Σ BAC as a percentage; null when Σ BAC is 0. */
    consumedPercent: number | null;
    /** Σ EAC over projects with EAC; null when none has it. */
    forecast: number | null;
    /** Σ (BAC − EAC) over projects with EAC; null when none has it. */
    deviation: number | null;
    /** Projects with a snapshot (denominator of the coverage note). */
    snapshotCount: number;
    /** Projects counted in forecast / deviation (snapshot with EAC). */
    eacCount: number;
}

export interface BudgetSummary {
    rows: BudgetRow[];
    /** Null when no project has a snapshot. */
    totals: BudgetTotals | null;
    /** Shared bar scale: max over projects of (BAC, EAC, AC); 0 when there is nothing to draw. */
    scaleMax: number;
}

/** Consumed percentage = actual / budget × 100; null when the budget is 0 or either value is missing. */
export function consumedPercentOf(actual: number | null, budget: number | null): number | null {
    if (actual === null || budget === null) return null;
    const ratio = safeRatio(actual, budget);
    return ratio === null ? null : ratio * 100;
}

/** A project is over budget when its forecast at completion (EAC) exceeds its budget (BAC). */
export function isOverBudget(budget: number | null, forecast: number | null): boolean {
    return budget !== null && forecast !== null && forecast > budget;
}

function toBudgetRow(row: ProjectRow): BudgetRow {
    return {
        projectId: row.projectId,
        name: row.name,
        status: row.status,
        snapshotMonth: row.snapshotMonth,
        budget: row.bac,
        actual: row.ac,
        consumedPercent: consumedPercentOf(row.ac, row.bac),
        forecast: row.eac,
        deviation: row.deviation,
        overBudget: isOverBudget(row.bac, row.eac),
    };
}

/** Budget view of the Summary data: same projects, same order, same latest snapshots. No extra queries. */
export function buildBudget(summary: ProgramSummary): BudgetSummary {
    const rows = summary.rows.map(toBudgetRow);
    const totals = summary.totals;
    const scaleMax = rows.reduce(
        (max, row) => Math.max(max, row.budget ?? 0, row.forecast ?? 0, row.actual ?? 0),
        0,
    );
    return {
        rows,
        scaleMax,
        totals: totals === null ? null : {
            budget: totals.bac,
            actual: totals.ac,
            consumedPercent: consumedPercentOf(totals.ac, totals.bac),
            forecast: totals.eac,
            deviation: totals.deviation,
            snapshotCount: totals.snapshotCount,
            eacCount: totals.eacCount,
        },
    };
}
