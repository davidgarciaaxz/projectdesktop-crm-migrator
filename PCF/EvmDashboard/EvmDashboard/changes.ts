/**
 * «What changed» tab: compares two saved closings (EVM snapshots) of the project. Pure functions, no Dataverse access.
 * A is the closing analysed (by default the latest), B the one it is compared with (by default the previous one).
 */
import type { ChangeLine, FinishRow, MonthProgressData, MonthTask, ProgressNote } from "./api";
import { EvmHeader, SnapshotHeader, compareWbs, cpiOfType, lastDayOfMonth, mainEac } from "./metrics";

/** Progress jump (percentage points between both closings) that the plan checks report. */
export const PROGRESS_JUMP_POINTS = 30;
/** Rows shown before «see all» in the tasks and schedule tables. */
export const CHANGES_TOP = 10;
/** Smallest |impact| (€) that counts as a change: below it the amount shows as 0,00. */
export const MIN_IMPACT = 0.005;
/** EAC change below this share of the larger EAC is «minimal»: the waterfall axis starts at zero. */
export const MINIMAL_EAC_SHARE = 0.01;

export type ChangeTypeKey = "labor" | "material" | "expense" | "total";
export type BridgeKey = "start" | "labor" | "material" | "expense" | "rest" | "variation" | "baseline" | "end";

export interface DeltaValue {
    a: number | null;
    b: number | null;
    delta: number | null;
}

export interface ChangeCards {
    cpi: DeltaValue;
    spi: DeltaValue;
    svt: DeltaValue;
    eac: DeltaValue;
    /** EV earned between both closings (ΔEV) and AC spent (ΔAC). */
    evMonth: number | null;
    acMonth: number | null;
    /** ΔEV / ΔAC; null when ΔAC ≤ 0. */
    cpiMonth: number | null;
    /** % complete (axz_percentcomplete) of both closings and the difference in points. */
    progress: DeltaValue;
}

export interface TypeRow {
    key: ChangeTypeKey;
    evMonth: number | null;
    acMonth: number | null;
    cpiMonth: number | null;
    cpi: DeltaValue;
}

export interface BridgeStep {
    key: BridgeKey;
    value: number;
}

export interface Bridge {
    eacA: number;
    eacB: number;
    /** start, contributions, end. The contributions always add up to eacA − eacB. */
    steps: BridgeStep[];
    split: boolean;
    /** |EAC A − EAC B| < 1 % of max(|EAC A|, |EAC B|): the axis starts at zero. */
    minimal: boolean;
}

export type TaskStatus = "both" | "new" | "removed";

export interface TaskChange {
    key: string;
    taskId: string;
    wbs: string;
    name: string;
    status: TaskStatus;
    percentA: number | null;
    percentB: number | null;
    evA: number | null;
    evB: number | null;
    acA: number | null;
    acB: number | null;
    evDelta: number;
    acDelta: number;
    /** ΔEV − ΔAC: negative = the task lowered the CPI. */
    impact: number;
    comment: string;
    /** Planned finish of the task saved in each closing (axz_plannedfinish, yyyy-MM-dd); null when the closing does not have it. */
    finishA: string | null;
    finishB: string | null;
}

/**
 * «baseline»: current finish of the task against its baseline finish (closings without axz_plannedfinish).
 * «closing»: planned finish saved in closing A against the one saved in closing B.
 */
export type ScheduleMode = "baseline" | "closing";

/** A task whose finish moved. before / after = baseline / current finish («baseline» mode) or finish in B / in A («closing» mode). */
export interface FinishChange {
    wbs: string;
    name: string;
    milestone: boolean;
    before: string;
    after: string;
    /** Calendar days: after − before (positive = later). */
    days: number;
}

export interface PlanChecks {
    baselineChanged: boolean;
    baselineA: string;
    baselineB: string;
    bac: DeltaValue;
    newTasks: number;
    removedTasks: number;
    /** Tasks in progress with ProjectHub's rule and how many have an «Avance del mes» row of A's month; null until loaded. */
    inProgress: number | null;
    informed: number | null;
    /** ΔAC > 0 (true), ≤ 0 (false) or unknown (null). */
    acLoaded: boolean | null;
    jumps: number;
    jumpsWithComment: number;
}

export interface TopShare {
    names: string[];
    /** Share of Σ|impact| of all matched tasks taken by the first two, in %. */
    share: number | null;
}

