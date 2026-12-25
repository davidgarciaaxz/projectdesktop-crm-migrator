import { riskScore } from "./risk";

export type Rag ="green" | "amber" | "red" | "neutral";
export type MetricKey = "cpi" | "spi" | "ev" | "eac" | "hours" | "tcpi" | "cpiHours" | "spiHours" | "vac";
export type NoticeCode = "noBaseline" | "exists" | "noTasks" | "saved" | "calculated" | "raw";
export type UnitMode = "cost" | "hours";
export type RowKind = "deviation" | "risk" | "showstopper";

export interface ThresholdRule {
    amber: number;
    red: number;
    higherIsBetter: boolean;
}

export interface ThresholdInput {
    name: string;
    metricLabel: string;
    directionLabel: string;
    amber: number | null;
    red: number | null;
}

export interface EvmHeader {
    reportingMonth: string | null;
    cutoffDate: string | null;
    baselineName: string;
    bac: number | null;
    pv: number | null;
    ev: number | null;
    ac: number | null;
    acOpening: number | null;
    acProjectOps: number | null;
    acLabor: number | null;
    acMaterial: number | null;
    acExpense: number | null;
    acOutsideBaseline: number | null;
    /** A.19: EV split by cost type (null in snapshots saved before 24/12/2026). */
    evLabor: number | null;
    evMaterial: number | null;
    etc: number | null;
    eac: number | null;
    vac: number | null;
    tcpi: number | null;
    spi: number | null;
    cpi: number | null;
    percentComplete: number | null;
    bacHours: number | null;
    pvHours: number | null;
    evHours: number | null;
    acHours: number | null;
    spiHours: number | null;
    cpiHours: number | null;
    /** PMO OESIA 22/12/2026: EAC = AC + ETC of the current plan (main) and BAC/CPI (by performance). */
    etcPlan: number | null;
    eacPlan: number | null;
    vacPlan: number | null;
    vacCpi: number | null;
    /** Earned Schedule in months (ES fractional, AT from the first month with PV), SV_t = ES − AT. */
    esMonths: number | null;
    atMonths: number | null;
    svtMonths: number | null;
    /** PD = planned duration; EAC_t = expected duration (last month with planned cost); VAC_t = PD − EAC_t; "Es" = PD / SPI(t). */
    pdMonths: number | null;
    eactMonths: number | null;
    vactMonths: number | null;
    eactEsMonths: number | null;
    vactEsMonths: number | null;
    /** yyyy-MM: SCD = last month with PV; EAC_t = last month with planned cost. */
    scd: string | null;
    eact: string | null;
    /** Monthly forecast after the cutoff (cost = ETC of the month, ev = EV expected in the month). */
    forecast: ForecastMonth[];
    warnings: string[];
}

export interface ForecastMonth {
    month: string;
    cost: number;
    ev: number;
}

/** Accepts the forecast array of ResultJson or the JSON text stored in axz_forecastjson. */
export function parseForecast(value: unknown): ForecastMonth[] {
    let raw = value;
    if (typeof raw === "string") {
        try { raw = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const month = monthKey(row.month);
        const cost = num(row.cost);
        const ev = num(row.ev);
        return month && cost !== null ? [{ month, cost, ev: ev ?? 0 }] : [];
    }).sort((a, b) => a.month.localeCompare(b.month));
}

/** Schedule in months (SV_t, VAC_t): green ≥ 0, amber between −1 and 0, red below −1 month (PMO OESIA 22/12/2026). */
export const MONTHS_RULE: ThresholdRule = { amber: 0, red: -1, higherIsBetter: true };
/** VAC % default: green ≥ 0, amber between −5 % and 0, red below −5 %. */
export const VAC_PCT_RULE: ThresholdRule = { amber: 0, red: -5, higherIsBetter: true };

/** VAC % = VAC / BAC × 100. */
export function vacPct(vac: number | null, bac: number | null): number | null {
    if (vac === null || bac === null || bac === 0) return null;
    return (vac / bac) * 100;
}

/** VAC % rule from the threshold record; values stored as a fraction (|red| < 1, e.g. −0.05) are read as percentages. */
export function vacRule(rule: ThresholdRule | undefined): ThresholdRule {
    if (!rule) return VAC_PCT_RULE;
    const fraction = Math.abs(rule.red) < 1 && Math.abs(rule.amber) < 1 && (rule.red !== 0 || rule.amber !== 0);
    return fraction ? { ...rule, amber: rule.amber * 100, red: rule.red * 100 } : rule;
}

/** Main EAC: plan (AC + ETC) when the API returned it, otherwise the stored EAC. */
export function mainEac(header: EvmHeader): number | null {
    return header.eacPlan ?? header.eac;
}

/** EAC by performance = BAC / CPI = BAC − VAC (by performance). */
export function eacByPerformance(header: EvmHeader): number | null {
    if (header.bac !== null && header.vacCpi !== null) return header.bac - header.vacCpi;
    if (header.bac !== null && header.cpi !== null && header.cpi !== 0) return header.bac / header.cpi;
    return null;
}

export interface EvmTask {
    wbs: string;
    name: string;
    outsideBaseline: boolean;
    bac: number | null;
    pv: number | null;
    ev: number | null;
    ac: number | null;
    cv: number | null;
    sv: number | null;
    percent: number | null;
    bacHours: number | null;
    pvHours: number | null;
    evHours: number | null;
    acHours: number | null;
}

export interface SnapshotHeader {
    id: string;
    source: "manual" | "automatic" | "other";
    sourceLabel: string;
    header: EvmHeader;
    /** Baseline the snapshot was calculated against (_axz_projectbaselineid_value); "" when it has none. */
    baselineId?: string;
}

