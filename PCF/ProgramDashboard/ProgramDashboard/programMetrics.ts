import { monthKey } from "./metrics";
import { ProgramProject, SnapshotInput } from "./models";

/** current: snapshot of the cutoff month. older: snapshot of an earlier month (still counted). none: no snapshot (not counted). */
export type SnapshotStatus = "current" | "older" | "none";

export interface ProjectRow {
    projectId: string;
    name: string;
    status: SnapshotStatus;
    /** yyyy-MM of the snapshot used; null without snapshot. */
    snapshotMonth: string | null;
    bac: number | null;
    ev: number | null;
    ac: number | null;
    cpi: number | null;
    spi: number | null;
    eac: number | null;
    deviation: number | null;
}

export interface ProgramTotals {
    bac: number;
    pv: number;
    ev: number;
    ac: number;
    eac: number;
    cpi: number | null;
    spi: number | null;
    percentEv: number | null;
    deviation: number;
}

export interface ProgramSummary {
    /** yyyy-MM of the most recent snapshot period; null when no project has a snapshot. */
    cutoffMonth: string | null;
    /** axz_cutoffdate (yyyy-MM-dd) of the most recent snapshot. */
    cutoffDate: string | null;
    rows: ProjectRow[];
    /** Null when no project has a snapshot. */
    totals: ProgramTotals | null;
}

/** Division that returns null instead of Infinity/NaN when the denominator is 0. */
export function safeRatio(numerator: number, denominator: number): number | null {
    return denominator === 0 ? null : numerator / denominator;
}

function byRecency(a: SnapshotInput, b: SnapshotInput): number {
    const period = (b.periodStart ?? "").localeCompare(a.periodStart ?? "");
    return period !== 0 ? period : (b.cutoffDate ?? "").localeCompare(a.cutoffDate ?? "");
}

/** Most recent snapshot per project, ordered by axz_periodstart (then cutoff date) descending. */
export function latestByProject(snapshots: SnapshotInput[]): Map<string, SnapshotInput> {
    const latest = new Map<string, SnapshotInput>();
    for (const snapshot of [...snapshots].filter((item) => item.periodStart !== null).sort(byRecency)) {
        if (!latest.has(snapshot.projectId)) latest.set(snapshot.projectId, snapshot);
    }
    return latest;
}

function emptyRow(project: ProgramProject): ProjectRow {
    return {
        projectId: project.id, name: project.name, status: "none", snapshotMonth: null,
        bac: null, ev: null, ac: null, cpi: null, spi: null, eac: null, deviation: null,
    };
}

function deviationOf(eac: number | null, bac: number | null): number | null {
    return eac === null || bac === null ? null : eac - bac;
}

export function buildSummary(projects: ProgramProject[], snapshots: SnapshotInput[]): ProgramSummary {
    const ids = new Set(projects.map((project) => project.id));
    const latest = latestByProject(snapshots.filter((snapshot) => ids.has(snapshot.projectId)));
    const newest = [...latest.values()].sort(byRecency)[0];
    const cutoffMonth = newest ? monthKey(newest.periodStart) : null;

    const used: SnapshotInput[] = [];
    const rows = projects.map((project): ProjectRow => {
        const snapshot = latest.get(project.id);
        if (!snapshot) return emptyRow(project);
        used.push(snapshot);
        const month = monthKey(snapshot.periodStart);
        return {
            projectId: project.id,
            name: project.name,
            status: month !== null && cutoffMonth !== null && month < cutoffMonth ? "older" : "current",
            snapshotMonth: month,
            bac: snapshot.bac,
            ev: snapshot.ev,
            ac: snapshot.ac,
            cpi: snapshot.cpi,
            spi: snapshot.spi,
            eac: snapshot.eac,
            deviation: deviationOf(snapshot.eac, snapshot.bac),
        };
    });

    if (used.length === 0) return { cutoffMonth: null, cutoffDate: null, rows, totals: null };

    const sum = (pick: (snapshot: SnapshotInput) => number | null): number => used.reduce((total, item) => total + (pick(item) ?? 0), 0);
    const bac = sum((item) => item.bac);
    const pv = sum((item) => item.pv);
    const ev = sum((item) => item.ev);
    const ac = sum((item) => item.ac);
    const eac = sum((item) => item.eac);
    return {
        cutoffMonth,
        cutoffDate: newest?.cutoffDate ?? null,
        rows,
        totals: {
            bac, pv, ev, ac, eac,
            cpi: safeRatio(ev, ac),
            spi: safeRatio(ev, pv),
            percentEv: bac === 0 ? null : (ev / bac) * 100,
            deviation: eac - bac,
        },
    };
}