export interface WorstType {
    key: ChangeTypeKey;
    /** ΔEV − ΔAC of the type (negative). */
    value: number;
}

/** The value as displayed with the given decimals is zero (e.g. 0,004 with 2 decimals). */
export function roundsToZero(value: number, digits: number): boolean {
    return Number(Math.abs(value).toFixed(digits)) === 0;
}

function delta(a: number | null, b: number | null): DeltaValue {
    return { a, b, delta: a === null || b === null ? null : a - b };
}

function minus(a: number | null, b: number | null): number | null {
    return a === null || b === null ? null : a - b;
}

function ratio(numerator: number | null, denominator: number | null): number | null {
    return numerator === null || denominator === null || denominator <= 0 ? null : numerator / denominator;
}

/** True when both closings were calculated against a different baseline (by id; by name when an id is missing). */
export function baselineChanged(a: SnapshotHeader, b: SnapshotHeader): boolean {
    if (a.baselineId && b.baselineId) return a.baselineId !== b.baselineId;
    return a.header.baselineName !== b.header.baselineName;
}

/** Closings that can be compared with A: older than A (by axz_periodstart), newest first. */
export function olderThan(snapshots: SnapshotHeader[], id: string | null): SnapshotHeader[] {
    const current = snapshots.find((row) => row.id === id);
    const month = current?.header.reportingMonth;
    if (!month) return [];
    return snapshots
        .filter((row) => row.header.reportingMonth !== null && row.header.reportingMonth < month)
        .sort((x, y) => (y.header.reportingMonth ?? "").localeCompare(x.header.reportingMonth ?? ""));
}

/** Snapshots with a reporting month, newest first. */
export function comparable(snapshots: SnapshotHeader[]): SnapshotHeader[] {
    return snapshots
        .filter((row) => row.header.reportingMonth !== null)
        .sort((x, y) => (y.header.reportingMonth ?? "").localeCompare(x.header.reportingMonth ?? ""));
}

export function changeCards(a: EvmHeader, b: EvmHeader): ChangeCards {
    const evMonth = minus(a.ev, b.ev);
    const acMonth = minus(a.ac, b.ac);
    return {
        cpi: delta(a.cpi, b.cpi),
        spi: delta(a.spi, b.spi),
        svt: delta(a.svtMonths, b.svtMonths),
        eac: delta(mainEac(a), mainEac(b)),
        evMonth,
        acMonth,
        cpiMonth: ratio(evMonth, acMonth),
        progress: delta(a.percentComplete, b.percentComplete),
    };
}

/** EV and AC of the month by cost type, month CPI and cumulative CPI. Expenses have no EV split (only AC). */
export function typeRows(a: EvmHeader, b: EvmHeader): TypeRow[] {
    const row = (key: ChangeTypeKey, evA: number | null, evB: number | null, acA: number | null, acB: number | null): TypeRow => {
        const evMonth = minus(evA, evB);
        const acMonth = minus(acA, acB);
        return { key, evMonth, acMonth, cpiMonth: ratio(evMonth, acMonth), cpi: delta(cpiOfType(evA, acA), cpiOfType(evB, acB)) };
    };
    const total = row("total", a.ev, b.ev, a.ac, b.ac);
    total.cpi = delta(a.cpi, b.cpi);
    return [
        row("labor", a.evLabor, b.evLabor, a.acLabor, b.acLabor),
        row("material", a.evMaterial, b.evMaterial, a.acMaterial, b.acMaterial),
        row("expense", null, null, a.acExpense, b.acExpense),
        total,
    ].filter((item) => item.key === "total" || item.acMonth !== null || item.evMonth !== null);
}

/** EV by type is missing in one of the closings (snapshots calculated before 24/12/2026). */
export function evByTypeMissing(a: EvmHeader, b: EvmHeader): { a: boolean; b: boolean } {
    return { a: a.evLabor === null && a.evMaterial === null, b: b.evLabor === null && b.evMaterial === null };
}

/**
 * EAC bridge B → A. Bars by cost type (ΔAC of the type, when both closings have it), «Baseline change» (BAC A − BAC B, only when
 * the baseline differs) and «Rest / ETC» with what is left, so the bars always add up exactly to EAC A − EAC B. Without AC by type
 * a single «Variation» bar is shown instead of the type bars and the rest.
 */