export interface RiskInput {
    id: string;
    subject: string;
    action: string;
    owner: string;
    probability: number | null;
    impactLabel: string;
    showstopper: boolean;
}

export interface BoardRow {
    kind: RowKind;
    description: string;
    impact: string;
    action: string;
    owner: string;
    severity?: "Low" | "Medium" | "High" | "Critical" | null;
}

export interface ChartPoint {
    x: string;
    y: number | null;
}

export interface Notice {
    code: NoticeCode;
    text: string;
}

export function num(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export function text(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

export function monthKey(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const match = /^(\d{4})-(\d{2})/.exec(value);
    return match ? `${match[1]}-${match[2]}` : null;
}

export function dayKey(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return match ? match[1] : null;
}

export function currentMonth(now = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function reportingMonthIso(month: string): string {
    return `${month}-01T12:00:00Z`;
}

export type MonthRelation = "past" | "current" | "future";

/** Compares a yyyy-MM month with the current month in the browser's local time. */
export function monthRelation(month: string, now = new Date()): MonthRelation {
    const current = currentMonth(now);
    if (month === current) return "current";
    return month < current ? "past" : "future";
}

/** Last day of a yyyy-MM month as yyyy-MM-dd. */
export function lastDayOfMonth(month: string): string {
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));
    const day = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return `${month}-${String(day).padStart(2, "0")}`;
}

/** CutoffDate sent to axz_CalculateEVM: last day of a closed month at 12:00 UTC; null for the current month. */
export function cutoffDateIso(month: string, now = new Date()): string | null {
    return monthRelation(month, now) === "past" ? `${lastDayOfMonth(month)}T12:00:00Z` : null;
}

/** Last day of a yyyy-MM month as dd/MM/yyyy. */
export function lastDayOfMonthText(month: string): string {
    const day = lastDayOfMonth(month);
    return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

export function fill(template: string, ...args: string[]): string {
    return template.replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)] ?? "");
}

export function percentHours(acHours: number | null, bacHours: number | null): number | null {
    if (acHours === null || bacHours === null || bacHours === 0) return null;
    return (acHours / bacHours) * 100;
}

export function eacDeviation(eac: number | null, bac: number | null): number | null {
    if (eac === null || bac === null || bac === 0) return null;
    return ((eac - bac) / bac) * 100;
}

/** EAC in hours with the cost formula: BAC h / CPI h, where CPI h = EV h / AC h. Empty when BAC h, EV h or AC h is missing or zero. */
export function eacHours(bacHours: number | null, evHours: number | null, acHours: number | null): number | null {
    if (bacHours === null || evHours === null || acHours === null) return null;
    if (bacHours === 0 || evHours === 0 || acHours === 0) return null;
    return bacHours / (evHours / acHours);
}

/** Contract price minus EAC. Empty price or empty EAC stays empty, shown as n/d. */
export function marginAtCompletion(contractPrice: number | null, eac: number | null): number | null {
    if (contractPrice === null || eac === null) return null;
    return contractPrice - eac;
}

/** Margin % over the contract price (PMO OESIA): (contract price − EAC) / contract price × 100. */
export function marginPct(contractPrice: number | null, eac: number | null): number | null {
    if (contractPrice === null || eac === null || contractPrice === 0) return null;
    return ((contractPrice - eac) / contractPrice) * 100;
}

export interface CostPlanPeriod {
    value: number;
    labor: number;
    material: number;
}

export type CostKey = "labor" | "material" | "expense" | "total";

export interface CostRow {
    key: CostKey;
    budget: number | null;
    actual: number | null;
    consumed: number | null;
    remaining: number | null;
    eac: number | null;
    vac: number | null;
}

export interface CostSummary {
    rows: CostRow[];
    acOpening: number | null;
    acProjectOps: number | null;
    acOutsideBaseline: number | null;
}

function costRow(key: CostKey, budget: number | null, actual: number | null, eac: number | null, vac: number | null): CostRow {
    const consumed = budget === null || budget === 0 || actual === null ? null : (actual / budget) * 100;
    const remaining = budget === null || actual === null ? null : budget - actual;
    return { key, budget, actual, consumed, remaining, eac, vac };
}

/**
 * Cost summary by cost type. Budget comes from all periods of the current baseline (labor, material) and the rest of the BAC goes to
 * expenses, like the fixed cost does in the AC. Actuals come from the snapshot breakdown. EAC and VAC only exist for the total.
 */
export function costSummary(header: EvmHeader, plan: CostPlanPeriod[]): CostSummary {
    const hasPlan = plan.length > 0;
    const labor = hasPlan ? plan.reduce((sum, period) => sum + period.labor, 0) : null;
    const material = hasPlan ? plan.reduce((sum, period) => sum + period.material, 0) : null;
    const total = header.bac ?? (hasPlan ? plan.reduce((sum, period) => sum + period.value, 0) : null);
    const expense = total === null || labor === null || material === null ? null : total - labor - material;
    return {
        rows: [
            costRow("labor", labor, header.acLabor, null, null),
            costRow("material", material, header.acMaterial, null, null),
            costRow("expense", expense, header.acExpense, null, null),
            costRow("total", total, header.ac, mainEac(header), header.vacPlan ?? header.vac),
        ],
        acOpening: header.acOpening,
        acProjectOps: header.acProjectOps,
        acOutsideBaseline: header.acOutsideBaseline,
    };
}

export function pointsGap(hoursPct: number | null, evPct: number | null): number | null {
    if (hoursPct === null || evPct === null) return null;
    return hoursPct - evPct;
}

