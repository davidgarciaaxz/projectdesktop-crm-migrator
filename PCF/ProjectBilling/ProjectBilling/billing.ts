import { dayNumber } from "./util";

/** Values of msdyn_contractlinescheduleofvalue.msdyn_invoicestatus (Microsoft options: compared by exact value). */
export const INVOICE_STATUS = {
    notReady: 192350000,
    ready: 192350001,
    invoiceCreated: 192350002,
    invoicePosted: 192350003,
} as const;

/** Values of salesorderdetail.msdyn_billingmethod. */
export const BILLING_METHOD = {
    timeAndMaterial: 192350000,
    fixedPrice: 192350001,
} as const;

/** A Ready milestone waiting for Administration turns red when its date is older than this number of days. */
export const ADMIN_OVERDUE_DAYS = 15;
/** Points of difference between % invoiced and % progress above which invoicing is ahead (or behind) progress. */
export const PROGRESS_GAP_POINTS = 10;

const FULL_PERCENT = 100;
/** Differences below half a cent are rounding noise. */
const MONEY_TOLERANCE = 0.005;

/** "fraction" = 0-1 (multiply by 100), "percent" = 0-100. */
export type ProgressScale = "fraction" | "percent";

export interface MilestoneRecord {
    id: string;
    name: string;
    /** Milestone date (date only) as a YYYY-MM-DD day key, never shifted by time zone. */
    date: string | null;
    amount: number | null;
    invoiceStatus: number | null;
    invoiceStatusLabel: string;
    taskId: string;
    taskName: string;
    contractId: string;
    contractName: string;
    contractLineId: string;
    sapPosition: string;
    sapInvoiceNumber: string;
}

export interface ContractLineRecord {
    id: string;
    name: string;
    amount: number | null;
    billingMethod: number | null;
    billingMethodLabel: string;
    contractId: string;
    contractName: string;
}

export interface ContractRecord {
    id: string;
    name: string;
    orderNumber: string;
    stateLabel: string;
    sapOrderNumber: string;
    customerOrderNumber: string;
    sapPep: string;
}

export interface ProjectRecord {
    name: string;
    contractPrice: number | null;
    contractNumber: string;
    /** msdyn_progress as stored, in the scale of the project. */
    progress: number | null;
}

export interface TaskRecord {
    id: string;
    name: string;
    /** msdyn_progress as stored, in the scale of the tasks. */
    progress: number | null;
    /** axz_pmpercentcomplete, 0-100. */
    pmPercent: number | null;
    finish: string | null;
}

export interface EvmSnapshotRecord {
    periodStart: string | null;
    ev: number | null;
    bac: number | null;
}

export interface BillingInput {
    project: ProjectRecord;
    milestones: MilestoneRecord[];
    lines: ContractLineRecord[];
    contracts: ContractRecord[];
    tasks: TaskRecord[];
    snapshot: EvmSnapshotRecord | null;
    taskScale: ProgressScale;
    projectScale: ProgressScale;
}

export type MilestoneState = "invoiced" | "ready" | "future";
export type WarningKind = "earlyInvoice" | "pmToMarkReady" | "adminToInvoice" | "overdue" | "noTask";
export type Severity = "red" | "amber" | "info";

export interface MilestoneWarning {
    kind: WarningKind;
    severity: Severity;
}

export interface MilestoneRow extends MilestoneRecord {
    state: MilestoneState;
    invoiced: boolean;
    hasTask: boolean;
    /** Progress of the task, 0-100: PM percent, else the standard progress. Null without task or without any progress. */
    taskPercent: number | null;
    taskDone: boolean;
    warnings: MilestoneWarning[];
}

export type ContractSource = "lines" | "project" | null;

export interface ContractValue {
    value: number | null;
    source: ContractSource;
}

export interface BillingKpis {
    contractValue: number | null;
    contractSource: ContractSource;
    invoiced: number;
    invoicedCount: number;
    /** Invoiced over contract value, 0-100. Null without contract value. */
    invoicedPercent: number | null;
    ready: number;
    readyCount: number;
    future: number;
    futureCount: number;
    /** Contract value minus invoiced. Null without contract value. */
    pendingOnContract: number | null;
    milestonesTotal: number;
    milestoneCount: number;
    /** Contract value minus the sum of the milestones, when it is not zero. */
    unplanned: number | null;
}

export type GapStatus = "ahead" | "behind" | "inline" | "unknown";

