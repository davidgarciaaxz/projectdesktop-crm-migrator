import writeXlsxFile, { Cell, Row } from "write-excel-file";
import { GetString } from "../models";
import { DAY_MS, DayKey, EPSILON, Level } from "../workload/compute";
import { GridWindow, ResourceRow, isoWeek, taskHours } from "../matrix/matrix";
import { ProjectAssignment } from "../services/AssignmentLoadService";
import { formatRange, periodTitle, template } from "../components/format";

// Excel export of the matrix as shown (24/12/2026): same window, same columns (week or month) and the same rows
// (all members, or only those with warnings). Three sheets: the matrix in % of capacity, one row per member and period
// (for pivot tables) and this project's hours per task. Labels come from the resx, so the file follows the user's language.

interface Style { fontWeight?: "bold"; backgroundColor?: string; color?: string; align?: "left" | "center" | "right" }
const HEAD: Style = { fontWeight: "bold", backgroundColor: "#1F2A5C", color: "#FFFFFF" };
const HEAD_R: Style = { ...HEAD, align: "right" };
const BOLD: Style = { fontWeight: "bold" };
const GREY: Style = { color: "#616161" };
const LEVEL_FILL: Record<Level, Style> = {
    none: {},
    green: { backgroundColor: "#DFF6DD", color: "#107C10" },
    amber: { backgroundColor: "#FFF4CE", color: "#946F00" },
    red: { backgroundColor: "#FDE7E9", color: "#C4314B" },
};
const LEVEL_KEYS: Record<Level, string> = { none: "levelNone", green: "levelGreen", amber: "levelAmber", red: "levelRed" };
const HOURS = "#,##0.0";
const PERCENT = "0%";
const DATE = "dd/mm/yyyy";

const round = (value: number, digits = 2): number => Math.round(value * 10 ** digits) / 10 ** digits;
const text = (value: string, style: Style = {}): Cell => ({ value, type: String, ...style });
const hours = (value: number, style: Style = {}): Cell =>
    Math.abs(value) <= EPSILON ? (Object.keys(style).length === 0 ? null : { ...style }) : { value: round(value), type: Number, format: HOURS, ...style };
/** DayKeys are UTC midnights of local dates; write-excel-file writes dates in UTC, so the day is kept. */
const day = (value: DayKey): Cell => ({ value: new Date(value), type: Date, format: DATE });

export interface ExcelExportInput {
    rows: readonly ResourceRow[];
    grid: GridWindow;
    assignments?: readonly ProjectAssignment[];
    onlyWarnings: boolean;
    getString: GetString;
    locale: string;
}

function header(input: ExcelExportInput, title: string): Row[] {
    const { grid, getString, locale } = input;
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, "0");
    const generated = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return [
        [text(title, BOLD)],
        [text(template(getString("exportWindow"), formatRange(grid.from, grid.to - DAY_MS, locale)), GREY)],
        [text(template(getString("exportGenerated"), generated) + (input.onlyWarnings ? ` · ${getString("onlyWarnings")}` : ""), GREY)],
        [],
    ];
}

const memberType = (row: ResourceRow, getString: GetString): string => row.member.generic ? getString("exportGeneric") : getString("exportNamed");

function matrixSheet(input: ExcelExportInput): Row[] {
    const { rows, grid, getString, locale } = input;
    const head: Row = [
        text(getString("colResource"), HEAD), text(getString("exportType"), HEAD), text(getString("exportCapacityWeek"), HEAD_R),
        ...grid.periods.map((period): Cell => text(
            grid.mode === "week" ? `${periodTitle(period, grid, locale, getString)} ${new Date(period.start).getUTCDate()}/${new Date(period.start).getUTCMonth() + 1}`
                : periodTitle(period, grid, locale, getString), HEAD_R)),
        text(getString("exportThisHours"), HEAD_R), text(getString("exportOtherHours"), HEAD_R),
    ];
    const body = rows.map((row): Row => [
        text(row.member.name), text(memberType(row, getString)), hours(row.weeklyCapacity),
        ...row.cells.map((cell): Cell => {
            if (cell.load <= EPSILON) return null;
            const fill = LEVEL_FILL[cell.level];
            // Load without capacity: the % does not exist, so the hours are written (red, as in the panel).
            return cell.ratio === undefined ? hours(cell.load, fill) : { value: round(cell.ratio, 4), type: Number, format: PERCENT, ...fill };
        }),
        hours(row.thisTotal), row.member.generic ? text("—", GREY) : hours(row.otherTotal),
    ]);
    return [
        ...header(input, getString("exportMatrixTitle")),
        head, ...body, [],
        [text(getString("exportMatrixNote"), GREY)],
    ];
}

