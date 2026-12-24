import * as React from "react";
import { Button, Input, Select, Tooltip, makeStyles, tokens } from "@fluentui/react-components";
import { OverdueCounts } from "../api";
import { DimensionValue } from "../dimensions";
import { ThresholdRules, rag, ruleFor } from "../thresholds";
import { palette, toneColor } from "./palette";

export interface ProjectItem {
    id: string;
    name: string;
    /** Finish day (YYYY-MM-DD, local calendar); null when the view does not include it or it is empty. */
    finish: string | null;
    /** Last EVM snapshot indexes; null when the view does not include them or they are empty. */
    lastCpi: number | null;
    lastSpi: number | null;
    /** Cutoff day of the last EVM snapshot; null when the view does not include it or it is empty. */
    lastCutoff: string | null;
    /** Lookup value per portfolio dimension key; null when the view does not include the column or it is empty. */
    dimensions: Record<string, DimensionValue>;
}

export type SortKey = "name" | "overdueTasks" | "overdueMilestones" | "spi" | "cpi";

const SORT_KEYS: SortKey[] = ["name", "overdueTasks", "overdueMilestones", "spi", "cpi"];

export interface ProjectListLabels {
    title: string;
    /** Fixed portfolio entry, already formatted ("All projects (N)"). */
    allProjects: string;
    search: string;
    empty: string;
    noMatches: string;
    loadingMore: string;
    endOf: (finish: string | null) => string;
    dash: string;
    refresh: string;
    sortBy: string;
    sortOptions: Record<SortKey, string>;
    overdueTasks: (count: number) => string;
    overdueMilestones: (count: number) => string;
    collapse: string;
    expand: string;
}

interface ProjectListProps {
    projects: ProjectItem[];
    selectedId: string | null;
    /** True while the portfolio entry is the selected one. */
    portfolio: boolean;
    loadingMore: boolean;
    labels: ProjectListLabels;
    /** Overdue counters per project id. Null while loading or when they could not be read: no chips are shown. */
    counts: Map<string, OverdueCounts> | null;
    loadingCounts: boolean;
    rules: ThresholdRules;
    onRefresh: () => void;
    onSelect: (id: string) => void;
    onSelectPortfolio: () => void;
    collapsed: boolean;
    onToggleCollapsed: () => void;
    /** Name of the selected project, shown vertically in the collapsed strip. */
    selectedName: string;
}

const useStyles = makeStyles({
    column: {
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        flex: "0 0 auto",
        width: "320px",
        minHeight: 0,
        height: "100%",
        padding: "12px",
        overflow: "hidden",
        backgroundColor: palette.card,
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderRightColor: palette.border,
        transitionProperty: "width, padding",
        transitionDuration: "150ms",
        "@media (prefers-reduced-motion: reduce)": { transitionDuration: "0s" },
    },
    columnCollapsed: { width: "32px", padding: "4px 0", alignItems: "center", cursor: "pointer" },
    body: { display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: "294px" },
    bodyHidden: { display: "none" },
    stripName: {
        marginTop: "8px",
        writingMode: "vertical-rl",
        flex: "0 1 auto",
        minHeight: 0,
        maxHeight: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        color: palette.text,
        fontSize: "13px",
        fontWeight: 600,
    },
    headerActions: { display: "flex", alignItems: "center", gap: "4px" },
    header: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", margin: "0 0 8px" },
    title: { margin: 0, color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    list: { flex: "1 1 auto", minHeight: 0, overflowY: "auto", margin: "8px 0 0", padding: 0, listStyleType: "none" },
    item: {
        display: "block",
        width: "100%",
        boxSizing: "border-box",
        padding: "8px 10px",
        textAlign: "left",
        font: "inherit",
        color: palette.text,
        backgroundColor: "transparent",
        border: "none",
        borderLeftWidth: "3px",
        borderLeftStyle: "solid",
        borderLeftColor: "transparent",
        borderRadius: "4px",
        cursor: "pointer",
        ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    },
    selected: { backgroundColor: palette.soft, borderLeftColor: palette.teal, ":hover": { backgroundColor: palette.soft } },
    name: { display: "block", fontSize: "13px", fontWeight: 600, overflowWrap: "anywhere" },
    underline: { textDecorationLine: "underline" },
    finish: { display: "block", marginTop: "2px", color: palette.textMuted, fontSize: "11px" },
    sort: { marginTop: "8px" },
    all: {
        display: "flex",
        alignItems: "center",
        gap: "8px",
        marginTop: "8px",
        fontWeight: 700,
        color: palette.tealText,
        borderTopWidth: "1px",
        borderRightWidth: "1px",
        borderBottomWidth: "1px",
        borderTopStyle: "solid",
        borderRightStyle: "solid",
        borderBottomStyle: "solid",
        borderTopColor: palette.teal,
        borderRightColor: palette.teal,
        borderBottomColor: palette.teal,
        borderLeftColor: palette.teal,
        borderRadius: "6px",
        boxShadow: tokens.shadow2,
        ":hover": { backgroundColor: palette.soft },
    },
    allIcon: { fontSize: "15px", lineHeight: "1", flexShrink: 0 },
    allChevron: { marginLeft: "auto", fontSize: "14px", lineHeight: "1", flexShrink: 0 },
    metrics: { display: "flex", gap: "12px", marginTop: "2px", fontSize: "11px", fontWeight: 600 },
    chips: { display: "flex", gap: "6px", marginTop: "4px", flexWrap: "wrap" },
    chip: {
        padding: "0 6px",
        fontSize: "11px",
        fontWeight: 600,
        borderRadius: "8px",
        border: `1px solid ${palette.border}`,
    },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "12px 0 0" },
});

