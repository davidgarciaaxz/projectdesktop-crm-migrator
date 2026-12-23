import * as React from "react";
import { Button, FluentProvider, MessageBar, MessageBarBody, Spinner, Tab, TabList, Theme, makeStyles } from "@fluentui/react-components";
import {
    CriticalInput, addMonths, loadBaselineTasks, loadBaselines, loadCriticalInput, loadPlanTasks, loadPmPercents, loadProjectCalendarId,
    loadProjectName, loadWorkingDays,
} from "../api";
import {
    BaselineInfo,
    BaselineRow,
    BaselineTaskRecord,
    CompareFilter,
    ComparisonRow,
    PlanTask,
    SortValue,
    WorkingDayTest,
    buildView,
    calendarDays,
    compareRows,
    currentBaselineId,
    defaultBaselineId,
    filterComparison,
    flatRows,
    planTargets,
    sortRows,
    viewTargets,
    visibleRows,
} from "../baseline";
import { exportBaseline, exportComparison } from "../baselineExport";
import { computeCriticalPath } from "../criticalPath";
import { ExcelCell, buildAndDownload, criticalPathFileName, dayDate, roundedNumber } from "../excel";
import { dayKey, fill, formatDay, formatNumber } from "../util";
import { Comparison } from "./Comparison";
import { CriticalPath, criticalByKey, onlyCriticalRows } from "./CriticalPath";
import { Gantt } from "./Gantt";
import { SetBaselineDialog } from "./SetBaselineDialog";
import { HelpDialog, HelpLegendItem, HelpTab } from "./HelpDialog";
import { palette, statusColors } from "./palette";
import { Column, GridRow, SortState, SortableGrid } from "./SortableGrid";

export interface ViewerProps {
    projectId: string;
    entityName: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    /** The user can create baselines (Create privilege on axz_projectbaseline); the "Set baseline" button is disabled otherwise. */
    canCreate: boolean;
}

type TabName = "tasks" | "gantt" | "compare" | "critical";

const INDENT_PX = 16;
const EXPORT_MESSAGE_MS = 6000;
const PLAN_TARGET = "plan";
const KNOWN_STATUS = [1, 2, 3, 4, 5];
const KNOWN_SOURCE = [1, 2];
const BASELINE_WBS_COLUMN = 2;
const WBS_COLUMNS = [0, BASELINE_WBS_COLUMN];
const CALENDAR_MARGIN_MONTHS = 1;

const useStyles = makeStyles({
    page: {
        boxSizing: "border-box",
        width: "100%",
        minHeight: "640px",
        padding: "16px",
        backgroundColor: palette.paper,
        color: palette.text,
    },
    meta: { margin: 0, color: palette.textMuted, fontSize: "13px" },
    bar: {
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        alignItems: "center",
        flexWrap: "wrap",
        margin: "12px 0",
        padding: "10px 12px",
        backgroundColor: palette.card,
        borderRadius: "8px",
        border: `1px solid ${palette.border}`,
    },
    left: { display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" },
    pick: { display: "flex", gap: "8px", alignItems: "center", color: palette.text, fontSize: "13px" },
    select: {
        maxWidth: "460px",
        padding: "5px 8px",
        border: `1px solid ${palette.border}`,
        borderRadius: "4px",
        backgroundColor: palette.card,
        color: palette.text,
        font: "inherit",
    },
    actions: { display: "flex", gap: "8px", flexWrap: "wrap" },
    cards: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px", margin: "12px 0" },
    card: {
        padding: "10px 12px",
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        minWidth: 0,
    },
    cardLabel: {
        margin: 0,
        color: palette.tealText,
        fontSize: "11px",
        fontWeight: 700,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
    },
    cardValue: { margin: "4px 0 0", color: palette.text, fontSize: "20px", fontWeight: 700 },
    hint: { margin: "2px 0 0", color: palette.textMuted, fontSize: "11px" },
    panel: {
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        padding: "10px 12px",
        minWidth: 0,
    },
    toolbar: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "8px" },
    search: {
        minWidth: "240px",
        padding: "5px 8px",
        border: `1px solid ${palette.border}`,
        borderRadius: "4px",
        backgroundColor: palette.card,
        color: palette.text,
        font: "inherit",
    },
    toggle: {
        width: "16px",
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        color: palette.tealText,
        font: "inherit",
        cursor: "pointer",
        ":disabled": { cursor: "default", color: palette.textMuted },
    },
    spacer: { display: "inline-block", width: "16px" },
    note: { margin: "8px 0", color: palette.text, fontSize: "13px" },
});

function errorText(reason: unknown, fallback: string): string {
    if (reason instanceof Error && reason.message !== "") return reason.message;
    const message = (reason as { message?: unknown } | null)?.message;
    return typeof message === "string" && message !== "" ? message : fallback;
}

const KIND_RANK: Record<BaselineRow["kind"], number> = { summary: 0, task: 1, milestone: 2 };

