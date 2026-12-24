import * as React from "react";
import { Button, Dropdown, Option, Select, makeStyles, tokens } from "@fluentui/react-components";
import { EvmDelta, OverdueCounts } from "../api";
import {
    DimensionFilters, DimensionValue, GroupSummary, PORTFOLIO_DIMENSIONS, UNASSIGNED_KEY, applyDimensionFilters, dimensionOptions, groupProjects,
    groupSummary, lastSnapshotByProject,
} from "../dimensions";
import { EarnedValueGroup, EarnedValueRow, TrendSnapshot, earnedValueGroup, earnedValueRow, earnedValueTones } from "../schedule";
import { dayDate, downloadXlsx, exportFileName, roundedNumber } from "../excel";
import { ThresholdRules, rag, ruleFor } from "../thresholds";
import { Rag, fill } from "../util";
import { DownloadIcon } from "./DownloadIcon";
import { formatDay, formatMonthShort, formatNumber, formatSigned } from "./format";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { palette, toneColor } from "./palette";
import { ProjectItem } from "./ProjectList";

type Metric = "spi" | "cpi";
type ColumnSet = "schedule" | "ev";
type ScheduleColumn = "name" | "finish" | "cutoff" | "cpi" | "deltaCpi" | "spi" | "deltaSpi" | "tasks" | "milestones";
type EvColumn =
    | "evCutoff" | "bac" | "ev" | "ac" | "cv" | "evCpi" | "evSpi" | "eac" | "vac" | "vacPct" | "es" | "at" | "svt" | "scd" | "eact" | "vact";
type SortColumn = ScheduleColumn | EvColumn;
type SortValue = number | string | null;

interface RangeFilter {
    metric: Metric;
    tone: Rag;
}

interface SortState {
    column: SortColumn;
    descending: boolean;
}

interface PortfolioRow {
    project: ProjectItem;
    tasks: number | null;
    milestones: number | null;
    delta: EvmDelta | null;
    /** Earned value figures of the latest active EVM snapshot. Null when the project has none or they could not be read. */
    earned: EarnedValueRow | null;
}

interface PortfolioViewProps {
    projects: ProjectItem[];
    /** Overdue counters per project id. Null while loading or when they could not be read. */
    counts: Map<string, OverdueCounts> | null;
    /** CPI/SPI change versus the previous EVM snapshot per project id. Null while loading or when the query failed. */
    deltas: Map<string, EvmDelta> | null;
    /** Monthly EVM snapshots (the Trend tab cache). Null while loading or when they could not be read. */
    snapshots: TrendSnapshot[] | null;
    /** Asks the parent to load the snapshots (it does nothing when they are already loaded or loading). */
    onNeedSnapshots: () => void;
    rules: ThresholdRules;
    locale: string;
    getString: (key: string) => string;
    onOpenProject: (id: string) => void;
}

const METRICS: Metric[] = ["spi", "cpi"];
const TONES: Rag[] = ["green", "amber", "red", "neutral"];
const TONE_KEYS: Record<Rag, string> = { green: "RangeGreen", amber: "RangeAmber", red: "RangeRed", neutral: "RangeNone" };
const FILE_KIND = "Schedule";
const EV_FILE_KIND = "EarnedValue";
const NO_GROUP = "";
const SCHEDULE_COLUMNS: ScheduleColumn[] = ["name", "finish", "cutoff", "cpi", "deltaCpi", "spi", "deltaSpi", "tasks", "milestones"];
/** Earned value view (PMO OESIA requirement A.20): column and resx key of its header. */
const EV_COLUMNS: { column: SortColumn; key: string }[] = [
    { column: "name", key: "ColProject" },
    { column: "evCutoff", key: "EvColCutoff" },
    { column: "bac", key: "EvColBac" },
    { column: "ev", key: "EvColEv" },
    { column: "ac", key: "EvColAc" },
    { column: "cv", key: "EvColCv" },
    { column: "evCpi", key: "EvColCpi" },
    { column: "evSpi", key: "EvColSpi" },
    { column: "eac", key: "EvColEac" },
    { column: "vac", key: "EvColVac" },
    { column: "vacPct", key: "EvColVacPct" },
    { column: "es", key: "EvColEs" },
    { column: "at", key: "EvColAt" },
    { column: "svt", key: "EvColSvt" },
    { column: "scd", key: "EvColScd" },
    { column: "eact", key: "EvColEact" },
    { column: "vact", key: "EvColVact" },
];
const NUMERIC_COLUMNS: SortColumn[] = [
    "cpi", "deltaCpi", "spi", "deltaSpi", "tasks", "milestones",
    "bac", "ev", "ac", "cv", "evCpi", "evSpi", "eac", "vac", "vacPct", "es", "at", "svt", "scd", "eact", "vact",
];
const DELTA_THRESHOLD = 0.005;
const DELTA_UP = { symbol: "▲", color: "#107C10" };
const DELTA_DOWN = { symbol: "▼", color: "#C50F1F" };
const DELTA_FLAT = { symbol: "=", color: "#605E5C" };
const DELTA_EXPORT_FORMAT = "+0.00;-0.00;0.00";
const DELTA_EXPORT_COLUMNS = [4, 6];
const AMOUNT_EXPORT_FORMAT = "#,##0.00";
const INDEX_EXPORT_FORMAT = "0.00";
const MONTHS_EXPORT_FORMAT = "0.0";
const MONTH_EXPORT_FORMAT = "mmm-yy";
/** Excel number format per column index of the earned value export (the month columns also hold months when there is no date). */
const EV_EXPORT_FORMATS: Record<number, string> = {
    2: AMOUNT_EXPORT_FORMAT, 3: AMOUNT_EXPORT_FORMAT, 4: AMOUNT_EXPORT_FORMAT, 5: AMOUNT_EXPORT_FORMAT, 6: INDEX_EXPORT_FORMAT, 7: INDEX_EXPORT_FORMAT,
    8: AMOUNT_EXPORT_FORMAT, 9: AMOUNT_EXPORT_FORMAT, 10: INDEX_EXPORT_FORMAT, 11: MONTHS_EXPORT_FORMAT, 12: MONTHS_EXPORT_FORMAT,
    13: MONTHS_EXPORT_FORMAT, 14: MONTHS_EXPORT_FORMAT, 15: MONTHS_EXPORT_FORMAT, 16: MONTHS_EXPORT_FORMAT,
};
const EV_EXPORT_DATE_FORMATS: Record<number, string> = { 1: MONTH_EXPORT_FORMAT, 14: MONTH_EXPORT_FORMAT, 15: MONTH_EXPORT_FORMAT };
const GROUP_BY_KEY = "axz.scheduleDashboard.portfolioGroupBy";
const FILTERS_KEY = "axz.scheduleDashboard.portfolioFilters";
const COLUMNS_KEY = "axz.scheduleDashboard.portfolioColumns";
const NO_GROUP_STORED = "none";

