import * as ExcelJS from "exceljs";

const MAX_NAME_CHARS = 120;
const MAX_SHEET_CHARS = 31;
const MIN_WIDTH = 8;
const MAX_WIDTH = 60;
const DATE_FORMAT = "dd/mm/yyyy";
const NUMBER_FORMAT = "0.##";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Text is written as text (never as a formula), Date as an Excel date, number as a number. Null leaves the cell empty. */
export type ExcelCell = string | number | Date | null;

/** Date at 00:00 UTC from a YYYY-MM-DD day key, so Excel shows the same day in any time zone. Null when empty or invalid. */
export function dayDate(value: string | null): Date | null {
    if (value === null) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) return null;
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/** Number rounded to 2 decimals, or null. */
export function roundedNumber(value: number | null): number | null {
    return value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100;
}

/** ddMMyyyy of the given date in the local calendar. */
export function fileDate(now = new Date()): string {
    const part = (value: number): string => String(value).padStart(2, "0");
    return `${part(now.getDate())}${part(now.getMonth() + 1)}${now.getFullYear()}`;
}

/** Removes the characters that are not valid in file names (and control characters). */
export function safeFileName(value: string): string {
    let clean = "";
    for (let index = 0; index < value.length; index++) {
        const char = value.charAt(index);
        if (char.charCodeAt(0) >= 32 && !"\\/:*?\"<>|".includes(char)) clean += char;
    }
    return clean.trim().slice(0, MAX_NAME_CHARS).replace(/[. ]+$/, "");
}

export function exportFileName(project: string, kind: string, now = new Date()): string {
    const name = [safeFileName(project), safeFileName(kind), fileDate(now)].filter((part) => part !== "").join(" - ");
    return `${name}.xlsx`;
}

/** Excel sheet names: max 31 characters, none of []:*?/\ and not empty. */
function sheetName(value: string): string {
    const clean = value.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, MAX_SHEET_CHARS).trim();
    return clean === "" ? "Sheet1" : clean;
}

function textLength(cell: ExcelCell): number {
    if (cell === null) return 0;
    if (cell instanceof Date) return DATE_FORMAT.length;
    return String(cell).length;
}

function columnWidth(header: string, rows: ExcelCell[][], index: number): number {
    let longest = header.length + 2;
    for (const row of rows) longest = Math.max(longest, textLength(row[index] ?? null));
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2));
}

/** Downloads the content as a file through a temporary link. */
export function downloadBlob(content: BlobPart, fileName: string, mime: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Optional column placed before the others: one value per row. The number formats keep the indexes of the original columns. */
export interface LeadColumn {
    header: string;
    values: ExcelCell[];
}

/** Same as downloadXlsx, but the promise rejects when the file cannot be built so the caller can report it. */
export async function buildAndDownload(
    fileName: string, name: string, sourceHeader: string[], sourceRows: ExcelCell[][], sourceFormats: Record<number, string>,
    lead?: LeadColumn, sourceDateFormats: Record<number, string> = {},
): Promise<void> {
    const header = lead ? [lead.header, ...sourceHeader] : sourceHeader;
    const rows = lead ? sourceRows.map((row, index) => [lead.values[index] ?? null, ...row]) : sourceRows;
    const formats: Record<number, string> = {};
    for (const key of Object.keys(sourceFormats)) formats[Number(key) + (lead ? 1 : 0)] = sourceFormats[Number(key)];
    const dateFormats: Record<number, string> = {};
    for (const key of Object.keys(sourceDateFormats)) dateFormats[Number(key) + (lead ? 1 : 0)] = sourceDateFormats[Number(key)];
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(sheetName(name));
    sheet.columns = header.map((label, index) => ({ header: label, key: `c${index}`, width: columnWidth(label, rows, index) }));
    for (const row of rows) {
        const added = sheet.addRow(row);
        row.forEach((cell, index) => {
            if (cell instanceof Date) added.getCell(index + 1).numFmt = dateFormats[index] ?? DATE_FORMAT;
            else if (typeof cell === "number") added.getCell(index + 1).numFmt = formats[index] ?? NUMBER_FORMAT;
        });
    }
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    downloadBlob(await workbook.xlsx.writeBuffer() as ArrayBuffer, fileName, XLSX_MIME);
}

/**
 * Builds and downloads a one-sheet .xlsx: bold header, real dates (dd/mm/yyyy unless the column has a date format), real numbers and
 * approximate column widths.
 */
export function downloadXlsx(
    fileName: string, name: string, header: string[], rows: ExcelCell[][], numberFormats: Record<number, string> = {}, lead?: LeadColumn,
    dateFormats: Record<number, string> = {},
): void {
    buildAndDownload(fileName, name, header, rows, numberFormats, lead, dateFormats).catch((error: unknown) => {
        console.warn(`ScheduleDashboard: Excel export failed: ${error instanceof Error ? error.message : String(error)}`);
    });
}