export function eacBridge(a: SnapshotHeader, b: SnapshotHeader): Bridge | null {
    const eacA = mainEac(a.header);
    const eacB = mainEac(b.header);
    if (eacA === null || eacB === null) return null;
    const steps: BridgeStep[] = [];
    let explained = 0;
    const types: [BridgeKey, number | null][] = [
        ["labor", minus(a.header.acLabor, b.header.acLabor)],
        ["material", minus(a.header.acMaterial, b.header.acMaterial)],
        ["expense", minus(a.header.acExpense, b.header.acExpense)],
    ];
    const known = types.filter((item): item is [BridgeKey, number] => item[1] !== null);
    for (const [key, value] of known) {
        steps.push({ key, value });
        explained += value;
    }
    const baselineStep = baselineChanged(a, b) && a.header.bac !== null && b.header.bac !== null ? a.header.bac - b.header.bac : null;
    if (baselineStep !== null) explained += baselineStep;
    const rest = eacA - eacB - explained;
    steps.push({ key: known.length > 0 ? "rest" : "variation", value: rest });
    if (baselineStep !== null) steps.push({ key: "baseline", value: baselineStep });
    const minimal = Math.abs(eacA - eacB) < MINIMAL_EAC_SHARE * Math.max(Math.abs(eacA), Math.abs(eacB));
    return { eacA, eacB, steps: [{ key: "start", value: eacB }, ...steps, { key: "end", value: eacA }], split: known.length > 0, minimal };
}

function lineKeyMaps(lines: ChangeLine[]): { byTask: Map<string, number>; byBaseline: Map<string, number>; byWbs: Map<string, number> } {
    const byTask = new Map<string, number>();
    const byBaseline = new Map<string, number>();
    const byWbs = new Map<string, number>();
    lines.forEach((line, position) => {
        if (line.taskId && !byTask.has(line.taskId)) byTask.set(line.taskId, position);
        if (line.baselineTaskId && !byBaseline.has(line.baselineTaskId)) byBaseline.set(line.baselineTaskId, position);
        const wbs = `${line.wbs}|${line.name}`;
        if (!byWbs.has(wbs)) byWbs.set(wbs, position);
    });
    return { byTask, byBaseline, byWbs };
}

/** Comments of a task in (cutoff B, cutoff A], oldest first, joined with « · ». */
function commentOf(notes: ProgressNote[], taskId: string): string {
    if (!taskId) return "";
    return notes
        .filter((note) => note.taskId === taskId && note.comment !== "")
        .sort((x, y) => x.periodEnd.localeCompare(y.periodEnd))
        .map((note) => note.comment)
        .join(" · ");
}

/**
 * Task lines of A matched with those of B: by project task, then by baseline task, then by WBS + name. Lines only in A are «new»,
 * only in B «removed». Matched lines are sorted by |impact| (impact = ΔEV − ΔAC), new and removed ones go last.
 */
export function taskChanges(linesA: ChangeLine[], linesB: ChangeLine[], notes: ProgressNote[]): TaskChange[] {
    const maps = lineKeyMaps(linesB);
    const used = new Set<number>();
    const find = (line: ChangeLine): number | undefined => {
        const candidates = [
            line.taskId ? maps.byTask.get(line.taskId) : undefined,
            line.baselineTaskId ? maps.byBaseline.get(line.baselineTaskId) : undefined,
            maps.byWbs.get(`${line.wbs}|${line.name}`),
        ];
        return candidates.find((position) => position !== undefined && !used.has(position));
    };
    const rows: TaskChange[] = [];
    const build = (key: string, status: TaskStatus, lineA: ChangeLine | null, lineB: ChangeLine | null): TaskChange => {
        const evA = lineA?.ev ?? null;
        const evB = lineB?.ev ?? null;
        const acA = lineA?.ac ?? null;
        const acB = lineB?.ac ?? null;
        const evDelta = (evA ?? 0) - (evB ?? 0);
        const acDelta = (acA ?? 0) - (acB ?? 0);
        const fromA = lineA?.taskId ?? "";
        const taskId = fromA !== "" ? fromA : lineB?.taskId ?? "";
        const source = lineA ?? lineB;
        return {
            key, taskId, status,
            wbs: source?.wbs ?? "",
            name: source?.name ?? "",
            percentA: lineA?.percent ?? null,
            percentB: lineB?.percent ?? null,
            evA, evB, acA, acB, evDelta, acDelta,
            impact: evDelta - acDelta,
            comment: commentOf(notes, taskId),
            finishA: lineA?.plannedFinish ?? null,
            finishB: lineB?.plannedFinish ?? null,
        };
    };
    linesA.forEach((line, position) => {
        const match = find(line);
        if (match !== undefined) used.add(match);
        rows.push(build(`a${position}`, match === undefined ? "new" : "both", line, match === undefined ? null : linesB[match]));
    });
    linesB.forEach((line, position) => {
        if (!used.has(position)) rows.push(build(`b${position}`, "removed", null, line));
    });
    const rank = (status: TaskStatus): number => (status === "both" ? 0 : status === "new" ? 1 : 2);
    return rows.sort((x, y) => rank(x.status) - rank(y.status) || Math.abs(y.impact) - Math.abs(x.impact) || compareWbs(x.wbs, y.wbs));
}

