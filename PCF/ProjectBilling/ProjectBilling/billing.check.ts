import {
    ADMIN_OVERDUE_DAYS,
    BillingInput,
    INVOICE_STATUS,
    MilestoneRecord,
    MilestoneRow,
    TaskRecord,
    buildBilling,
    contractValue,
    gapStatus,
    progressScaleOf,
    sortMilestones,
    taskPercent,
} from "./billing";
import { maxValueOf, parseDateOnly, todayKey } from "./util";

function check(condition: boolean, message: string): void {
    if (!condition) throw new Error(`FAILED: ${message}`);
}

function near(a: number | null, b: number, message: string): void {
    check(a !== null && Math.abs(a - b) < 1e-6, `${message} (got ${String(a)}, expected ${b})`);
}

/** Today in the DEV test case (ZZ-TEST, 23/12/2026). */
const TODAY = "2026-12-23";

function milestone(id: string, date: string | null, amount: number, status: number, taskId: string, extra: Partial<MilestoneRecord> = {}): MilestoneRecord {
    return {
        id, name: id, date, amount, invoiceStatus: status, invoiceStatusLabel: "", taskId, taskName: taskId === "" ? "" : `Task ${taskId}`,
        contractId: "c1", contractName: "ZZ-TEST contract", contractLineId: "l1", sapPosition: "", sapInvoiceNumber: "", ...extra,
    };
}

function task(id: string, pmPercent: number | null, progress: number | null = 0): TaskRecord {
    return { id, name: `Task ${id}`, progress, pmPercent, finish: null };
}

function input(extra: Partial<BillingInput> = {}): BillingInput {
    return {
        project: { name: "ZZ-TEST", contractPrice: null, contractNumber: "", progress: null },
        milestones: [],
        lines: [{ id: "l1", name: "Fixed price", amount: 80000, billingMethod: 192350001, billingMethodLabel: "", contractId: "c1", contractName: "ZZ-TEST contract" }],
        contracts: [{ id: "c1", name: "ZZ-TEST contract", orderNumber: "ORD-1", stateLabel: "Confirmed", sapOrderNumber: "400002734", customerOrderNumber: "E 1", sapPep: "I-0130.1.1" }],
        tasks: [],
        snapshot: null,
        taskScale: "fraction",
        projectScale: "fraction",
        ...extra,
    };
}

function byId(rows: MilestoneRow[], id: string): MilestoneRow {
    const row = rows.find((item) => item.id === id);
    if (!row) throw new Error(`FAILED: row ${id} not found`);
    return row;
}

function kinds(row: MilestoneRow): string {
    return row.warnings.map((warning) => `${warning.kind}:${warning.severity}`).join(",");
}

/** The real DEV case: contract 80,000 with four milestones of 20,000. */
function devCaseCheck(): void {
    const view = buildBilling(input({
        milestones: [
            milestone("H1", "2026-12-30", 20000, INVOICE_STATUS.ready, "A", { sapInvoiceNumber: "SAPFactura 1" }),
            milestone("H2", "2027-01-30", 20000, INVOICE_STATUS.ready, "B"),
            milestone("H3", "2027-02-25", 20000, INVOICE_STATUS.notReady, "C"),
            milestone("H4", "2027-03-30", 20000, INVOICE_STATUS.notReady, "D"),
        ],
        tasks: [task("A", 40), task("B", 100), task("C", 100), task("D", 80)],
    }), TODAY);
    const h1 = byId(view.rows, "H1");
    const h2 = byId(view.rows, "H2");
    const h3 = byId(view.rows, "H3");
    const h4 = byId(view.rows, "H4");
    check(h1.state === "invoiced" && kinds(h1) === "earlyInvoice:amber", `H1 invoiced + early invoice (${kinds(h1)})`);
    check(h2.state === "ready" && kinds(h2) === "adminToInvoice:amber", `H2 ready + admin amber (${kinds(h2)})`);
    check(h3.state === "future" && kinds(h3) === "pmToMarkReady:amber", `H3 future + PM to mark ready (${kinds(h3)})`);
    check(h4.state === "future" && h4.warnings.length === 0, `H4 future without warning (${kinds(h4)})`);
    check(view.rows.map((row) => row.id).join() === "H1,H2,H3,H4", "rows by date");
    const kpis = view.kpis;
    near(kpis.contractValue, 80000, "contract value");
    check(kpis.contractSource === "lines", "contract value from the lines");
    near(kpis.invoiced, 20000, "invoiced");
    near(kpis.invoicedPercent, 25, "invoiced %");
    near(kpis.ready, 20000, "ready");
    near(kpis.future, 40000, "future");
    near(kpis.pendingOnContract, 60000, "pending on contract");
    near(kpis.milestonesTotal, 80000, "milestones total");
    check(kpis.unplanned === null, "no unplanned difference");
    check(kpis.invoicedCount === 1 && kpis.readyCount === 1 && kpis.futureCount === 2, "counts");
    // No project progress: the tasks of the milestones weighted by amount, (40 + 100 + 100 + 80) / 4 = 80.
    near(view.progress.pmPercent, 80, "PM progress from the milestone tasks");
    check(view.progress.pmSource === "tasks", "PM progress source");
    near(view.progress.gap, -55, "gap");
    check(view.progress.status === "behind", "invoicing behind progress");
    check(view.calendar.map((bucket) => `${bucket.key}=${bucket.amount}`).join() === "2027-01=20000,2027-02=20000,2027-03=20000", "calendar");
    check(view.contracts.length === 1 && view.contracts[0].linesValue === 80000 && view.contracts[0].sapOrderNumber === "400002734", "contracts");
    check(!view.empty, "not empty");
}