function detailSheet(input: ExcelExportInput): Row[] {
    const { rows, grid, getString } = input;
    const head: Row = [
        "colResource", "exportType", "exportWeek", "exportFrom", "exportTo", "capacity", "legendThis", "legendOther", "load", "occupancy",
        "exportLevel", "assigned", "confirmed", "proposed", "unbooked",
    ].map((key, index): Cell => text(getString(key), index < 5 ? HEAD : HEAD_R));
    const body: Row[] = [];
    for (const row of rows) {
        for (const cell of row.cells) {
            const generic = row.member.generic;
            body.push([
                text(row.member.name), text(memberType(row, getString)),
                grid.mode === "week" ? { value: isoWeek(cell.period.start), type: Number } : null,
                day(cell.period.start), day(cell.period.end - DAY_MS),
                { value: round(cell.capacity), type: Number, format: HOURS },
                { value: round(cell.thisLoad), type: Number, format: HOURS },
                generic ? null : { value: round(cell.otherLoad), type: Number, format: HOURS },
                { value: round(cell.load), type: Number, format: HOURS },
                cell.ratio === undefined ? null : { value: round(cell.ratio, 4), type: Number, format: PERCENT },
                text(getString(LEVEL_KEYS[cell.level]), LEVEL_FILL[cell.level]),
                { value: round(cell.assigned), type: Number, format: HOURS },
                generic ? null : { value: round(cell.confirmed), type: Number, format: HOURS },
                generic ? null : { value: round(cell.proposed), type: Number, format: HOURS },
                generic ? null : { value: round(cell.unbooked), type: Number, format: HOURS },
            ]);
        }
    }
    return [...header(input, getString("exportDetailTitle")), head, ...body];
}

function tasksSheet(input: ExcelExportInput): Row[] {
    const { rows, grid, assignments, getString } = input;
    const top = header(input, getString("exportTasksTitle"));
    if (!assignments) return [...top, [text(getString("tasksError"), GREY)]];
    const head: Row = ["colResource", "exportType", "exportFrom", "exportTo", "detailTask", "detailHours"]
        .map((key, index): Cell => text(getString(key), index < 5 ? HEAD : HEAD_R));
    const body: Row[] = [];
    for (const row of rows) {
        for (const period of grid.periods) {
            for (const task of taskHours(assignments, row.load, period)) {
                body.push([
                    text(row.member.name), text(memberType(row, getString)), day(period.start), day(period.end - DAY_MS),
                    text(task.name || getString("noTask")), { value: round(task.hours), type: Number, format: HOURS },
                ]);
            }
        }
    }
    return [...top, head, ...(body.length > 0 ? body : [[text(getString("detailNoTasks"), GREY)]])];
}

/** Sheet names: at most 31 characters and none of : \ / ? * [ ] */
const sheetName = (value: string): string => value.replace(/[:\\/?*[\]]/g, " ").slice(0, 31);

export async function exportExcel(input: ExcelExportInput): Promise<void> {
    const { grid, getString } = input;
    const iso = (value: DayKey): string => new Date(value).toISOString().slice(0, 10);
    const fileName = `${template(getString("exportFileName"), iso(grid.from), iso(grid.to - DAY_MS))}.xlsx`;
    const periods = grid.periods.length;
    await writeXlsxFile([matrixSheet(input), detailSheet(input), tasksSheet(input)], {
        sheets: [sheetName(getString("exportSheetMatrix")), sheetName(getString("exportSheetDetail")), sheetName(getString("exportSheetTasks"))],
        columns: [
            [{ width: 38 }, { width: 11 }, { width: 12 }, ...Array.from({ length: periods }, () => ({ width: 10 })), { width: 14 }, { width: 14 }],
            [{ width: 38 }, { width: 11 }, { width: 9 }, { width: 12 }, { width: 12 }, ...Array.from({ length: 10 }, () => ({ width: 13 }))],
            [{ width: 38 }, { width: 11 }, { width: 12 }, { width: 12 }, { width: 60 }, { width: 10 }],
        ],
        fileName,
    });
}