/** A matched task moved: |impact| ≥ 0,005 € or its % complete changed between both closings. */
export function taskMoved(row: TaskChange): boolean {
    const percentChanged = row.percentA === null || row.percentB === null ? row.percentA !== row.percentB : Math.abs(row.percentA - row.percentB) > 1e-9;
    return Math.abs(row.impact) >= MIN_IMPACT || percentChanged;
}

/** «WBS · name» (only the name when the task has no WBS). */
export function taskLabel(row: { wbs: string; name: string }): string {
    return row.wbs ? `${row.wbs} · ${row.name}` : row.name;
}

/** The two matched tasks with the largest |impact| (≥ 0,005 €) and their share of Σ|impact| of those tasks. */
export function topShare(rows: TaskChange[]): TopShare {
    const matched = rows.filter((row) => row.status === "both" && Math.abs(row.impact) >= MIN_IMPACT);
    const total = matched.reduce((sum, row) => sum + Math.abs(row.impact), 0);
    const top = matched.slice(0, 2);
    const share = total === 0 ? null : (top.reduce((sum, row) => sum + Math.abs(row.impact), 0) / total) * 100;
    return { names: top.map(taskLabel), share };
}

/** Cost type with the largest negative ΔEV − ΔAC (labour or material, the ones with an EV split); null if none is negative. */
export function worstType(rows: TypeRow[]): WorstType | null {
    let worst: WorstType | null = null;
    for (const row of rows) {
        if ((row.key !== "labor" && row.key !== "material") || row.evMonth === null || row.acMonth === null) continue;
        const value = row.evMonth - row.acMonth;
        if (value < 0 && (worst === null || value < worst.value)) worst = { key: row.key, value };
    }
    return worst;
}

function dayNumber(value: string): number {
    return Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) / 86400000;
}

function finishMove(wbs: string, name: string, milestone: boolean, before: string | null, after: string | null): FinishChange[] {
    if (!before || !after) return [];
    const days = dayNumber(after) - dayNumber(before);
    return days === 0 ? [] : [{ wbs, name, milestone, before, after, days }];
}

function byMilestoneAndDays(x: FinishChange, y: FinishChange): number {
    return Number(y.milestone) - Number(x.milestone) || Math.abs(y.days) - Math.abs(x.days) || compareWbs(x.wbs, y.wbs);
}

/** Tasks and milestones whose current finish differs from the baseline finish, in calendar days. Milestones first, then |days|. */
export function finishChanges(rows: FinishRow[]): FinishChange[] {
    return rows.flatMap((row) => finishMove(row.wbs, row.name, row.milestone, row.baselineFinish, row.currentFinish)).sort(byMilestoneAndDays);
}

/** «closing» mode is possible: at least one task present in both closings has a planned finish saved in A and in B. */
export function hasClosingFinishes(rows: TaskChange[]): boolean {
    return rows.some((row) => row.status === "both" && row.finishA !== null && row.finishB !== null);
}

/**
 * Tasks present in both closings whose saved planned finish moved from B to A, in calendar days (positive = later).
 * Milestone = msdyn_ismilestone of the current task. Milestones first, then |days|.
 */