function sortKey(row: BaselineRow, column: number): SortValue {
    switch (column) {
        case 0: return row.wbs === "" ? null : row.wbs;
        case 1: return row.name;
        case 2: return row.baselineWbs === "" ? null : row.baselineWbs;
        case 3: return row.start;
        case 4: return row.finish;
        case 5: return row.durationDays;
        case 6: return row.effort;
        case 7: return row.cost;
        default: return KIND_RANK[row.kind];
    }
}

export const Viewer: React.FC<ViewerProps> = ({ projectId, entityName, webAPI, getString, locale, theme, canCreate }) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const blocked = entityName !== "" && entityName !== "msdyn_project";
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [baselines, setBaselines] = React.useState<BaselineInfo[]>([]);
    const [plan, setPlan] = React.useState<PlanTask[]>([]);
    const [projectName, setProjectName] = React.useState("");
    /** Calendar of the project: null until it is read, an empty text when the project has none or it could not be read. */
    const [calendarId, setCalendarId] = React.useState<string | null>(null);
    /** Working days of one calendar range. `days` is null when the calendar could not be expanded. */
    const [calendarResult, setCalendarResult] = React.useState<{ key: string; days: Set<string> | null } | null>(null);
    const [selectedId, setSelectedId] = React.useState<string | null>(null);
    const [loaded, setLoaded] = React.useState<{ id: string; rows: BaselineTaskRecord[] } | null>(null);
    const [tasksError, setTasksError] = React.useState<string | null>(null);
    const [targetId, setTargetId] = React.useState(PLAN_TARGET);
    const [targetLoaded, setTargetLoaded] = React.useState<{ id: string; rows: BaselineTaskRecord[] } | null>(null);
    const [targetError, setTargetError] = React.useState<string | null>(null);
    const [cmpFilter, setCmpFilter] = React.useState<CompareFilter>("all");
    const [tab, setTab] = React.useState<TabName>("tasks");
    const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
    const [query, setQuery] = React.useState("");
    const [sort, setSort] = React.useState<SortState | null>(null);
    const [helpOpen, setHelpOpen] = React.useState(false);
    const [exportBusy, setExportBusy] = React.useState(false);
    const [exportMessage, setExportMessage] = React.useState<string | null>(null);
    const exportTimer = React.useRef<number | undefined>(undefined);
    /** Current plan, links and working days of the critical path: read the first time the tab opens and kept. */
    const [cpInput, setCpInput] = React.useState<CriticalInput | null>(null);
    const [cpError, setCpError] = React.useState<string | null>(null);
    const [cpOnly, setCpOnly] = React.useState(false);
    /** PM percent of the current tasks for the EV of the comparison: read the first time the tab opens. `failed` leaves EV empty. */
    const [pmPercents, setPmPercents] = React.useState<{ map: Map<string, number | null>; failed: boolean } | null>(null);
    const [showValues, setShowValues] = React.useState(false);
    /** "Set baseline" dialog (complete or partial baseline, PMO OESIA 22/12/2026) and the reload after a new baseline. */
    const [setOpen, setSetOpen] = React.useState(false);
    const [reloadToken, setReloadToken] = React.useState(0);

    React.useEffect(() => {
        if (!projectId || blocked) { setLoading(false); return undefined; }
        let cancel = false;
        setLoading(true);
        setError(null);
        const load = async (): Promise<void> => {
            try {
                const [list, tasks, name, calendar] = await Promise.all([
                    loadBaselines(webAPI, projectId),
                    loadPlanTasks(webAPI, projectId),
                    loadProjectName(webAPI, projectId),
                    loadProjectCalendarId(webAPI, projectId).catch((reason: unknown) => {
                        console.warn(`BaselineViewer: project calendar query failed: ${errorText(reason, "unknown error")}`);
                        return "";
                    }),
                ]);
                if (cancel) return;
                setBaselines(list);
                setPlan(tasks);
                setProjectName(name);
                setCalendarId(calendar);
                setCalendarResult(null);
                setSelectedId(defaultBaselineId(list));
                setLoaded(null);
                setTargetId(PLAN_TARGET);
                setTargetLoaded(null);
                setCollapsed(new Set());
                setCpInput(null);
                setCpError(null);
                setPmPercents(null);
                setLoading(false);
            } catch (reason: unknown) {
                if (cancel) return;
                setError(errorText(reason, getString("LoadError")));
                setLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [projectId, blocked, reloadToken]);

    React.useEffect(() => {
        if (!selectedId) return undefined;
        let cancel = false;
        setTasksError(null);
        const load = async (): Promise<void> => {
            try {
                const rows = await loadBaselineTasks(webAPI, selectedId);
                if (!cancel) setLoaded({ id: selectedId, rows });
            } catch (reason: unknown) {
                if (!cancel) setTasksError(errorText(reason, getString("LoadError")));
            }
        };
        void load();
        return () => { cancel = true; };
    }, [selectedId]);

    // The target of the comparison is the current plan, or another baseline of the project, loaded when it is needed.
    const target = targetId !== PLAN_TARGET && targetId !== selectedId && baselines.some((item) => item.id === targetId) ? targetId : PLAN_TARGET;
    React.useEffect(() => {
        if (tab !== "compare" || target === PLAN_TARGET) return undefined;
        let cancel = false;
        setTargetError(null);
        const load = async (): Promise<void> => {
            try {
                const rows = await loadBaselineTasks(webAPI, target);
                if (!cancel) setTargetLoaded({ id: target, rows });
            } catch (reason: unknown) {
                if (!cancel) setTargetError(errorText(reason, getString("LoadError")));
            }
        };
        void load();
        return () => { cancel = true; };
    }, [tab, target]);

    const planReady = !loading && !blocked && !!projectId && !error && calendarId !== null;
    React.useEffect(() => {
        if (tab !== "critical" || !planReady || cpInput) return undefined;
        let cancel = false;
        setCpError(null);
        const load = async (): Promise<void> => {
            try {
                const input = await loadCriticalInput(webAPI, projectId, calendarId ?? "");
                if (!cancel) setCpInput(input);
            } catch (reason: unknown) {
                if (!cancel) setCpError(errorText(reason, getString("LoadError")));
            }
        };
        void load();
        return () => { cancel = true; };
    }, [tab, planReady, cpInput === null]);

    // The comparison never waits for the PM percent and does not fail without it: only the EV column stays empty.
    React.useEffect(() => {
        if (tab !== "compare" || !planReady || pmPercents) return undefined;
        let cancel = false;
        const load = async (): Promise<void> => {
            try {
                const map = await loadPmPercents(webAPI, projectId);
                if (!cancel) setPmPercents({ map, failed: false });
            } catch (reason: unknown) {
                console.warn(`BaselineViewer: PM percent query failed: ${errorText(reason, "unknown error")}`);
                if (!cancel) setPmPercents({ map: new Map(), failed: true });
            }
        };
        void load();
        return () => { cancel = true; };
    }, [tab, planReady, pmPercents === null]);

    React.useEffect(() => () => window.clearTimeout(exportTimer.current), []);

    // Calendar range: from the earliest start to the latest finish of the baseline and of its target, one month more on each side.
    const calendarRange = React.useMemo(() => {
        if (!calendarId || !loaded || loaded.id !== selectedId) return null;
        const dates: (string | null)[] = loaded.rows.flatMap((row) => [row.start, row.finish]);
        if (target === PLAN_TARGET) dates.push(...plan.flatMap((task) => [task.start, task.finish]));
        else if (targetLoaded && targetLoaded.id === target) dates.push(...targetLoaded.rows.flatMap((row) => [row.start, row.finish]));
        const known = dates.filter((date): date is string => date !== null).sort();
        if (known.length === 0) return null;
        return {
            from: addMonths(known[0], -CALENDAR_MARGIN_MONTHS),
            to: addMonths(known[known.length - 1], CALENDAR_MARGIN_MONTHS),
        };
    }, [calendarId, loaded, selectedId, target, targetLoaded, plan]);
    const calendarKey = calendarRange && calendarId ? `${calendarId}|${calendarRange.from}|${calendarRange.to}` : "";

    // The grid does not wait for the calendar: it uses Monday to Friday until the working days arrive, and is calculated again then.
    React.useEffect(() => {
        if (!calendarRange || !calendarId) return undefined;
        let cancel = false;
        const load = async (): Promise<void> => {
            try {
                const days = await loadWorkingDays(calendarId, calendarRange.from, calendarRange.to);
                if (!cancel) setCalendarResult({ key: calendarKey, days });
            } catch (reason: unknown) {
                console.warn(`BaselineViewer: project calendar could not be expanded: ${errorText(reason, "unknown error")}`);
                if (!cancel) setCalendarResult({ key: calendarKey, days: null });
            }
        };
        void load();
        return () => { cancel = true; };
    }, [calendarKey]);

    const calendarDaysSet = calendarResult && calendarResult.key === calendarKey ? calendarResult.days : null;
    const isWorking = React.useMemo<WorkingDayTest | undefined>(
        () => (calendarDaysSet ? (key: string) => calendarDaysSet.has(key) : undefined),
        [calendarDaysSet],
    );
    // Null while the calendar loads: the note appears once it is known which rule is applied.
    const calendarNote = calendarId === null ? null
        : calendarId === "" || (calendarResult?.key === calendarKey && calendarResult.days === null) ? getString("CmpCalendarFallback")
            : calendarDaysSet ? getString("CmpCalendarProject") : null;

    const orphanLabel = getString("OrphanGroup");
    const view = React.useMemo(
        () => (loaded && loaded.id === selectedId ? buildView(loaded.rows, plan, orphanLabel, isWorking) : null),
        [loaded, selectedId, plan, orphanLabel, isWorking],
    );
    // Critical path of the current plan. The hierarchy and the WBS come from the plan; the summaries are the ones the view synthesizes.
    const today = React.useMemo(() => dayKey(new Date().toISOString()) ?? "", []);
    const cpResult = React.useMemo(
        () => (cpInput ? computeCriticalPath(cpInput.tasks, cpInput.links, cpInput.days, today, cpInput.calendarFallback) : null),
        [cpInput, today],
    );
    const cpView = React.useMemo(() => {
        if (!cpInput) return null;
        const records: BaselineTaskRecord[] = cpInput.tasks.filter((task) => !task.isSummary).map((task) => ({
            id: task.id,
            taskId: task.id,
            wbs: "",
            name: task.name,
            start: task.start,
            finish: task.finish,
            duration: task.duration,
            effort: task.effort,
            totalCost: null,
            laborCost: null,
            materialCost: null,
            expenseCost: null,
            fixedCost: null,
            isSummary: false,
            isMilestone: task.isMilestone,
        }));
        return buildView(records, cpInput.tasks, orphanLabel);
    }, [cpInput, orphanLabel]);
    const cpMap = React.useMemo(() => (cpView && cpResult ? criticalByKey(cpView.rows, cpResult) : null), [cpView, cpResult]);
    const cpFiltered = React.useMemo(
        () => (cpView && cpMap ? (cpOnly ? onlyCriticalRows(cpView.rows, cpMap) : cpView.rows) : []),
        [cpView, cpMap, cpOnly],
    );
    const cpShown = React.useMemo(() => visibleRows(cpFiltered, collapsed, query), [cpFiltered, collapsed, query]);
    const cpExport = React.useMemo(() => visibleRows(cpFiltered, new Set<string>(), query), [cpFiltered, query]);
    const cpPercent = React.useMemo(() => new Map((cpInput?.tasks ?? []).map((task) => [task.id, task.pmPercent] as const)), [cpInput]);
    const cpLoading = tab === "critical" && planReady && cpInput === null && cpError === null;
    const targetView = React.useMemo(
        () => (
            target !== PLAN_TARGET && targetLoaded && targetLoaded.id === target
                ? buildView(targetLoaded.rows, plan, orphanLabel, isWorking)
                : null
        ),
        [target, targetLoaded, plan, orphanLabel, isWorking],
    );
    const percentMap = pmPercents?.map;
    const comparison = React.useMemo(() => {
        if (!view) return null;
        if (target === PLAN_TARGET) return compareRows(view, planTargets(plan), plan, orphanLabel, isWorking, percentMap);
        return targetView ? compareRows(view, viewTargets(targetView), plan, orphanLabel, isWorking, percentMap) : null;
    }, [view, target, targetView, plan, orphanLabel, isWorking, percentMap]);
    const cmpFiltered = React.useMemo(() => (comparison ? filterComparison(comparison.rows, cmpFilter) : []), [comparison, cmpFilter]);
    const searching = query.trim() !== "";
    const cmpShown = React.useMemo(() => visibleRows(cmpFiltered, collapsed, query), [cmpFiltered, collapsed, query]);
    // The Excel file has every row that passes the filter and the search, folded or not.
    const cmpExport = React.useMemo(() => visibleRows(cmpFiltered, new Set<string>(), query), [cmpFiltered, query]);
    const showBaselineWbs = React.useMemo(
        () => (view?.rows ?? []).some((row) => row.kind !== "summary" && row.baselineWbs !== row.wbs),
        [view],
    );
    // A sort on the hidden Baseline WBS column no longer applies.
    const activeSort = sort && (showBaselineWbs || sort.column !== BASELINE_WBS_COLUMN) ? sort : null;
    const flat = activeSort !== null;
    const shown = React.useMemo(() => {
        if (!view) return [];
        if (!activeSort) return visibleRows(view.rows, collapsed, query);
        const column = activeSort.column;
        return sortRows(flatRows(view.rows, query), (row) => sortKey(row, column), activeSort.descending, WBS_COLUMNS.includes(column));
    }, [view, activeSort, collapsed, query]);

    // The Gantt always follows the hierarchy: folding and search are shared with Tasks, the sort is not.
    const ganttShown = React.useMemo(() => (view ? visibleRows(view.rows, collapsed, query) : []), [view, collapsed, query]);
    const selected = baselines.find((item) => item.id === selectedId) ?? null;
    const currentId = currentBaselineId(baselines);
    const tasksLoading = selectedId !== null && view === null && tasksError === null;
    const compareLoading = tab === "compare" && comparison === null && tasksError === null && targetError === null;
    const baselineLabel = (item: BaselineInfo | null): string => (
        item ? item.name || `${getString("Baseline")} ${item.number ?? ""}`.trim() : ""
    );
    const targetItem = baselines.find((item) => item.id === target) ?? null;
    const targetName = target === PLAN_TARGET ? getString("CmpCurrentPlan") : baselineLabel(targetItem);

    const labelOf = (value: number | null, known: number[], prefix: string): string => (
        value !== null && known.includes(value) ? getString(`${prefix}${value}`) : dash
    );
    const optionText = (item: BaselineInfo): string => {
        const text = fill(
            getString("BaselineOption"),
            item.name || dash,
            item.number === null ? dash : String(item.number),
            item.partial ? getString("SourcePartial") : labelOf(item.source, KNOWN_SOURCE, "Source_"),
            labelOf(item.status, KNOWN_STATUS, "Status_"),
        );
        return item.id === currentId ? `${text} ${getString("Current")}` : text;
    };
    const kindLabel = (row: BaselineRow): string => getString(row.kind === "summary" ? "TypeSummary" : row.kind === "milestone" ? "TypeMilestone" : "TypeTask");

    const allColumns: Column[] = [
        { key: "wbs", label: getString("ColWbs"), width: 90 },
        { key: "task", label: getString("ColTask") },
        { key: "wbsBaseline", label: getString("ColWbsBaseline"), width: 90 },
        { key: "start", label: getString("ColStart"), width: 100 },
        { key: "finish", label: getString("ColFinish"), width: 100 },
        { key: "duration", label: getString("ColDuration"), numeric: true, width: 95 },
        { key: "effort", label: getString("ColEffort"), numeric: true, width: 95 },
        { key: "cost", label: getString("ColCost"), numeric: true, width: 115 },
        { key: "type", label: getString("ColType"), width: 90 },
    ];

    // The grid works with the visible columns; the sort state keeps the position in the full list.
    const columns = allColumns.filter((_, index) => showBaselineWbs || index !== BASELINE_WBS_COLUMN);
    const toVisible = (column: number): number => (showBaselineWbs || column < BASELINE_WBS_COLUMN ? column : column - 1);
    const toFull = (column: number): number => (showBaselineWbs || column < BASELINE_WBS_COLUMN ? column : column + 1);
    const gridSort: SortState | null = activeSort ? { column: toVisible(activeSort.column), descending: activeSort.descending } : null;
    const toggleSort = (visibleColumn: number): void => {
        const column = toFull(visibleColumn);
        setSort((current) => (current && current.column === column ? { column, descending: !current.descending } : { column, descending: false }));
    };
    const toggleRow = (key: string): void => {
        setCollapsed((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };
    const collapseAll = (): void => {
        const rows: { key: string; hasChildren: boolean }[] = (tab === "compare" ? comparison?.rows : tab === "critical" ? cpView?.rows : view?.rows) ?? [];
        setCollapsed(new Set(rows.filter((row) => row.hasChildren).map((row) => row.key)));
    };
    const expandAll = (): void => setCollapsed(new Set());

    const gridRows: GridRow[] = shown.map((row) => {
        const summary = row.kind === "summary";
        const toggle = row.hasChildren ? (
            <button
                type="button"
                className={styles.toggle}
                disabled={searching}
                aria-label={getString(collapsed.has(row.key) ? "ToggleExpand" : "ToggleCollapse")}
                aria-expanded={searching || !collapsed.has(row.key)}
                onClick={() => toggleRow(row.key)}
            >
                {searching || !collapsed.has(row.key) ? "▾" : "▸"}
            </button>
        ) : <span className={styles.spacer} />;
        const name = (
            <span style={{ display: "inline-flex", alignItems: "baseline", paddingLeft: flat ? 0 : row.level * INDENT_PX }}>
                {flat ? null : toggle}
                <span style={{ fontWeight: summary ? 700 : 400 }}>{row.kind === "milestone" ? "◆ " : ""}{row.name}</span>
            </span>
        );
        const differs = !summary && row.baselineWbs !== row.wbs;
        const baselineCode = differs ? (
            <span style={{ color: palette.warning, fontWeight: 700 }} title={getString("BaselineWbsHint")}>{row.baselineWbs || dash}</span>
        ) : null;
        const cells = [
            row.wbs || dash,
            row.name,
            row.baselineWbs || dash,
            formatDay(row.start, dash),
            formatDay(row.finish, dash),
            formatNumber(locale, row.durationDays, 2, dash),
            formatNumber(locale, row.effort, 2, dash),
            formatNumber(locale, row.cost, 2, dash, true),
            kindLabel(row),
        ];
        const nodes = [null, name, baselineCode, null, null, null, null, null, null];
        return {
            key: row.key,
            bold: summary,
            cells: cells.filter((_, index) => showBaselineWbs || index !== BASELINE_WBS_COLUMN),
            nodes: nodes.filter((_, index) => showBaselineWbs || index !== BASELINE_WBS_COLUMN),
        };
    });

    const failExport = (reason: unknown): void => {
        console.warn(`BaselineViewer: Excel export failed: ${errorText(reason, "unknown error")}`);
        window.clearTimeout(exportTimer.current);
        setExportMessage(getString("ExportError"));
        exportTimer.current = window.setTimeout(() => setExportMessage(null), EXPORT_MESSAGE_MS);
    };

    const exportCritical = async (): Promise<void> => {
        if (!cpResult) return;
        setExportBusy(true);
        try {
            const yes = getString("CpYes");
            const no = getString("CpNo");
            const rows: ExcelCell[][] = cpExport.map((row) => {
                const id = row.key.slice(2);
                const entry = cpResult.tasks.get(id);
                return [
                    row.wbs, row.name, dayDate(row.start), dayDate(row.finish), dayDate(entry?.lateFinish ?? null),
                    entry?.slackDays ?? null, entry?.critical ? yes : no, roundedNumber(cpPercent.get(id) ?? null),
                ];
            });
            const header = [
                getString("ColWbs"), getString("ColTask"), getString("ColStart"), getString("ColFinish"), getString("CpLateFinish"),
                getString("CpSlackDays"), getString("CpColCritical"), getString("CpPercent"),
            ];
            await buildAndDownload(criticalPathFileName(projectName), getString("TabCritical"), header, rows, { 5: "0" });
        } catch (reason: unknown) {
            failExport(reason);
        } finally {
            setExportBusy(false);
        }
    };

    const exportExcel = async (): Promise<void> => {
        if (!selected || !view) return;
        setExportBusy(true);
        try {
            if (tab === "compare") {
                if (!comparison) return;
                await exportComparison({
                    projectName,
                    baselineName: baselineLabel(selected),
                    targetName,
                    rows: cmpExport,
                    header: [
                        allColumns[0].label, getString("ColLevel"), allColumns[1].label, getString("ColType"), getString("CmpColStatus"),
                        getString("CmpXStartBase"), getString("CmpXFinishBase"), getString("CmpXStartTarget"), getString("CmpXFinishTarget"),
                        getString("CmpXDeltaStart"), getString("CmpXDeltaFinish"),
                        getString("CmpXEffortBase"), getString("CmpXEffortTarget"), getString("CmpColCostDelta"), getString("CmpColCostDeltaPct"),
                        getString("CmpColHoursDelta"), getString("CmpColHoursDeltaPct"), getString("CmpXEv"),
                    ],
                    sheetName: getString("CmpExcelSheet"),
                    typeLabel: kindLabel,
                    statusLabel: (row: ComparisonRow) => (row.group ? "" : getString(`CmpStatus_${row.status}`)),
                    costNotAvailable: target === PLAN_TARGET ? getString("CmpNotAvailable") : null,
                });
                return;
            }
            await exportBaseline({
                projectName,
                baselineName: selected.name || `${getString("Baseline")} ${selected.number ?? ""}`.trim(),
                rows: searching || flat ? shown : view.rows,
                header: [allColumns[0].label, getString("ColLevel"), ...allColumns.slice(1).map((column) => column.label)],
                sheetName: getString("ExcelSheet"),
                typeLabel: kindLabel,
            });
        } catch (reason: unknown) {
            failExport(reason);
        } finally {
            setExportBusy(false);
        }
    };

    const closeHelp = React.useCallback(() => setHelpOpen(false), []);
    const helpLabels = { legend: getString("H2Legend"), keyPoints: getString("H2KeyPoints"), details: getString("H2Details") };
    const helpKeys = (prefix: string, letter: string, count: number): string[] => (
        Array.from({ length: count }, (_, index) => getString(`${prefix}${letter}${index + 1}`))
    );
    const helpTab = (value: TabName, label: string, prefix: string, points: number, details: number, legend: HelpLegendItem[]): HelpTab => ({
        value,
        label,
        lead: getString(`${prefix}Lead`),
        legend,
        points: helpKeys(prefix, "B", points),
        details: helpKeys(prefix, "D", details),
    });
    const legendItems = (prefix: string, shapes: [HelpLegendItem["shape"], string][]): HelpLegendItem[] => (
        shapes.map(([shape, color], index) => ({ shape, color, label: getString(`${prefix}L${index + 1}`) }))
    );
    const helpTabs: HelpTab[] = [
        helpTab("tasks", getString("TabTasks"), "H2Tasks", 5, 4, []),
        helpTab("gantt", getString("TabGantt"), "H2Gantt", 3, 0, legendItems("H2Gantt", [
            ["task", palette.teal], ["summary", palette.navy], ["milestone", palette.navy], ["today", palette.red],
        ])),
        helpTab("compare", getString("TabCompare"), "H2Cmp", 8, 4, legendItems("H2Cmp", [
            ["task", statusColors.early], ["task", statusColors.same], ["task", statusColors.slight],
            ["task", statusColors.late], ["task", statusColors.new], ["removed", palette.neutral],
        ])),
        helpTab("critical", getString("TabCritical"), "H2Cp", 4, 3, legendItems("H2Cp", [
            ["task", palette.critical], ["task", palette.teal], ["summary", palette.navy],
        ])),
    ];
    const totals = view?.totals ?? null;
    const isCurrent = selectedId !== null && selectedId === currentId;
    const hasBaselines = !loading && !error && baselines.length > 0;
    const statusMessage = !projectId ? "NoProject" : null;

    return (
        <FluentProvider theme={theme} applyStylesToPortals={false} style={{ width: "100%", minWidth: 0, flex: "1 1 auto" }}>
            <div className={styles.page}>
                <p className={styles.meta}>{getString("Project")}: {projectName || dash}</p>
                <div className={styles.bar}>
                    <div className={styles.left}>
                        <TabList
                            selectedValue={tab}
                            onTabSelect={(_, data) => setTab(
                                data.value === "gantt" ? "gantt" : data.value === "compare" ? "compare" : data.value === "critical" ? "critical" : "tasks",
                            )}
                        >
                            <Tab value="tasks">{getString("TabTasks")}</Tab>
                            <Tab value="gantt">{getString("TabGantt")}</Tab>
                            <Tab value="compare">{getString("TabCompare")}</Tab>
                            <Tab value="critical">{getString("TabCritical")}</Tab>
                        </TabList>
                        <label className={styles.pick} style={tab === "critical" ? { display: "none" } : undefined}>
                            {getString("Baseline")}
                            <select
                                className={styles.select}
                                value={selectedId ?? ""}
                                disabled={!hasBaselines}
                                onChange={(event) => { setSelectedId(event.target.value); setCollapsed(new Set()); }}
                            >
                                {baselines.map((item) => <option key={item.id} value={item.id}>{optionText(item)}</option>)}
                            </select>
                        </label>
                        {tab === "compare" ? (
                            <label className={styles.pick}>
                                {getString("CmpAgainst")}
                                <select
                                    className={styles.select}
                                    value={target}
                                    disabled={!hasBaselines}
                                    onChange={(event) => { setTargetId(event.target.value); setCollapsed(new Set()); }}
                                >
                                    <option value={PLAN_TARGET}>{getString("CmpCurrentPlan")}</option>
                                    {baselines.filter((item) => item.id !== selectedId).map((item) => (
                                        <option key={item.id} value={item.id}>{optionText(item)}</option>
                                    ))}
                                </select>
                            </label>
                        ) : null}
                    </div>
                    <div className={styles.actions}>
                        <Button appearance="primary" disabled={loading || blocked || !projectId || !!error || !canCreate}
                            title={canCreate ? undefined : getString("SbNoPrivilege")} onClick={() => setSetOpen(true)}>
                            {getString("SbButton")}
                        </Button>
                        <Button
                            appearance="secondary"
                            disabled={(tab === "critical" ? cpExport.length === 0 : !view || (tab === "compare" ? !comparison || cmpExport.length === 0 : shown.length === 0)) || exportBusy} 
                            onClick={() => { void (tab === "critical" ? exportCritical() : exportExcel()); }}
                        >
                            {exportBusy ? getString("Exporting") : getString("Excel")}
                        </Button>
                        <Button appearance="secondary" onClick={() => setHelpOpen(true)}>{getString("HowRead")}</Button>
                    </div>
                </div>

                {selected && tab !== "critical" && (selected.partial || selected.changeReference || selected.description) ? (
                    <p className={styles.meta}>
                        {[
                            selected.partial ? fill(getString("InfoPartial"), baselineLabel(baselines.find((item) => item.id === selected.parentId) ?? null) || dash) : "",
                            selected.changeReference ? fill(getString("InfoReference"), selected.changeReference) : "",
                            selected.description ?? "",
                        ].filter((part) => part !== "").join(" · ")}
                    </p>
                ) : null}
                {loading ? <Spinner label={getString("Loading")} /> : null}
                {!loading && blocked ? <MessageBar intent="error"><MessageBarBody>{getString("WrongEntity")}</MessageBarBody></MessageBar> : null}
                {!loading && !blocked && statusMessage ? <MessageBar intent="info"><MessageBarBody>{getString(statusMessage)}</MessageBarBody></MessageBar> : null}
                {error ? <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null}
                {exportMessage ? <MessageBar intent="error"><MessageBarBody>{exportMessage}</MessageBarBody></MessageBar> : null}
                {!loading && !blocked && projectId && !error && tab !== "critical" && baselines.length === 0 ? (
                    <MessageBar intent="info"><MessageBarBody>{getString("NoBaselines")}</MessageBarBody></MessageBar>
                ) : null}

                {hasBaselines && tab === "compare" ? (
                    <>
                        {tasksLoading || compareLoading ? <Spinner label={getString("Loading")} /> : null}
                        {tasksError ? <MessageBar intent="error"><MessageBarBody>{tasksError}</MessageBarBody></MessageBar> : null}
                        {targetError ? <MessageBar intent="error"><MessageBarBody>{targetError}</MessageBarBody></MessageBar> : null}
                        {comparison ? (
                            <Comparison
                                comparison={comparison}
                                shown={cmpShown}
                                filter={cmpFilter}
                                onFilter={setCmpFilter}
                                collapsed={collapsed}
                                searching={searching}
                                query={query}
                                onQuery={setQuery}
                                onToggle={toggleRow}
                                onExpandAll={expandAll}
                                onCollapseAll={collapseAll}
                                targetName={targetName}
                                planTarget={target === PLAN_TARGET}
                                resetKey={`${selectedId ?? ""}|${target}`}
                                calendarNote={calendarNote}
                                showValues={showValues}
                                onShowValues={setShowValues}
                                percentFailed={pmPercents?.failed === true}
                                getString={getString}
                                locale={locale}
                            />
                        ) : null}
                    </>
                ) : null}
                {hasBaselines && tab === "gantt" ? (
                    <>
                        {tasksLoading ? <Spinner label={getString("Loading")} /> : null}
                        {tasksError ? <MessageBar intent="error"><MessageBarBody>{tasksError}</MessageBarBody></MessageBar> : null}
                        {totals ? (
                            <div className={styles.cards}>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardTasks")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, totals.tasks, 0, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardStart")}</p>
                                    <p className={styles.cardValue}>{formatDay(totals.start, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardFinish")}</p>
                                    <p className={styles.cardValue}>{formatDay(totals.finish, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardDuration")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, calendarDays(totals.start, totals.finish), 0, dash)}</p>
                                    <p className={styles.hint}>{getString("CardDurationHint")}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardMilestones")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, totals.milestones, 0, dash)}</p>
                                </div>
                            </div>
                        ) : null}
                        {view ? (
                            <div className={styles.panel}>
                                <Gantt
                                    key={selectedId ?? ""}
                                    rows={ganttShown}
                                    allRows={view.rows}
                                    collapsed={collapsed}
                                    searching={searching}
                                    query={query}
                                    onQuery={setQuery}
                                    onToggle={toggleRow}
                                    onExpandAll={expandAll}
                                    onCollapseAll={collapseAll}
                                    getString={getString}
                                    locale={locale}
                                />
                            </div>
                        ) : null}
                    </>
                ) : null}
                {planReady && tab === "critical" ? (
                    <>
                        {cpLoading ? <Spinner label={getString("Loading")} /> : null}
                        {cpError ? <MessageBar intent="error"><MessageBarBody>{cpError}</MessageBarBody></MessageBar> : null}
                        {cpResult && cpView && cpMap ? (
                            <CriticalPath
                                result={cpResult}
                                rows={cpView.rows}
                                shown={cpShown}
                                critical={cpMap}
                                onlyCritical={cpOnly}
                                onOnlyCritical={setCpOnly}
                                collapsed={collapsed}
                                searching={searching}
                                query={query}
                                onQuery={setQuery}
                                onToggle={toggleRow}
                                onExpandAll={expandAll}
                                onCollapseAll={collapseAll}
                                getString={getString}
                                locale={locale}
                            />
                        ) : null}
                    </>
                ) : null}
                {hasBaselines && tab === "tasks" ? (
                    <>
                        {tasksLoading ? <Spinner label={getString("Loading")} /> : null}
                        {tasksError ? <MessageBar intent="error"><MessageBarBody>{tasksError}</MessageBarBody></MessageBar> : null}
                        {totals ? (
                            <div className={styles.cards}>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardTasks")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, totals.tasks, 0, dash)}</p>
                                    <p className={styles.hint}>
                                        {fill(getString("CardTasksHint"), formatNumber(locale, totals.summaries, 0, dash), formatNumber(locale, totals.milestones, 0, dash))}
                                    </p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardStart")}</p>
                                    <p className={styles.cardValue}>{formatDay(totals.start, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardFinish")}</p>
                                    <p className={styles.cardValue}>{formatDay(totals.finish, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardEffort")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, totals.effort, 2, dash)}</p>
                                </div>
                                <div className={styles.card}>
                                    <p className={styles.cardLabel}>{getString("CardCost")}</p>
                                    <p className={styles.cardValue}>{formatNumber(locale, totals.cost, 2, dash, true)}</p>
                                    {isCurrent ? <p className={styles.hint}>{getString("CardCostHint")}</p> : null}
                                </div>
                            </div>
                        ) : null}
                        {view ? (
                            <div className={styles.panel}>
                                <div className={styles.toolbar}>
                                    <input
                                        type="search"
                                        className={styles.search}
                                        value={query}
                                        placeholder={getString("Search")}
                                        aria-label={getString("Search")}
                                        onChange={(event) => setQuery(event.target.value)}
                                    />
                                    <Button size="small" appearance="secondary" disabled={flat || searching} onClick={expandAll}>
                                        {getString("ExpandAll")}
                                    </Button>
                                    <Button size="small" appearance="secondary" disabled={flat || searching} onClick={collapseAll}>
                                        {getString("CollapseAll")}
                                    </Button>
                                    <Button size="small" appearance="secondary" disabled={!flat} onClick={() => setSort(null)}>
                                        {getString("PlanOrder")}
                                    </Button>
                                </div>
                                <SortableGrid columns={columns} rows={gridRows} empty={getString("NoRows")} sort={gridSort} onSort={toggleSort} />
                            </div>
                        ) : null}
                    </>
                ) : null}

                <SetBaselineDialog
                    open={setOpen}
                    projectId={projectId}
                    webAPI={webAPI}
                    plan={plan}
                    currentId={currentId}
                    currentName={baselineLabel(baselines.find((item) => item.id === currentId) ?? null)}
                    nextNumber={baselines.reduce((max, item) => Math.max(max, item.number ?? 0), 0) + 1}
                    getString={getString}
                    locale={locale}
                    onClose={() => setSetOpen(false)}
                    onCreated={() => setReloadToken((value) => value + 1)}
                />
                <HelpDialog open={helpOpen} title={getString("HowRead")} closeLabel={getString("Close")} labels={helpLabels} tabs={helpTabs} activeTab={tab} onClose={closeHelp} />
            </div>
        </FluentProvider>
    );
};