export interface ProgressComparison {
    invoicedPercent: number | null;
    pmPercent: number | null;
    /** "project" = progress of the project; "tasks" = average of the milestone tasks weighted by amount. */
    pmSource: "project" | "tasks" | null;
    evPercent: number | null;
    /** Month (YYYY-MM) of the EVM snapshot. */
    evMonth: string | null;
    /** % invoiced minus % progress, in points. */
    gap: number | null;
    status: GapStatus;
}

export type BucketKind = "overdue" | "month" | "noDate";

export interface CalendarBucket {
    /** "overdue", "nodate" or the month YYYY-MM. */
    key: string;
    kind: BucketKind;
    month: string | null;
    amount: number;
    count: number;
}

export interface ContractSummary {
    id: string;
    name: string;
    orderNumber: string;
    stateLabel: string;
    sapOrderNumber: string;
    customerOrderNumber: string;
    sapPep: string;
    /** Sum of the lines of this contract for this project. Null when it has no line for the project. */
    linesValue: number | null;
    lineCount: number;
}

export interface BillingView {
    rows: MilestoneRow[];
    kpis: BillingKpis;
    progress: ProgressComparison;
    calendar: CalendarBucket[];
    contracts: ContractSummary[];
    /** True when there is nothing to show: no milestones and no contract value. */
    empty: boolean;
}

/**
 * Scale of msdyn_progress. With the MaxValue of the metadata: up to 1 is a fraction, otherwise 0-100. Without metadata: 0-100 when
 * any value is above 1, otherwise a fraction.
 */
export function progressScaleOf(maxValue: number | null, values: (number | null)[]): ProgressScale {
    if (maxValue !== null) return maxValue <= 1 ? "fraction" : "percent";
    return values.some((value) => value !== null && value > 1) ? "percent" : "fraction";
}

/** A progress value in 0-100. */
export function scaleProgress(value: number | null, scale: ProgressScale): number | null {
    if (value === null) return null;
    return scale === "fraction" ? value * FULL_PERCENT : value;
}

/** Progress of a task, 0-100: the PM percent when it is filled in, otherwise the standard progress in its scale. */
export function taskPercent(task: TaskRecord | undefined, scale: ProgressScale): number | null {
    if (!task) return null;
    return task.pmPercent ?? scaleProgress(task.progress, scale);
}

/**
 * Option B: a milestone is invoiced when it has an SAP invoice number or its Project Operations status is Customer invoice
 * created / posted. Until the SAP integration, Administration fills in the SAP invoice number by hand.
 */
export function isInvoiced(milestone: MilestoneRecord): boolean {
    if (milestone.sapInvoiceNumber.trim() !== "") return true;
    return milestone.invoiceStatus === INVOICE_STATUS.invoiceCreated || milestone.invoiceStatus === INVOICE_STATUS.invoicePosted;
}

export function milestoneState(milestone: MilestoneRecord): MilestoneState {
    if (isInvoiced(milestone)) return "invoiced";
    return milestone.invoiceStatus === INVOICE_STATUS.ready ? "ready" : "future";
}

/** Contract value: sum of the contract lines of the project; without lines, the contract price of the project; otherwise null. */
export function contractValue(lines: ContractLineRecord[], project: ProjectRecord): ContractValue {
    if (lines.length > 0) return { value: lines.reduce((sum, line) => sum + (line.amount ?? 0), 0), source: "lines" };
    if (project.contractPrice !== null) return { value: project.contractPrice, source: "project" };
    return { value: null, source: null };
}

/** Warnings of one milestone, in order of action. `today` is a day key. */
export function milestoneWarnings(
    state: MilestoneState, hasTask: boolean, taskDone: boolean, date: string | null, today: string,
): MilestoneWarning[] {
    const warnings: MilestoneWarning[] = [];
    if (state === "invoiced" && hasTask && !taskDone) warnings.push({ kind: "earlyInvoice", severity: "amber" });
    if (state === "future" && hasTask && taskDone) warnings.push({ kind: "pmToMarkReady", severity: "amber" });
    if (state === "ready" && (!hasTask || taskDone)) {
        const late = date !== null && dayNumber(date) < dayNumber(today) - ADMIN_OVERDUE_DAYS;
        warnings.push({ kind: "adminToInvoice", severity: late ? "red" : "amber" });
    }
    if (state !== "invoiced" && warnings.length === 0 && date !== null && date < today) warnings.push({ kind: "overdue", severity: "red" });
    if (!hasTask) warnings.push({ kind: "noTask", severity: "info" });
    return warnings;
}