/** Left panel outline with a chevron pointing left (collapse) or right (expand). */
const PaneIcon: React.FC<{ expand: boolean }> = ({ expand }) => (
    <svg width={20} height={20} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
        <path d="M7.5 3.5v13" />
        <path d={expand ? "M11.5 7.5l2.5 2.5-2.5 2.5" : "M13.5 7.5L11 10l2.5 2.5"} />
    </svg>
);

/** Lower case without accents, so "Gestión" matches "gestion". */
function normalize(value: string): string {
    return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function ascending(left: number | null, right: number | null): number {
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return left - right;
}

function indexText(label: string, value: number | null, dash: string): string {
    return `${label} ${value === null ? dash : value.toFixed(2)}`;
}

export const ProjectList: React.FC<ProjectListProps> = ({
    projects, selectedId, portfolio, loadingMore, labels, counts, loadingCounts, rules, onRefresh, onSelect, onSelectPortfolio,
    collapsed, onToggleCollapsed, selectedName,
}) => {
    const styles = useStyles();
    const [query, setQuery] = React.useState("");
    const [sortKey, setSortKey] = React.useState<SortKey>("name");
    const [hovered, setHovered] = React.useState<string | null>(null);
    const nameClass = (key: string): string => (hovered === key ? `${styles.name} ${styles.underline}` : styles.name);

    // Select the first project at start, or when the selected one is no longer in the view.
    React.useEffect(() => {
        if (projects.length > 0 && !projects.some((project) => project.id === selectedId)) onSelect(projects[0].id);
    }, [projects, selectedId]);

    const filtered = React.useMemo(() => {
        const needle = normalize(query.trim());
        const matches = needle === "" ? projects : projects.filter((project) => normalize(project.name).includes(needle));
        const byName = (a: ProjectItem, b: ProjectItem): number => a.name.localeCompare(b.name);
        // Missing values (null) always go last; ties fall back to the name.
        const descending = (value: (project: ProjectItem) => number | null): ((a: ProjectItem, b: ProjectItem) => number) => (a, b) => {
            const left = value(a);
            const right = value(b);
            return ascending(left === null ? null : -left, right === null ? null : -right) || byName(a, b);
        };
        const lowest = (value: (project: ProjectItem) => number | null): ((a: ProjectItem, b: ProjectItem) => number) => (a, b) => {
            return ascending(value(a), value(b)) || byName(a, b);
        };
        const tasksOf = (project: ProjectItem): number | null => (counts ? counts.get(project.id)?.tasks ?? 0 : null);
        const milestonesOf = (project: ProjectItem): number | null => (counts ? counts.get(project.id)?.milestones ?? 0 : null);
        const compare = {
            name: byName,
            overdueTasks: descending(tasksOf),
            overdueMilestones: descending(milestonesOf),
            spi: lowest((project) => project.lastSpi),
            cpi: lowest((project) => project.lastCpi),
        }[sortKey];
        return [...matches].sort(compare);
    }, [projects, query, sortKey, counts]);

    const chip = (text: string, count: number): JSX.Element => {
        const color = toneColor(count > 0 ? "red" : "neutral");
        return <span className={styles.chip} style={{ color, borderColor: color }}>{text}</span>;
    };

    return (
        <div
            className={collapsed ? `${styles.column} ${styles.columnCollapsed}` : styles.column}
            data-noprint="true"
            onClick={collapsed ? onToggleCollapsed : undefined}
        >
            {collapsed ? (
                <>
                    <Tooltip content={labels.expand} relationship="label">
                        <Button
                            appearance="subtle"
                            size="small"
                            icon={<PaneIcon expand={true} />}
                            aria-expanded={false}
                            aria-label={labels.expand}
                            title={labels.expand}
                            onClick={(event) => { event.stopPropagation(); onToggleCollapsed(); }}
                        />
                    </Tooltip>
                    <span className={styles.stripName} title={selectedName}>{selectedName}</span>
                </>
            ) : null}
            <div className={collapsed ? styles.bodyHidden : styles.body}>
            <div className={styles.header}>
                <h2 className={styles.title}>{labels.title}{loadingMore ? ` · ${labels.loadingMore}` : ""}</h2>
                <div className={styles.headerActions}>
                    <Button size="small" disabled={loadingCounts} onClick={onRefresh}>{labels.refresh}</Button>
                    <Tooltip content={labels.collapse} relationship="label">
                        <Button
                            appearance="subtle"
                            size="small"
                            icon={<PaneIcon expand={false} />}
                            aria-expanded={true}
                            aria-label={labels.collapse}
                            title={labels.collapse}
                            onClick={onToggleCollapsed}
                        />
                    </Tooltip>
                </div>
            </div>
            <Input
                value={query}
                placeholder={labels.search}
                aria-label={labels.search}
                onChange={(_, data) => setQuery(data.value)}
            />
            <Select
                className={styles.sort}
                aria-label={labels.sortBy}
                value={sortKey}
                onChange={(_, data) => setSortKey(data.value as SortKey)}
            >
                {SORT_KEYS.map((key) => <option key={key} value={key}>{labels.sortOptions[key]}</option>)}
            </Select>
            <button
                type="button"
                className={portfolio ? `${styles.item} ${styles.all} ${styles.selected}` : `${styles.item} ${styles.all}`}
                aria-current={portfolio ? "true" : undefined}
                onClick={onSelectPortfolio}
                onMouseEnter={() => setHovered("all")}
                onMouseLeave={() => setHovered(null)}
            >
                <span className={styles.allIcon} aria-hidden="true">▦</span>
                <span className={nameClass("all")}>{labels.allProjects}</span>
                <span className={styles.allChevron} aria-hidden="true">›</span>
            </button>
            {filtered.length === 0 ? <p className={styles.empty}>{projects.length === 0 ? labels.empty : labels.noMatches}</p> : (
                <ul className={styles.list}>
                    {filtered.map((project) => {
                        const selected = !portfolio && project.id === selectedId;
                        const found = counts?.get(project.id);
                        const projectCounts = counts ? { tasks: found?.tasks ?? 0, milestones: found?.milestones ?? 0 } : null;
                        return (
                            <li key={project.id}>
                                <button
                                    type="button"
                                    className={selected ? `${styles.item} ${styles.selected}` : styles.item}
                                    aria-current={selected ? "true" : undefined}
                                    onClick={() => onSelect(project.id)}
                                    onMouseEnter={() => setHovered(`p:${project.id}`)}
                                    onMouseLeave={() => setHovered(null)}
                                >
                                    <span className={nameClass(`p:${project.id}`)}>{project.name || labels.dash}</span>
                                    <span className={styles.finish}>{labels.endOf(project.finish)}</span>
                                    <span className={styles.metrics}>
                                        <span style={{ color: toneColor(rag(project.lastCpi, ruleFor(rules, "cpi"))) }}>
                                            {indexText("CPI", project.lastCpi, labels.dash)}
                                        </span>
                                        <span style={{ color: toneColor(rag(project.lastSpi, ruleFor(rules, "spi"))) }}>
                                            {indexText("SPI", project.lastSpi, labels.dash)}
                                        </span>
                                    </span>
                                    {projectCounts ? (
                                        <span className={styles.chips}>
                                            {chip(labels.overdueTasks(projectCounts.tasks), projectCounts.tasks)}
                                            {chip(labels.overdueMilestones(projectCounts.milestones), projectCounts.milestones)}
                                        </span>
                                    ) : null}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            </div>
        </div>
    );
};