export function closingFinishChanges(rows: TaskChange[], milestoneIds: ReadonlySet<string>): FinishChange[] {
    return rows
        .filter((row) => row.status === "both")
        .flatMap((row) => finishMove(row.wbs, row.name, row.taskId !== "" && milestoneIds.has(row.taskId), row.finishB, row.finishA))
        .sort(byMilestoneAndDays);
}

/**
 * Tasks «in progress» in a month with ProjectHub's rule (model/rules.ts taskStats): leaf tasks (not summary and not parent of another
 * task) that overlap the month (start ≤ last day and no finish or finish ≥ first day) and are below 100 %, or whose % is 1–99.
 * % = axz_pmpercentcomplete (empty = 0). month is yyyy-MM.
 */
export function monthInProgress(tasks: MonthTask[], month: string): string[] {
    const parents = new Set(tasks.map((task) => task.parentId).filter((id) => id !== ""));
    const first = `${month}-01`;
    const last = lastDayOfMonth(month);
    const ids: string[] = [];
    for (const task of tasks) {
        if (task.summary || parents.has(task.id)) continue;
        const percent = task.percent ?? 0;
        const inWindow = task.start !== null && task.start <= last && (task.finish === null || task.finish >= first);
        if ((inWindow && percent < 100) || (percent >= 1 && percent <= 99)) ids.push(task.id);
    }
    return ids;
}

/** Plan and data checks of both closings. «Month progress reported» uses ProjectHub's rule on the current project tasks (A's month). */
export function planChecks(
    a: SnapshotHeader, b: SnapshotHeader, rows: TaskChange[] | null, progress: MonthProgressData | null, acMonth: number | null,
): PlanChecks {
    const month = a.header.reportingMonth;
    const inProgress = progress && month ? monthInProgress(progress.tasks, month) : null;
    const informedTasks = new Set(progress?.informedTaskIds ?? []);
    const jumps = (rows ?? []).filter((row) => row.status === "both" && row.percentA !== null && row.percentB !== null
        && Math.abs(row.percentA - row.percentB) > PROGRESS_JUMP_POINTS);
    return {
        baselineChanged: baselineChanged(a, b),
        baselineA: a.header.baselineName,
        baselineB: b.header.baselineName,
        bac: delta(a.header.bac, b.header.bac),
        newTasks: (rows ?? []).filter((row) => row.status === "new").length,
        removedTasks: (rows ?? []).filter((row) => row.status === "removed").length,
        inProgress: inProgress === null ? null : inProgress.length,
        informed: inProgress === null ? null : inProgress.filter((id) => informedTasks.has(id)).length,
        acLoaded: acMonth === null ? null : acMonth > 0,
        jumps: jumps.length,
        jumpsWithComment: jumps.filter((row) => row.comment !== "").length,
    };
}

/** Window of the «Avance del mes» history: (cutoff B, cutoff A]; the last day of the month when a cutoff is missing. */
export function notesWindow(a: EvmHeader, b: EvmHeader): { after: string | null; until: string } | null {
    const until = a.cutoffDate ?? (a.reportingMonth ? lastDayOfMonth(a.reportingMonth) : null);
    if (!until) return null;
    const after = b.cutoffDate ?? (b.reportingMonth ? lastDayOfMonth(b.reportingMonth) : null);
    return { after, until };
}

function assert(condition: boolean, message: string, failures: string[]): void {
    if (!condition) failures.push(message);
}

