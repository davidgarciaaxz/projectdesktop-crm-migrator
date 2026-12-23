import {
    BaselineInfo,
    BaselineTaskRecord,
    PlanTask,
    barSpan,
    buildView,
    calendarDays,
    compareRows,
    compareWbs,
    currentBaselineId,
    defaultBaselineId,
    defaultScale,
    deviationStatus,
    filterComparison,
    flatRows,
    ganttRange,
    planTargets,
    timeScale,
    viewTargets,
    visibleRows,
    workingDays as workingDaysWith,
    workingDelta,
} from "./baseline";
import { checkState, filterPlanRows, planRows, scopeJson, toggleSelection } from "./setBaseline";
import { isAvailableBlock } from "./api";
import { dayKey, workingDays } from "./util";

function check(condition: boolean, message: string): void {
    if (!condition) throw new Error(`FAILED: ${message}`);
}

function record(id: string, taskId: string, wbs: string, name: string, extra: Partial<BaselineTaskRecord> = {}): BaselineTaskRecord {
    return {
        id, taskId, wbs, name, start: null, finish: null, duration: null, effort: null, totalCost: null,
        laborCost: null, materialCost: null, expenseCost: null, fixedCost: null, isSummary: false, isMilestone: false, ...extra,
    };
}

function baseline(id: string, number: number | null, status: number | null): BaselineInfo {
    return { id, name: id, number, status, source: 1, baselineDate: null, createdOn: null };
}

const GROUP = "Tasks that are no longer in the plan";

const NO_DATES = { start: null, finish: null, effort: null, duration: null, isSummary: false };

const plan: PlanTask[] = [
    { id: "p1", name: "Phase 1", parentId: null, displaySequence: 1, isMilestone: false, ...NO_DATES },
    { id: "t1", name: "Current name 1", parentId: "p1", displaySequence: 2, isMilestone: false, ...NO_DATES },
    { id: "t2", name: "Current name 2", parentId: "p1", displaySequence: 3, isMilestone: false, ...NO_DATES },
    { id: "p2", name: "Phase 2", parentId: null, displaySequence: 4, isMilestone: false, ...NO_DATES },
    { id: "t3", name: "Milestone", parentId: "p2", displaySequence: 5, isMilestone: false, ...NO_DATES },
    { id: "t4", name: "Not in this baseline", parentId: "p2", displaySequence: 6, isMilestone: false, ...NO_DATES },
];

const leaves: BaselineTaskRecord[] = [
    record("r2", "t2", "2", "Task two", { start: "2025-03-05", finish: "2025-03-14", duration: 8, effort: 20, totalCost: 200 }),
    record("r1", "t1", "1", "Task one", { start: "2025-03-03", finish: "2025-03-07", effort: 10, laborCost: 60, materialCost: 40 }),
    record("r3", "t3", "3", "Milestone", { start: "2025-04-01", finish: "2025-04-01", isMilestone: true }),
    record("r9", "gone", "9", "Removed task", { start: "2025-02-01", finish: "2025-02-03", effort: 5, totalCost: 50 }),
];

