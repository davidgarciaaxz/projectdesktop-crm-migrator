import writeXlsxFile, { Cell, Row } from "write-excel-file";
import { EstimateRow, GroupField, Measure, PivotNode, ThenField, Translate, buildPivot, showsHours } from "./model";

export interface ExportLabels {
    title: string;
    measure: string;
    type: string;
    generated: string;
    sheetForecast: string;
    sheetDetail: string;
    colType: string;
    colProduct: string;
    colTask: string;
    colDate: string;
    colQuantity: string;
    colUnitPrice: string;
    colAmount: string;
    total: string;
    measureValue: string;
    typeValue: string;
    groupByLabel: string;
    thenByLabel: string;
    kindMaterial: string;
    kindExpense: string;
    kindLabour: string;
    categoryNone: string;
    colHours: string;
}

export interface ExportInput {
    rows: EstimateRow[]; // already filtered by measure and type
    groupBy: GroupField;
    thenBy: ThenField;
    measure: Measure;
    labels: ExportLabels;
    fileName: string;
}

const MONEY_FORMAT = "#,##0.00 €";
const PRICE_FORMAT = "#,##0.0000 €";
const NUMBER_FORMAT = "#,##0.00";
const MONTH_FORMAT = "mmm yyyy";
const DATE_FORMAT = "dd/mm/yyyy";

const HEADER_BACKGROUND = "#1F2A5C";
const HEADER_COLOR = "#FFFFFF";
const TOTAL_BACKGROUND = "#EEF1F8";
const ZERO_THRESHOLD = 0.005;

interface Style {
    fontWeight?: "bold";
    fontSize?: number;
    backgroundColor?: string;
    color?: string;
    align?: "left" | "center" | "right";
}

const HEADER_STYLE: Style = { fontWeight: "bold", backgroundColor: HEADER_BACKGROUND, color: HEADER_COLOR };
const HEADER_RIGHT_STYLE: Style = { ...HEADER_STYLE, align: "right" };
const BOLD_STYLE: Style = { fontWeight: "bold" };
const TOTAL_STYLE: Style = { fontWeight: "bold", backgroundColor: TOTAL_BACKGROUND };

const pad = (value: number): string => String(value).padStart(2, "0");
const round2 = (value: number): number => Math.round(value * 100) / 100;
const round4 = (value: number): number => Math.round(value * 10000) / 10000;
const isZero = (value: number): boolean => Math.abs(value) < ZERO_THRESHOLD;
const sum2 = (values: number[]): number => round2(values.reduce((acc, value) => acc + value, 0));

// The library converts dates with getTime(), i.e. as UTC: a local midnight would show as the previous day in Excel.
const utcDate = (year: number, month: number, day: number): Date => new Date(Date.UTC(year, month, day));

const blank = (style: Style = {}): Cell => (Object.keys(style).length === 0 ? null : { ...style });
const text = (value: string, style: Style = {}): Cell => ({ value, type: String, ...style });
// Cells without an amount stay empty: never write a 0.
const num = (value: number, format: string, style: Style = {}): Cell => (value === 0 ? blank(style) : { value, type: Number, format, ...style });

function kindLabel(kind: EstimateRow["kind"], labels: ExportLabels): string {
    if (kind === "Material") return labels.kindMaterial;
    return kind === "Labour" ? labels.kindLabour : labels.kindExpense;
}

