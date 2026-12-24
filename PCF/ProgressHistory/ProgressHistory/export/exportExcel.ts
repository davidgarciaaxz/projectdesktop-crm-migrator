import writeXlsxFile, { Cell, Row } from "write-excel-file";
import { ClosingPeriod, DayKey } from "../model/period";
import { RowState, round } from "../model/rules";
import { GetString } from "../model/types";
import { issuePill } from "../components/issues";
import { template } from "../components/format";

// Excel export of the grid as shown: the visible rows (filters applied) with the task ids, the values typed and not yet
// saved, and the warnings. Labels come from the resx, so the file follows the user's language. Import is not supported.

interface Style { fontWeight?: "bold"; backgroundColor?: string; color?: string; align?: "left" | "center" | "right" }
const HEAD: Style = { fontWeight: "bold", backgroundColor: "#1F2A5C", color: "#FFFFFF" };
const HEAD_R: Style = { ...HEAD, align: "right" };
const BOLD: Style = { fontWeight: "bold" };
const GREY: Style = { color: "#616161" };
const GROUP: Style = { fontWeight: "bold", backgroundColor: "#F5F7FB" };
const DIRTY: Style = { backgroundColor: "#FFFBE6" };
const MONEY = "#,##0.00";
const WEIGHT = "0.0";
const INTEGER = "0";
const DATE = "dd/mm/yyyy";

const text = (value: string, style: Style = {}): Cell => ({ value, type: String, ...style });
const number = (value: number | undefined, format: string, style: Style = {}): Cell =>
    value === undefined ? (Object.keys(style).length === 0 ? null : { ...style }) : { value, type: Number, format, ...style };
/** Day keys are UTC midnights of local dates; write-excel-file writes dates in UTC, so the day is kept. */
const day = (value: DayKey | undefined, style: Style = {}): Cell =>
    value === undefined ? (Object.keys(style).length === 0 ? null : { ...style }) : { value: new Date(value), type: Date, format: DATE, ...style };

export interface ExcelExportInput {
    rows: readonly RowState[];
    period: ClosingPeriod;
    periodLabel: string;
    filterLabel: string;
    getString: GetString;
}

const HEADER_KEYS = [
    "exportTaskId", "colOutline", "colTask", "exportType", "colStart", "colFinish", "exportBac", "exportWeight", "exportPrevious", "exportPlan",
    "colNew", "exportDelta", "colEv", "colWarning", "colComment", "exportLastComment",
];
/** Columns up to the finish date are left aligned; the rest are numbers except the last three. */
const LEFT_COLUMNS = new Set([0, 1, 2, 3, 13, 14, 15]);

function typeOf(row: RowState, getString: GetString): string {
    if (!row.leaf) return getString("exportSummary");
    return row.milestone ? getString("milestone") : getString("exportLeaf");
}

function bodyRow(row: RowState, getString: GetString): Row {
    if (!row.leaf) {
        return [
            text(row.id, GROUP), text(row.outline, GROUP), text(row.subject, GROUP), text(typeOf(row, getString), GROUP),
            day(row.start, GROUP), day(row.finish, GROUP), ...Array.from({ length: 10 }, (): Cell => ({ ...GROUP })),
        ];
    }
    const style = row.dirty ? DIRTY : {};
    const pill = issuePill(row, getString);
    return [
        text(row.id, style), text(row.outline, style), text(row.subject, style), text(typeOf(row, getString), style),
        day(row.start, style), day(row.finish, style),
        number(row.bac === undefined ? undefined : round(row.bac, 2), MONEY, style),
        number(row.weight === undefined ? undefined : round(row.weight, 1), WEIGHT, style),
        number(row.previous, INTEGER, style),
        number(row.plan, INTEGER, style),
        row.value === undefined ? text(row.text, style) : number(row.value, INTEGER, style),
        number(row.delta, INTEGER, style),
        number(row.evMonth === undefined || !row.delta ? undefined : round(row.evMonth, 2), MONEY, style),
        text(pill?.text ?? "", style),
        text(row.comment, style),
        text(row.lastComment, style),
    ];
}

/** Sheet names: at most 31 characters and none of : \ / ? * [ ] */
const sheetName = (value: string): string => value.replace(/[:\\/?*[\]]/g, " ").slice(0, 31);

export async function exportExcel(input: ExcelExportInput): Promise<void> {
    const { rows, period, periodLabel, filterLabel, getString } = input;
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, "0");
    const generated = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const head: Row = HEADER_KEYS.map((key, index): Cell => text(getString(key), LEFT_COLUMNS.has(index) ? HEAD : HEAD_R));
    const data: Row[] = [
        [text(template(getString("exportTitle"), periodLabel), BOLD)],
        [text(template(getString("exportFilter"), filterLabel), GREY)],
        [text(template(getString("exportGenerated"), generated), GREY)],
        [],
        head,
        ...rows.map((row) => bodyRow(row, getString)),
        [],
        [text(getString("exportNote"), GREY)],
    ];
    await writeXlsxFile(data, {
        sheet: sheetName(getString("exportSheet")),
        columns: [
            { width: 38 }, { width: 10 }, { width: 50 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 10 },
            { width: 11 }, { width: 11 }, { width: 11 }, { width: 9 }, { width: 14 }, { width: 28 }, { width: 40 }, { width: 40 },
        ],
        fileName: `${template(getString("exportFileName"), period.key)}.xlsx`,
    });
}