function selfCheck(): void {
    // Working days: Monday to Friday, both ends included.
    check(workingDays("2025-03-03", "2025-03-07") === 5, "Monday to Friday is 5 working days");
    check(workingDays("2025-03-07", "2025-03-10") === 2, "Friday to Monday is 2 working days");
    check(workingDays("2025-03-08", "2025-03-09") === 0, "a weekend has no working days");
    check(workingDays("2025-03-04", "2025-03-04") === 1, "a single working day counts 1");
    check(workingDays("2025-03-10", "2025-03-07") === 0, "a finish before the start counts 0");
    check(dayKey("2025-03-03") === "2025-03-03", "a bare date is kept");
    check(dayKey("") === null && dayKey("nonsense") === null, "empty or invalid dates are null");

    // Natural order of WBS codes.
    const codes = ["2", "1.10", "1", "1.2", "10", "1.2.1"].sort(compareWbs);
    check(codes.join(",") === "1,1.2,1.2.1,1.10,2,10", `natural WBS order, got ${codes.join(",")}`);
    check(compareWbs("", "1") > 0, "an empty WBS goes last");

    // Hierarchy from the current plan, summaries synthesized.
    const view = buildView(leaves, plan, GROUP);
    const keys = view.rows.map((row) => row.key).join(",");
    check(keys === "t:p1,r:r1,r:r2,t:p2,r:r3,group,r:r9", `plan order with the orphan group last, got ${keys}`);
    const byKey = new Map(view.rows.map((row) => [row.key, row] as const));
    const phase1 = byKey.get("t:p1")!;
    check(phase1.kind === "summary" && phase1.synthesized && !phase1.counts, "Phase 1 is a synthesized summary");
    check(phase1.name === "Phase 1", "the summary takes the name of the current task");
    check(phase1.start === "2025-03-03" && phase1.finish === "2025-03-14", "summary start is the minimum and finish the maximum");
    check(phase1.effort === 30 && phase1.cost === 300, `summary effort and cost are sums, got ${String(phase1.effort)} / ${String(phase1.cost)}`);
    check(phase1.level === 0 && byKey.get("r:r1")!.level === 1, "levels follow the hierarchy");
    check(phase1.wbs === "1" && byKey.get("r:r1")!.wbs === "1.1" && byKey.get("r:r2")!.wbs === "1.2", "WBS is computed on the current plan");
    check(byKey.get("r:r1")!.baselineWbs === "1", "the baseline WBS is kept apart");
    check(byKey.get("r:r1")!.name === "Task one", "a leaf keeps the name of the baseline");
    check(byKey.get("r:r1")!.cost === 100, "without a total cost the components are added");
    check(byKey.get("r:r1")!.durationDays === 5, "an empty duration is the working days between start and finish");
    check(byKey.get("r:r2")!.durationDays === 8, "a stored duration is kept");
    check(byKey.get("r:r3")!.durationDays === 0 && byKey.get("r:r3")!.kind === "milestone", "a milestone lasts 0 days");
    check(!byKey.has("t:t4"), "a current task without baseline row is not shown");
    const phase2 = byKey.get("t:p2")!;
    check(phase2.start === "2025-04-01" && phase2.finish === "2025-04-01" && phase2.effort === null, "summary with only a milestone");

    // Task whose current task no longer exists: it goes to the final group.
    const group = byKey.get("group")!;
    check(group.group && group.name === GROUP && group.level === 0, "the orphan group is a root row");
    const lost = byKey.get("r:r9")!;
    check(lost.parentKey === "group" && lost.level === 1 && lost.wbs === "" && lost.baselineWbs === "9", "orphan row under the group");
    check(group.effort === 5 && group.cost === 50, "the group adds its rows");

    // Totals leave summaries out, synthesized or not.
    const totals = view.totals;
    check(totals.tasks === 3 && totals.milestones === 1 && totals.summaries === 2, `totals count, got ${JSON.stringify(totals)}`);
    check(totals.effort === 35 && totals.cost === 350, `totals sum only rows that are not summaries, got ${String(totals.effort)} / ${String(totals.cost)}`);
    check(totals.start === "2025-02-01" && totals.finish === "2025-04-01", "totals start and finish");

    // A baseline that carries its summary rows: they are used as they are and not synthesized.
    const captured = [
        record("s1", "p1", "1", "Old phase name", { isSummary: true, start: "2025-03-01", finish: "2025-03-20", effort: 999, totalCost: 999 }),
        record("r1", "t1", "1.1", "Task one", { start: "2025-03-03", finish: "2025-03-07", effort: 10, totalCost: 100 }),
        record("r2", "t2", "1.2", "Task two", { start: "2025-03-05", finish: "2025-03-14", effort: 20, totalCost: 200 }),
    ];
    const own = buildView(captured, plan, GROUP);
    const summary = own.rows.find((row) => row.key === "r:s1")!;
    check(own.rows.length === 3, `no extra summary is synthesized, got ${own.rows.length} rows`);
    check(!summary.synthesized && summary.kind === "summary" && !summary.counts, "the summary row of the baseline is used");
    check(summary.name === "Phase 1", "a summary row takes the current task name");
    check(summary.effort === 999 && summary.start === "2025-03-01", "a summary row keeps its own values");
    check(own.totals.effort === 30 && own.totals.cost === 300 && own.totals.tasks === 2, "its values are not counted twice");

    // A milestone detected only by its current task (the baseline row does not flag it).
    const migrated = [
        record("m1", "t1", "1", "Contract Signing", { start: "2025-03-03", finish: "2025-03-03", duration: 1, effort: 0, totalCost: 0 }),
        record("m2", "t2", "2", "Plain task", { start: "2025-03-05", finish: "2025-03-14", effort: 20, totalCost: 200 }),
    ];
    const flagged = plan.map((task) => (task.id === "t1" ? { ...task, isMilestone: true } : task));
    const detected = buildView(migrated, flagged, GROUP);
    const hito = detected.rows.find((row) => row.key === "r:m1")!;
    check(hito.kind === "milestone" && hito.durationDays === 0, "a milestone flagged only by its current task lasts 0 days");
    check(detected.rows.find((row) => row.key === "r:m2")!.kind === "task", "a task not flagged anywhere stays a task");
    check(detected.totals.milestones === 1 && detected.totals.tasks === 1, "the card counts the detected milestone");
    check(buildView(migrated, plan, GROUP).totals.milestones === 0, "without the flag in the plan it is a task");

    // Collapse, search and flat list.
    const collapsed = visibleRows(view.rows, new Set(["t:p1"]), "");
    check(collapsed.map((row) => row.key).join(",") === "t:p1,t:p2,r:r3,group,r:r9", "a collapsed summary hides its children");
    const found = visibleRows(view.rows, new Set(["t:p1"]), "task two");
    check(found.map((row) => row.key).join(",") === "t:p1,r:r2", "the search shows the parents of a match and ignores the collapse");
    check(visibleRows(view.rows, new Set(), "1.2").some((row) => row.key === "r:r2"), "the search also finds by WBS");
    check(flatRows(view.rows, "").every((row) => !row.group) && flatRows(view.rows, "").length === 6, "the flat list drops the group row only");

    // Gantt: range, scale and bars.
    const range = ganttRange(view.rows)!;
    check(range.min === "2025-02-01" && range.max === "2025-04-01", `Gantt range, got ${JSON.stringify(range)}`);
    check(ganttRange([]) === null, "no dates, no range");
    const month = timeScale(range.min, range.max, "month");
    check(month.contains(range.min) && month.contains(range.max), "the range contains every date");
    check(month.contains("2025-01-20") && month.contains("2025-04-10"), "the range has a margin of half a period");
    check(!month.contains("2025-01-10") && !month.contains("2025-04-30"), "the margin is only half a period");
    check(month.x(range.min) > 0 && month.x(range.max) < month.width, "dates fall inside the width");
    check(month.x("2025-03-01") < month.x("2025-03-02") && month.x("2025-03-02") < month.x("2025-12-01"), "x never goes backwards");
    check(month.ticks[0].label === "Jan 2025" && month.ticks[0].yearStart && month.ticks[1].label === "Feb 2025", "month labels");
    check(timeScale("2025-01-01", "2026-12-31", "quarter").ticks[1].label === "Q1 2025", "quarter label");
    check(timeScale("2025-01-01", "2026-12-31", "quarter", { locale: "es", quarterPrefix: "T" }).ticks[1].label === "T1 2025", "quarter label in Spanish");
    check(timeScale("2025-01-01", "2030-12-31", "year").ticks.some((tick) => tick.label === "2027" && tick.yearStart), "year label");
    const wide = timeScale(range.min, range.max, "year", undefined, 2000);
    check(wide.width === 2000, `a short range fills the available width, got ${wide.width}`);
    check(wide.x(range.min) < wide.x(range.max) && wide.x(range.max) < 2000, "x stays inside the stretched width");
    const longRange = timeScale("2025-01-01", "2035-01-01", "year", undefined, 500);
    check(longRange.width === timeScale("2025-01-01", "2035-01-01", "year").width && longRange.width > 500, "a long range keeps the fixed pixels per day");
    check(!month.contains("2030-01-01"), "today outside the range draws no line");
    check(defaultScale("2025-01-01", "2026-06-30") === "month", "up to 18 months: month");
    check(defaultScale("2025-01-01", "2026-12-31") === "quarter", "more than 18 months: quarter");
    check(defaultScale("2025-01-01", "2029-12-31") === "quarter", "up to 5 years: quarter");
    check(defaultScale("2025-01-01", "2031-01-01") === "year", "more than 5 years: year");
    check(barSpan(byKey.get("r:r3")!)!.start === "2025-04-01", "a milestone bar sits on its date");
    check(barSpan({ ...byKey.get("r:r3")!, start: null, finish: null }) === null, "no dates, no bar");
    check(calendarDays("2025-03-03", "2025-03-09") === 7 && calendarDays(null, "2025-03-09") === null, "calendar days include both ends");

    // Current baseline.
    const list = [baseline("a", 1, 4), baseline("b", 3, 1), baseline("c", 2, 2), baseline("d", 4, 5)];
    check(currentBaselineId(list) === "c", "the current one is the highest Completed or Approved");
    check(defaultBaselineId([baseline("x", 2, 3), baseline("y", 5, 1)]) === "y", "without a current one the first (highest number) is chosen");
    check(currentBaselineId([baseline("x", 2, 3)]) === null, "no current baseline when none is Completed or Approved");
    check(defaultBaselineId([]) === null, "no baselines, no selection");
}

