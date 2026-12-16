import { BaselineRow } from "./baseline";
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
