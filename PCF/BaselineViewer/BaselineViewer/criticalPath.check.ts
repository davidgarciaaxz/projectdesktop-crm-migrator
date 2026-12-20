import { CpLink, CpResult, CpTask, LINK_FF, LINK_FS, LINK_SF, LINK_SS, computeCriticalPath, weekdayList } from "./criticalPath";

function check(condition: boolean, message: string): void {
    if (!condition) throw new Error(`FAILED: ${message}`);
}

const DAYS = weekdayList("2025-03-03", "2025-04-30");
const TODAY = "2025-03-20";

function task(id: string, start: string | null, finish: string | null, extra: Partial<CpTask> = {}): CpTask {
    return { id, parentId: null, name: id, start, finish, isSummary: false, isMilestone: false, pmPercent: 0, ...extra };
}

function link(pred: string, succ: string, type = LINK_FS): CpLink {
    return { pred, succ, type };
}

function run(tasks: CpTask[], links: CpLink[], days = DAYS): CpResult {
    return computeCriticalPath(tasks, links, days, TODAY, false);
}

function slack(result: CpResult, id: string): number | null {
    return result.tasks.get(id)?.slackDays ?? null;
}

function critical(result: CpResult, id: string): boolean {
    return result.tasks.get(id)?.critical ?? false;
}