function readGroupBy(): string {
    try {
        const stored = window.localStorage.getItem(GROUP_BY_KEY);
        return PORTFOLIO_DIMENSIONS.some((item) => item.key === stored) ? stored! : NO_GROUP;
    } catch {
        return NO_GROUP;
    }
}

function readColumnSet(): ColumnSet {
    try {
        return window.localStorage.getItem(COLUMNS_KEY) === "ev" ? "ev" : "schedule";
    } catch {
        return "schedule";
    }
}

function writeStorage(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Storage can be blocked by the browser; the state still works for the session.
    }
}

/** Stored filters keep only the known dimensions and string keys; invalid JSON gives no filters. */
function readFilters(): DimensionFilters {
    try {
        const parsed: unknown = JSON.parse(window.localStorage.getItem(FILTERS_KEY) ?? "{}");
        const filters: DimensionFilters = {};
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return filters;
        for (const item of PORTFOLIO_DIMENSIONS) {
            const keys = (parsed as Record<string, unknown>)[item.key];
            if (Array.isArray(keys)) filters[item.key] = keys.filter((key): key is string => typeof key === "string");
        }
        return filters;
    } catch {
        return {};
    }
}

const useStyles = makeStyles({
    section: { marginTop: "14px" },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    barRow: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" },
    barName: { flex: "0 0 36px", fontSize: "12px", fontWeight: 600 },
    bar: { display: "flex", flex: "1 1 auto", minWidth: 0, height: "28px", borderRadius: "4px", overflow: "hidden", backgroundColor: palette.headerBg },
    segment: {
        minWidth: "28px",
        padding: 0,
        font: "inherit",
        fontSize: "12px",
        fontWeight: 700,
        color: "#FFFFFF",
        border: "none",
        cursor: "pointer",
        ":hover": { filter: "brightness(0.9)" },
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.navy, outlineOffset: "-2px" },
    },
    segmentOn: { boxShadow: `inset 0 0 0 3px ${palette.navy}` },
    legend: { display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "4px", color: palette.textMuted, fontSize: "11px" },
    swatch: { display: "inline-block", width: "10px", height: "10px", marginRight: "4px", borderRadius: "2px" },
    toolbar: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "8px", minHeight: "28px" },
    toolActions: { display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: "8px" },
    filter: { fontSize: "12px", fontWeight: 600 },
    wrap: { width: "100%", overflowX: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    th: { padding: 0, backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`, textAlign: "left" },
    thNum: { textAlign: "right" },
    sortButton: {
        width: "100%",
        padding: "7px 8px",
        font: "inherit",
        fontWeight: 600,
        color: palette.text,
        backgroundColor: "transparent",
        border: "none",
        textAlign: "inherit",
        whiteSpace: "nowrap",
        cursor: "pointer",
        ":hover": { backgroundColor: palette.soft, textDecorationLine: "underline" },
    },
    td: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top" },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    row: {
        cursor: "pointer",
        ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
        ":focus-visible": { backgroundColor: palette.soft, outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
    link: { color: tokens.colorBrandForegroundLink },
    underline: { textDecorationLine: "underline" },
    filterButton: { cursor: "pointer" },
    groupBy: { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600 },
    groupRow: {
        cursor: "pointer",
        ":hover": { backgroundColor: palette.soft },
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
    groupCell: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, backgroundColor: palette.headerBg, fontWeight: 700 },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
    filterBar: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "10px", marginBottom: "12px" },
    filterItem: { display: "flex", flexDirection: "column", gap: "2px", fontSize: "12px", fontWeight: 600 },
    filterDropdown: { minWidth: "150px", maxWidth: "220px" },
});

function projectDimensions(project: ProjectItem): Record<string, DimensionValue> {
    return project.dimensions;
}

function toneOf(project: ProjectItem, metric: Metric, rules: ThresholdRules): Rag {
    const value = metric === "spi" ? project.lastSpi : project.lastCpi;
    return rag(value, ruleFor(rules, metric));
}

function earnedOf(delta: EvmDelta | null): EarnedValueRow | null {
    return delta?.latest ? earnedValueRow(delta.latest) : null;
}

/** Month index of a yyyy-MM key; the months themselves when there is no month (SCD/EAC_t of snapshots without the dates). */
function monthOrder(month: string | null, months: number | null): number | null {
    return month === null ? months : Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

function earnedSortValue(earned: EarnedValueRow | null, column: EvColumn): SortValue {
    if (!earned) return null;
    switch (column) {
        case "evCutoff": return earned.periodStart;
        case "bac": return earned.bac;
        case "ev": return earned.ev;
        case "ac": return earned.ac;
        case "cv": return earned.cv;
        case "evCpi": return earned.cpi;
        case "evSpi": return earned.spi;
        case "eac": return earned.eac;
        case "vac": return earned.vac;
        case "vacPct": return earned.vacPct;
        case "es": return earned.esMonths;
        case "at": return earned.atMonths;
        case "svt": return earned.svtMonths;
        case "scd": return monthOrder(earned.scd, earned.pdMonths);
        case "eact": return monthOrder(earned.eact, earned.eactMonths);
        default: return earned.vactMonths;
    }
}

function sortValue(row: PortfolioRow, column: SortColumn): SortValue {
    switch (column) {
        case "name": return row.project.name;
        case "finish": return row.project.finish;
        case "cutoff": return row.project.lastCutoff;
        case "cpi": return row.project.lastCpi;
        case "deltaCpi": return row.delta?.cpi ?? null;
        case "spi": return row.project.lastSpi;
        case "deltaSpi": return row.delta?.spi ?? null;
        case "tasks": return row.tasks;
        case "milestones": return row.milestones;
        default: return earnedSortValue(row.earned, column);
    }
}

function deltaStyle(value: number): { symbol: string; color: string } {
    if (value > DELTA_THRESHOLD) return DELTA_UP;
    return value < -DELTA_THRESHOLD ? DELTA_DOWN : DELTA_FLAT;
}

/** MM/yyyy of a YYYY-MM-DD day key. */
function monthLabel(dayKeyValue: string): string {
    return `${dayKeyValue.slice(5, 7)}/${dayKeyValue.slice(0, 4)}`;
}

/** Ascending order; missing values always go last whatever the direction. */
function compareRows(left: PortfolioRow, right: PortfolioRow, sort: SortState): number {
    const a = sortValue(left, sort.column);
    const b = sortValue(right, sort.column);
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    const order = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
    return sort.descending ? -order : order;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
    projects, counts, deltas, snapshots, onNeedSnapshots, rules, locale, getString, onOpenProject,
}) => {
    const styles = useStyles();
    const [filter, setFilter] = React.useState<RangeFilter | null>(null);
    const [sort, setSort] = React.useState<SortState>({ column: "name", descending: false });
    const [hoveredRow, setHoveredRow] = React.useState<string | null>(null);
    const [groupKey, setGroupKey] = React.useState<string>(readGroupBy);
    const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
    const [columnSet, setColumnSet] = React.useState<ColumnSet>(readColumnSet);
    const spanish = locale.toLowerCase().startsWith("es");
    const unassignedLabel = spanish ? "(Sin asignar)" : "(Unassigned)";
    const dash = getString("Dash");
    const whole = (value: number | null): string => formatNumber(locale, value, 0, dash);
    const index = (value: number | null): string => formatNumber(locale, value, 2, dash);
    const day = (value: string | null): string => formatDay(locale, value, dash);
    const months = (value: number | null): string => formatNumber(locale, value, 1, dash);
    const signedMonths = (value: number | null): string => formatSigned(locale, value, 1, dash);
    const percent = (value: number | null): string => (value === null ? dash : `${formatSigned(locale, value, 2, dash)} %`);
    const month = (value: string | null): string => formatMonthShort(locale, value, dash);

    const [storedFilters, setStoredFilters] = React.useState<DimensionFilters>(readFilters);
    // Option counts use the whole list; everything else in the Schedule view works on the list filtered by dimensions.
    const optionsByDimension = React.useMemo(
        () => PORTFOLIO_DIMENSIONS.map((item) => ({ item, options: dimensionOptions(projects, item.key, projectDimensions) })),
        [projects],
    );
    // Stored values that no longer exist in the data are ignored (the stored copy is only rewritten when the user changes a filter).
    const dimensionFilters = React.useMemo<DimensionFilters>(() => {
        const effective: DimensionFilters = {};
        for (const { item, options } of optionsByDimension) {
            const keys = (storedFilters[item.key] ?? []).filter((key) => options.some((option) => option.key === key));
            if (keys.length > 0) effective[item.key] = keys;
        }
        return effective;
    }, [optionsByDimension, storedFilters]);
    const dimensionFilterActive = Object.keys(dimensionFilters).length > 0;
    const scoped = React.useMemo(() => applyDimensionFilters(projects, dimensionFilters, projectDimensions), [projects, dimensionFilters]);
    const updateFilters = (next: DimensionFilters): void => {
        setStoredFilters(next);
        writeStorage(FILTERS_KEY, JSON.stringify(next));
    };
    const selectDimension = (dimKey: string, keys: string[]): void => {
        const next = { ...dimensionFilters, [dimKey]: keys };
        if (keys.length === 0) delete next[dimKey];
        updateFilters(next);
    };

    const rows = React.useMemo<PortfolioRow[]>(() => scoped.map((project) => ({
        project,
        tasks: counts ? counts.get(project.id)?.tasks ?? 0 : null,
        milestones: counts ? counts.get(project.id)?.milestones ?? 0 : null,
        delta: deltas?.get(project.id) ?? null,
        earned: earnedOf(deltas?.get(project.id) ?? null),
    })), [scoped, counts, deltas]);

    const ranges = METRICS.map((metric) => {
        const tally: Record<Rag, number> = { green: 0, amber: 0, red: 0, neutral: 0 };
        for (const project of scoped) tally[toneOf(project, metric, rules)]++;
        return { metric, tally };
    });

    const visible = React.useMemo(() => {
        const matches = filter ? rows.filter((row) => toneOf(row.project, filter.metric, rules) === filter.tone) : rows;
        return [...matches].sort((a, b) => compareRows(a, b, sort) || a.project.name.localeCompare(b.project.name));
    }, [rows, filter, sort, rules]);

    const dimension = PORTFOLIO_DIMENSIONS.find((item) => item.key === groupKey) ?? null;
    const groups = React.useMemo(
        () => (dimension ? groupProjects(visible, (row) => row.project.dimensions[dimension.key] ?? null) : null),
        [visible, dimension],
    );
    // The latest snapshot of each project is only needed (and loaded, once) when a grouping is chosen.
    React.useEffect(() => {
        if (dimension) onNeedSnapshots();
    }, [dimension?.key]);
    const lastSnapshots = React.useMemo(() => (snapshots ? lastSnapshotByProject(snapshots) : null), [snapshots]);
    const summaries = React.useMemo(() => {
        if (!groups) return null;
        return new Map<string, GroupSummary>(groups.map((group) => [group.key, groupSummary(group.projects.map((row) => ({
            id: row.project.id,
            lastSpi: row.project.lastSpi,
            lastCpi: row.project.lastCpi,
            lastCutoff: row.project.lastCutoff,
            tasks: row.tasks,
            milestones: row.milestones,
        })), lastSnapshots)]));
    }, [groups, lastSnapshots]);
    const earnedSummaries = React.useMemo(() => {
        if (!groups || columnSet !== "ev") return null;
        return new Map<string, EarnedValueGroup>(groups.map((group) => [group.key, earnedValueGroup(group.projects.map((row) => row.earned))]));
    }, [groups, columnSet]);
    const changeColumns = (value: ColumnSet): void => {
        setColumnSet(value);
        writeStorage(COLUMNS_KEY, value);
        const allowed: SortColumn[] = value === "ev" ? EV_COLUMNS.map((item) => item.column) : SCHEDULE_COLUMNS;
        setSort((current) => (allowed.includes(current.column) ? current : { column: "name", descending: false }));
    };
    const changeGroup = (value: string): void => {
        setGroupKey(value);
        writeStorage(GROUP_BY_KEY, value === NO_GROUP ? NO_GROUP_STORED : value);
        setCollapsed(new Set());
    };
    const toggleGroup = (key: string): void => {
        setCollapsed((current) => {
            const next = new Set(current);
            if (!next.delete(key)) next.add(key);
            return next;
        });
    };

    const sumOf = (pick: (row: PortfolioRow) => number | null): string => (counts ? whole(rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0)) : dash);
    const unsnapshotted = scoped.filter((project) => project.lastCutoff === null).length;
    const cards: KpiItem[] = [
        { label: getString("PortfolioProjects"), value: whole(scoped.length), tone: "neutral", help: getString("CardHelpPfProjects") },
        { label: getString("KpiOverdueTasks"), value: sumOf((row) => row.tasks), tone: "neutral", help: getString("CardHelpPfTasks") },
        { label: getString("KpiOverdueMilestones"), value: sumOf((row) => row.milestones), tone: "neutral", help: getString("CardHelpPfMilestones") },
        { label: getString("PortfolioNoSnapshot"), value: whole(unsnapshotted), tone: unsnapshotted > 0 ? "amber" : "green", help: getString("CardHelpPfNoSnapshot") },
    ];

    const toneName = (tone: Rag): string => getString(TONE_KEYS[tone]);
    const metricName = (metric: Metric): string => metric.toUpperCase();
    const toggle = (metric: Metric, tone: Rag): void => {
        setFilter((current) => (current && current.metric === metric && current.tone === tone ? null : { metric, tone }));
    };
    const sortBy = (column: SortColumn): void => {
        setSort((current) => ({ column, descending: current.column === column ? !current.descending : false }));
    };

    const columns: { column: SortColumn; label: string }[] = [
        { column: "name", label: getString("ColProject") },
        { column: "finish", label: getString("ColEnd") },
        { column: "cutoff", label: getString("ColLastCutoff") },
        { column: "cpi", label: "CPI" },
        { column: "deltaCpi", label: getString("DeltaCpi") },
        { column: "spi", label: "SPI" },
        { column: "deltaSpi", label: getString("DeltaSpi") },
        { column: "tasks", label: getString("KpiOverdueTasks") },
        { column: "milestones", label: getString("KpiOverdueMilestones") },
    ];
    const evColumns = EV_COLUMNS.map((item) => ({ column: item.column, label: getString(item.key) }));
    const activeColumns = columnSet === "ev" ? evColumns : columns;
    const groupLabel = (key: string, name: string): string => (key === UNASSIGNED_KEY ? unassignedLabel : name || dash);

    const exportTable = (): void => {
        const exported = groups ? groups.flatMap((group) => group.projects) : visible;
        const lead = dimension && groups ? {
            header: spanish ? dimension.labelEs : dimension.labelEn,
            values: groups.flatMap((group) => group.projects.map(() => groupLabel(group.key, group.name))),
        } : undefined;
        if (columnSet === "ev") {
            const monthDate = (value: string | null): Date | null => (value === null ? null : dayDate(`${value.slice(0, 7)}-01`));
            const evLines = exported.map(({ project, earned }) => (earned ? [
                project.name, monthDate(earned.periodStart), roundedNumber(earned.bac), roundedNumber(earned.ev), roundedNumber(earned.ac),
                roundedNumber(earned.cv), roundedNumber(earned.cpi), roundedNumber(earned.spi), roundedNumber(earned.eac), roundedNumber(earned.vac),
                roundedNumber(earned.vacPct), roundedNumber(earned.esMonths), roundedNumber(earned.atMonths), roundedNumber(earned.svtMonths),
                earned.scd !== null ? monthDate(earned.scd) : roundedNumber(earned.pdMonths),
                earned.eact !== null ? monthDate(earned.eact) : roundedNumber(earned.eactMonths),
                roundedNumber(earned.vactMonths),
            ] : [project.name, ...evColumns.slice(1).map(() => null)]));
            downloadXlsx(
                exportFileName(getString("FilePortfolio"), EV_FILE_KIND), getString("FilePortfolio"), evColumns.map((item) => item.label),
                evLines, EV_EXPORT_FORMATS, lead, EV_EXPORT_DATE_FORMATS,
            );
            return;
        }
        const header = columns.map((item) => item.label);
        const lines = exported.map(({ project, tasks, milestones, delta }) => [
            project.name, dayDate(project.finish), dayDate(project.lastCutoff),
            roundedNumber(project.lastCpi), roundedNumber(delta?.cpi ?? null), roundedNumber(project.lastSpi), roundedNumber(delta?.spi ?? null),
            tasks, milestones,
        ]);
        const formats: Record<number, string> = {};
        for (const index of DELTA_EXPORT_COLUMNS) formats[index] = DELTA_EXPORT_FORMAT;
        downloadXlsx(exportFileName(getString("FilePortfolio"), FILE_KIND), getString("FilePortfolio"), header, lines, formats, lead);
    };

    const deltaCell = (value: number | null, previousMonth: string | null): JSX.Element => {
        if (value === null) return <span>{dash}</span>;
        const style = deltaStyle(value);
        const title = previousMonth ? `${getString("DeltaTooltip")} (${monthLabel(previousMonth)})` : getString("DeltaTooltip");
        return <span title={title} style={{ color: style.color, fontWeight: 600 }}>{`${style.symbol} ${index(style === DELTA_FLAT ? 0 : value)}`}</span>;
    };

    const cell = (value: string, tone?: Rag): JSX.Element => (
        <span style={tone && tone !== "neutral" ? { color: toneColor(tone), fontWeight: 600 } : undefined}>{value}</span>
    );

    const rowShell = (project: PortfolioRow["project"], cells: JSX.Element): JSX.Element => (
        <tr
            key={project.id}
            className={styles.row}
            tabIndex={0}
            onMouseEnter={() => setHoveredRow(project.id)}
            onMouseLeave={() => setHoveredRow(null)}
            onClick={() => onOpenProject(project.id)}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.preventDefault();
                    onOpenProject(project.id);
                }
            }}
        >
            <td className={hoveredRow === project.id ? `${styles.td} ${styles.link} ${styles.underline}` : `${styles.td} ${styles.link}`} data-link="true">
                {project.name || dash}
            </td>
            {cells}
        </tr>
    );

    const projectRow = ({ project, tasks, milestones, delta }: PortfolioRow): JSX.Element => rowShell(project, (
        <>
            <td className={styles.td}>{day(project.finish)}</td>
            <td className={styles.td}>{day(project.lastCutoff)}</td>
            <td className={`${styles.td} ${styles.num}`}>{cell(index(project.lastCpi), toneOf(project, "cpi", rules))}</td>
            <td className={`${styles.td} ${styles.num}`}>{deltaCell(delta?.cpi ?? null, delta?.previousMonth ?? null)}</td>
            <td className={`${styles.td} ${styles.num}`}>{cell(index(project.lastSpi), toneOf(project, "spi", rules))}</td>
            <td className={`${styles.td} ${styles.num}`}>{deltaCell(delta?.spi ?? null, delta?.previousMonth ?? null)}</td>
            <td className={`${styles.td} ${styles.num}`}>{whole(tasks)}</td>
            <td className={`${styles.td} ${styles.num}`}>{whole(milestones)}</td>
        </>
    ));

    /** SCD / EAC_t as month; the duration in months when the snapshot has no month date. */
    const endMonthCell = (monthKey: string | null, monthCount: number | null): JSX.Element => {
        if (monthKey !== null || monthCount === null) return <span>{month(monthKey)}</span>;
        return <span title={getString("EvMonthsHint")}>{fill(getString("EvMonthsValue"), months(monthCount))}</span>;
    };

    const earnedRow = ({ project, earned }: PortfolioRow): JSX.Element => {
        const numeric = `${styles.td} ${styles.num}`;
        if (!earned) {
            return rowShell(project, <>{evColumns.slice(1).map((item) => <td key={item.column} className={numeric}>{dash}</td>)}</>);
        }
        const tones = earnedValueTones(earned, rules);
        const cutoffTitle = earned.cutoff ? fill(getString("EvCutoffHint"), day(earned.cutoff)) : undefined;
        const noAcTitle = earned.noActualCost ? getString("EvNoActualCostHint") : undefined;
        const noAcMark = <span style={{ color: palette.textMuted }}>{dash} ⚠</span>;
        return rowShell(project, (
            <>
                <td className={styles.td} title={cutoffTitle}>{month(earned.periodStart)}</td>
                <td className={numeric}>{whole(earned.bac)}</td>
                <td className={numeric}>{whole(earned.ev)}</td>
                <td className={numeric}>{whole(earned.ac)}</td>
                <td className={numeric}>{cell(whole(earned.cv), tones.cv)}</td>
                <td className={numeric}>{cell(index(earned.cpi), tones.cpi)}</td>
                <td className={numeric}>{cell(index(earned.spi), tones.spi)}</td>
                <td className={numeric} title={noAcTitle}>{earned.noActualCost ? noAcMark : whole(earned.eac)}</td>
                <td className={numeric} title={noAcTitle}>{earned.noActualCost ? noAcMark : whole(earned.vac)}</td>
                <td className={numeric} title={noAcTitle}>{earned.noActualCost ? noAcMark : cell(percent(earned.vacPct), tones.vacPct)}</td>
                <td className={numeric}>{months(earned.esMonths)}</td>
                <td className={numeric}>{months(earned.atMonths)}</td>
                <td className={numeric}>{cell(signedMonths(earned.svtMonths), tones.svt)}</td>
                <td className={numeric}>{endMonthCell(earned.scd, earned.pdMonths)}</td>
                <td className={numeric}>{endMonthCell(earned.eact, earned.eactMonths)}</td>
                <td className={numeric}>{cell(signedMonths(earned.vactMonths), tones.vact)}</td>
            </>
        ));
    };

    /** Group row of the earned value view: amounts added up, CPI/SPI weighted, months left empty (never averaged). */
    const earnedGroupCells = (key: string, name: string, size: number, open: boolean, summary: EarnedValueGroup | null): JSX.Element => {
        const head = `${open ? "▼" : "▶"} ${groupLabel(key, name)} (${size})`;
        if (!summary) return <td className={styles.groupCell} colSpan={evColumns.length}>{head}</td>;
        const numeric = `${styles.groupCell} ${styles.num}`;
        const title = getString("EvGroupHint");
        const tones = earnedValueTones({ ...summary, svtMonths: null, vactMonths: null, ev: summary.cvEv }, rules);
        const missing = size - summary.withSnapshot;
        return (
            <>
                <td className={styles.groupCell}>
                    {head}
                    {missing > 0 ? (
                        <span style={{ marginLeft: "6px", color: palette.textMuted, fontSize: "11px", fontWeight: 400 }}>
                            {fill(getString("EvGroupNoSnapshot"), String(missing))}
                        </span>
                    ) : null}
                    {summary.withoutActualCost > 0 ? (
                        <span style={{ marginLeft: "6px", color: palette.textMuted, fontSize: "11px", fontWeight: 400 }} title={getString("EvNoActualCostHint")}>
                            {fill(getString("EvGroupNoActualCost"), String(summary.withoutActualCost))}
                        </span>
                    ) : null}
                </td>
                <td className={styles.groupCell} />
                <td className={numeric} title={title}>{whole(summary.bac)}</td>
                <td className={numeric} title={title}>{whole(summary.ev)}</td>
                <td className={numeric} title={title}>{whole(summary.ac)}</td>
                <td className={numeric} title={title}>{cell(whole(summary.cv), tones.cv)}</td>
                <td className={numeric} title={title}>{cell(index(summary.cpi), tones.cpi)}</td>
                <td className={numeric} title={title}>{cell(index(summary.spi), tones.spi)}</td>
                <td className={numeric} title={title}>{whole(summary.eac)}</td>
                <td className={numeric} title={title}>{whole(summary.vac)}</td>
                <td className={numeric} title={title}>{cell(percent(summary.vacPct), tones.vacPct)}</td>
                {["es", "at", "svt", "scd", "eact", "vact"].map((column) => <td key={column} className={styles.groupCell} />)}
            </>
        );
    };

    const groupCells = (key: string, name: string, size: number, open: boolean, summary: GroupSummary | null): JSX.Element => {
        const head = `${open ? "▼" : "▶"} ${groupLabel(key, name)} (${size})`;
        const numeric = `${styles.groupCell} ${styles.num}`;
        if (!summary) return <td className={styles.groupCell} colSpan={columns.length}>{head}</td>;
        const weighted = spanish
            ? `Ponderado ΣEV/ΣPV (ΣEV/ΣAC) del último snapshot · ${summary.projectsWithSnapshot} de ${summary.count} proyectos`
            : `Weighted ΣEV/ΣPV (ΣEV/ΣAC) of last snapshot · ${summary.projectsWithSnapshot} of ${summary.count} projects`;
        const approximate = spanish ? "Media simple del último corte (snapshots no disponibles)" : "Simple average of last cutoff (snapshots not available)";
        const title = summary.approx ? approximate : weighted;
        const indexCell = (metric: Metric, value: number | null): JSX.Element => {
            const text = value === null ? dash : `${summary.approx ? "≈" : ""}${index(value)}`;
            return <td className={numeric} title={title}>{cell(text, rag(value, ruleFor(rules, metric)))}</td>;
        };
        const missing = spanish ? `· ${summary.withoutCutoff} sin corte EVM` : `· ${summary.withoutCutoff} without EVM cutoff`;
        const total = (value: number): string => (counts ? whole(value) : dash);
        return (
            <>
                <td className={styles.groupCell}>
                    {head}
                    {summary.withoutCutoff > 0 ? (
                        <span style={{ marginLeft: "6px", color: palette.textMuted, fontSize: "11px", fontWeight: 400 }}>{missing}</span>
                    ) : null}
                </td>
                <td className={styles.groupCell} />
                <td className={styles.groupCell} />
                {indexCell("cpi", summary.cpi)}
                <td className={styles.groupCell} />
                {indexCell("spi", summary.spi)}
                <td className={styles.groupCell} />
                <td className={numeric}>{total(summary.overdueTasks)}</td>
                <td className={numeric}>{total(summary.overdueMilestones)}</td>
            </>
        );
    };

    const bodyRow = columnSet === "ev" ? earnedRow : projectRow;

    return (
        <div>
            <div className={styles.filterBar}>
                {optionsByDimension.map(({ item, options }) => {
                    const label = spanish ? item.labelEs : item.labelEn;
                    const selectedKeys = dimensionFilters[item.key] ?? [];
                    const optionLabel = (key: string, name: string): string => (key === UNASSIGNED_KEY ? unassignedLabel : name || dash);
                    const single = selectedKeys.length === 1 ? options.find((option) => option.key === selectedKeys[0]) : undefined;
                    let shown = spanish ? "Todos" : "All";
                    if (selectedKeys.length > 1 || (selectedKeys.length === 1 && !single)) {
                        shown = spanish ? `${selectedKeys.length} seleccionados` : `${selectedKeys.length} selected`;
                    } else if (single) {
                        shown = optionLabel(single.key, single.name);
                    }
                    return (
                        <label key={item.key} className={styles.filterItem}>
                            {label}
                            <Dropdown
                                multiselect
                                inlinePopup
                                size="small"
                                className={styles.filterDropdown}
                                aria-label={label}
                                value={shown}
                                selectedOptions={selectedKeys}
                                onOptionSelect={(_event, data) => selectDimension(item.key, data.selectedOptions)}
                            >
                                {options.map((option) => {
                                    const text = `${optionLabel(option.key, option.name)} (${option.count})`;
                                    return <Option key={option.key} value={option.key} text={text}>{text}</Option>;
                                })}
                            </Dropdown>
                        </label>
                    );
                })}
                <Button size="small" disabled={!dimensionFilterActive} onClick={() => updateFilters({})}>
                    {spanish ? "Limpiar filtros" : "Clear filters"}
                </Button>
            </div>
            <KpiGrid items={cards} />
            <section className={styles.section}>
                <h3 className={styles.label}>{getString("RangeTitle")}</h3>
                <div className={styles.box}>
                    {ranges.map(({ metric, tally }) => (
                        <div key={metric} className={styles.barRow}>
                            <span className={styles.barName}>{metricName(metric)}</span>
                            <div className={styles.bar}>
                                {TONES.filter((tone) => tally[tone] > 0).map((tone) => {
                                    const active = filter?.metric === metric && filter.tone === tone;
                                    const title = `${metricName(metric)} ${toneName(tone)}: ${tally[tone]}`;
                                    return (
                                        <button
                                            key={tone}
                                            type="button"
                                            className={active ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
                                            style={{ flexGrow: tally[tone], flexBasis: 0, backgroundColor: toneColor(tone) }}
                                            title={`${title} · ${getString("ClickToFilter")}`}
                                            aria-label={title}
                                            aria-pressed={active}
                                            onClick={() => toggle(metric, tone)}
                                        >
                                            {tally[tone]}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                    <div className={styles.legend}>
                        {TONES.map((tone) => (
                            <span key={tone}><span className={styles.swatch} style={{ backgroundColor: toneColor(tone) }} />{toneName(tone)}</span>
                        ))}
                    </div>
                </div>
            </section>
            <section className={styles.section}>
                <h3 className={styles.label}>{getString("PortfolioTable")}</h3>
                <div className={styles.box}>
                    <div className={styles.toolbar}>
                        {filter ? (
                            <Button size="small" appearance="subtle" className={`${styles.filter} ${styles.filterButton}`} onClick={() => setFilter(null)}>
                                {`${fill(getString("FilterLabel"), metricName(filter.metric), toneName(filter.tone))} ✕`}
                            </Button>
                        ) : <span />}
                        <div className={styles.toolActions}>
                            <div className={styles.groupBy} role="group" aria-label={getString("ColumnsLabel")}>
                                {getString("ColumnsLabel")}
                                <Button
                                    size="small"
                                    appearance={columnSet === "schedule" ? "primary" : "secondary"}
                                    aria-pressed={columnSet === "schedule"}
                                    onClick={() => changeColumns("schedule")}
                                >
                                    {getString("ColumnsSchedule")}
                                </Button>
                                <Button
                                    size="small"
                                    appearance={columnSet === "ev" ? "primary" : "secondary"}
                                    aria-pressed={columnSet === "ev"}
                                    onClick={() => changeColumns("ev")}
                                >
                                    {getString("ColumnsEarnedValue")}
                                </Button>
                            </div>
                            <label className={styles.groupBy}>
                                {spanish ? "Agrupar por" : "Group by"}
                                <Select size="small" value={groupKey} onChange={(_event, data) => changeGroup(data.value)}>
                                    <option value={NO_GROUP}>{spanish ? "Ninguno" : "None"}</option>
                                    {PORTFOLIO_DIMENSIONS.map((item) => (
                                        <option key={item.key} value={item.key}>{spanish ? item.labelEs : item.labelEn}</option>
                                    ))}
                                </Select>
                            </label>
                            <Button size="small" icon={<DownloadIcon />} title={getString("ExportHint")} disabled={visible.length === 0} onClick={exportTable}>
                                {getString("Export")}
                            </Button>
                        </div>
                    </div>
                    {visible.length === 0 ? (
                        <p className={styles.empty}>
                            {dimensionFilterActive || filter
                                ? (spanish ? "Ningún proyecto cumple los filtros" : "No projects match the filters")
                                : getString("NoMatches")}
                        </p>
                    ) : (
                        <div className={styles.wrap}>
                            <table className={styles.table}>
                                <thead>
                                    <tr>
                                        {activeColumns.map((item) => {
                                            const numeric = NUMERIC_COLUMNS.includes(item.column);
                                            const active = sort.column === item.column;
                                            return (
                                                <th
                                                    key={item.column}
                                                    className={numeric ? `${styles.th} ${styles.thNum}` : styles.th}
                                                    aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                                                >
                                                    <button type="button" className={styles.sortButton} onClick={() => sortBy(item.column)}>
                                                        {item.label}{active ? (sort.descending ? " ▼" : " ▲") : ""}
                                                    </button>
                                                </th>
                                            );
                                        })}
                                    </tr>
                                </thead>
                                <tbody>
                                    {groups === null ? visible.map(bodyRow) : groups.map((group) => {
                                        const open = !collapsed.has(group.key);
                                        return (
                                            <React.Fragment key={group.key}>
                                                <tr
                                                    className={styles.groupRow}
                                                    tabIndex={0}
                                                    aria-expanded={open}
                                                    onClick={() => toggleGroup(group.key)}
                                                    onKeyDown={(event) => {
                                                        if (event.key === "Enter" || event.key === " ") {
                                                            event.preventDefault();
                                                            toggleGroup(group.key);
                                                        }
                                                    }}
                                                >
                                                    {columnSet === "ev"
                                                        ? earnedGroupCells(group.key, group.name, group.projects.length, open, earnedSummaries?.get(group.key) ?? null)
                                                        : groupCells(group.key, group.name, group.projects.length, open, summaries?.get(group.key) ?? null)}
                                                </tr>
                                                {open ? group.projects.map(bodyRow) : null}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
};
