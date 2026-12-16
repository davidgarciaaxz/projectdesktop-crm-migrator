import { BaselineRow } from "./baseline";
import { buildAndDownload, dayDate, exportFileName, roundedNumber } from "./excel";

const INDENT = "  ";
const COST_FORMAT = "#,##0.00";

export interface ExportRequest {
    projectName: string;
    baselineName: string;
    /** Rows in the order they are shown. */
    rows: BaselineRow[];
    /** True when the list is flat (sorted by a column): no indentation. */
    flat: boolean;
    header: string[];
    sheetName: string;
    typeLabel: (row: BaselineRow) => string;
}

/** Downloads the visible rows as "<project> - <baseline> - ddMMyyyy.xlsx". Rejects when the file cannot be built. */
export async function exportBaseline(request: ExportRequest): Promise<void> {
    const lines = request.rows.map((row) => [
        row.wbs,
        `${request.flat ? "" : INDENT.repeat(row.level)}${row.kind === "milestone" ? "◆ " : ""}${row.name}`,
        row.baselineWbs,
        dayDate(row.start),
        dayDate(row.finish),
        roundedNumber(row.durationDays),
        roundedNumber(row.effort),
        roundedNumber(row.cost),
        request.typeLabel(row),
    ]);
    const fileName = exportFileName(request.projectName, request.baselineName);
    await buildAndDownload(fileName, request.sheetName, request.header, lines, { 7: COST_FORMAT });
}