function selfCheck(): void {
    check(weekdayList("2025-03-03", "2025-03-09").join(",") === "2025-03-03,2025-03-04,2025-03-05,2025-03-06,2025-03-07", "Monday to Friday list");

    // Two parallel branches: A (5 d) and B (3 d) into C.
    const a = task("A", "2025-03-03", "2025-03-07");
    const b = task("B", "2025-03-03", "2025-03-05");
    const c = task("C", "2025-03-10", "2025-03-11");
    const parallel = run([a, b, c], [link("A", "C"), link("B", "C")]);
    check(critical(parallel, "A") && critical(parallel, "C") && !critical(parallel, "B"), "A and C are critical, B is not");
    check(slack(parallel, "B") === 2 && slack(parallel, "A") === 0, `slack of B is 2, got ${String(slack(parallel, "B"))}`);
    check(parallel.tasks.get("B")?.lateFinish === "2025-03-07", "late finish of B");
    check(parallel.summary.criticalCount === 2 && parallel.summary.usedLinks === 2 && parallel.summary.ignoredLinks === 0, "summary counts");
    check(parallel.summary.projectFinish === "2025-03-11", "project finish");
    check(parallel.summary.delayedCriticalCount === 2, "critical tasks finished before today and not complete are delayed");

    // B grows to 7 days: the critical path moves to B.
    const longB = task("B", "2025-03-03", "2025-03-11");
    const moved = run([a, longB, task("C", "2025-03-12", "2025-03-13")], [link("A", "C"), link("B", "C")]);
    check(critical(moved, "B") && critical(moved, "C") && !critical(moved, "A") && slack(moved, "A") === 2, "the critical path moves to B");

    // Link types. P is the finish of the successor; p is 5 days at the start.
    const p = task("p", "2025-03-03", "2025-03-07");
    check(slack(run([p, task("s", "2025-03-12", "2025-03-14")], [link("p", "s", LINK_FS)]), "p") === 2, "FS");
    check(slack(run([p, task("s", "2025-03-05", "2025-03-14")], [link("p", "s", LINK_SS)]), "p") === 2, "SS");
    check(slack(run([p, task("s", "2025-03-03", "2025-03-14")], [link("p", "s", LINK_FF)]), "p") === 5, "FF");
    check(slack(run([p, task("s", "2025-03-03", "2025-03-14")], [link("p", "s", LINK_SF)]), "p") === 5, "SF is capped by the project finish");
    check(critical(run([p, task("s", "2025-03-03", "2025-03-14")], [link("p", "s", LINK_SS)]), "p"), "SS without slack is critical");

    // A milestone has no duration; its late finish is the working day of its late end.
    const milestone = run([a, task("M", "2025-03-10", "2025-03-10", { isMilestone: true })], [link("A", "M")]);
    check(critical(milestone, "A") && critical(milestone, "M") && slack(milestone, "M") === 0, "milestone at the end is critical");
    check(milestone.tasks.get("M")?.lateFinish === "2025-03-10", "late finish of a milestone");

    // A holiday inside a task: the working day list has no 05/03, so Z->W has no slack.
    const holiday = DAYS.filter((day) => day !== "2025-03-05");
    const withHoliday = run([task("Z", "2025-03-03", "2025-03-04"), task("W", "2025-03-06", "2025-03-07")], [link("Z", "W")], holiday);
    check(slack(withHoliday, "Z") === 0, "the holiday closes the gap between Z and W");
    const withoutHoliday = run([task("Z", "2025-03-03", "2025-03-04"), task("W", "2025-03-06", "2025-03-07")], [link("Z", "W")]);
    check(slack(withoutHoliday, "Z") === 1, "without the holiday Z has 1 day of slack");
    const crossing = run([task("X", "2025-03-03", "2025-03-07"), task("Y", "2025-03-10", "2025-03-10")], [link("X", "Y")], holiday);
    check(crossing.tasks.get("X")?.lateFinish === "2025-03-07" && slack(crossing, "X") === 0, "a task that crosses the holiday");

    // Cycle A -> B -> A: both are left out, C is calculated.
    const cycle = run(
        [task("A", "2025-03-03", "2025-03-04"), task("B", "2025-03-05", "2025-03-06"), task("C", "2025-03-03", "2025-03-07")],
        [link("A", "B"), link("B", "A")],
    );
    check(cycle.summary.cycleTasks.join(",") === "A,B", `cycle tasks, got ${cycle.summary.cycleTasks.join(",")}`);
    check(cycle.tasks.get("A")?.status === "cycle" && slack(cycle, "A") === null && !critical(cycle, "A"), "a task in a cycle has no slack");
    check(cycle.tasks.get("C")?.status === "ok" && critical(cycle, "C"), "a task out of the cycle is calculated");

    // A task at 100 % is not critical, but keeps its slack.
    const done = run([task("A", "2025-03-03", "2025-03-07", { pmPercent: 100 }), task("C", "2025-03-10", "2025-03-11")], [link("A", "C")]);
    check(!critical(done, "A") && slack(done, "A") === 0 && critical(done, "C"), "a complete task is not critical");
    check(done.summary.criticalCount === 1, "complete tasks are not counted");

    // Links to a summary, to a missing task or to a task without dates are ignored.
    const phase = task("P", "2025-03-03", "2025-03-14", { isSummary: true });
    const noDates = task("N", null, null);
    const ignored = run([phase, noDates, task("A", "2025-03-03", "2025-03-07", { parentId: "P" })], [link("P", "A"), link("A", "N"), link("A", "zz")]);
    check(ignored.summary.ignoredLinks === 3 && ignored.summary.usedLinks === 0, "ignored links");
    check(ignored.tasks.get("N")?.status === "nodates" && slack(ignored, "N") === null, "a task without dates");

    // A summary takes the minimum slack and is critical when a child is.
    const grouped = run(
        [task("P", null, null, { isSummary: true }), a, b, c].map((item, index) => (index === 0 ? item : { ...item, parentId: "P" })),
        [link("A", "C"), link("B", "C")],
    );
    check(slack(grouped, "P") === 0 && critical(grouped, "P") && grouped.tasks.get("P")?.status === "ok", "summary rolls up its children");

    // Same-day hand-over (Project Operations chains by hours): A ends on the day B starts, the slack is 0 and not -1.
    const sameDay = run([task("A", "2025-03-03", "2025-03-05"), task("B", "2025-03-05", "2025-03-07")], [link("A", "B")]);
    check(slack(sameDay, "A") === 0 && slack(sameDay, "B") === 0, `same-day FS slack is 0, got ${String(slack(sameDay, "A"))}`);
    check(critical(sameDay, "A") && critical(sameDay, "B"), "same-day FS tasks are critical");

    // The tolerance does not alter branches that are not affected.
    const chain = run(
        [task("X", "2025-03-03", "2025-03-05"), task("Y", "2025-03-05", "2025-03-07"), task("Z", "2025-03-03", "2025-03-05")],
        [link("X", "Y")],
    );
    check(slack(chain, "X") === 0 && slack(chain, "Y") === 0 && slack(chain, "Z") === 2, `parallel branch keeps its slack, got ${String(slack(chain, "Z"))}`);

    check(run([], []).summary.projectFinish === null && run([], []).summary.criticalCount === 0, "empty plan");
}

selfCheck();
console.log("criticalPath checks passed.");
