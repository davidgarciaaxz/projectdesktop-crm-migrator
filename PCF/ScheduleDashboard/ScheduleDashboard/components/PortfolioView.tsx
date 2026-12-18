import * as React from "react";
import { Button, Dropdown, Option, Select, makeStyles, tokens } from "@fluentui/react-components";
import { EvmDelta, OverdueCounts } from "../api";
import {
    DimensionFilters, DimensionValue, PORTFOLIO_DIMENSIONS, UNASSIGNED_KEY, applyDimensionFilters, dimensionOptions, groupProjects,
} from "../dimensions";
import { dayDate, downloadXlsx, exportFileName, roundedNumber } from "../excel";
import { ThresholdRules, rag, ruleFor } from "../thresholds";
import { Rag, fill } from "../util";
import { DownloadIcon } from "./DownloadIcon";
import { formatDay, formatNumber } from "./format";
import { HelpDialog } from "./HelpDialog";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { palette, toneColor } from "./palette";
import { ProjectItem } from "./ProjectList";

type Metric = "spi" | "cpi";
type SortColumn = "name" | "finish" | "cutoff" | "cpi" | "deltaCpi" | "spi" | "deltaSpi" | "tasks" | "milestones";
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
}

interface PortfolioViewProps {
    projects: ProjectItem[];
    /** Overdue counters per project id. Null while loading or when they could not be read. */
    counts: Map<string, OverdueCounts> | null;
    /** CPI/SPI change versus the previous EVM snapshot per project id. Null while loading or when the query failed. */
    deltas: Map<string, EvmDelta> | null;
    rules: ThresholdRules;
    locale: string;
    getString: (key: string) => string;
    onOpenProject: (id: string) => void;
}

const METRICS: Metric[] = ["spi", "cpi"];
const TONES: Rag[] = ["green", "amber", "red", "neutral"];
const TONE_KEYS: Record<Rag, string> = { green: "RangeGreen", amber: "RangeAmber", red: "RangeRed", neutral: "RangeNone" };
const FILE_KIND = "Schedule";
const NO_GROUP = "";
const NUMERIC_COLUMNS: SortColumn[] = ["cpi", "deltaCpi", "spi", "deltaSpi", "tasks", "milestones"];
const DELTA_THRESHOLD = 0.005;
const DELTA_UP = { symbol: "▲", color: "#107C10" };
const DELTA_DOWN = { symbol: "▼", color: "#C50F1F" };
const DELTA_FLAT = { symbol: "=", color: "#605E5C" };
const DELTA_EXPORT_FORMAT = "+0.00;-0.00;0.00";
const DELTA_EXPORT_COLUMNS = [4, 6];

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
    toolActions: { display: "flex", alignItems: "center", gap: "8px" },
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
        default: return row.milestones;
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

