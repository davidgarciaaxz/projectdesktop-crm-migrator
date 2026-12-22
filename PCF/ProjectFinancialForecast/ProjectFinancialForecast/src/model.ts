export const CLASS_MATERIAL = 192350002;
export const CLASS_EXPENSE = 192350001;export const TYPE_COST = 192350000;

export type RowKind = "Material" | "Expense" | "Labour";
export type ProfessionalCategory = "IS" | "IJ" | "OP";
export type GroupField = "product" | "task" | "kind" | "category";
export type ThenField = GroupField | "none";
export type Measure = "cost" | "sales";
export type KindFilter = "all" | RowKind;
export type Translate = (key: string) => string;

export interface EstimateRow {
    id: string;
    amount: number;
    date: Date;
    endDate: Date | null;
    kind: RowKind;
    isCost: boolean;
    product: string;
    task: string;
    taskId: string | null;
    estimateId: string | null;
    quantity: number;
    price: number;
    hours?: number;
    /** Labour only: category taken from the team member name suffix; null = no category. */
    category?: ProfessionalCategory | null;
}

// ---------- Professional category (labour) ----------

// Last element of the name: IS, IJ or OP after a space, hyphen, underscore or dot (or alone), or inside () or []. Case-insensitive.
const CATEGORY_SUFFIX = /(?:(?:^|[\s\-_.])(IS|IJ|OP)|\(\s*(IS|IJ|OP)\s*\)|\[\s*(IS|IJ|OP)\s*\])\s*$/i;

export const CATEGORY_ORDER: readonly ProfessionalCategory[] = ["IS", "IJ", "OP"];

export function professionalCategory(name: string | null | undefined): ProfessionalCategory | null {
    const match = CATEGORY_SUFFIX.exec(name ?? "");
    if (match === null) return null;
    return (match[1] ?? match[2] ?? match[3]).toUpperCase() as ProfessionalCategory;
}

// ---------- axz_GetFinancialForecast response ----------

export interface LabourApiRow {
    period: string;
    taskId: string | null;
    taskName: string | null;
    projectTeamId: string | null;
    member: string | null;
    roleId: string | null;
    role: string | null;
    hours: number;
    amount: number;
}

export interface LabourApiResult {
    projectId: string;
    measure: number;
    granularity: number;
    timeZone: string;
    rows: LabourApiRow[];
    totals: { hours: number; amount: number };
    assignments: number;
    warnings: string[];
}

export interface ForecastSettings {
    groupBy: GroupField;
    thenBy: ThenField;
    measure: Measure;
    kind: KindFilter;
}

export const DEFAULT_SETTINGS: ForecastSettings = { groupBy: "product", thenBy: "task", measure: "cost", kind: "all" };

export const GROUP_COLORS = [
    "#1F77B4", "#FF7F0E", "#2CA02C", "#D62728", "#9467BD", "#8C564B", "#E377C2", "#17BECF",
    "#BCBD22", "#393B79", "#AD494A", "#637939", "#CE6DBD", "#E7BA52", "#6B6ECF", "#7F7F7F"
];

export const groupColor = (index: number): string => GROUP_COLORS[index % GROUP_COLORS.length];

export const format = (template: string, ...args: (string | number)[]): string =>
    template.replace(/\{(\d+)\}/g, (_m, i: string) => String(args[Number(i)] ?? ""));

// ---------- Persistence (localStorage, key axz_pff_<field>) ----------

const GROUP_VALUES: readonly GroupField[] = ["product", "task", "kind", "category"];
const THEN_VALUES: readonly ThenField[] = ["none", "product", "task", "kind", "category"];
const MEASURE_VALUES: readonly Measure[] = ["cost", "sales"];
const KIND_VALUES: readonly KindFilter[] = ["all", "Material", "Expense", "Labour"];

const storageKey = (field: string): string => `axz_pff_${field}`;

function readStored<T extends string>(field: string, allowed: readonly T[], fallback: T): T {
    try {
        const value = window.localStorage.getItem(storageKey(field));
        return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
    } catch {
        return fallback;
    }
}

export function normalizeSettings(settings: ForecastSettings): ForecastSettings {
    return settings.thenBy === settings.groupBy ? { ...settings, thenBy: "none" } : settings;
}

