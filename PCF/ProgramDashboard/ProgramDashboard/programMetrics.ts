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
    /** Σ EAC over projects with EAC; null when none has it. */
    eac: number | null;
    /** ΣEV / ΣAC over projects whose snapshot has AC > 0 only; null when none. */
    cpi: number | null;
    spi: number | null;
    percentEv: number | null;
    /** Σ (BAC − EAC) over the same projects counted in eac; null when none. Negative = overrun. */
    deviation: number | null;
    /** Projects with a snapshot (denominator of the coverage note). */
    snapshotCount: number;
    /** Projects counted in CPI (snapshot with AC > 0). */
    cpiCount: number;
    /** Projects counted in EAC / VAC (snapshot with EAC). */
    eacCount: number;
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

/** Projects of one program inside a portfolio, with their subtotal. programId "" = projects without program. */
export interface ProgramGroup {
    programId: string;
    programName: string;
    rows: ProjectRow[];
    /** Same rules as the portfolio total, over the projects of the group only; null when none has a snapshot. */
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

/** Deviation at completion (VAC) = BAC − EAC, from the snapshot's BAC and EAC. Negative = overrun. */
export function deviationOf(bac: number | null, eac: number | null): number | null {
    return eac === null || bac === null ? null : bac - eac;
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
            deviation: deviationOf(snapshot.bac, snapshot.eac),
        };
    });

    return withTotals(cutoffMonth, newest, rows, used);
}

/** Groups the summary rows by program (sorted by name, projects without program last) with the subtotal of each group. */
export function groupByProgram(projects: ProgramProject[], snapshots: SnapshotInput[], rows: ProjectRow[]): ProgramGroup[] {
    const groups = new Map<string, { programName: string; projects: ProgramProject[] }>();
    for (const project of projects) {
        const group = groups.get(project.programId) ?? { programName: project.programName, projects: [] };
        group.projects.push(project);
        groups.set(project.programId, group);
    }
    const rowById = new Map(rows.map((row) => [row.projectId, row]));
    return [...groups.entries()]
        .sort(([idA, a], [idB, b]) => (idA === "" ? 1 : 0) - (idB === "" ? 1 : 0) || a.programName.localeCompare(b.programName))
        .map(([programId, group]) => ({
            programId,
            programName: group.programName,
            rows: group.projects.flatMap((project) => rowById.get(project.id) ?? []),
            // The subtotal reuses the total calculation over the group's projects.
            totals: buildSummary(group.projects, snapshots).totals,
        }));
}

function withTotals(cutoffMonth: string | null, newest: SnapshotInput | undefined, rows: ProjectRow[], used: SnapshotInput[]): ProgramSummary {
    if (used.length === 0) return { cutoffMonth: null, cutoffDate: null, rows, totals: null };

    const sum = (pick: (snapshot: SnapshotInput) => number | null): number => used.reduce((total, item) => total + (pick(item) ?? 0), 0);
    const bac = sum((item) => item.bac);
    const pv = sum((item) => item.pv);
    const ev = sum((item) => item.ev);
    const ac = sum((item) => item.ac);
    const withAc = used.filter((item) => (item.ac ?? 0) > 0);
    const withEac = used.filter((item) => item.eac !== null);
    const cpiEv = withAc.reduce((total, item) => total + (item.ev ?? 0), 0);
    const cpiAc = withAc.reduce((total, item) => total + (item.ac ?? 0), 0);
    const eac = withEac.reduce((total, item) => total + (item.eac ?? 0), 0);
    const vac = withEac.reduce((total, item) => total + (item.bac ?? 0) - (item.eac ?? 0), 0);
    return {
        cutoffMonth,
        cutoffDate: newest?.cutoffDate ?? null,
        rows,
        totals: {
            bac, pv, ev, ac,
            eac: withEac.length === 0 ? null : eac,
            cpi: withAc.length === 0 ? null : safeRatio(cpiEv, cpiAc),
            spi: safeRatio(ev, pv),
            percentEv: bac === 0 ? null : (ev / bac) * 100,
            deviation: withEac.length === 0 ? null : vac,
            snapshotCount: used.length,
            cpiCount: withAc.length,
            eacCount: withEac.length,
        },
    };
}
