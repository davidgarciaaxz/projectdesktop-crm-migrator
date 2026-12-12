import * as ExcelJS from "exceljs";
import { ProjectCalendarDay, ProjectCalendarYear, TeamComparison, TeamDifferenceType } from "../models";
import { buildHoursColors, dayColor, detectDifferentShift, heatmapColors } from "./heatmapPalette";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_IN_MONTH = 31;
const TABLE_HEADER_ROW = 5;
const FIRST_DAY_COLUMN = 2;
const TOTAL_COLUMN = FIRST_DAY_COLUMN + DAYS_IN_MONTH;
const HOURS_FORMAT = "0.0";
const DATE_FORMAT = "dd/mm/yyyy";
const DARK_LUMA_THRESHOLD = 0.5;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const WHITE_BORDER: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFFFFFFF" } };

function toArgb(color: string): string {
    return `FF${color.slice(1).toUpperCase()}`;
}

function isDark(color: string): boolean {
    const red = parseInt(color.slice(1, 3), 16);
    const green = parseInt(color.slice(3, 5), 16);
    const blue = parseInt(color.slice(5, 7), 16);
    return (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255 < DARK_LUMA_THRESHOLD;
}

function fillOf(color: string): ExcelJS.Fill {
    return { type: "pattern", pattern: "solid", fgColor: { argb: toArgb(color) } };
}

/** Excel stores dates without a time zone: use UTC midnight of the local calendar day to avoid a one-day shift. */
function toExcelDate(date: Date): Date {
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function sanitizeFileName(value: string): string {
    // eslint-disable-next-line no-control-regex
    return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim();
}

function buildCalendarSheet(workbook: ExcelJS.Workbook, data: ProjectCalendarYear, projectName: string, templateName: string): void {
    const sheet = workbook.addWorksheet(`Calendar ${data.year}`);
    const shift = detectDifferentShift(data.days);
    const hoursColors = buildHoursColors(data.days, shift);

    sheet.getCell(1, 1).value = `${projectName} · Calendar ${data.year}`;
    sheet.getCell(1, 1).font = { bold: true, size: 14 };
    sheet.getCell(2, 1).value = `Work hour template: ${templateName}`;
    sheet.getCell(3, 1).value = `Working hours: ${Math.round(data.totalHours * 100) / 100} · Working days: ${data.workingDays}`
        + ` · Non-working days: ${data.nonWorkingDays}`;

    const header = sheet.getRow(TABLE_HEADER_ROW);
    header.getCell(1).value = "Month";
    for (let day = 1; day <= DAYS_IN_MONTH; day++) header.getCell(FIRST_DAY_COLUMN + day - 1).value = day;
    header.getCell(TOTAL_COLUMN).value = "Total h";
    header.font = { bold: true };
    header.alignment = { horizontal: "center" };

    const lookup = MONTHS.map(() => new Array<ProjectCalendarDay | undefined>(DAYS_IN_MONTH + 1).fill(undefined));
    for (const day of data.days) lookup[day.date.getMonth()][day.date.getDate()] = day;

    const monthTotals = new Array<number>(MONTHS.length).fill(0);
    MONTHS.forEach((monthName, month) => {
        const row = sheet.getRow(TABLE_HEADER_ROW + 1 + month);
        row.getCell(1).value = monthName;
        row.getCell(1).font = { bold: true };
        for (let dayNumber = 1; dayNumber <= DAYS_IN_MONTH; dayNumber++) {
            const day = lookup[month][dayNumber];
            if (!day) continue;
            const color = dayColor(day, hoursColors);
            const cell = row.getCell(FIRST_DAY_COLUMN + dayNumber - 1);
            if (day.type === "working") {
                cell.value = day.hours;
                monthTotals[month] += day.hours;
            } else if (day.type !== "weekend") {
                cell.value = 0;
            }
            cell.numFmt = HOURS_FORMAT;
            cell.fill = fillOf(color);
            cell.font = { color: { argb: isDark(color) ? "FFFFFFFF" : "FF000000" } };
            cell.alignment = { horizontal: "center" };
            cell.border = { top: WHITE_BORDER, left: WHITE_BORDER, bottom: WHITE_BORDER, right: WHITE_BORDER };
        }
        row.getCell(TOTAL_COLUMN).value = monthTotals[month];
        row.getCell(TOTAL_COLUMN).numFmt = HOURS_FORMAT;
        row.getCell(TOTAL_COLUMN).font = { bold: true };
    });

    const totalRow = sheet.getRow(TABLE_HEADER_ROW + MONTHS.length + 1);
    totalRow.getCell(1).value = "Total";
    totalRow.getCell(TOTAL_COLUMN).value = monthTotals.reduce((sum, value) => sum + value, 0);
    totalRow.getCell(TOTAL_COLUMN).numFmt = HOURS_FORMAT;
    totalRow.font = { bold: true };

    const legend: { color: string; text: string }[] = [...hoursColors.entries()]
        .sort((left, right) => left[0] - right[0])
        .map(([hours, color]) => ({ color, text: `${hours} h` }));
    legend.push({ color: heatmapColors.holiday, text: "Non-working / holiday" });
    legend.push({ color: heatmapColors.weekend, text: "Weekend" });
    const legendStart = totalRow.number + 2;
    legend.forEach((entry, index) => {
        const row = sheet.getRow(legendStart + index);
        row.getCell(1).fill = fillOf(entry.color);
        row.getCell(2).value = entry.text;
    });

    sheet.getColumn(1).width = 8;
    for (let column = FIRST_DAY_COLUMN; column < TOTAL_COLUMN; column++) sheet.getColumn(column).width = 5;
    sheet.getColumn(TOTAL_COLUMN).width = 9;
    sheet.views = [{ state: "frozen", xSplit: 1, ySplit: TABLE_HEADER_ROW }];
}

function buildExceptionsSheet(workbook: ExcelJS.Workbook, data: ProjectCalendarYear): void {
    const sheet = workbook.addWorksheet("Exceptions");
    sheet.columns = [
        { header: "From", key: "from", width: 13, style: { numFmt: DATE_FORMAT } },
        { header: "To", key: "to", width: 13, style: { numFmt: DATE_FORMAT } },
        { header: "Label", key: "label", width: 40 },
        { header: "Working days affected", key: "days", width: 22 },
    ];
    for (const exception of data.exceptions) {
        sheet.addRow({ from: toExcelDate(exception.start), to: toExcelDate(exception.end), label: exception.label, days: exception.workingDays });
    }
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 4 } };
}

