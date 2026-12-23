import { BillingView, CalendarBucket, MilestoneRow } from "./billing";
import { ExcelCell, buildWorkbookAndDownload, dayDate, exportFileName, roundedNumber } from "./excel";

const MONEY_FORMAT = "#,##0.00";
const PERCENT_FORMAT = "#,##0.0";
/** Amount and task progress columns of the Milestones sheet. */
const MILESTONE_AMOUNT_COLUMN = 4;
const MILESTONE_PERCENT_COLUMN = 9;
const SUMMARY_VALUE_COLUMN = 1;
const CALENDAR_AMOUNT_COLUMN = 1;

export interface BillingExportRequest {
    projectName: string;
    /** Second part of the file name ("Billing"). */
    fileKind: string;
    view: BillingView;
    milestonesSheet: string;
    /** Milestone, Contract, SAP item, Date, Amount, Status, PO invoice status, SAP invoice no., Task, Task progress %, Warnings. */
    milestonesHeader: string[];
    stateLabel: (row: MilestoneRow) => string;
    warningsLabel: (row: MilestoneRow) => string;
    summarySheet: string;
    /** Indicator, Value, Note. */
    summaryHeader: string[];
    /** Rows of the summary, already labelled by the caller. */
    summaryRows: ExcelCell[][];
    calendarSheet: string;
    /** Month, Pending amount, Milestones. */
    calendarHeader: string[];
    bucketLabel: (bucket: CalendarBucket) => string;
}

/** Downloads "<project> - <kind> - ddMMyyyy.xlsx" with the sheets Milestones, Summary and Calendar. Rejects when the file cannot be built. */
export async function exportBilling(request: BillingExportRequest): Promise<void> {
    const milestones: ExcelCell[][] = request.view.rows.map((row) => [
        row.name,
        row.contractName,
        row.sapPosition,
        dayDate(row.date),
        roundedNumber(row.amount),
        request.stateLabel(row),
        row.invoiceStatusLabel,
        row.sapInvoiceNumber,
        row.taskName,
        roundedNumber(row.taskPercent),
        request.warningsLabel(row),
    ]);
    const calendar: ExcelCell[][] = request.view.calendar.map((bucket) => [
        request.bucketLabel(bucket),
        roundedNumber(bucket.amount),
        bucket.count,
    ]);
    await buildWorkbookAndDownload(exportFileName(request.projectName, request.fileKind), [
        {
            name: request.milestonesSheet,
            header: request.milestonesHeader,
            rows: milestones,
            formats: { [MILESTONE_AMOUNT_COLUMN]: MONEY_FORMAT, [MILESTONE_PERCENT_COLUMN]: PERCENT_FORMAT },
        },
        { name: request.summarySheet, header: request.summaryHeader, rows: request.summaryRows, formats: { [SUMMARY_VALUE_COLUMN]: MONEY_FORMAT } },
        { name: request.calendarSheet, header: request.calendarHeader, rows: calendar, formats: { [CALENDAR_AMOUNT_COLUMN]: MONEY_FORMAT } },
    ]);
}
