import * as ExcelJS from "exceljs";
import { MonthlyBaselineRow, loadMonthlyBaseline, loadSnapshotBaselineId } from "./api";
import { EvmHeader, EvmTask, compareWbs, taskCv, taskSv } from "./metrics";

export type CostExportFormat = "xlsx" | "csv-tasks" | "csv-monthly" | "json";

/** Cell value of the Excel export. Text is written as text, Date as an Excel date, null leaves the cell empty. */
export type ExcelCell = string | number | Date | null;

export interface SheetData {
    name: string;
    header: string[];
    rows: ExcelCell[][];
    boldLast: boolean;
}

export interface CostRow {
    wbs: string;
    name: string;
    bac: number | null;
    pv: number | null;
    ev: number | null;
    ac: number | null;
    pending: number | null;
    sv: number | null;
    cv: number | null;
    spi: number | null;
    cpi: number | null;
    percent: number | null;
}

export interface CostExportRequest {
    webAPI: ComponentFramework.WebApi;
    projectId: string;
    projectName: string;
    /** Header totals of the snapshot or calculation shown in the panel. */
    header: EvmHeader;
    /** Task rows the panel already holds (snapshot lines or ResultJson of Calculate). */
    tasks: EvmTask[];
    /** Snapshot shown, or null when the panel shows an unsaved calculation. */
    snapshotId: string | null;
    /** Current baseline of the project: the one the unsaved calculation uses. */
    currentBaselineId: string | null;
    format: CostExportFormat;
    getString: (key: string) => string;
}

export interface CostExportResult {
    /** Error of the monthly baseline query. The file is still downloaded, with that table empty. */
    monthlyError: string | null;
}

const MAX_NAME_CHARS = 120;
const MAX_SHEET_CHARS = 31;
const MIN_WIDTH = 8;
const MAX_WIDTH = 60;
const DATE_FORMAT = "dd/mm/yyyy";
const NUMBER_FORMAT = "#,##0.00";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CSV_MIME = "text/csv;charset=utf-8";
const JSON_MIME = "application/json;charset=utf-8";
const CSV_BOM = "﻿";
const CSV_SEPARATOR = ";";
const FILE_KIND = "Costs";

export function csvField(value: string): string {
    return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, "\"\"")}"` : value;
}