export function changesSelfCheck(): string[] {
    const failures: string[] = [];
    const line = (taskId: string, baselineTaskId: string, wbs: string, ev: number, ac: number, percent: number, plannedFinish: string | null = null): ChangeLine => ({
        taskId, baselineTaskId, wbs, name: `T${wbs}`, bac: 100, ev, ac, percent, plannedFinish,
    });
    const rows = taskChanges(
        [line("t1", "b1", "1", 50, 80, 50), line("", "b2", "2", 30, 20, 30), line("t3", "", "3", 5, 0, 5), line("", "", "4", 40, 40, 90)],
        [line("t1", "bx", "1", 40, 40, 40), line("t2", "b2", "2", 25, 20, 25), line("t9", "b9", "9", 10, 10, 10), line("", "", "4", 10, 10, 50)],
        [{ taskId: "t1", periodEnd: "2026-12-31", previous: 40, newPercent: 50, comment: "c1" }],
    );
    assert(rows.map((row) => `${row.wbs}:${row.status}`).join() === "1:both,2:both,4:both,3:new,9:removed", "changes: match by task, baseline task, WBS", failures);
    assert(rows[0].impact === 10 - 40 && rows[0].comment === "c1", "changes: impact and comment", failures);
    const share = topShare(rows);
    assert(share.share !== null && Math.abs(share.share - (30 + 5) / (30 + 5 + 0) * 100) < 1e-9, "changes: top share", failures);
    assert(finishChanges([
        { taskId: "x", wbs: "1", name: "a", milestone: false, currentFinish: "2027-03-01", baselineFinish: "2027-02-27" },
        { taskId: "y", wbs: "2", name: "b", milestone: true, currentFinish: "2027-01-01", baselineFinish: "2027-01-02" },
        { taskId: "z", wbs: "3", name: "c", milestone: false, currentFinish: "2027-01-01", baselineFinish: "2027-01-01" },
    ]).map((row) => `${row.wbs}:${row.days}`).join() === "2:-1,1:2", "changes: finish days (calendar, leap-free Feb)", failures);
    // Schedule against the previous closing: only tasks in both closings with a finish in A and B that moved; milestones first.
    const finishRows = taskChanges(
        [line("t1", "", "1", 0, 0, 0, "2027-03-01"), line("t2", "", "2", 0, 0, 0, "2027-01-01"), line("t3", "", "3", 0, 0, 0, "2027-05-05"),
            line("t4", "", "4", 0, 0, 0, null), line("t5", "", "5", 0, 0, 0, "2027-06-01")],
        [line("t1", "", "1", 0, 0, 0, "2027-02-27"), line("t2", "", "2", 0, 0, 0, "2027-01-11"), line("t3", "", "3", 0, 0, 0, "2027-05-05"),
            line("t4", "", "4", 0, 0, 0, "2027-04-01")],
        [],
    );
    assert(hasClosingFinishes(finishRows), "changes: closing finishes available", failures);
    assert(closingFinishChanges(finishRows, new Set(["t2"])).map((row) => `${row.wbs}:${row.days}:${row.milestone ? "m" : ""}:${row.before}>${row.after}`).join()
        === "2:-10:m:2027-01-11>2027-01-01,1:2::2027-02-27>2027-03-01", "changes: finish moved since the previous closing", failures);
    const oldB = taskChanges([line("t1", "", "1", 0, 0, 0, "2027-03-01")], [line("t1", "", "1", 0, 0, 0, null)], []);
    assert(!hasClosingFinishes(oldB) && closingFinishChanges(oldB, new Set()).length === 0, "changes: closing B without planned finish → baseline mode", failures);
    assert(share.names.join("|") === "1 · T1|2 · T2", "changes: top names «WBS · name»", failures);
    const still = taskChanges([line("t1", "", "1", 50, 50.004, 40)], [line("t1", "", "1", 50, 50, 40)], []);
    assert(!taskMoved(still[0]) && topShare(still).share === null, "changes: |impact| < 0,005 and same % is not a move", failures);
    const progressOnly = taskChanges([line("t1", "", "1", 50, 50, 45)], [line("t1", "", "1", 50, 50, 40)], []);
    assert(taskMoved(progressOnly[0]), "changes: a % change is a move", failures);
    assert(roundsToZero(0.004, 2) && roundsToZero(-0.0049, 2) && !roundsToZero(0.006, 2) && roundsToZero(0.04, 1) && !roundsToZero(0.05, 1), "changes: rounds to zero", failures);
    const task = (id: string, parentId: string, start: string | null, finish: string | null, percent: number | null, summary = false): MonthTask => ({
        id, parentId, summary, start, finish, percent,
    });
    const hub = monthInProgress([
        task("p", "", "2026-01-01", "2027-12-31", 50),
        task("c1", "p", "2026-12-10", "2027-01-15", null),
        task("c2", "p", "2026-10-01", "2026-11-30", 50),
        task("c3", "p", "2026-10-01", "2026-11-30", 100),
        task("c4", "p", "2026-12-01", "2026-12-31", 100),
        task("c5", "p", "2027-01-02", null, 0),
        task("c6", "p", "2026-11-01", null, 0),
        task("s", "", "2026-12-01", "2026-12-31", 10, true),
    ], "2026-12");
    assert(hub.join() === "c1,c2,c6", "changes: ProjectHub in-progress rule", failures);
    return failures;
}