/** Absolute change of an index against the previous snapshot (current - previous), rounded to 2 decimals as the PMO scorecard shows it. */
export function trendDelta(current: number | null, previous: number | null): number | null {
    if (current === null || previous === null) return null;
    const delta = Math.round((current - previous) * 100) / 100;
    return delta === 0 ? 0 : delta;
}

/** CV below this share of EV, in percent, is red; between it and 0 it is amber. */
export const CV_RED_LIMIT_PCT = 5;

/** CV = EV − AC. Positive = savings, negative = overrun. */
export function costVariance(ev: number | null, ac: number | null): number | null {
    if (ev === null || ac === null) return null;
    return ev - ac;
}

/** SV = EV − PV. Positive = ahead, negative = behind. */
export function scheduleVariance(ev: number | null, pv: number | null): number | null {
    if (ev === null || pv === null) return null;
    return ev - pv;
}

/** Variance as a percent of its base (EV for CV, PV for SV). Empty when the base is missing or zero. */
export function variancePct(value: number | null, base: number | null): number | null {
    if (value === null || base === null || base === 0) return null;
    return (value / base) * 100;
}

/** Green if CV ≥ 0; amber if −5 % of EV ≤ CV < 0; red below −5 % of EV. */
export function cvRag(cv: number | null, ev: number | null): Rag {
    if (cv === null) return "neutral";
    if (cv >= 0) return "green";
    const limit = -Math.abs(ev ?? 0) * (CV_RED_LIMIT_PCT / 100);
    return cv >= limit ? "amber" : "red";
}

export interface UnitValues {
    pv: number | null;
    ev: number | null;
    ac: number | null;
    cpi: number | null;
    spi: number | null;
}

/** PV, EV, AC, CPI and SPI of a header in the selected unit (amounts or hours). */
export function unitValues(header: EvmHeader, unit: UnitMode): UnitValues {
    if (unit === "hours") return { pv: header.pvHours, ev: header.evHours, ac: header.acHours, cpi: header.cpiHours, spi: header.spiHours };
    return { pv: header.pv, ev: header.ev, ac: header.ac, cpi: header.cpi, spi: header.spi };
}

export interface EvolutionRow extends UnitValues {
    month: string;
    cv: number | null;
    sv: number | null;
}

/**
 * One row per saved monthly snapshot: the last `limit` months up to `untilMonth` included, oldest first.
 * Snapshots come latest first; if a month repeats, the first one in that order is kept. Without `untilMonth` no month is cut.
 */
export function evolutionRows(snapshots: SnapshotHeader[], untilMonth: string | null, unit: UnitMode, limit = 12): EvolutionRow[] {
    const byMonth = new Map<string, EvmHeader>();
    for (const row of snapshots) {
        const month = row.header.reportingMonth;
        if (!month || (untilMonth && month > untilMonth) || byMonth.has(month)) continue;
        byMonth.set(month, row.header);
    }
    return [...byMonth.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .slice(-limit)
        .map(([month, header]) => {
            const values = unitValues(header, unit);
            return { month, ...values, cv: costVariance(values.ev, values.ac), sv: scheduleVariance(values.ev, values.pv) };
        });
}

export function previousByMonth<T extends { month: string }>(items: T[], month: string | null): T | null {
    if (!month) return null;
    const older = items.filter((item) => item.month < month).sort((a, b) => (a.month < b.month ? 1 : -1));
    return older[0] ?? null;
}

export function rag(value: number | null, rule: ThresholdRule | undefined): Rag {
    if (value === null || !rule || !Number.isFinite(rule.amber) || !Number.isFinite(rule.red)) return "neutral";
    const hi = Math.max(rule.amber, rule.red);
    const lo = Math.min(rule.amber, rule.red);
    if (rule.higherIsBetter) {
        if (value >= hi) return "green";
        if (value >= lo) return "amber";
        return "red";
    }
    if (value <= lo) return "green";
    if (value <= hi) return "amber";
    return "red";
}

function fold(value: string): string {
    return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function metricKey(label: string): MetricKey | null {
    const value = fold(label);
    if (value.includes("tcpi")) return "tcpi";
    if (value.includes("vac")) return "vac";
    if (value.includes("cpi") && (value.includes("hora") || value.includes("hour"))) return "cpiHours";
    if (value.includes("spi") && (value.includes("hora") || value.includes("hour"))) return "spiHours";
    if (value.includes("cpi")) return "cpi";
    if (value.includes("spi")) return "spi";
    if (value.includes("eac") || value.includes("desvi")) return "eac";
    if (value.includes("hora") || value.includes("hour")) return "hours";
    if (value.includes("ev") || value.includes("avance") || value.includes("percent")) return "ev";
    return null;
}

export function higherIsBetter(metric: MetricKey, directionLabel: string): boolean {
    const value = fold(directionLabel);
    if (value.includes("lower is worse") || value.includes("menor es peor")) return true;
    if (value.includes("higher is worse") || value.includes("mayor es peor")) return false;
    return metric !== "tcpi" && metric !== "eac" && metric !== "hours";   // VAC %: higher is better
}

export function indexThresholds(rows: ThresholdInput[]): Partial<Record<MetricKey, ThresholdRule>> {
    const rules: Partial<Record<MetricKey, ThresholdRule>> = {};
    for (const row of rows) {
        const key = metricKey(`${row.name} ${row.metricLabel}`);
        if (!key || row.amber === null || row.red === null) continue;
        rules[key] = { amber: row.amber, red: row.red, higherIsBetter: higherIsBetter(key, row.directionLabel) };
    }
    return rules;
}

export function ruleFor(rules: Partial<Record<MetricKey, ThresholdRule>>, key: MetricKey): ThresholdRule | undefined {
    if (key === "cpiHours") return rules.cpiHours ?? rules.cpi;
    if (key === "spiHours") return rules.spiHours ?? rules.spi;
    return rules[key];
}

export function compareWbs(left: string, right: string): number {
    const a = left.split(".");
    const b = right.split(".");
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
        const av = a[i] ?? "";
        const bv = b[i] ?? "";
        const an = /^\d+$/.test(av) ? Number(av) : Number.NaN;
        const bn = /^\d+$/.test(bv) ? Number(bv) : Number.NaN;
        if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn;
        if (av !== bv) return av < bv ? -1 : 1;
    }
    return 0;
}

export function taskCv(task: EvmTask): number | null {
    if (task.cv !== null) return task.cv;
    if (task.ev === null || task.ac === null) return null;
    return task.ev - task.ac;
}

export function taskSv(task: EvmTask): number | null {
    if (task.sv !== null) return task.sv;
    if (task.ev === null || task.pv === null) return null;
    return task.ev - task.pv;
}

export function taskCvHours(task: EvmTask): number | null {
    if (task.evHours === null || task.acHours === null) return null;
    return task.evHours - task.acHours;
}

export function taskSvHours(task: EvmTask): number | null {
    if (task.evHours === null || task.pvHours === null) return null;
    return task.evHours - task.pvHours;
}

export function topDeviations(tasks: EvmTask[], limit = 5): EvmTask[] {
    return tasks
        .filter((task) => !task.outsideBaseline)
        .map((task) => ({ task, score: Math.max(Math.abs(taskCv(task) ?? 0), Math.abs(taskSv(task) ?? 0)) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || compareWbs(a.task.wbs, b.task.wbs))
        .slice(0, limit)
        .map((item) => item.task);
}

export function topRisks(risks: RiskInput[], limit = 5): RiskInput[] {
    return [...risks]
        .map((risk) => ({ risk, score: riskScore(risk.probability, risk.impactLabel).score }))
        .sort((a, b) => {
            if (a.score === null && b.score === null) return a.risk.subject.localeCompare(b.risk.subject);
            if (a.score === null) return 1;
            if (b.score === null) return -1;
            return b.score - a.score || a.risk.subject.localeCompare(b.risk.subject);
        })
        .slice(0, limit)
        .map((item) => item.risk);
}

export interface MonthPoint {
    month: string;
    cpi: number | null;
    spi: number | null;
    ev: number | null;
    ac: number | null;
    evHours?: number | null;
    acHours?: number | null;
}

/** One point per reporting month. A later row for the same month replaces the earlier one. */
export function monthlyPoints(rows: MonthPoint[]): MonthPoint[] {
    const map = new Map<string, MonthPoint>();
    const sorted = [...rows].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
    for (const row of sorted) map.set(row.month, row);
    return [...map.values()];
}

export function sumByMonth(rows: { month: string; value: number }[]): { month: string; value: number }[] {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.month, (map.get(row.month) ?? 0) + row.value);
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, value]) => ({ month, value }));
}