function formatGenerated(now: Date): string {
    const date = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
    return `${date} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function buildForecastSheet(input: ExportInput): { data: Row[]; widths: { width: number }[] } {
    const { labels, thenBy } = input;
    const translations: Record<string, string> = {
        kindMaterial: labels.kindMaterial,
        kindExpense: labels.kindExpense,
        kindLabour: labels.kindLabour,
        categoryNone: labels.categoryNone,
    };
    const translate: Translate = (key) => translations[key] ?? key;
    const pivot = buildPivot(input.rows, input.groupBy, thenBy, translate);
    const withSecondLevel = thenBy !== "none";
    const withHours = showsHours(input.groupBy, thenBy);

    // Candidate range: every month present in the visible groups (trimmed below using the rounded cell values).
    const candidateKeys: number[] = [];
    pivot.roots.forEach((root) => {
        [root, ...root.children].forEach((node) => {
            Object.keys(node.months).forEach((key) => candidateKeys.push(Number(key)));
        });
    });
    let months: number[] = [];
    if (candidateKeys.length > 0) {
        const low = candidateKeys.reduce((acc, index) => Math.min(acc, index), candidateKeys[0]);
        const high = candidateKeys.reduce((acc, index) => Math.max(acc, index), candidateKeys[0]);
        for (let index = low; index <= high; index++) months.push(index);
    }

    // Rounded values per cell; every total is the sum of the rounded cells it covers, so Excel adds up exactly.
    const ownValues = (node: PivotNode): number[] => months.map((index) => round2(node.months[index] ?? 0));
    const childValues = new Map<PivotNode, number[]>();
    const rootValues = new Map<PivotNode, number[]>();
    pivot.roots.forEach((root) => {
        const children = root.children.map((child) => ownValues(child));
        root.children.forEach((child, position) => childValues.set(child, children[position]));
        const own = children.length > 0 ? months.map((_, column) => sum2(children.map((values) => values[column]))) : ownValues(root);
        rootValues.set(root, own);
    });

    // Month range: first to last month where any written cell (level 1 or level 2) has |value| >= threshold.
    const written = [...rootValues.values(), ...childValues.values()];
    const activeColumns = months.map((_, column) => column).filter((column) => written.some((values) => !isZero(values[column])));
    if (activeColumns.length === 0) {
        months = [];
    } else {
        const firstColumn = activeColumns[0];
        const lastColumn = activeColumns[activeColumns.length - 1];
        months = months.slice(firstColumn, lastColumn + 1);
        rootValues.forEach((values, node) => rootValues.set(node, values.slice(firstColumn, lastColumn + 1)));
        childValues.forEach((values, node) => childValues.set(node, values.slice(firstColumn, lastColumn + 1)));
    }
    const columnTotals = months.map((_, column) => sum2(pivot.roots.map((root) => (rootValues.get(root) ?? [])[column] ?? 0)));
    const grandTotal = sum2(columnTotals);

    // Total hours (category grouping): same rule, each total is the sum of the rounded values it covers.
    const hoursOf = new Map<PivotNode, number>();
    pivot.roots.forEach((root) => {
        root.children.forEach((child) => hoursOf.set(child, round2(child.hours)));
        hoursOf.set(root, root.children.length > 0 ? sum2(root.children.map((child) => hoursOf.get(child) ?? 0)) : round2(root.hours));
    });
    const grandHours = sum2(pivot.roots.map((root) => hoursOf.get(root) ?? 0));

    const data: Row[] = [
        [text(labels.title, { fontWeight: "bold", fontSize: 14 })],
        [text(`${labels.measure}: ${labels.measureValue}`)],
        [text(`${labels.type}: ${labels.typeValue}`)],
        [text(`${labels.generated}: ${formatGenerated(new Date())}`)],
        [],
    ];

    const header: Row = [text(labels.groupByLabel, HEADER_STYLE)];
    if (withSecondLevel) header.push(text(labels.thenByLabel, HEADER_STYLE));
    months.forEach((index) => {
        header.push({ value: utcDate(Math.floor(index / 12), index % 12, 1), type: Date, format: MONTH_FORMAT, ...HEADER_RIGHT_STYLE });
    });
    header.push(text(labels.total, HEADER_RIGHT_STYLE));
    if (withHours) header.push(text(labels.colHours, HEADER_RIGHT_STYLE));
    data.push(header);

    const valuesRow = (node: PivotNode, values: number[], style: Style): Cell[] => {
        const cells: Cell[] = values.map((value) => num(value, MONEY_FORMAT, style));
        cells.push(num(sum2(values), MONEY_FORMAT, TOTAL_STYLE));
        if (withHours) cells.push(num(hoursOf.get(node) ?? 0, NUMBER_FORMAT, TOTAL_STYLE));
        return cells;
    };

    pivot.roots.forEach((root) => {
        const lead: Cell[] = [text(root.label, BOLD_STYLE)];
        if (withSecondLevel) lead.push(null);
        data.push([...lead, ...valuesRow(root, rootValues.get(root) ?? [], BOLD_STYLE)]);
        root.children.forEach((child) => {
            data.push([text(root.label), text(child.label), ...valuesRow(child, childValues.get(child) ?? [], {})]);
        });
    });

    const totalLead: Cell[] = [text(labels.total, TOTAL_STYLE)];
    if (withSecondLevel) totalLead.push(blank(TOTAL_STYLE));
    const totalCells: Cell[] = columnTotals.map((value) => num(value, MONEY_FORMAT, TOTAL_STYLE));
    totalCells.push(num(grandTotal, MONEY_FORMAT, TOTAL_STYLE));
    if (withHours) totalCells.push(num(grandHours, NUMBER_FORMAT, TOTAL_STYLE));
    data.push([...totalLead, ...totalCells]);

    const widths = [{ width: 34 }];
    if (withSecondLevel) widths.push({ width: 30 });
    months.forEach(() => widths.push({ width: 13 }));
    widths.push({ width: 15 });
    if (withHours) widths.push({ width: 13 });
    return { data, widths };
}

function buildDetailSheet(input: ExportInput): { data: Row[]; widths: { width: number }[] } {
    const { labels } = input;
    const head = (value: string): Cell => text(value, HEADER_STYLE);
    const data: Row[] = [[
        head(labels.colType), head(labels.colProduct), head(labels.colTask), head(labels.colDate),
        head(labels.colQuantity), head(labels.colUnitPrice), head(labels.colAmount),
    ]];
    const sorted = input.rows.filter((row) => !isZero(row.amount)).sort((a, b) => a.date.getTime() - b.date.getTime());
    sorted.forEach((row) => {
        const quantity = row.kind === "Labour" ? row.hours ?? row.quantity : row.quantity;
        data.push([
            text(kindLabel(row.kind, labels)),
            text(row.product),
            text(row.task),
            { value: utcDate(row.date.getFullYear(), row.date.getMonth(), row.date.getDate()), type: Date, format: DATE_FORMAT },
            num(round2(quantity), NUMBER_FORMAT),
            num(round4(row.price), PRICE_FORMAT),
            num(round2(row.amount), MONEY_FORMAT),
        ]);
    });
    return { data, widths: [{ width: 16 }, { width: 34 }, { width: 34 }, { width: 12 }, { width: 16 }, { width: 16 }, { width: 16 }] };
}

export async function exportForecastToExcel(input: ExportInput): Promise<void> {
    const forecast = buildForecastSheet(input);
    const detail = buildDetailSheet(input);
    await writeXlsxFile([forecast.data, detail.data], {
        sheets: [input.labels.sheetForecast, input.labels.sheetDetail],
        columns: [forecast.widths, detail.widths],
        fileName: input.fileName,
    });
}
