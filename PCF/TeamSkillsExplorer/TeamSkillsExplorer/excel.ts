import * as ExcelJS from "exceljs";

const MAX_NAME_CHARS = 120;
const MAX_SHEET_CHARS = 31;
const MIN_WIDTH = 8;
const MAX_WIDTH = 60;
const NUMBER_FORMAT = "0.##";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Text is written as text (never as a formula) and number as a number. Null leaves the cell empty. */
export type ExcelCell = string | number | null;

export interface ExcelSheet {
    name: string;
    header: string[];
    rows: ExcelCell[][];
    /** Shows the last row in bold (summary row). */
    boldLastRow?: boolean;
}

/** yyyy-mm-dd of the given date in the local calendar. */
export function dayStamp(now = new Date()): string {
    const part = (value: number): string => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}`;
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

/** "<name> - yyyy-mm-dd.xlsx" */
export function exportFileName(name: string, now = new Date()): string {
    return `${[safeFileName(name), dayStamp(now)].filter((part) => part !== "").join(" - ")}.xlsx`;
}

/** Excel sheet names: max 31 characters, none of []:*?/\ and not empty. */
function sheetName(value: string): string {
    const clean = value.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, MAX_SHEET_CHARS).trim();
    return clean === "" ? "Sheet1" : clean;
}

function columnWidth(header: string, rows: ExcelCell[][], index: number): number {
    let longest = header.length + 2;
    for (const row of rows) longest = Math.max(longest, String(row[index] ?? "").length);
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2));
}

/** Downloads the content as a file through a temporary link. */
function downloadBlob(content: BlobPart, fileName: string, mime: string): void {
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

/** Builds and downloads a .xlsx with one sheet per item: bold frozen header and real numbers. Rejects when the file cannot be built. */
export async function downloadWorkbook(fileName: string, sheets: ExcelSheet[]): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    for (const item of sheets) {
        const sheet = workbook.addWorksheet(sheetName(item.name));
        sheet.columns = item.header.map((label, index) => ({ header: label, key: `c${index}`, width: columnWidth(label, item.rows, index) }));
        for (const row of item.rows) {
            const added = sheet.addRow(row);
            row.forEach((cell, index) => {
                if (typeof cell === "number") added.getCell(index + 1).numFmt = NUMBER_FORMAT;
            });
        }
        sheet.getRow(1).font = { bold: true };
        if (item.boldLastRow && item.rows.length > 0) sheet.getRow(item.rows.length + 1).font = { bold: true };
        sheet.views = [{ state: "frozen", ySplit: 1 }];
    }
    downloadBlob(await workbook.xlsx.writeBuffer() as ArrayBuffer, fileName, XLSX_MIME);
}