export function loadSettings(): ForecastSettings {
    return normalizeSettings({
        groupBy: readStored("groupBy", GROUP_VALUES, DEFAULT_SETTINGS.groupBy),
        thenBy: readStored("thenBy", THEN_VALUES, DEFAULT_SETTINGS.thenBy),
        measure: readStored("measure", MEASURE_VALUES, DEFAULT_SETTINGS.measure),
        kind: readStored("kind", KIND_VALUES, DEFAULT_SETTINGS.kind),
    });
}

export function saveSettings(settings: ForecastSettings): void {
    try {
        (Object.keys(settings) as (keyof ForecastSettings)[]).forEach((field) => {
            window.localStorage.setItem(storageKey(field), settings[field]);
        });
    } catch {
        // Storage can be blocked by the browser; the choices simply are not remembered.
    }
}

// ---------- Formatting ----------

export interface Formatters {
    money0: (value: number) => string;
    money2: (value: number) => string;
    compact: (value: number) => string;
    date: (value: Date) => string;
    hours: (value: number) => string;
}

export function createFormatters(locale: string): Formatters {
    const m0 = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
    const m2 = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
    const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
    const hours = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    return {
        money0: (v) => m0.format(v),
        money2: (v) => m2.format(v),
        compact: (v) => compact.format(v),
        date: (d) => date.format(d),
        hours: (v) => hours.format(v),
    };
}

// ---------- Filtering and grouping ----------

export function filterRows(rows: EstimateRow[], settings: ForecastSettings): EstimateRow[] {
    const wantCost = settings.measure === "cost";
    return rows.filter((r) => r.isCost === wantCost && (settings.kind === "all" || r.kind === settings.kind));
}

function kindLabel(row: EstimateRow, t: Translate): string {
    if (row.kind === "Material") return t("kindMaterial");
    return row.kind === "Labour" ? t("kindLabour") : t("kindExpense");
}

interface GroupKey {
    label: string;
    rank: number; // sort order before the label: only the category grouping uses it
}

// Grouping by category only splits labour; materials and expenses keep their type label so the table still adds up to the total.
const CATEGORY_NONE_RANK = CATEGORY_ORDER.length;
const NON_LABOUR_RANK = CATEGORY_NONE_RANK + 1;

function groupKey(row: EstimateRow, field: GroupField, t: Translate): GroupKey {
    if (field === "product") return { label: row.product, rank: 0 };
    if (field === "task") return { label: row.task, rank: 0 };
    if (field === "kind" || row.kind !== "Labour") return { label: kindLabel(row, t), rank: field === "kind" ? 0 : NON_LABOUR_RANK };
    const category = row.category ?? null;
    return category === null ? { label: t("categoryNone"), rank: CATEGORY_NONE_RANK } : { label: category, rank: CATEGORY_ORDER.indexOf(category) };
}

export const showsHours = (groupBy: GroupField, thenBy: ThenField): boolean => groupBy === "category" || thenBy === "category";

export interface PivotNode {
    key: string;
    label: string;
    rank: number;
    months: Record<number, number>; // key = year * 12 + month (0-based)
    years: Record<number, number>;
    total: number;
    /** Planned labour hours (materials and expenses add nothing). */
    hoursMonths: Record<number, number>;
    hoursYears: Record<number, number>;
    hours: number;
    children: PivotNode[];
}

export interface PivotData {
    roots: PivotNode[];
    totalRow: PivotNode;
    years: number[];
}

const newNode = (label: string, rank = 0): PivotNode =>
    ({ key: label, label, rank, months: {}, years: {}, total: 0, hoursMonths: {}, hoursYears: {}, hours: 0, children: [] });

function accumulate(node: PivotNode, row: EstimateRow): void {
    const year = row.date.getFullYear();
    const monthIndex = year * 12 + row.date.getMonth();
    node.months[monthIndex] = (node.months[monthIndex] ?? 0) + row.amount;
    node.years[year] = (node.years[year] ?? 0) + row.amount;
    node.total += row.amount;
    const hours = row.kind === "Labour" ? row.hours ?? 0 : 0;
    if (hours === 0) return;
    node.hoursMonths[monthIndex] = (node.hoursMonths[monthIndex] ?? 0) + hours;
    node.hoursYears[year] = (node.hoursYears[year] ?? 0) + hours;
    node.hours += hours;
}

const byRankAndLabel = (a: PivotNode, b: PivotNode): number => a.rank - b.rank || a.label.localeCompare(b.label);

const ZERO_TOLERANCE = 0.005;
const isZero = (value: number): boolean => Math.abs(value) < ZERO_TOLERANCE;