export function cumulative(rows: { month: string; value: number }[]): { month: string; value: number }[] {
    let total = 0;
    return rows.map((row) => ({ month: row.month, value: (total += row.value) }));
}

export interface Curve {
    months: string[];
    pv: (number | null)[];
    ev: (number | null)[];
    ac: (number | null)[];
    bac: (number | null)[];
    /** Forecast after the cutoff (cost only): AC + cumulative ETC, and EV + cumulative expected EV. Empty before the cutoff month. */
    acForecast: (number | null)[];
    evForecast: (number | null)[];
}

function nextMonth(month: string): string {
    const year = Number(month.slice(0, 4));
    const number = Number(month.slice(5, 7));
    return number >= 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
}

export interface CurveSnapshot {
    month: string;
    ev: number | null;
    ac: number | null;
    evHours?: number | null;
    acHours?: number | null;
}

/**
 * PV is the baseline plan accumulated by month, from the first month with plan or snapshot to the last plan month.
 * Months before the plan starts are 0. EV and AC are snapshot values, only on snapshot months.
 * Without plan, PV stays empty and only the snapshot months are returned.
 */
export function sCurve(
    plan: { month: string; value: number; hours?: number }[],
    snapshots: CurveSnapshot[],
    bac: number | null,
    unit: UnitMode = "cost",
    forecast?: { month: string; ac: number | null; ev: number | null; rows: ForecastMonth[] },
): Curve {
    const cum = cumulative(sumByMonth(plan.map((point) => ({ month: point.month, value: unit === "hours" ? point.hours ?? 0 : point.value }))));
    const useForecast = unit === "cost" && !!forecast && forecast.rows.length > 0;
    const forecastMonths = useForecast && forecast ? [forecast.month, ...forecast.rows.map((row) => row.month)] : [];
    const found = [...new Set([...cum.map((point) => point.month), ...snapshots.map((point) => point.month), ...forecastMonths])].sort();
    let months = found;
    if (cum.length > 0 && found.length > 0) {
        months = [];
        for (let month = found[0]; month <= found[found.length - 1]; month = nextMonth(month)) months.push(month);
    }
    const planned = new Map(cum.map((point) => [point.month, point.value]));
    let last: number | null = cum.length > 0 ? 0 : null;
    const pv = months.map((month) => {
        if (planned.has(month)) last = planned.get(month) ?? null;
        return last;
    });
    const actual = new Map(snapshots.map((point) => [point.month, point]));
    const acForecast: (number | null)[] = months.map(() => null);
    const evForecast: (number | null)[] = months.map(() => null);
    if (useForecast && forecast) {
        // Starts at the cutoff month value so the dashed line continues the actual one; the rest of the cutoff month is added to it.
        const byMonth = new Map(forecast.rows.map((row) => [row.month, row]));
        let ac = forecast.ac ?? 0;
        let ev = forecast.ev ?? 0;
        months.forEach((month, position) => {
            if (month < forecast.month) return;
            const row = byMonth.get(month);
            if (row) { ac += row.cost; ev += row.ev; }
            acForecast[position] = ac;
            evForecast[position] = ev;
        });
    }
    return {
        months,
        pv,
        ev: months.map((month) => (unit === "hours" ? actual.get(month)?.evHours : actual.get(month)?.ev) ?? null),
        ac: months.map((month) => (unit === "hours" ? actual.get(month)?.acHours : actual.get(month)?.ac) ?? null),
        bac: months.map(() => bac),
        acForecast,
        evForecast,
    };
}