function progressCheck(): void {
    // A task without PM percent uses the standard progress in its scale: 1 as a fraction is 100 %.
    check(taskPercent(task("x", null, 1), "fraction") === 100, "fraction progress 1 = 100");
    check(taskPercent(task("x", null, 45), "percent") === 45, "percent progress 45 = 45");
    check(taskPercent(task("x", 30, 1), "fraction") === 30, "PM percent wins");
    const view = buildBilling(input({
        milestones: [milestone("M", "2027-05-01", 1000, INVOICE_STATUS.notReady, "x")],
        tasks: [task("x", null, 1)],
    }), TODAY);
    check(byId(view.rows, "M").taskPercent === 100 && kinds(byId(view.rows, "M")) === "pmToMarkReady:amber", "fraction 1 = done");
    check(progressScaleOf(1, [0.5]) === "fraction" && progressScaleOf(100, [0.5]) === "percent", "scale from metadata");
    check(progressScaleOf(null, [0.2, 45]) === "percent" && progressScaleOf(null, [0.2, 1, null]) === "fraction", "scale fallback");
    check(gapStatus(10.5) === "ahead" && gapStatus(10) === "inline" && gapStatus(-10) === "inline" && gapStatus(-10.5) === "behind", "gap thresholds");
    check(gapStatus(null) === "unknown", "unknown gap");
    // Project progress (fraction) and EVM snapshot.
    const project = buildBilling(input({
        project: { name: "P", contractPrice: null, contractNumber: "", progress: 0.1 },
        milestones: [milestone("I", "2026-11-30", 40000, INVOICE_STATUS.invoicePosted, "")],
        snapshot: { periodStart: "2026-11-01", ev: 16000, bac: 80000 },
    }), TODAY);
    near(project.progress.invoicedPercent, 50, "invoiced % by status posted");
    near(project.progress.pmPercent, 10, "project progress fraction");
    check(project.progress.pmSource === "project", "project progress source");
    near(project.progress.evPercent, 20, "EV/BAC");
    check(project.progress.evMonth === "2026-11", "EV month");
    near(project.progress.gap, 40, "gap ahead");
    check(project.progress.status === "ahead", "invoicing ahead of progress");
    check(kinds(byId(project.rows, "I")) === "noTask:info", "invoiced without task: only no task");
}