/** Free text for a CSV cell: a leading = + - @ or tab is prefixed with an apostrophe so Excel never reads it as a formula. */
export function csvText(value: string): string {
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** Number with at most 2 decimals and decimal comma. Empty for null. */
export function csvNumber(value: number | null): string {
    if (value === null || !Number.isFinite(value)) return "";
    return String(Math.round(value * 100) / 100).replace(".", ",");
}

export function csvLine(fields: string[]): string {
    return fields.map(csvField).join(CSV_SEPARATOR);
}

export function rounded(value: number | null): number | null {
    return value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100;
}

export function dayDate(value: string | null): Date | null {
    const match = value === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
}

function safeFileName(value: string): string {
    let clean = "";
    for (let index = 0; index < value.length; index++) {
        const char = value.charAt(index);
        if (char.charCodeAt(0) >= 32 && !"\\/:*?\"<>|".includes(char)) clean += char;
    }
    return clean.trim().slice(0, MAX_NAME_CHARS).replace(/[. ]+$/, "");
}

/** "<Project> - Costs - ddMMyyyyHHmm[ - suffix].<ext>" */
export function costFileName(project: string, suffix: string, extension: string, now: Date): string {
    const part = (value: number): string => String(value).padStart(2, "0");
    const stamp = `${part(now.getDate())}${part(now.getMonth() + 1)}${now.getFullYear()}${part(now.getHours())}${part(now.getMinutes())}`;
    const name = [safeFileName(project), FILE_KIND, stamp, suffix].filter((item) => item !== "").join(" - ");
    return `${name}.${extension}`;
}

/** Natural WBS order (1.2 before 1.10), then month. */
export function sortMonthly(rows: MonthlyBaselineRow[]): MonthlyBaselineRow[] {
    return [...rows].sort((a, b) => compareWbs(a.wbs, b.wbs) || (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
}

function ratio(numerator: number | null, denominator: number | null): number | null {
    return numerator === null || denominator === null || denominator === 0 ? null : numerator / denominator;
}

function difference(left: number | null, right: number | null): number | null {
    return left === null || right === null ? null : left - right;
}

/** One row per task (tasks outside the baseline last). */
export function costRows(tasks: EvmTask[]): CostRow[] {
    const ordered = [...tasks].sort((a, b) => Number(a.outsideBaseline) - Number(b.outsideBaseline) || compareWbs(a.wbs, b.wbs));
    return ordered.map((task) => ({
        wbs: task.wbs,
        name: task.name,
        bac: task.bac,
        pv: task.pv,
        ev: task.ev,
        ac: task.ac,
        pending: difference(task.bac, task.ev),
        sv: taskSv(task),
        cv: taskCv(task),
        spi: ratio(task.ev, task.pv),
        cpi: ratio(task.ev, task.ac),
        percent: task.percent,
    }));
}

/** Total row from the header totals, not from summing the rows: the AC outside the baseline is only in the total. */
export function totalRow(header: EvmHeader, label: string): CostRow {
    return {
        wbs: "",
        name: label,
        bac: header.bac,
        pv: header.pv,
        ev: header.ev,
        ac: header.ac,
        pending: difference(header.bac, header.ev),
        sv: difference(header.ev, header.pv),
        cv: difference(header.ev, header.ac),
        spi: header.spi,
        cpi: header.cpi,
        percent: header.percentComplete,
    };
}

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

export async function buildAndDownload(fileName: string, sheets: SheetData[]): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    for (const data of sheets) {
        const sheet = workbook.addWorksheet(sheetName(data.name));
        sheet.columns = data.header.map((label, index) => ({ header: label, key: `c${index}`, width: columnWidth(label, data.rows, index) }));
        for (const row of data.rows) {
            const added = sheet.addRow(row);
            row.forEach((cell, index) => {
                if (cell instanceof Date) added.getCell(index + 1).numFmt = DATE_FORMAT;
                else if (typeof cell === "number") added.getCell(index + 1).numFmt = NUMBER_FORMAT;
            });
        }
        sheet.getRow(1).font = { bold: true };
        if (data.boldLast && data.rows.length > 0) sheet.getRow(data.rows.length + 1).font = { bold: true };
        sheet.views = [{ state: "frozen", ySplit: 1 }];
    }
    downloadBlob(await workbook.xlsx.writeBuffer() as ArrayBuffer, fileName, XLSX_MIME);
}

const TASK_COLUMNS = [
    "ExpColWbs", "ColTask", "KpiBac", "KpiPv", "KpiEvAmount", "KpiAc", "ExpColPending", "ColSv", "ColCv", "KpiSpi", "KpiCpi", "ExpColPercent",
];

const MONTHLY_COLUMNS = ["ExpColWbs", "ColTask", "ExpColMonth", "CostLabor", "CostMaterial", "ExpColExpense", "ExpColFixed", "ExpColResidual", "CostTotal", "Hours"];

function taskExcelRow(row: CostRow): ExcelCell[] {
    return [
        row.wbs, row.name, rounded(row.bac), rounded(row.pv), rounded(row.ev), rounded(row.ac), rounded(row.pending), rounded(row.sv),
        rounded(row.cv), rounded(row.spi), rounded(row.cpi), rounded(row.percent),
    ];
}

function taskCsvRow(row: CostRow): string {
    return csvLine([
        csvText(row.wbs), csvText(row.name), csvNumber(row.bac), csvNumber(row.pv), csvNumber(row.ev), csvNumber(row.ac),
        csvNumber(row.pending), csvNumber(row.sv), csvNumber(row.cv), csvNumber(row.spi), csvNumber(row.cpi), csvNumber(row.percent),
    ]);
}

function monthlyExcelRow(row: MonthlyBaselineRow): ExcelCell[] {
    return [
        row.wbs, row.task, row.month, rounded(row.labor), rounded(row.material), rounded(row.expense), rounded(row.fixedCost),
        rounded(row.residualCost), rounded(row.total), rounded(row.hours),
    ];
}

function monthlyCsvRow(row: MonthlyBaselineRow): string {
    return csvLine([
        csvText(row.wbs), csvText(row.task), row.month, csvNumber(row.labor), csvNumber(row.material), csvNumber(row.expense),
        csvNumber(row.fixedCost), csvNumber(row.residualCost), csvNumber(row.total), csvNumber(row.hours),
    ]);
}

interface SummaryItem {
    key: string;
    label: string;
    value: string | number | null;
    date?: boolean;
}

function summaryItems(request: CostExportRequest): SummaryItem[] {
    const text = request.getString;
    const header = request.header;
    return [
        { key: "project", label: text("Project"), value: request.projectName },
        { key: "cutoffDate", label: text("ColCutoff"), value: header.cutoffDate, date: true },
        { key: "baseline", label: text("ColBaseline"), value: header.baselineName },
        { key: "bac", label: text("KpiBac"), value: rounded(header.bac) },
        { key: "pv", label: text("KpiPv"), value: rounded(header.pv) },
        { key: "ev", label: text("KpiEvAmount"), value: rounded(header.ev) },
        { key: "ac", label: text("KpiAc"), value: rounded(header.ac) },
        { key: "acLabor", label: `${text("KpiAc")} - ${text("CostLabor")}`, value: rounded(header.acLabor) },
        { key: "acMaterial", label: `${text("KpiAc")} - ${text("CostMaterial")}`, value: rounded(header.acMaterial) },
        { key: "acExpense", label: `${text("KpiAc")} - ${text("ExpColExpense")}`, value: rounded(header.acExpense) },
        { key: "acOutsideBaseline", label: `${text("KpiAc")} - ${text("OutsideBaseline")}`, value: rounded(header.acOutsideBaseline) },
        { key: "eac", label: text("ExpEac"), value: rounded(header.eac) },
        { key: "etc", label: text("KpiEtc"), value: rounded(header.etc) },
        { key: "vac", label: text("KpiVac"), value: rounded(header.vac) },
        { key: "spi", label: text("KpiSpi"), value: rounded(header.spi) },
        { key: "cpi", label: text("KpiCpi"), value: rounded(header.cpi) },
    ];
}

function jsonText(request: CostExportRequest, rows: CostRow[], total: CostRow, monthly: MonthlyBaselineRow[]): string {
    const summary: Record<string, string | number | null> = {};
    for (const item of summaryItems(request)) summary[item.key] = item.value;
    const task = (row: CostRow, isTotal: boolean): Record<string, unknown> => ({
        wbs: row.wbs,
        name: row.name,
        total: isTotal,
        bac: rounded(row.bac),
        pv: rounded(row.pv),
        ev: rounded(row.ev),
        ac: rounded(row.ac),
        pending: rounded(row.pending),
        sv: rounded(row.sv),
        cv: rounded(row.cv),
        spi: rounded(row.spi),
        cpi: rounded(row.cpi),
        percent: rounded(row.percent),
    });
    const tasks = [...rows.map((row) => task(row, false)), task(total, true)];
    const monthlyBaseline = monthly.map((row) => ({
        wbs: row.wbs,
        task: row.task,
        month: row.month,
        laborCost: rounded(row.labor),
        materialCost: rounded(row.material),
        expenseCost: rounded(row.expense),
        fixedCost: rounded(row.fixedCost),
        residualCost: rounded(row.residualCost),
        totalCost: rounded(row.total),
        hours: rounded(row.hours),
    }));
    return JSON.stringify({ summary, tasks, monthlyBaseline }, null, 2);
}

/** Baseline of the snapshot shown (read from the snapshot), or the current baseline for an unsaved calculation. */
async function baselineOf(request: CostExportRequest): Promise<string | null> {
    if (request.snapshotId === null) return request.currentBaselineId;
    return await loadSnapshotBaselineId(request.webAPI, request.snapshotId) ?? request.currentBaselineId;
}

async function monthlyOf(request: CostExportRequest): Promise<{ rows: MonthlyBaselineRow[]; error: string | null }> {
    try {
        const baselineId = await baselineOf(request);
        if (baselineId === null) return { rows: [], error: null };
        return { rows: sortMonthly(await loadMonthlyBaseline(request.webAPI, request.projectId, baselineId)), error: null };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`EvmDashboard: monthly baseline query failed: ${message}`);
        return { rows: [], error: message };
    }
}

/**
 * Downloads the costs of the snapshot or calculation shown. Task rows and totals are the ones the panel already holds; only the
 * monthly baseline is loaded here. A failed monthly query leaves that table empty and is reported in the result.
 */
export async function exportCosts(request: CostExportRequest): Promise<CostExportResult> {
    const text = request.getString;
    const now = new Date();
    const rows = costRows(request.tasks);
    const total = totalRow(request.header, text("CostTotal"));
    const needsMonthly = request.format !== "csv-tasks";
    const monthly = needsMonthly ? await monthlyOf(request) : { rows: [], error: null };
    if (request.format === "xlsx") {
        const summary: SheetData = {
            name: text("ExpSheetSummary"),
            header: [text("ColIndicator"), text("ExpValue")],
            rows: summaryItems(request).map((item) => [item.label, item.date ? dayDate(item.value as string | null) : item.value]),
            boldLast: false,
        };
        const tasks: SheetData = {
            name: text("ExpSheetTasks"),
            header: TASK_COLUMNS.map(text),
            rows: [...rows, total].map(taskExcelRow),
            boldLast: true,
        };
        const baseline: SheetData = {
            name: text("ExpSheetMonthly"),
            header: MONTHLY_COLUMNS.map(text),
            rows: monthly.rows.map(monthlyExcelRow),
            boldLast: false,
        };
        await buildAndDownload(costFileName(request.projectName, "", "xlsx", now), [summary, tasks, baseline]);
    } else if (request.format === "csv-tasks") {
        const lines = [csvLine(TASK_COLUMNS.map(text)), ...[...rows, total].map(taskCsvRow)];
        downloadBlob(`${CSV_BOM}${lines.join("\r\n")}\r\n`, costFileName(request.projectName, "Tasks", "csv", now), CSV_MIME);
    } else if (request.format === "csv-monthly") {
        const lines = [csvLine(MONTHLY_COLUMNS.map(text)), ...monthly.rows.map(monthlyCsvRow)];
        downloadBlob(`${CSV_BOM}${lines.join("\r\n")}\r\n`, costFileName(request.projectName, "Monthly", "csv", now), CSV_MIME);
    } else {
        downloadBlob(jsonText(request, rows, total, monthly.rows), costFileName(request.projectName, "", "json", now), JSON_MIME);
    }
    return { monthlyError: monthly.error };
}