export function classifyStatus(status: string, message: string): Notice {
    const value = message.toLowerCase();
    if (value.includes("no current baseline")) return { code: "noBaseline", text: message };
    if (value.includes("already exists")) return { code: "exists", text: message };
    if (value.includes("no tasks")) return { code: "noTasks", text: message };
    if (status === "Created") return { code: "saved", text: message };
    if (status === "Calculation only") return { code: "calculated", text: message };
    const text = status && message ? `${status}: ${message}` : status || message;
    return { code: "raw", text };
}

function emptyHeader(): EvmHeader {
    return {
        reportingMonth: null, cutoffDate: null, baselineName: "",
        bac: null, pv: null, ev: null, ac: null, acOpening: null, acProjectOps: null,
        acLabor: null, acMaterial: null, acExpense: null, acOutsideBaseline: null, evLabor: null, evMaterial: null,
        etc: null, eac: null, vac: null, tcpi: null, spi: null, cpi: null, percentComplete: null,
        bacHours: null, pvHours: null, evHours: null, acHours: null, spiHours: null, cpiHours: null,
        etcPlan: null, eacPlan: null, vacPlan: null, vacCpi: null, esMonths: null, atMonths: null, svtMonths: null,
        pdMonths: null, eactMonths: null, vactMonths: null, eactEsMonths: null, vactEsMonths: null, scd: null, eact: null, forecast: [],
        warnings: [],
    };
}

/** A.19: CPI of one cost type = EV of the type / AC of the type; null when either is missing or AC is 0. */
export function cpiOfType(ev: number | null, ac: number | null): number | null {
    return ev === null || ac === null || ac === 0 ? null : ev / ac;
}

/** A.19: CPI of the month = EV earned in the month / AC spent in the month (difference with the previous snapshot); null if AC did not change. */
export function cpiOfPeriod(current: EvmHeader, previous: EvmHeader | null): number | null {
    if (!previous || current.ev === null || current.ac === null || previous.ev === null || previous.ac === null) return null;
    // A previous snapshot without actual cost (saved before the opening balance was loaded) is not a valid start of month.
    if (previous.ac <= 0 || previous.cpi === null) return null;
    const spent = current.ac - previous.ac;
    return spent === 0 ? null : (current.ev - previous.ev) / spent;
}

/** ponytail: ResultJson has no baseline id. Zero BAC/PV/EV with a non-zero AC is treated as outside the baseline. */
export function outsideFromTotals(bac: number | null, pv: number | null, ev: number | null, ac: number | null): boolean {
    return (bac ?? 0) === 0 && (pv ?? 0) === 0 && (ev ?? 0) === 0 && (ac ?? 0) !== 0;
}

export function parseResultJson(json: string): { header: EvmHeader; tasks: EvmTask[] } | null {
    let raw: unknown;
    try { raw = JSON.parse(json); } catch { return null; }
    if (!raw || typeof raw !== "object") return null;
    const body = raw as Record<string, unknown>;
    const header = emptyHeader();
    header.reportingMonth = monthKey(body.reportingMonth);
    header.cutoffDate = dayKey(body.cutoffDate);
    header.baselineName = text(body.baseline);
    header.bac = num(body.bac);
    header.pv = num(body.pv);
    header.ev = num(body.ev);
    header.ac = num(body.ac);
    header.acOpening = num(body.acOpening);
    header.acProjectOps = num(body.acProjectOps);
    const totals = body.totals && typeof body.totals === "object" ? body.totals as Record<string, unknown> : null;
    const pickCased = (source: Record<string, unknown>, key: string): unknown => {
        return source[key] ?? source[key.charAt(0).toUpperCase() + key.slice(1)] ?? source[key.toLowerCase()];
    };
    const pickTotal = (key: string): unknown => pickCased(body, key) ?? (totals ? pickCased(totals, key) : null);
    header.acLabor = num(pickTotal("acLabor"));
    header.acMaterial = num(pickTotal("acMaterial"));
    header.acExpense = num(pickTotal("acExpense"));
    header.acOutsideBaseline = num(pickTotal("acOutsideBaseline"));
    header.evLabor = num(pickTotal("evLabor"));
    header.evMaterial = num(pickTotal("evMaterial"));
    header.etc = num(body.etc);
    header.eac = num(body.eac);
    header.vac = num(body.vac);
    header.tcpi = num(body.tcpi);
    header.spi = num(body.spi);
    header.cpi = num(body.cpi);
    header.percentComplete = num(body.percentComplete);
    header.bacHours = num(body.bacHours);
    header.pvHours = num(body.pvHours);
    header.evHours = num(body.evHours);
    header.acHours = num(body.acHours);
    header.spiHours = num(body.spiHours);
    header.cpiHours = num(body.cpiHours);
    header.etcPlan = num(body.etcPlan);
    header.eacPlan = num(body.eacPlan);
    header.vacPlan = num(body.vacPlan);
    header.vacCpi = num(body.vacCpi);
    header.esMonths = num(body.esMonths);
    header.atMonths = num(body.atMonths);
    header.svtMonths = num(body.svtMonths);
    header.pdMonths = num(body.pdMonths);
    header.eactMonths = num(body.eactMonths);
    header.vactMonths = num(body.vactMonths);
    header.eactEsMonths = num(body.eactEsMonths);
    header.vactEsMonths = num(body.vactEsMonths);
    header.scd = monthKey(body.scd);
    header.eact = monthKey(body.eact);
    header.forecast = parseForecast(body.forecast);
    header.warnings = Array.isArray(body.warnings) ? body.warnings.filter((item): item is string => typeof item === "string") : [];
    const tasks = Array.isArray(body.tasks) ? body.tasks.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const bac = num(row.bac);
        const pv = num(row.pv);
        const ev = num(row.ev);
        const ac = num(row.ac);
        return [{
            wbs: text(row.wbs),
            name: text(row.name),
            outsideBaseline: outsideFromTotals(bac, pv, ev, ac),
            bac, pv, ev, ac,
            cv: num(row.cv),
            sv: num(row.sv),
            percent: num(row.percent),
            bacHours: num(row.bacHours),
            pvHours: num(row.pvHours),
            evHours: num(row.evHours),
            acHours: num(row.acHours),
        }];
    }) : [];
    return { header, tasks };
}