function compareCheck(): void {
    // Working-day deviation across a weekend, with sign.
    check(workingDelta("2025-03-07", "2025-03-10") === 1, "Friday to Monday is 1 working day later");
    check(workingDelta("2025-03-10", "2025-03-07") === -1, "Monday to the previous Friday is 1 working day earlier");
    check(workingDelta("2025-03-08", "2025-03-09") === 0, "Saturday to Sunday is 0 working days");
    check(workingDelta("2025-03-07", "2025-03-14") === 5 && workingDelta("2025-03-03", "2025-03-03") === 0, "a week is 5 working days");
    check(workingDelta(null, "2025-03-03") === null, "a missing date has no deviation");

    // Blocks of ExpandCalendar: numbers and enum names are both accepted.
    check(isAvailableBlock(0, -1) && isAvailableBlock(0, 0) && isAvailableBlock(0, null), "numeric available blocks");
    check(isAvailableBlock("Available", "Unspecified") && isAvailableBlock("Available", "Schedulable"), "text available blocks");
    check(isAvailableBlock("Available", undefined) && isAvailableBlock(0, "Schedulable"), "missing or mixed sub-code");
    check(!isAvailableBlock(1, 0) && !isAvailableBlock("Busy", "Schedulable"), "a busy block is not working time");
    check(!isAvailableBlock("Available", "Holiday") && !isAvailableBlock(0, 4) && !isAvailableBlock(null, null), "other sub-codes do not count");

    // Project calendar: holidays and extra working days replace the Monday to Friday rule.
    const holidays = new Set(["2026-12-25", "2027-01-01"]);
    const calendar = (key: string): boolean => {
        const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
        return weekday !== 0 && weekday !== 6 && !holidays.has(key);
    };
    const saturdayWorks = (key: string): boolean => key === "2025-03-08" || calendar(key);
    check(workingDelta("2026-12-21", "2026-12-28") === 5, "without a calendar, a week is 5 working days");
    check(workingDelta("2026-12-21", "2026-12-28", calendar) === 4, "a weekday holiday does not count");
    check(workingDaysWith("2026-12-21", "2026-12-25", calendar) === 4, "working days skip the holiday");
    check(workingDelta("2025-03-07", "2025-03-10", saturdayWorks) === 2, "a Saturday marked as working counts");
    check(workingDelta("2025-03-07", "2025-03-10") === 1, "without a predicate it stays Monday to Friday");
    check(workingDaysWith("2025-03-07", "2025-03-10") === 2, "workingDays without a predicate stays Monday to Friday");
    check(workingDelta("2026-12-17", "2027-01-01") === 11, "17/12/2026 to 01/01/2027 without a calendar");
    check(workingDelta("2026-12-17", "2027-01-01", calendar) === 9, "17/12/2026 to 01/01/2027 with 25/12 and 01/01 as holidays");
    check(workingDelta("2026-12-31", "2027-01-04", calendar) === 1, "01/01 is not a working day: Thursday to Monday is 1");

    // Thresholds: 10 working days is a slight delay, 11 is a delay.
    check(deviationStatus(-1) === "early" && deviationStatus(0) === "same", "ahead and unchanged");
    check(deviationStatus(1) === "slight" && deviationStatus(10) === "slight" && deviationStatus(11) === "late", "thresholds 10 and 11");

    const dated = (start: string, finish: string, effort: number): Partial<BaselineTaskRecord> => ({ start, finish, effort });
    const live = (id: string, start: string, finish: string, effort: number, isSummary = false): PlanTask => (
        { id, name: id, parentId: null, displaySequence: Number(id.slice(1)), isMilestone: false, start, finish, effort, duration: null, isSummary }
    );
    const current: PlanTask[] = [
        live("t1", "2025-03-03", "2025-03-13", 10),
        live("t2", "2025-03-03", "2025-03-14", 25),
        live("t3", "2025-03-03", "2025-03-18", 5),
        live("t4", "2025-03-03", "2025-04-01", 8),
        live("t5", "2025-03-03", "2025-03-17", 1),
        live("t6", "2025-03-03", "2025-03-18", 1),
        live("t8", "2025-03-10", "2025-03-12", 4),
        { ...live("t9", "2025-03-01", "2025-04-30", 100, true), displaySequence: 9 },
    ];
    const baseView = buildView([
        record("b1", "t1", "1", "Ahead", dated("2025-03-03", "2025-03-14", 10)),
        record("b2", "t2", "2", "Same", dated("2025-03-03", "2025-03-14", 20)),
        record("b3", "t3", "3", "Slight", dated("2025-03-03", "2025-03-14", 5)),
        record("b4", "t4", "4", "Late", dated("2025-03-03", "2025-03-14", 8)),
        record("b5", "t5", "5", "Edge 10", dated("2025-03-03", "2025-03-03", 1)),
        record("b6", "t6", "6", "Edge 11", dated("2025-03-03", "2025-03-03", 1)),
        record("b7", "gone", "7", "Removed", dated("2025-03-03", "2025-03-04", 3)),
    ], current, GROUP);
    const result = compareRows(baseView, planTargets(current), current, GROUP);
    const byName = new Map(result.rows.map((row) => [row.name, row] as const));
    check(byName.get("Ahead")!.status === "early" && byName.get("Ahead")!.finishDays === -1, "ahead");
    check(byName.get("Same")!.status === "same" && byName.get("Same")!.effortDelta === 5, "unchanged finish, effort +5 h");
    check(byName.get("Slight")!.status === "slight" && byName.get("Slight")!.finishDays === 2, "slight delay");
    check(byName.get("Late")!.status === "late" && byName.get("Late")!.finishDays === 12, "late");
    check(byName.get("Edge 10")!.finishDays === 10 && byName.get("Edge 10")!.status === "slight", "10 working days is slight");
    check(byName.get("Edge 11")!.finishDays === 11 && byName.get("Edge 11")!.status === "late", "11 working days is late");
    check(byName.get("Removed")!.status === "removed" && byName.get("Removed")!.target === null, "a task gone from the plan is Removed");
    check(byName.get("t8")!.status === "new" && byName.get("t8")!.base === null, "a task only in the plan is New");
    check(byName.get("t8")!.startDays === null && byName.get("t8")!.effortDelta === null, "a new task has no deviation");

    // Summaries show their deviation but do not count.
    const summary = byName.get("t9")!;
    check(summary.kind === "summary" && summary.status === "new" && !summary.counts, "a new summary is shown but does not count");
    const totals = result.totals;
    check(totals.added === 1 && totals.removed === 1, `new and removed, got ${totals.added}/${totals.removed}`);
    check(totals.late === 2 && totals.slight === 2 && totals.early === 1 && totals.same === 1, `cards, got ${JSON.stringify(totals)}`);
    check(totals.late + totals.slight + totals.early + totals.same + totals.added + totals.removed === 8, "summaries are not counted");
    check(totals.baseFinish === "2025-03-14" && totals.targetFinish === "2025-04-01", "project finish on each side");
    check(totals.endWorkingDays === 12 && totals.endCalendarDays === 18, "project finish deviation in working and calendar days");

    // Another baseline as the target: paired by the same current task.
    const other = buildView([
        record("o1", "t1", "1", "Ahead", dated("2025-03-03", "2025-03-14", 10)),
        record("o2", "t2", "2", "Same", dated("2025-03-03", "2025-03-21", 20)),
    ], current, GROUP);
    const between = compareRows(baseView, viewTargets(other), current, GROUP);
    const pair = new Map(between.rows.map((row) => [row.name, row] as const));
    check(pair.get("Same")!.finishDays === 5 && pair.get("Same")!.status === "slight", "paired by task between two baselines");
    check(pair.get("Slight")!.status === "removed" && !between.rows.some((row) => row.status === "new" && row.counts), "only in the base is Removed");

    // Filters keep the parents of the rows that pass.
    const changed = filterComparison(result.rows, "changed").map((row) => row.name);
    check(!changed.includes("Same") && changed.includes("Late") && changed.includes("t9") === false, "only changed rows");
    const delayed = filterComparison(result.rows, "late").map((row) => row.name);
    check(delayed.join(",") === "Slight,Late,Edge 10,Edge 11", `only delayed rows, got ${delayed.join(",")}`);
}

