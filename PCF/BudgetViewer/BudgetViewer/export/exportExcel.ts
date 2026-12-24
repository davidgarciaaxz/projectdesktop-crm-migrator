import writeXlsxFile, { Cell, Row } from "write-excel-file";
import { Cutoff, Light, LineState, Totals, cents } from "../model/budget";
import { DayKey, periodOfIndex } from "../model/period";
import { BaselineInfo, BudgetVersion, GetString } from "../model/types";
import { EMPTY, template } from "../components/format";
import { costTypeName, lightText, statusText } from "../components/status";

// Excel export of the selected budget version: Resumen (cards), Líneas (one row per line) and Mensual (one row per line and
// month). All the lines are exported, whatever the grouping or the «only with warnings» filter. Labels come from the resx,
// so the file follows the user's language. Read only: the file cannot be imported back.

interface Style { fontWeight?: "bold"; backgroundColor?: string; color?: string; align?: "left" | "center" | "right" }
const HEAD: Style = { fontWeight: "bold", backgroundColor: "#1F2A5C", color: "#FFFFFF" };
const HEAD_R: Style = { ...HEAD, align: "right" };
const BOLD: Style = { fontWeight: "bold" };
const GREY: Style = { color: "#616161" };
const LIGHT_STYLES: Record<Light, Style> = {
    red: { backgroundColor: "#FDE7E9", color: "#C4314B" },
    amber: { backgroundColor: "#FFF4CE", color: "#946F00" },
    green: { backgroundColor: "#DFF6DD", color: "#107C10" },
};
const MONEY = "#,##0.00";
const PERCENT = "0.0%";
const POINTS = "0.00";
const QUANTITY = "#,##0.00";
const DATE = "dd/mm/yyyy";

const text = (value: string, style: Style = {}): Cell => ({ value, type: String, ...style });
const number = (value: number | undefined, format: string, style: Style = {}): Cell =>
    value === undefined ? (Object.keys(style).length === 0 ? null : { ...style }) : { value, type: Number, format, ...style };
const money = (value: number | undefined, style: Style = {}): Cell => number(value === undefined ? undefined : cents(value), MONEY, style);
/** Day keys are UTC midnights of local dates; write-excel-file writes dates in UTC, so the day is kept. */
const day = (value: DayKey | undefined, style: Style = {}): Cell =>
    value === undefined ? (Object.keys(style).length === 0 ? null : { ...style }) : { value: new Date(value), type: Date, format: DATE, ...style };

export interface ExcelExportInput {
    projectName: string;
    version: BudgetVersion;
    states: readonly LineState[];
    totals: Totals;
    baseline?: BaselineInfo;
    cutoff: Cutoff;
    getString: GetString;
}

const LINE_HEADERS = [
    "exportLineId", "exportType", "exportTask", "exportRole", "exportResource", "exportDescription", "exportStart", "exportEnd", "exportQuantity",
    "colBudget", "colContingency", "exportBudgetWithContingency", "colBudgetToDate", "colActual", "colConsumption", "exportStdConsumption",
    "colForecast", "exportForecastWithContingency", "colVariance", "exportStdVariance", "colStatus",
];
/** Text columns of the Líneas sheet (the rest are right aligned). */
const LINE_TEXT = new Set([0, 1, 2, 3, 4, 5, 20]);
const MONTH_HEADERS = [
    "exportLineId", "exportType", "exportTask", "exportRole", "exportMonth", "exportStart", "exportEnd", "exportQuantity", "monthBudget",
    "monthActual", "monthForecast",
];
const MONTH_TEXT = new Set([0, 1, 2, 3, 4]);

const header = (keys: readonly string[], left: ReadonlySet<number>, getString: GetString): Row =>
    keys.map((key, index): Cell => text(getString(key), left.has(index) ? HEAD : HEAD_R));