/** Months whose snapshot uses a different baseline than the previous snapshot (baseline change, e.g. a partial baseline). Oldest first. */
export function baselineChanges(snapshots: SnapshotHeader[]): { month: string; baseline: string }[] {
    const ordered = snapshots.filter((row) => row.header.reportingMonth && row.header.baselineName)
        .slice().sort((a, b) => (a.header.reportingMonth ?? "").localeCompare(b.header.reportingMonth ?? ""));
    const changes: { month: string; baseline: string }[] = [];
    for (let index = 1; index < ordered.length; index++) {
        if (ordered[index].header.baselineName !== ordered[index - 1].header.baselineName) {
            changes.push({ month: ordered[index].header.reportingMonth ?? "", baseline: ordered[index].header.baselineName });
        }
    }
    return changes;
}

export function canMaintainSnapshots(hasPrivilege: ((entity: string, type: number, depth: number) => boolean) | undefined): boolean {
    if (typeof hasPrivilege !== "function") return true;
    // Depth 0 is Basic. hasEntityPrivilege matches one depth, so each level is checked. Write = 3.
    return [0, 1, 2, 3].some((depth) => {
        try { return hasPrivilege("axz_evmsnapshot", 3, depth); } catch { return false; }
    });
}

function assert(condition: boolean, message: string, failures: string[]): void {
    if (!condition) failures.push(message);
}

