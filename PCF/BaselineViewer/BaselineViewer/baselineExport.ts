import { BaselineRow, ComparisonRow } from "./baseline";
import { buildAndDownload, dayDate, exportFileName, roundedNumber } from "./excel";

const COST_FORMAT = "#,##0.00";
const COST_COLUMN = 8;

export interface ExportRequest {
    projectName: string;
    baselineName: string;
    /** Rows in the order they are shown. */
    rows: BaselineRow[];
    /** WBS, Level, Task, Baseline WBS, Start, Finish, Duration, Effort, Cost, Type. */
    header: string[];
    sheetName: string;
    typeLabel: (row: BaselineRow) => string;
}

/** Downloads the visible rows as "<project> - <baseline> - ddMMyyyy.xlsx". Rejects when the file cannot be built. */
export async function exportBaseline(request: ExportRequest): Promise<void> {
    // Level is 1 for the first level. The task column holds the name only: the kind is in Type.
    const lines = request.rows.map((row) => [
        row.wbs,
        row.level + 1,
        row.name,
        row.baselineWbs,
        dayDate(row.start),
        dayDate(row.finish),
        roundedNumber(row.durationDays),
        roundedNumber(row.effort),
        roundedNumber(row.cost),
        request.typeLabel(row),
    ]);
    const fileName = exportFileName(request.projectName, request.baselineName);
    await buildAndDownload(fileName, request.sheetName, request.header, lines, { [COST_COLUMN]: COST_FORMAT });
}

const EFFORT_FORMAT = "#,##0.00";
const PERCENT_FORMAT = "#,##0.0";
const COMPARE_EFFORT_COLUMNS = [11, 12];
/** Δ cost, Δ cost %, Δ hours, Δ hours % and EV, after the effort columns. */
const COMPARE_VALUE_FORMATS: Record<number, string> = { 13: COST_FORMAT, 14: PERCENT_FORMAT, 15: EFFORT_FORMAT, 16: PERCENT_FORMAT, 17: COST_FORMAT };

export interface ComparisonExportRequest {
    projectName: string;
    /** Names of the baseline and of the target, for the file name. */
    baselineName: string;
    targetName: string;
    /** Rows to export: the filter and the search are already applied. */
    rows: ComparisonRow[];
    /** WBS, Level, Task, Type, Status, the dates and their deviations, baseline and target effort, then Δ cost, Δ cost %, Δ hours, Δ hours % and EV. */
    header: string[];
    sheetName: string;
    typeLabel: (row: BaselineRow) => string;
    statusLabel: (row: ComparisonRow) => string;
    /** Text of the cost deviation columns when the target has no cost (the current plan). Null when the target has one. */
    costNotAvailable: string | null;
}

/** Downloads the comparison as "<project> - <baseline> vs <target> - ddMMyyyy.xlsx". Rejects when the file cannot be built. */
export async function exportComparison(request: ComparisonExportRequest): Promise<void> {
    const lines = request.rows.map((row) => [
        row.wbs,
        row.level + 1,
        row.name,
        request.typeLabel(row),
        request.statusLabel(row),
        dayDate(row.base?.start ?? null),
        dayDate(row.base?.finish ?? null),
        dayDate(row.target?.start ?? null),
        dayDate(row.target?.finish ?? null),
        row.startDays,
        row.finishDays,
        roundedNumber(row.base?.effort ?? null),
        roundedNumber(row.target?.effort ?? null),
        request.costNotAvailable ?? roundedNumber(row.costDelta),
        request.costNotAvailable ?? roundedNumber(row.costDeltaPercent),
        roundedNumber(row.hoursDelta),
        roundedNumber(row.hoursDeltaPercent),
        roundedNumber(row.earnedValue),
    ]);
    const formats: Record<number, string> = { ...COMPARE_VALUE_FORMATS };
    for (const column of COMPARE_EFFORT_COLUMNS) formats[column] = EFFORT_FORMAT;
    const fileName = exportFileName(request.projectName, `${request.baselineName} vs ${request.targetName}`);
    await buildAndDownload(fileName, request.sheetName, request.header, lines, formats);
}