export function buildPivot(rows: EstimateRow[], groupBy: GroupField, thenBy: ThenField, t: Translate): PivotData {
    const roots = Object.create(null) as Record<string, PivotNode>;
    const children = Object.create(null) as Record<string, PivotNode>;
    const totalRow = newNode("");
    rows.forEach((row) => {
        const key1 = groupKey(row, groupBy, t);
        let root = roots[key1.label];
        if (!root) {
            root = newNode(key1.label, key1.rank);
            roots[key1.label] = root;
        }
        accumulate(root, row);
        accumulate(totalRow, row);
        if (thenBy === "none") return;
        const key2 = groupKey(row, thenBy, t);
        const childId = `${key1.label}\u0001${key2.label}`;
        let child = children[childId];
        if (!child) {
            child = newNode(key2.label, key2.rank);
            child.key = childId;
            children[childId] = child;
            root.children.push(child);
        }
        accumulate(child, row);
    });
    // Groups whose total in the selected measure is zero are hidden at both levels (the totals row is unaffected).
    // When the hours are shown, a group with hours but no amount stays visible so the hours also add up to the total.
    // Colours are assigned by index afterwards, so removing them here leaves no gaps.
    const withHours = showsHours(groupBy, thenBy);
    const visible = (node: PivotNode): boolean => !isZero(node.total) || (withHours && !isZero(node.hours));
    const list = Object.keys(roots).map((k) => roots[k]).filter(visible).sort(byRankAndLabel);
    list.forEach((root) => {
        root.children = root.children.filter(visible).sort(byRankAndLabel);
    });
    const years = Object.keys(totalRow.years).map(Number).sort((a, b) => a - b);
    return { roots: list, totalRow, years };
}

// ---------- Chart data ----------

export interface ChartSegment {
    rootIndex: number;
    label: string;
    value: number;
}

export interface ChartMonth {
    index: number;
    year: number;
    month: number;
    total: number;
    cumulativePct: number;
    segments: ChartSegment[];
}

export function buildChartMonths(pivot: PivotData): ChartMonth[] {
    const indexes = Object.keys(pivot.totalRow.months).map(Number);
    if (indexes.length === 0) return [];
    const first = Math.min(...indexes);
    const last = Math.max(...indexes);
    const grand = pivot.totalRow.total;
    const result: ChartMonth[] = [];
    let running = 0;
    for (let index = first; index <= last; index++) {
        const total = pivot.totalRow.months[index] ?? 0;
        running += total;
        const segments: ChartSegment[] = [];
        pivot.roots.forEach((root, rootIndex) => {
            const value = root.months[index] ?? 0;
            if (value > 0) segments.push({ rootIndex, label: root.label, value });
        });
        result.push({
            index,
            year: Math.floor(index / 12),
            month: index % 12,
            total,
            cumulativePct: grand > 0 ? (running / grand) * 100 : 0,
            segments,
        });
    }
    return result;
}

export interface Kpis {
    total: number;
    lines: number;
    topMonthIndex: number | null;
    topMonthValue: number;
    from: Date | null;
    to: Date | null;
}

export function buildKpis(rows: EstimateRow[], pivot: PivotData): Kpis {
    let topMonthIndex: number | null = null;
    let topMonthValue = 0;
    Object.keys(pivot.totalRow.months).forEach((key) => {
        const value = pivot.totalRow.months[Number(key)];
        if (topMonthIndex === null || value > topMonthValue) {
            topMonthIndex = Number(key);
            topMonthValue = value;
        }
    });
    let from: Date | null = null;
    let to: Date | null = null;
    rows.forEach((r) => {
        if (from === null || r.date < from) from = r.date;
        if (to === null || r.date > to) to = r.date;
    });
    // Material/expense lines count one each; labour counts distinct members whose total amount is not zero.
    const labourTotals = Object.create(null) as Record<string, number>;
    let lines = 0;
    rows.forEach((r) => {
        if (r.kind === "Labour") labourTotals[r.product] = (labourTotals[r.product] ?? 0) + r.amount;
        else lines++;
    });
    lines += Object.keys(labourTotals).filter((member) => !isZero(labourTotals[member])).length;
    return { total: pivot.totalRow.total, lines, topMonthIndex, topMonthValue, from, to };
}

export function niceMax(value: number): number {
    if (value <= 0) return 1;
    const magnitude = Math.pow(10, Math.floor(Math.log(value) / Math.LN10));
    const fraction = value / magnitude;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
    return nice * magnitude;
}