export function selfCheck(): string[] {
    const failures: string[] = [];
    const hours = percentHours(102.52, 100);
    assert(hours !== null && Math.abs(hours - 102.52) < 0.001, "hours percent", failures);
    const gap = pointsGap(hours, 97.09);
    assert(gap !== null && Math.abs(gap - 5.43) < 0.001, "hours vs ev points", failures);
    assert(percentHours(1, 0) === null, "hours divide by zero", failures);
    assert(eacDeviation(110, 100) === 10, "eac deviation", failures);
    assert(eacDeviation(100, 0) === null, "eac divide by zero", failures);
    const eacH = eacHours(23112.84, 21905.52, 22580.29);
    assert(eacH !== null && Math.abs(eacH - 23824.8) < 0.01, "eac hours", failures);
    assert(eacHours(0, 1, 1) === null && eacHours(1, 0, 1) === null && eacHours(1, 1, null) === null, "eac hours empty", failures);
    assert(marginAtCompletion(300, 110) === 190, "margin", failures);
    assert(marginAtCompletion(null, 110) === null, "margin empty", failures);
    assert(marginPct(200, 150) === 25 && marginPct(100, 110) === -10 && marginPct(0, 1) === null && marginPct(null, 1) === null, "margin percent", failures);
    assert(trendDelta(0.88, 0.94) === -0.06 && trendDelta(1.02, 0.98) === 0.04 && trendDelta(0.9, 0.9) === 0, "trend delta", failures);
    assert(trendDelta(0.9, 0.904) === 0 && trendDelta(1, 0) === 1 && trendDelta(null, 1) === null && trendDelta(1, null) === null, "trend delta edge", failures);
    assert(costVariance(100, 90) === 10 && scheduleVariance(100, 120) === -20 && costVariance(null, 1) === null, "cv and sv", failures);
    assert(variancePct(-5, 100) === -5 && variancePct(1, 0) === null, "variance percent", failures);
    assert(cvRag(0, 100) === "green" && cvRag(-5, 100) === "amber" && cvRag(-5.01, 100) === "red" && cvRag(null, 100) === "neutral", "cv rag", failures);
    const evolutionMonths = [
        "2027-01", "2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01", "2025-12", "2025-11",
    ];
    const evolutionInput: SnapshotHeader[] = evolutionMonths.map((month) => ({
        id: month, source: "manual", sourceLabel: "", header: { ...emptyHeader(), reportingMonth: month, ev: 20, ac: 10, pv: 25 },
    }));
    // PMO OESIA 22/12/2026: months rule, VAC %, main EAC, forecast part of the S-curve
    assert(rag(-0.5, MONTHS_RULE) === "amber" && rag(-1.87, MONTHS_RULE) === "red" && rag(0, MONTHS_RULE) === "green", "months rag", failures);
    assert(vacPct(-10, 200) === -5 && vacPct(1, 0) === null, "vac percent", failures);
    assert(rag(-6, vacRule(undefined)) === "red" && rag(-6, vacRule({ amber: 0, red: -0.05, higherIsBetter: true })) === "red" && rag(-3, vacRule(undefined)) === "amber", "vac rule", failures);
    assert(mainEac({ ...emptyHeader(), eac: 1, eacPlan: 2 }) === 2 && mainEac({ ...emptyHeader(), eac: 1 }) === 1, "main eac", failures);
    assert(eacByPerformance({ ...emptyHeader(), bac: 100, vacCpi: -25 }) === 125 && eacByPerformance({ ...emptyHeader(), bac: 100, cpi: 0.8 }) === 125, "eac by performance", failures);
    const fc = parseForecast('[{"month":"2027-02","cost":20,"ev":5},{"month":"2027-01","cost":10,"ev":15}]');
    assert(fc.length === 2 && fc[0].month === "2027-01" && parseForecast("x").length === 0, "parse forecast", failures);
    const fcCurve = sCurve([{ month: "2026-12", value: 100 }, { month: "2027-01", value: 50 }], [{ month: "2026-12", ev: 80, ac: 90 }], 150, "cost",
        { month: "2026-12", ac: 90, ev: 80, rows: fc });
    assert(fcCurve.months.join() === "2026-12,2027-01,2027-02" && fcCurve.acForecast.join() === "90,100,120" && fcCurve.evForecast.join() === "80,95,100", "forecast curve", failures);
    assert(sCurve([{ month: "2026-12", value: 100 }], [], 100, "hours", { month: "2026-12", ac: 1, ev: 1, rows: fc }).acForecast.every((v) => v === null), "no forecast in hours", failures);
    const withBaseline = (month: string, baseline: string): SnapshotHeader => ({ id: month, source: "manual", sourceLabel: "", header: { ...emptyHeader(), reportingMonth: month, baselineName: baseline } });
    const changes = baselineChanges([withBaseline("2026-12", "LB 2"), withBaseline("2026-10", "LB 1"), withBaseline("2026-11", "LB 1")]);
    assert(changes.length === 1 && changes[0].month === "2026-12" && changes[0].baseline === "LB 2", "baseline changes", failures);
    const evolution = evolutionRows(evolutionInput, "2026-12", "cost");
    assert(evolution.length === 12 && evolution[0].month === "2026-01" && evolution[11].month === "2026-12", "evolution window and order", failures);
    assert(evolution[11].cv === 10 && evolution[11].sv === -5, "evolution cv and sv", failures);

    const costHeader: EvmHeader = {
        ...emptyHeader(), bac: 100, ac: 60, acLabor: 30, acMaterial: 10, acExpense: 20, etc: 50, eac: 110, vac: -10,
    };
    const costs = costSummary(costHeader, [{ value: 50, labor: 30, material: 10 }, { value: 50, labor: 30, material: 10 }]);
    const [costLabor, costMaterial, costExpense, costTotal] = costs.rows;
    assert(costExpense.budget === 20 && costLabor.budget === 60 && costMaterial.budget === 20, "cost expense is total minus labor and material", failures);
    assert(costLabor.consumed === 50 && costTotal.consumed === 60 && costTotal.remaining === 40, "cost consumed and remaining", failures);
    assert((costLabor.budget ?? 0) + (costMaterial.budget ?? 0) + (costExpense.budget ?? 0) === costTotal.budget, "cost total row sums the types", failures);
    assert((costLabor.actual ?? 0) + (costMaterial.actual ?? 0) + (costExpense.actual ?? 0) === costTotal.actual, "cost total actual", failures);
    assert(costTotal.eac === 110 && costTotal.vac === -10 && costLabor.eac === null && costLabor.vac === null, "cost eac and vac only in total", failures);
    const zeroCost = costSummary({ ...emptyHeader(), bac: 0, ac: 5 }, []);
    assert(zeroCost.rows[3].consumed === null && zeroCost.rows[0].budget === null, "cost percent with zero BAC", failures);
    const noBac = costSummary(emptyHeader(), [{ value: 7, labor: 4, material: 1 }]);
    assert(noBac.rows[3].budget === 7 && noBac.rows[2].budget === 2, "cost BAC falls back to the plan total", failures);

    const better: ThresholdRule ={ amber: 0.95, red: 0.9, higherIsBetter: true };
    assert(rag(1, better) === "green" && rag(0.92, better) === "amber" && rag(0.5, better) === "red", "rag higher", failures);
    assert(rag(1, { amber: 0.9, red: 0.95, higherIsBetter: true }) === "green", "rag swapped limits", failures);
    const worse: ThresholdRule = { amber: 5, red: 10, higherIsBetter: false };
    assert(rag(3, worse) === "green" && rag(7, worse) === "amber" && rag(12, worse) === "red", "rag lower", failures);
    assert(rag(1, undefined) === "neutral" && rag(null, better) === "neutral", "rag neutral", failures);

    const rules = indexThresholds([
        { name: "CPI", metricLabel: "CPI", directionLabel: "Lower is worse", amber: 0.95, red: 0.9 },
        { name: "TCPI", metricLabel: "TCPI", directionLabel: "Higher is worse", amber: 1.05, red: 1.1 },
        { name: "EAC", metricLabel: "EAC deviation", directionLabel: "", amber: 5, red: 10 },
    ]);
    assert(rules.cpi?.higherIsBetter === true && rules.eac?.higherIsBetter === false, "threshold direction", failures);
    assert(rules.tcpi?.higherIsBetter === false, "tcpi direction", failures);
    assert(rag(1.01, rules.cpi) === "green" && rag(0.48, rules.cpi) === "red" && rag(0.92, rules.cpi) === "amber", "cpi rag", failures);
    assert(rag(0.78, rules.tcpi) === "green" && rag(1.07, rules.tcpi) === "amber" && rag(1.2, rules.tcpi) === "red", "tcpi rag", failures);
    const spanish = indexThresholds([{ name: "CPI", metricLabel: "CPI", directionLabel: "Menor es peor", amber: 0.95, red: 0.9 }]);
    assert(rag(1.01, spanish.cpi) === "green", "cpi spanish label", failures);
    assert(rag(0.97, ruleFor(rules, "cpiHours")) === "green", "cpiHours falls back to cpi", failures);
    assert(indexThresholds([]).cpi === undefined, "no thresholds", failures);

    const previous = previousByMonth([{ month: "2026-08" }, { month: "2026-09" }, { month: "2026-10" }], "2026-10");
    assert(previous?.month === "2026-09", "previous month", failures);
    assert(previousByMonth([{ month: "2026-10" }], "2026-10") === null, "no previous", failures);

    const points = monthlyPoints([
        { month: "2026-08", cpi: 1, spi: 1, ev: 1, ac: 1 },
        { month: "2026-09", cpi: 0.9, spi: 0.9, ev: 2, ac: 2 },
        { month: "2026-09", cpi: 0.8, spi: 0.7, ev: 3, ac: 4 },
    ]);
    assert(points.length === 2 && points[1].cpi === 0.8, "one point per month", failures);

    const curve = cumulative(sumByMonth([{ month: "2026-01", value: 10 }, { month: "2026-01", value: 5 }, { month: "2026-02", value: 5 }]));
    assert(curve.length === 2 && curve[0].value === 15 && curve[1].value === 20, "cumulative pv", failures);
    const shaped = sCurve(
        [{ month: "2026-01", value: 10 }, { month: "2026-02", value: 10 }],
        [{ month: "2026-02", ev: 8, ac: 9 }],
        20,
    );
    assert(shaped.months.length === 2 && shaped.pv[1] === 20 && shaped.ev[0] === null && shaped.ev[1] === 8 && shaped.bac[0] === 20, "s curve", failures);
    const gapped = sCurve([{ month: "2026-12", value: 6400, hours: 40 }], [{ month: "2026-11", ev: 0, ac: 0 }], 6400);
    assert(gapped.months.join() === "2026-11,2026-12" && gapped.pv[0] === 0 && gapped.pv[1] === 6400, "s curve plan after snapshot", failures);
    const hoursCurve = sCurve([{ month: "2026-12", value: 6400, hours: 40 }], [], 40, "hours");
    assert(hoursCurve.pv[0] === 40, "s curve hours", failures);

    const tasks: EvmTask[] = [
        { wbs: "1.2", name: "A", outsideBaseline: false, bac: 10, pv: 10, ev: 8, ac: 12, cv: -4, sv: -2, percent: 80, bacHours: 1, pvHours: 1, evHours: 1, acHours: 1 },
        { wbs: "1.10", name: "B", outsideBaseline: false, bac: 10, pv: 10, ev: 1, ac: 20, cv: -19, sv: -9, percent: 10, bacHours: 1, pvHours: 1, evHours: 1, acHours: 1 },
        { wbs: "9", name: "Out", outsideBaseline: true, bac: 0, pv: 0, ev: 0, ac: 50, cv: null, sv: null, percent: null, bacHours: 0, pvHours: 0, evHours: 0, acHours: 0 },
    ];
    const top = topDeviations(tasks, 1);
    assert(top.length === 1 && top[0].name === "B", "top deviation", failures);
    assert(compareWbs("1.2.2", "1.2.10") < 0, "wbs order", failures);
    const mid = riskScore(50, "Alto");
    assert(mid.score === 12 && mid.severity === "High", "risk score 50 / Alto", failures);
    const high = riskScore(70, "Alto");
    assert(high.score === 16 && high.severity === "High", "risk score 70 / Alto", failures);
    const low = riskScore(20, "Bajo");
    assert(low.score === 2 && low.severity === "Low", "risk score 20 / Bajo", failures);
    assert(riskScore(null, "Alto").score === null && riskScore(50, "?").severity === null, "risk score empty", failures);
    assert(classifyStatus("Skipped", "There is no current baseline (Completed or Approved)").code === "noBaseline", "no baseline", failures);
    assert(classifyStatus("Skipped", "A snapshot for 2026-10 already exists for this project; it was not recalculated.").code === "exists", "exists", failures);
    assert(classifyStatus("Error", "The project has no tasks").code === "noTasks", "no tasks", failures);

    const parsed = parseResultJson(JSON.stringify({
        baseline: "BL", reportingMonth: "2026-10-01", cutoffDate: "2026-10-31",
        bac: 100, ev: 97.09, ac: 100, bacHours: 100, acHours: 102.52, percentComplete: 97.09,
        warnings: ["Monday-Friday is used."],
        tasks: [
            { wbs: "1", name: "A", bac: 100, pv: 90, ev: 97, ac: 80, cv: 17, sv: 7, percent: 50 },
            { wbs: "", name: "(actuals without task)", bac: 0, pv: 0, ev: 0, ac: 5 },
        ],
    }));
    assert(parsed?.header.percentComplete === 97.09 && parsed.header.warnings.length === 1, "parse header", failures);
    assert(parsed?.tasks[1].outsideBaseline === true && parsed.tasks[0].outsideBaseline === false, "outside baseline", failures);
    const parsedHours = percentHours(parsed?.header.acHours ?? null, parsed?.header.bacHours ?? null);
    assert(pointsGap(parsedHours, parsed?.header.percentComplete ?? null) !== null
        && Math.abs((pointsGap(parsedHours, parsed?.header.percentComplete ?? null) ?? 0) - 5.43) < 0.001, "reference gap", failures);
    return failures;
}