function buildDailySheet(workbook: ExcelJS.Workbook, data: ProjectCalendarYear): void {
    const sheet = workbook.addWorksheet("Daily detail");
    sheet.columns = [
        { header: "Date", key: "date", width: 13, style: { numFmt: DATE_FORMAT } },
        { header: "Weekday", key: "weekday", width: 13 },
        { header: "Type", key: "type", width: 13 },
        { header: "Hours", key: "hours", width: 9, style: { numFmt: HOURS_FORMAT } },
    ];
    for (const day of data.days) {
        sheet.addRow({
            date: toExcelDate(day.date),
            weekday: day.date.toLocaleDateString("en-US", { weekday: "long" }),
            type: day.type,
            hours: day.hours,
        });
    }
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 4 } };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
}

const TEAM_TYPE_LABELS: Record<TeamDifferenceType, string> = {
    notWorking: "Not working", fewerHours: "Fewer hours", moreHours: "More hours", workingOnProjectNonWorkingDay: "Works on a project non-working day",
};

function buildTeamSheet(workbook: ExcelJS.Workbook, comparison: TeamComparison): void {
    const sheet = workbook.addWorksheet("Team");
    sheet.columns = [
        { header: "Resource", key: "resource", width: 32 },
        { header: "Date", key: "date", width: 13, style: { numFmt: DATE_FORMAT } },
        { header: "Type", key: "type", width: 34 },
        { header: "Project hours", key: "project", width: 14, style: { numFmt: HOURS_FORMAT } },
        { header: "Resource hours", key: "resourceHours", width: 15, style: { numFmt: HOURS_FORMAT } },
        { header: "Difference", key: "difference", width: 12, style: { numFmt: HOURS_FORMAT } },
    ];
    for (const member of comparison.members) {
        for (const item of member.differences) {
            sheet.addRow({
                resource: member.name, date: toExcelDate(item.date), type: TEAM_TYPE_LABELS[item.type], project: item.projectHours,
                resourceHours: item.resourceHours, difference: item.difference,
            });
        }
    }
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 6 } };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function download(buffer: ArrayBuffer, fileName: string): void {
    const url = URL.createObjectURL(new Blob([buffer], { type: XLSX_MIME }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

export async function exportCalendarYear(
    data: ProjectCalendarYear, projectName: string, templateName: string, comparison?: TeamComparison,
): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    buildCalendarSheet(workbook, data, projectName, templateName);
    buildExceptionsSheet(workbook, data);
    buildDailySheet(workbook, data);
    if (comparison && comparison.year === data.year) buildTeamSheet(workbook, comparison);
    const buffer = await workbook.xlsx.writeBuffer();
    download(buffer, `${sanitizeFileName(projectName) || "Project"} - Calendar ${data.year}.xlsx`);
}