function warningsCheck(): void {
    const twentyDaysAgo = "2026-12-03";
    const sixDaysAgo = "2026-12-17";
    const view = buildBilling(input({
        milestones: [
            milestone("R20", twentyDaysAgo, 1000, INVOICE_STATUS.ready, "done"),
            milestone("R6", sixDaysAgo, 1000, INVOICE_STATUS.ready, "done"),
            milestone("RN", twentyDaysAgo, 1000, INVOICE_STATUS.ready, ""),
            milestone("OV", "2026-12-01", 1000, INVOICE_STATUS.notReady, "half"),
            milestone("RH", "2026-12-01", 1000, INVOICE_STATUS.ready, "half"),
            milestone("NT", "2027-06-01", 1000, INVOICE_STATUS.notReady, ""),
            milestone("NS", null, 1000, INVOICE_STATUS.notReady, "half"),
            milestone("IC", "2026-10-01", 1000, INVOICE_STATUS.invoiceCreated, "done"),
        ],
        tasks: [task("done", 100), task("half", 50)],
    }), TODAY);
    check(ADMIN_OVERDUE_DAYS === 15, "admin threshold");
    check(kinds(byId(view.rows, "R20")) === "adminToInvoice:red", `ready 20 days ago is red (${kinds(byId(view.rows, "R20"))})`);
    check(kinds(byId(view.rows, "R6")) === "adminToInvoice:amber", "ready 6 days ago is amber");
    check(kinds(byId(view.rows, "RN")) === "adminToInvoice:red,noTask:info", "ready without task goes to Administration");
    check(kinds(byId(view.rows, "OV")) === "overdue:red", "past not ready is overdue");
    check(kinds(byId(view.rows, "RH")) === "overdue:red", "past ready with unfinished task is overdue");
    check(kinds(byId(view.rows, "NT")) === "noTask:info", "future without task");
    check(byId(view.rows, "NS").warnings.length === 0, "undated milestone has no warning");
    check(byId(view.rows, "IC").state === "invoiced" && byId(view.rows, "IC").warnings.length === 0, "invoiced by PO status, task done");
    check(view.rows[view.rows.length - 1].id === "NS", "undated milestone last");
    // Calendar: past months together as overdue, the current month apart, undated at the end. Invoiced ones are left out.
    const calendar = view.calendar.map((bucket) => `${bucket.key}=${bucket.amount}/${bucket.count}`).join();
    check(calendar === "2026-12=5000/5,2027-06=1000/1,nodate=1000/1", `calendar (${calendar})`);
    const withPast = buildBilling(input({
        milestones: [
            milestone("N1", "2026-11-15", 500, INVOICE_STATUS.notReady, ""),
            milestone("N2", "2026-10-01", 700, INVOICE_STATUS.ready, ""),
            milestone("N3", "2026-12-28", 300, INVOICE_STATUS.notReady, ""),
            milestone("N4", "2026-11-20", 900, INVOICE_STATUS.notReady, "", { sapInvoiceNumber: "F-9" }),
        ],
    }), TODAY);
    const past = withPast.calendar.map((bucket) => `${bucket.kind}:${bucket.key}=${bucket.amount}`).join();
    check(past === "overdue:overdue=1200,month:2026-12=300", `overdue bucket (${past})`);
    const sorted = sortMilestones(view.rows, { column: 9, descending: true }).map((row) => row.id);
    check(sorted.join() === "OV,RH,R20,RN,R6,NT,IC,NS", `sort by warnings (${sorted.join()})`);
    const byAmount = sortMilestones(withPast.rows, { column: 4, descending: true }).map((row) => row.id).join();
    check(byAmount === "N4,N2,N1,N3", `sort by amount (${byAmount})`);
}

function contractCheck(): void {
    const project = { name: "P", contractPrice: 50000, contractNumber: "C-1", progress: null };
    const fallback = contractValue([], project);
    check(fallback.value === 50000 && fallback.source === "project", "fallback to the project contract price");
    const none = contractValue([], { ...project, contractPrice: null });
    check(none.value === null && none.source === null, "no contract value");
    const view = buildBilling(input({
        lines: [],
        contracts: [],
        project,
        milestones: [milestone("A", "2027-01-10", 30000, INVOICE_STATUS.notReady, "")],
    }), TODAY);
    near(view.kpis.contractValue, 50000, "contract value from the project");
    check(view.kpis.contractSource === "project", "source project");
    near(view.kpis.unplanned, 20000, "unplanned amount");
    near(view.kpis.pendingOnContract, 50000, "pending on contract");
    check(view.contracts.length === 1 && view.contracts[0].linesValue === null && view.contracts[0].name === "ZZ-TEST contract", "contract from milestones");
    const empty = buildBilling(input({ lines: [], contracts: [] }), TODAY);
    check(empty.empty && empty.kpis.invoicedPercent === null && empty.progress.status === "unknown", "empty project");
}

function utilCheck(): void {
    check(parseDateOnly("2026-12-30") === "2026-12-30", "date only");
    check(parseDateOnly("2026-12-30T00:00:00Z") === "2026-12-30", "date only with time is not shifted");
    check(parseDateOnly("") === null && parseDateOnly(null) === null && parseDateOnly("2026-13-01") === null, "invalid dates");
    check(todayKey(new Date(2026, 11, 23, 23, 59)) === TODAY, "today key");
    const collection = { Attributes: { get: (name: string): unknown => (name === "msdyn_progress" ? { MaxValue: 1 } : undefined) } };
    check(maxValueOf(collection, "msdyn_progress") === 1, "metadata collection");
    check(maxValueOf({ Attributes: { msdyn_progress: { attributeDescriptor: { MaxValue: 100 } } } }, "msdyn_progress") === 100, "metadata object");
    check(maxValueOf(null, "msdyn_progress") === null && maxValueOf({}, "msdyn_progress") === null, "no metadata");
}

devCaseCheck();
progressCheck();
warningsCheck();
contractCheck();
utilCheck();
console.log("ProjectBilling checks passed.");