function valuesCheck(): void {
    // Baseline and another baseline with cost and hours; Phase 1 (p1) is a summary with two leaves (t1, t2), Phase 2 (p2) has t3.
    const close = (value: number | null, expected: number): boolean => value !== null && Math.abs(value - expected) < 1e-9;
    const baseView = buildView([
        record("b1", "t1", "1", "One", { effort: 10, totalCost: 100 }),
        record("b2", "t2", "2", "Two", { effort: 20, totalCost: 200 }),
        record("b3", "t3", "3", "Free", { effort: 0, totalCost: 0 }),
    ], plan, GROUP);
    const otherView = buildView([
        record("o1", "t1", "1", "One", { effort: 12, totalCost: 130 }),
        record("o2", "t2", "2", "Two", { effort: 15, totalCost: 220 }),
        record("o3", "t3", "3", "Free", { effort: 4, totalCost: 10 }),
    ], plan, GROUP);
    const percents = new Map<string, number | null>([["t1", 50], ["t2", 25], ["t3", null]]);
    const result = compareRows(baseView, viewTargets(otherView), plan, GROUP, undefined, percents);
    const byKey = new Map(result.rows.map((row) => [row.taskId, row] as const));
    const one = byKey.get("t1")!;
    const two = byKey.get("t2")!;
    const phase = byKey.get("p1")!;

    // Δ cost = target − baseline; Δ cost % = Δ / baseline.
    check(one.costDelta === 30 && close(one.costDeltaPercent, 30), `Δ cost of a leaf, got ${String(one.costDelta)} / ${String(one.costDeltaPercent)}`);
    check(two.costDelta === 20 && close(two.costDeltaPercent, 10), "Δ cost of the second leaf");
    // Δ hours = target − baseline; Δ hours % = Δ / baseline.
    check(one.hoursDelta === 2 && close(one.hoursDeltaPercent, 20), `Δ hours of a leaf, got ${String(one.hoursDelta)} / ${String(one.hoursDeltaPercent)}`);
    check(two.hoursDelta === -5 && close(two.hoursDeltaPercent, -25), "fewer hours give a negative Δ");
    // EV = PM % / 100 × baseline cost.
    check(one.earnedValue === 50 && two.earnedValue === 50, `EV of the leaves, got ${String(one.earnedValue)} / ${String(two.earnedValue)}`);
    // A baseline value of 0 leaves the percent empty; without PM % there is no EV.
    const free = byKey.get("t3")!;
    check(free.costDelta === 10 && free.costDeltaPercent === null && free.hoursDeltaPercent === null, "baseline 0: Δ without percent");
    check(free.earnedValue === null, "without PM % the EV is empty");

    // A summary with two leaves adds their values and recalculates the percents on the sums (not an average).
    check(phase.kind === "summary" && phase.costDelta === 50 && close(phase.costDeltaPercent, (50 / 300) * 100), `summary Δ cost, got ${String(phase.costDelta)}`);
    check(phase.hoursDelta === -3 && close(phase.hoursDeltaPercent, -10), `summary Δ hours, got ${String(phase.hoursDelta)} / ${String(phase.hoursDeltaPercent)}`);
    check(phase.earnedValue === 100, `summary EV is the sum of its leaves, got ${String(phase.earnedValue)}`);
    check(phase.finishDays === null && phase.status === "same", "summary dates and Δ finish are not changed");
    const phase2 = byKey.get("p2")!;
    check(phase2.costDelta === 10 && phase2.costDeltaPercent === null && phase2.earnedValue === null, "a summary on a baseline of 0 has no percent");

    // Against the current plan: no cost per task, so no Δ cost; EV and Δ hours still work.
    const live = plan.map((task) => ({ ...task, effort: task.id === "t1" ? 11 : task.effort }));
    const againstPlan = compareRows(baseView, planTargets(live), live, GROUP, undefined, percents);
    const planOne = againstPlan.rows.find((row) => row.taskId === "t1")!;
    check(planOne.costDelta === null && planOne.costDeltaPercent === null, "against the plan there is no Δ cost");
    check(planOne.hoursDelta === 1 && planOne.earnedValue === 50, "against the plan Δ hours and EV are kept");
    // p1 is not flagged as a summary in this plan: having children is enough to add its leaves.
    check(againstPlan.rows.find((row) => row.taskId === "p1")!.earnedValue === 100, "against the plan the summary EV adds its leaves");

    // Without the PM percent the comparison still works, with an empty EV.
    const noPercent = compareRows(baseView, viewTargets(otherView), plan, GROUP);
    check(noPercent.rows.every((row) => row.earnedValue === null) && noPercent.rows.find((row) => row.taskId === "p1")!.costDelta === 50, "no PM %: EV empty");
}