function summarySheet(input: ExcelExportInput, generated: string): Row[] {
    const { projectName, version, totals, baseline, cutoff, getString } = input;
    // Some labels are UI labels ending with ":" (evmBac, evmDifference): the colon is dropped in the sheet.
    const row = (labelKey: string, value: Cell): Row => [text(getString(labelKey).replace(/:\s*$/, "")), value];
    const difference = baseline ? totals.amount - baseline.bacTotal : undefined;
    return [
        [text(template(getString("exportTitle"), projectName || EMPTY, version.name || EMPTY), BOLD)],
        [text(template(getString("exportGenerated"), generated), GREY)],
        [],
        [text(getString("exportConcept"), HEAD), text(getString("exportValue"), HEAD_R)],
        row("exportVersion", text(version.name)),
        row("exportStatus", text(statusText(version, getString))),
        row("exportApprovedOn", day(version.approvedOn)),
        row("exportApprovedBy", text(version.approvedBy)),
        row("kpiBudget", money(totals.budget)),
        row("colContingency", money(totals.contingency)),
        row("exportBudgetWithoutContingency", money(totals.amount)),
        row("kpiActual", money(totals.actual)),
        row("exportActualShare", number(totals.actualShare, PERCENT)),
        row("exportClosedTo", day(cutoff.closedEnd)),
        row("colBudgetToDate", money(totals.budgetToDate)),
        row("kpiConsumption", number(totals.consumptionToDate, PERCENT)),
        row("kpiForecast", money(totals.forecast)),
        row("kpiVariance", money(totals.variance)),
        row("kpiContingency", number(totals.contingencyConsumed, PERCENT)),
        row("evmBac", money(baseline?.bacTotal)),
        row("evmDifference", money(difference)),
        [],
        [text(getString("exportNote"), GREY)],
    ];
}

function lineRow(state: LineState, getString: GetString): Row {
    const line = state.line;
    return [
        text(line.id), text(costTypeName(line, getString)), text(line.taskName), text(line.role), text(line.resource), text(line.description),
        day(line.start), day(line.end), number(line.quantity, QUANTITY),
        money(line.amount), money(line.contingency), money(line.budgetAmount), money(state.budgetToDate), money(line.actual),
        number(state.consumptionToDate, PERCENT), number(line.standardConsumption, POINTS),
        money(line.forecast), money(line.forecastWithContingency), money(state.variance), money(line.standardVariance),
        text(lightText(state.light, getString), LIGHT_STYLES[state.light]),
    ];
}

function monthRows(state: LineState, getString: GetString): Row[] {
    const line = state.line;
    return line.months.map((month): Row => [
        text(line.id), text(costTypeName(line, getString)), text(line.taskName), text(line.role || line.resource),
        text(periodOfIndex(month.index).key), day(month.start), day(month.end), number(month.quantity, QUANTITY),
        money(month.amount), money(month.actual), money(month.forecast),
    ]);
}

/** Sheet names: at most 31 characters and none of : \ / ? * [ ] */
const sheetName = (value: string): string => value.replace(/[:\\/?*[\]]/g, " ").slice(0, 31);
/** File names: no characters that Windows rejects. */
const fileName = (value: string): string => value.replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim();

export async function exportExcel(input: ExcelExportInput): Promise<void> {
    const { projectName, version, states, getString } = input;
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, "0");
    const generated = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const lines: Row[] = [header(LINE_HEADERS, LINE_TEXT, getString), ...states.map((state) => lineRow(state, getString))];
    const months: Row[] = [header(MONTH_HEADERS, MONTH_TEXT, getString), ...states.flatMap((state) => monthRows(state, getString))];
    await writeXlsxFile([summarySheet(input, generated), lines, months], {
        sheets: [sheetName(getString("exportSheetSummary")), sheetName(getString("exportSheetLines")), sheetName(getString("exportSheetMonthly"))],
        columns: [
            [{ width: 42 }, { width: 22 }],
            [
                { width: 38 }, { width: 14 }, { width: 36 }, { width: 22 }, { width: 22 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 10 },
                { width: 14 }, { width: 13 }, { width: 16 }, { width: 15 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 16 },
                { width: 14 }, { width: 14 }, { width: 10 },
            ],
            [
                { width: 38 }, { width: 14 }, { width: 36 }, { width: 22 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 10 }, { width: 14 },
                { width: 14 }, { width: 14 },
            ],
        ],
        fileName: `${fileName(template(getString("exportFileName"), projectName || EMPTY, version.name || EMPTY))}.xlsx`,
    });
}
