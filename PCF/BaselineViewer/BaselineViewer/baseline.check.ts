import {
    BaselineInfo,
    BaselineTaskRecord,
    PlanTask,
    barSpan,
    buildView,
    calendarDays,
    compareWbs,
    currentBaselineId,
    defaultBaselineId,
    defaultScale,
    flatRows,
    ganttRange,
    timeScale,
    visibleRows,
} from "./baseline";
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

const plan: PlanTask[] = [
    { id: "p1", name: "Phase 1", parentId: null, displaySequence: 1, isMilestone: false },
    { id: "t1", name: "Current name 1", parentId: "p1", displaySequence: 2, isMilestone: false },
    { id: "t2", name: "Current name 2", parentId: "p1", displaySequence: 3, isMilestone: false },
    { id: "p2", name: "Phase 2", parentId: null, displaySequence: 4, isMilestone: false },
    { id: "t3", name: "Milestone", parentId: "p2", displaySequence: 5, isMilestone: false },
    { id: "t4", name: "Not in this baseline", parentId: "p2", displaySequence: 6, isMilestone: false },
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

selfCheck();
console.log("BaselineViewer checks passed.");