/** Milestone rows with state, task progress and warnings, by date (undated last) and name. */
export function milestoneRows(input: BillingInput, today: string): MilestoneRow[] {
    const tasks = new Map(input.tasks.map((task) => [task.id, task]));
    const rows = input.milestones.map((milestone): MilestoneRow => {
        const state = milestoneState(milestone);
        const hasTask = milestone.taskId !== "";
        const task = hasTask ? tasks.get(milestone.taskId) : undefined;
        const percent = hasTask ? taskPercent(task, input.taskScale) : null;
        const taskDone = percent !== null && percent >= FULL_PERCENT;
        return {
            ...milestone,
            taskName: milestone.taskName !== "" ? milestone.taskName : (task?.name ?? ""),
            state,
            invoiced: state === "invoiced",
            hasTask,
            taskPercent: percent,
            taskDone,
            warnings: milestoneWarnings(state, hasTask, taskDone, milestone.date, today),
        };
    });
    return rows.sort(defaultOrder);
}

function defaultOrder(a: MilestoneRow, b: MilestoneRow): number {
    if (a.date !== b.date) {
        if (a.date === null) return 1;
        if (b.date === null) return -1;
        return a.date < b.date ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
}

function differs(value: number): boolean {
    return Math.abs(value) >= MONEY_TOLERANCE;
}

export function billingKpis(rows: MilestoneRow[], contract: ContractValue): BillingKpis {
    const sum = (state: MilestoneState | null): number => rows
        .filter((row) => state === null || row.state === state)
        .reduce((total, row) => total + (row.amount ?? 0), 0);
    const count = (state: MilestoneState): number => rows.filter((row) => row.state === state).length;
    const invoiced = sum("invoiced");
    const milestonesTotal = sum(null);
    const value = contract.value;
    return {
        contractValue: value,
        contractSource: contract.source,
        invoiced,
        invoicedCount: count("invoiced"),
        invoicedPercent: value !== null && value !== 0 ? (invoiced / value) * FULL_PERCENT : null,
        ready: sum("ready"),
        readyCount: count("ready"),
        future: sum("future"),
        futureCount: count("future"),
        pendingOnContract: value !== null ? value - invoiced : null,
        milestonesTotal,
        milestoneCount: rows.length,
        unplanned: value !== null && differs(value - milestonesTotal) ? value - milestonesTotal : null,
    };
}

export function gapStatus(gap: number | null): GapStatus {
    if (gap === null) return "unknown";
    if (gap > PROGRESS_GAP_POINTS) return "ahead";
    if (gap < -PROGRESS_GAP_POINTS) return "behind";
    return "inline";
}

/** Average progress of the milestone tasks weighted by the milestone amount. Null when no milestone has a task with progress. */
export function weightedTaskProgress(rows: MilestoneRow[]): number | null {
    let weight = 0;
    let total = 0;
    for (const row of rows) {
        if (!row.hasTask || row.taskPercent === null || row.amount === null || row.amount <= 0) continue;
        weight += row.amount;
        total += row.amount * row.taskPercent;
    }
    return weight > 0 ? total / weight : null;
}

export function progressComparison(input: BillingInput, rows: MilestoneRow[], kpis: BillingKpis): ProgressComparison {
    const projectPercent = scaleProgress(input.project.progress, input.projectScale);
    const taskAverage = projectPercent === null ? weightedTaskProgress(rows) : null;
    const pmPercent = projectPercent ?? taskAverage;
    const snapshot = input.snapshot;
    const evPercent = snapshot && snapshot.ev !== null && snapshot.bac !== null && snapshot.bac > 0
        ? (snapshot.ev / snapshot.bac) * FULL_PERCENT : null;
    const gap = kpis.invoicedPercent !== null && pmPercent !== null ? kpis.invoicedPercent - pmPercent : null;
    return {
        invoicedPercent: kpis.invoicedPercent,
        pmPercent,
        pmSource: projectPercent !== null ? "project" : taskAverage !== null ? "tasks" : null,
        evPercent,
        evMonth: evPercent !== null && snapshot?.periodStart ? snapshot.periodStart.slice(0, 7) : null,
        gap,
        status: gapStatus(gap),
    };
}

/** Amount still to invoice (Ready + Not ready) by month of the milestone date. Past months go together as "overdue". */
export function pendingCalendar(rows: MilestoneRow[], today: string): CalendarBucket[] {
    const currentMonth = today.slice(0, 7);
    const buckets = new Map<string, CalendarBucket>();
    for (const row of rows) {
        if (row.invoiced) continue;
        const month = row.date === null ? null : row.date.slice(0, 7);
        const kind: BucketKind = month === null ? "noDate" : month < currentMonth ? "overdue" : "month";
        const key = kind === "month" && month !== null ? month : kind === "overdue" ? "overdue" : "nodate";
        const bucket = buckets.get(key) ?? { key, kind, month: kind === "month" ? month : null, amount: 0, count: 0 };
        bucket.amount += row.amount ?? 0;
        bucket.count += 1;
        buckets.set(key, bucket);
    }
    const rank: Record<BucketKind, number> = { overdue: 0, month: 1, noDate: 2 };
    return Array.from(buckets.values()).sort((a, b) => rank[a.kind] - rank[b.kind] || a.key.localeCompare(b.key));
}

/** Contracts of the lines and milestones of the project, with the value of their lines for this project, by name. */
export function contractSummaries(input: BillingInput): ContractSummary[] {
    const records = new Map(input.contracts.map((contract) => [contract.id, contract]));
    const summaries = new Map<string, ContractSummary>();
    const touch = (id: string, name: string): ContractSummary | null => {
        if (id === "") return null;
        let summary = summaries.get(id);
        if (!summary) {
            const record = records.get(id);
            summary = {
                id,
                name: record && record.name !== "" ? record.name : name,
                orderNumber: record?.orderNumber ?? "",
                stateLabel: record?.stateLabel ?? "",
                sapOrderNumber: record?.sapOrderNumber ?? "",
                customerOrderNumber: record?.customerOrderNumber ?? "",
                sapPep: record?.sapPep ?? "",
                linesValue: null,
                lineCount: 0,
            };
            summaries.set(id, summary);
        }
        if (summary.name === "" && name !== "") summary.name = name;
        return summary;
    };
    for (const line of input.lines) {
        const summary = touch(line.contractId, line.contractName);
        if (!summary) continue;
        summary.linesValue = (summary.linesValue ?? 0) + (line.amount ?? 0);
        summary.lineCount += 1;
    }
    for (const milestone of input.milestones) touch(milestone.contractId, milestone.contractName);
    return Array.from(summaries.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function buildBilling(input: BillingInput, today: string): BillingView {
    const rows = milestoneRows(input, today);
    const contract = contractValue(input.lines, input.project);
    const kpis = billingKpis(rows, contract);
    return {
        rows,
        kpis,
        progress: progressComparison(input, rows, kpis),
        calendar: pendingCalendar(rows, today),
        contracts: contractSummaries(input),
        empty: rows.length === 0 && contract.value === null,
    };
}

export type SortValue = string | number | null;

const STATE_RANK: Record<MilestoneState, number> = { invoiced: 0, ready: 1, future: 2 };
const SEVERITY_RANK: Record<Severity, number> = { red: 3, amber: 2, info: 1 };

/** Highest severity of the warnings of a row (0 without warnings), to sort the warnings column. */
export function warningRank(row: MilestoneRow): number {
    return row.warnings.reduce((rank, warning) => Math.max(rank, SEVERITY_RANK[warning.severity]), 0);
}

/**
 * Value to sort a milestone by one column of the grid: Milestone, Contract, SAP item, Date, Amount, Status, SAP invoice no., Task,
 * Task progress, Warnings.
 */
export function milestoneSortValue(row: MilestoneRow, column: number): SortValue {
    switch (column) {
        case 0: return row.name;
        case 1: return row.contractName === "" ? null : row.contractName;
        case 2: return row.sapPosition === "" ? null : row.sapPosition;
        case 3: return row.date;
        case 4: return row.amount;
        case 5: return STATE_RANK[row.state];
        case 6: return row.sapInvoiceNumber === "" ? null : row.sapInvoiceNumber;
        case 7: return row.taskName === "" ? null : row.taskName;
        case 8: return row.taskPercent;
        default: return warningRank(row);
    }
}

function compareValues(a: SortValue, b: SortValue): number {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Rows sorted by one column; empty values always go last. Null sort keeps the default order. */
export function sortMilestones(rows: MilestoneRow[], sort: { column: number; descending: boolean } | null): MilestoneRow[] {
    if (!sort) return rows;
    return rows
        .map((row, index) => ({ row, index }))
        .sort((a, b) => {
            const left = milestoneSortValue(a.row, sort.column);
            const right = milestoneSortValue(b.row, sort.column);
            if (left === null || right === null) return compareValues(left, right) || a.index - b.index;
            const result = compareValues(left, right);
            return (sort.descending ? -result : result) || a.index - b.index;
        })
        .map((item) => item.row);
}