/** "Set baseline" dialog: state of the plan tasks against the current baseline and selection of a summary (partial baselines). */
function setBaselineCheck(): void {
    const task = (id: string, parentId: string | null, seq: number, effort: number, start = "2026-01-05"): PlanTask => ({
        id, name: id, parentId, displaySequence: seq, isMilestone: false, start, finish: "2026-01-09", effort, duration: 5, isSummary: false,
    });
    const plan: PlanTask[] = [
        { ...task("S", null, 1, 0), isSummary: true }, task("a", "S", 2, 10), task("b", "S", 3, 20), task("n", "S", 4, 8), task("c", null, 5, 5, "2026-02-02"),
    ];
    const old = (taskId: string, effort: number, start = "2026-01-05"): BaselineTaskRecord => ({
        id: `r${taskId}`, taskId, wbs: "", name: taskId, start, finish: "2026-01-09", duration: 5, effort, totalCost: null, laborCost: null,
        materialCost: null, expenseCost: null, fixedCost: null, isSummary: false, isMilestone: false,
    });
    const rows = planRows(plan, [old("S", 30), old("a", 10), old("b", 25), old("c", 5)]);
    const by = new Map(rows.map((row) => [row.id, row] as const));
    check(rows.map((row) => row.wbs).join() === "1,1.1,1.2,1.3,2", "plan WBS");
    check(by.get("a")!.state === "same" && by.get("b")!.state === "changed" && by.get("n")!.state === "new" && by.get("c")!.state === "changed", "plan states");
    check(by.get("S")!.state === "changed" && by.get("S")!.leaves.length === 3, "summary state and leaves");
    check(filterPlanRows(rows, true, "").map((row) => row.id).join() === "S,b,n,c", "only new and changed");
    let selected = toggleSelection(new Set<string>(), by.get("S")!);
    check(selected.size === 3 && checkState(selected, by.get("S")!) === true, "summary selects its leaves");
    selected = toggleSelection(selected, by.get("a")!);
    check(checkState(selected, by.get("S")!) === "mixed", "summary mixed");
    check((JSON.parse(scopeJson(["n"], true, false)) as { rollupSelected?: boolean }).rollupSelected === false, "scope json");
}

selfCheck();
compareCheck();
valuesCheck();
setBaselineCheck();
console.log("BaselineViewer checks passed.");