export const PortfolioView: React.FC<PortfolioViewProps> = ({ projects, counts, deltas, rules, locale, getString, onOpenProject }) => {
    const styles = useStyles();
    const [filter, setFilter] = React.useState<RangeFilter | null>(null);
    const [sort, setSort] = React.useState<SortState>({ column: "name", descending: false });
    const [hoveredRow, setHoveredRow] = React.useState<string | null>(null);
    const [groupKey, setGroupKey] = React.useState<string>(NO_GROUP);
    const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
    const spanish = locale.toLowerCase().startsWith("es");
    const unassignedLabel = spanish ? "(Sin asignar)" : "(Unassigned)";
    const dash = getString("Dash");
    const whole = (value: number | null): string => formatNumber(locale, value, 0, dash);
    const index = (value: number | null): string => formatNumber(locale, value, 2, dash);
    const day = (value: string | null): string => formatDay(locale, value, dash);

    const [dimensionFilters, setDimensionFilters] = React.useState<DimensionFilters>({});
    const dimensionFilterActive = Object.values(dimensionFilters).some((keys) => keys.length > 0);
    // Option counts use the whole list; everything else in the Schedule view works on the list filtered by dimensions.
    const optionsByDimension = React.useMemo(
        () => PORTFOLIO_DIMENSIONS.map((item) => ({ item, options: dimensionOptions(projects, item.key, projectDimensions) })),
        [projects],
    );
    const scoped = React.useMemo(() => applyDimensionFilters(projects, dimensionFilters, projectDimensions), [projects, dimensionFilters]);
    const selectDimension = (dimKey: string, keys: string[]): void => setDimensionFilters((current) => ({ ...current, [dimKey]: keys }));

    const rows = React.useMemo<PortfolioRow[]>(() => scoped.map((project) => ({
        project,
        tasks: counts ? counts.get(project.id)?.tasks ?? 0 : null,
        milestones: counts ? counts.get(project.id)?.milestones ?? 0 : null,
        delta: deltas?.get(project.id) ?? null,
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
    const changeGroup = (value: string): void => {
        setGroupKey(value);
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
        { label: getString("PortfolioProjects"), value: whole(scoped.length), tone: "neutral" },
        { label: getString("KpiOverdueTasks"), value: sumOf((row) => row.tasks), tone: "neutral" },
        { label: getString("KpiOverdueMilestones"), value: sumOf((row) => row.milestones), tone: "neutral" },
        { label: getString("PortfolioNoSnapshot"), value: whole(unsnapshotted), tone: unsnapshotted > 0 ? "amber" : "green" },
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

    const exportTable = (): void => {
        const header = columns.map((item) => item.label);
        const lines = visible.map(({ project, tasks, milestones, delta }) => [
            project.name, dayDate(project.finish), dayDate(project.lastCutoff),
            roundedNumber(project.lastCpi), roundedNumber(delta?.cpi ?? null), roundedNumber(project.lastSpi), roundedNumber(delta?.spi ?? null),
            tasks, milestones,
        ]);
        const formats: Record<number, string> = {};
        for (const index of DELTA_EXPORT_COLUMNS) formats[index] = DELTA_EXPORT_FORMAT;
        downloadXlsx(exportFileName(getString("FilePortfolio"), FILE_KIND), getString("FilePortfolio"), header, lines, formats);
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

    const projectRow = ({ project, tasks, milestones, delta }: PortfolioRow): JSX.Element => (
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
            <td className={styles.td}>{day(project.finish)}</td>
            <td className={styles.td}>{day(project.lastCutoff)}</td>
            <td className={`${styles.td} ${styles.num}`}>{cell(index(project.lastCpi), toneOf(project, "cpi", rules))}</td>
            <td className={`${styles.td} ${styles.num}`}>{deltaCell(delta?.cpi ?? null, delta?.previousMonth ?? null)}</td>
            <td className={`${styles.td} ${styles.num}`}>{cell(index(project.lastSpi), toneOf(project, "spi", rules))}</td>
            <td className={`${styles.td} ${styles.num}`}>{deltaCell(delta?.spi ?? null, delta?.previousMonth ?? null)}</td>
            <td className={`${styles.td} ${styles.num}`}>{whole(tasks)}</td>
            <td className={`${styles.td} ${styles.num}`}>{whole(milestones)}</td>
        </tr>
    );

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
                <Button size="small" disabled={!dimensionFilterActive} onClick={() => setDimensionFilters({})}>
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
                            <label className={styles.groupBy}>
                                {spanish ? "Agrupar por" : "Group by"}
                                <Select size="small" value={groupKey} onChange={(_event, data) => changeGroup(data.value)}>
                                    <option value={NO_GROUP}>{spanish ? "Ninguno" : "None"}</option>
                                    {PORTFOLIO_DIMENSIONS.map((item) => (
                                        <option key={item.key} value={item.key}>{spanish ? item.labelEs : item.labelEn}</option>
                                    ))}
                                </Select>
                            </label>
                            <HelpDialog getString={getString} />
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
                                        {columns.map((item) => {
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
                                    {groups === null ? visible.map(projectRow) : groups.map((group) => {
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
                                                    <td className={styles.groupCell} colSpan={columns.length}>
                                                        {`${open ? "▼" : "▶"} ${group.key === UNASSIGNED_KEY ? unassignedLabel : group.name || dash} (${group.projects.length})`}
                                                    </td>
                                                </tr>
                                                {open ? group.projects.map(projectRow) : null}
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
