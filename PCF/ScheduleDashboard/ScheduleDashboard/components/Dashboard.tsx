import * as React from "react";
import { Button, FluentProvider, MessageBar, MessageBarBody, Spinner, Theme, makeStyles } from "@fluentui/react-components";
import {
    EvmDelta, OverdueCounts, PortfolioRisk, ScheduleBundle, loadEvmDeltas, loadEvmTrend, loadOpenRisks, loadOverdueCounts, loadSchedule,
} from "../api";
import { dayDate, downloadXlsx, exportFileName, roundedNumber } from "../excel";
import { PlanFormat, exportPlan } from "../planExport";
import {
    ContractualItem,
    DependencyConflict,
    FinishSlip,
    LONG_OVERDUE_DAYS,
    MilestoneRow,
    OverdueItem,
    SlippedItem,
    assigneesText,
    computeWbs,
    contractualAtRisk,
    dependencyConflicts,
    latestEnd,
    milestoneRows,
    overdueMilestones,
    overdueTasks,
    projectFinishSlip,
    slippedTasks,
    TrendSnapshot,
    wbsMap,
    wbsOf,
} from "../schedule";
import { Rag, fill, openRecordInNewTab, todayKey } from "../util";
import { formatDay, formatNumber, formatPercent, formatSigned } from "./format";
import { DownloadIcon } from "./DownloadIcon";
import { HelpDialog } from "./HelpDialog";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { HELP_LINE_BREAK } from "./HelpText";
import { MilestoneTimeline } from "./MilestoneTimeline";
import { palette } from "./palette";
import { PortfolioView } from "./PortfolioView";
import { openPrintReport } from "./print";
import { ProjectItem, ProjectList } from "./ProjectList";
import { RiskLoadStatus, RiskPortfolioView } from "./RiskPortfolioView";
import { Column, Grid, SortableGrid, SortableRow } from "./Tables";
import { TrendLoadStatus, TrendPortfolioView } from "./TrendPortfolioView";
import { ThresholdRules, loadThresholds } from "../thresholds";

export interface DashboardProps {
    projects: ProjectItem[];
    loadingProjects: boolean;
    webAPI: ComponentFramework.WebApi;
    navigation: ComponentFramework.Navigation;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    width: number;
    height: number;
}

type TaskTab = "overdue" | "slipped";
type EvalMode = "today" | "close";
type PortfolioTab = "schedule" | "risks" | "trend";

interface Analysis {
    overdue: OverdueItem[];
    milestones: OverdueItem[];
    contractual: ContractualItem[] | null;
    contractualCount: number;
    slipped: SlippedItem[];
    finishSlip: FinishSlip | null;
    currentFinish: string | null;
    wbs: Map<string, string>;
    assignees: Map<string, string[]>;
    timeline: MilestoneRow[];
    /** Null when the dependencies could not be loaded. */
    conflicts: DependencyConflict[] | null;
    today: string;
}

const MAX_ROWS = 15;
const PRINT_MAX_ROWS = 12;
const REPORT_FILE_KIND = "Schedule";
const MIN_HEIGHT_PX = 640;
const EXPORT_ERROR_MS = 6000;
const PLAN_FORMATS: { format: PlanFormat; label: string }[] = [
    { format: "xlsx", label: "ExportPlanExcel" },
    { format: "csv", label: "ExportPlanCsv" },
    { format: "json", label: "ExportPlanJson" },
];
const PANE_COLLAPSED_KEY = "axz.scheduleDashboard.projectPaneCollapsed";

function readPaneCollapsed(): boolean {
    try {
        return window.localStorage.getItem(PANE_COLLAPSED_KEY) === "true";
    } catch {
        return false;
    }
}

const PORTFOLIO_TAB_KEY = "axz.scheduleDashboard.portfolioTab";

function readPortfolioTab(): PortfolioTab {
    try {
        const stored = window.localStorage.getItem(PORTFOLIO_TAB_KEY);
        return stored === "risks" || stored === "trend" ? stored : "schedule";
    } catch {
        return "schedule";
    }
}

const useStyles = makeStyles({
    page: {
        boxSizing: "border-box",
        display: "flex",
        width: "100%",
        overflow: "hidden",
        backgroundColor: palette.paper,
        color: palette.text,
    },
    panel: { boxSizing: "border-box", flex: "1 1 auto", minWidth: 0, height: "100%", overflowY: "auto", padding: "16px" },
    bar: {
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        alignItems: "center",
        flexWrap: "wrap",
        margin: "0 0 12px",
        padding: "10px 12px",
        backgroundColor: palette.card,
        borderRadius: "8px",
        border: `1px solid ${palette.border}`,
    },
    name: { margin: 0, fontSize: "18px", fontWeight: 600 },
    meta: { margin: "4px 0 0", color: palette.textMuted, fontSize: "12px" },
    section: { marginTop: "14px" },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    switch: { display: "flex", gap: "4px", marginBottom: "8px", alignItems: "center" },
    switchSpacer: { flex: "1 1 auto" },
    exportButton: { marginLeft: "auto" },
    actions: { display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" },
    modes: { display: "flex", gap: "4px", alignItems: "center" },
    exportWrap: { position: "relative" },
    exportMenu: {
        position: "absolute",
        top: "calc(100% + 4px)",
        right: 0,
        zIndex: 20,
        display: "flex",
        flexDirection: "column",
        minWidth: "190px",
        padding: "4px",
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.18)",
    },
    exportOption: { justifyContent: "flex-start" },
    printOnly: { display: "none", margin: "0 0 6px", color: palette.text, fontSize: "12px", fontWeight: 600 },
    center: { display: "flex", justifyContent: "center", padding: "32px 0" },
});

function analyze(bundle: ScheduleBundle, today: string): Analysis {
    const contractual = contractualAtRisk(bundle.tasks, today);
    const computedWbs = computeWbs(bundle.tasks);
    const wbs = wbsMap(bundle.baselineTasks, computedWbs);
    return {
        overdue: overdueTasks(bundle.tasks, today),
        milestones: overdueMilestones(bundle.tasks, today),
        contractual,
        contractualCount: bundle.tasks.filter((task) => task.isMilestone && task.contractualDate !== null).length,
        slipped: slippedTasks(bundle.tasks, bundle.baselineTasks),
        finishSlip: projectFinishSlip(bundle.tasks, bundle.baselineTasks),
        currentFinish: latestEnd(bundle.tasks),
        wbs,
        assignees: bundle.assignees,
        timeline: milestoneRows(bundle.tasks, bundle.baselineTasks, today, computedWbs),
        conflicts: bundle.dependencies === null ? null : dependencyConflicts(bundle.tasks, bundle.dependencies, wbs),
        today,
    };
}

function countTone(count: number, positive: Rag): Rag {
    return count > 0 ? positive : "green";
}

export const Dashboard: React.FC<DashboardProps> = ({
    projects, loadingProjects, webAPI, navigation, getString, locale, theme, width, height,
}) => {
    const styles = useStyles();
    const [selectedId, setSelectedId] = React.useState<string | null>(null);
    const [portfolio, setPortfolio] = React.useState(false);
    const [bundle, setBundle] = React.useState<ScheduleBundle | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [tab, setTab] = React.useState<TaskTab>("overdue");
    const [evalMode, setEvalMode] = React.useState<EvalMode>("today");
    const [projectPaneCollapsed, setProjectPaneCollapsed] = React.useState<boolean>(readPaneCollapsed);
    const [printing, setPrinting] = React.useState(false);
    const [popupBlocked, setPopupBlocked] = React.useState(false);
    const [exportMenuOpen, setExportMenuOpen] = React.useState(false);
    const [exporting, setExporting] = React.useState(false);
    const [exportFailed, setExportFailed] = React.useState(false);
    const exportWrapRef = React.useRef<HTMLDivElement>(null);
    const exportErrorTimer = React.useRef<number | undefined>(undefined);
    const [rules, setRules] = React.useState<ThresholdRules>({});
    const [counts, setCounts] = React.useState<Map<string, OverdueCounts> | null>(null);
    const [deltas, setDeltas] = React.useState<Map<string, EvmDelta> | null>(null);
    const [loadingCounts, setLoadingCounts] = React.useState(false);
    const [portfolioTab, setPortfolioTab] = React.useState<PortfolioTab>(readPortfolioTab);
    const [risks, setRisks] = React.useState<PortfolioRisk[] | null>(null);
    const [riskStatus, setRiskStatus] = React.useState<RiskLoadStatus>("idle");
    const [trend, setTrend] = React.useState<TrendSnapshot[] | null>(null);
    const [trendStatus, setTrendStatus] = React.useState<TrendLoadStatus>("idle");
    const countsRun = React.useRef(0);
    const risksRun = React.useRef(0);
    const risksRequested = React.useRef(false);
    const trendRun = React.useRef(0);
    const trendRequested = React.useRef(false);
    const reportRef = React.useRef<HTMLDivElement>(null);
    const webApiRef = React.useRef(webAPI);
    webApiRef.current = webAPI;
    const dash = getString("Dash");
    const notAvailable = getString("NotAvailable");

    const refreshRisks = (): void => {
        risksRequested.current = true;
        const run = ++risksRun.current;
        setRiskStatus("loading");
        const load = async (): Promise<void> => {
            const loaded = await loadOpenRisks(webApiRef.current);
            if (run !== risksRun.current) return;
            setRisks(loaded);
            setRiskStatus(loaded === null ? "error" : "ready");
        };
        void load();
    };

    const refreshTrend = (): void => {
        trendRequested.current = true;
        const run = ++trendRun.current;
        setTrendStatus("loading");
        const load = async (): Promise<void> => {
            const loaded = await loadEvmTrend(webApiRef.current);
            if (run !== trendRun.current) return;
            setTrend(loaded);
            setTrendStatus(loaded === null ? "error" : "ready");
        };
        void load();
    };

    // The portfolio grouping needs the latest snapshot of each project: it reuses the Trend cache and loads it only once.
    const ensureTrend = (): void => {
        if (!trendRequested.current) refreshTrend();
    };

    const refreshCounts = (): void => {
        if (risksRequested.current) refreshRisks();
        if (trendRequested.current) refreshTrend();
        const run = ++countsRun.current;
        setLoadingCounts(true);
        const load = async (): Promise<void> => {
            const [result, loadedDeltas] = await Promise.all([loadOverdueCounts(webApiRef.current, todayKey()), loadEvmDeltas(webApiRef.current)]);
            if (run !== countsRun.current) return;
            setCounts(result);
            setDeltas(loadedDeltas);
            setLoadingCounts(false);
        };
        void load();
    };

    // Thresholds and per-project counters are loaded once at start; the Refresh button reloads the counters.
    React.useEffect(() => {
        let cancel = false;
        const load = async (): Promise<void> => {
            const loaded = await loadThresholds(webApiRef.current);
            if (!cancel) setRules(loaded);
        };
        void load();
        refreshCounts();
        return () => { cancel = true; countsRun.current++; risksRun.current++; trendRun.current++; };
    }, []);

    // Risks are loaded the first time the Risks tab is shown; Refresh reloads them afterwards.
    React.useEffect(() => {
        if (portfolio && portfolioTab === "risks" && !risksRequested.current) refreshRisks();
    }, [portfolio, portfolioTab]);

    // The monthly EVM snapshots are loaded the first time the Trend tab is shown; Refresh reloads them afterwards.
    React.useEffect(() => {
        if (portfolio && portfolioTab === "trend" && !trendRequested.current) refreshTrend();
    }, [portfolio, portfolioTab]);

    // The plan export menu closes with a click outside it or the Escape key; the error timer is cleared on unmount.
    React.useEffect(() => {
        if (!exportMenuOpen) return;
        const onPointer = (event: MouseEvent): void => {
            if (exportWrapRef.current && event.target instanceof Node && !exportWrapRef.current.contains(event.target)) setExportMenuOpen(false);
        };
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") setExportMenuOpen(false);
        };
        document.addEventListener("mousedown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onPointer);
            document.removeEventListener("keydown", onKey);
        };
    }, [exportMenuOpen]);

    React.useEffect(() => () => window.clearTimeout(exportErrorTimer.current), []);

    React.useEffect(() => {
        try {
            window.localStorage.setItem(PORTFOLIO_TAB_KEY, portfolioTab);
        } catch {
            // Storage can be blocked by the browser; the state still works for the session.
        }
    }, [portfolioTab]);

    React.useEffect(() => {
        try {
            window.localStorage.setItem(PANE_COLLAPSED_KEY, String(projectPaneCollapsed));
        } catch {
            // Storage can be blocked by the browser; the state still works for the session.
        }
    }, [projectPaneCollapsed]);

    React.useEffect(() => {
        if (!selectedId) return;
        let cancel = false;
        setLoading(true);
        setError(null);
        setBundle(null);
        const load = async (): Promise<void> => {
            try {
                const data = await loadSchedule(webApiRef.current, selectedId);
                if (cancel) return;
                setBundle(data);
                setLoading(false);
            } catch (reason: unknown) {
                if (cancel) return;
                setError(reason instanceof Error && reason.message ? reason.message : getString("LoadError"));
                setLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [selectedId]);

    const cutoff = bundle?.lastCutoffDate ?? null;
    const useCutoff = evalMode === "close" && cutoff !== null;
    const evaluated = useCutoff && cutoff !== null ? cutoff : todayKey();
    const analysis = React.useMemo(() => (bundle ? analyze(bundle, evaluated) : null), [bundle, evaluated]);
    const selected = projects.find((project) => project.id === selectedId) ?? null;
    const day = (value: string | null): string => formatDay(locale, value, dash);
    const whole = (value: number): string => formatNumber(locale, value, 0, dash);

    const namedBaseline = bundle?.baseline?.name ?? "";
    const baselineName = bundle ? (namedBaseline !== "" ? namedBaseline : getString("NoBaseline")) : dash;
    const todayLabel = useCutoff
        ? fill(getString("CutoffLabel"), `${evaluated.slice(8, 10)}/${evaluated.slice(5, 7)}`)
        : getString("Today");

    // The report is printed from a render with the print limits applied, so the copy of the DOM is already the one-page version.
    React.useEffect(() => {
        if (!printing) return;
        const root = reportRef.current;
        if (root && selected) {
            const projectName = selected.name || dash;
            const finishSlip = analysis?.finishSlip ?? null;
            const opened = openPrintReport(root, {
                title: getString("ReportTitle"),
                windowTitle: `${projectName} - ${REPORT_FILE_KIND}`,
                generatedAt: new Date(),
                more: (hidden) => fill(getString("MoreRows"), whole(hidden)),
                details: [
                    `${getString("ProjectLabel")}: ${projectName}`,
                    fill(getString("EvaluatedOn"), day(evaluated)),
                    `${getString("BaselineLabel")}: ${baselineName}`,
                    `${getString("BaselineFinish")}: ${day(finishSlip?.baselineFinish ?? null)}`,
                    `${getString("CurrentFinish")}: ${day(analysis?.currentFinish ?? null)}`,
                ],
            });
            setPopupBlocked(!opened);
        }
        setPrinting(false);
    }, [printing]);

    const selectProject = (id: string): void => {
        setPortfolio(false);
        setSelectedId(id);
    };

    const exportPlanAs = (format: PlanFormat): void => {
        setExportMenuOpen(false);
        if (!bundle || !selected || exporting) return;
        setExporting(true);
        setExportFailed(false);
        window.clearTimeout(exportErrorTimer.current);
        const run = async (): Promise<void> => {
            try {
                await exportPlan({
                    webAPI: webApiRef.current, projectId: selected.id, projectName: selected.name, bundle, locale, evaluated, format, getString,
                });
            } catch (reason: unknown) {
                console.warn(`ScheduleDashboard: plan export failed: ${reason instanceof Error ? reason.message : String(reason)}`);
                setExportFailed(true);
                exportErrorTimer.current = window.setTimeout(() => setExportFailed(false), EXPORT_ERROR_MS);
            } finally {
                setExporting(false);
            }
        };
        void run();
    };

    const openProject = (): void => {
        if (!selected) return;
        const run = async (): Promise<void> => {
            try {
                await openRecordInNewTab(navigation, "msdyn_project", selected.id);
            } catch {
                // The platform already reports a form that cannot be opened.
            }
        };
        void run();
    };

    const openTask = (taskId: string): void => {
        const run = async (): Promise<void> => {
            try {
                await openRecordInNewTab(navigation, "msdyn_projecttask", taskId);
            } catch {
                // The platform already reports a form that cannot be opened.
            }
        };
        void run();
    };

    const openRiskRecord = (entity: string, id: string): void => {
        const run = async (): Promise<void> => {
            try {
                await openRecordInNewTab(navigation, entity, id);
            } catch {
                // The platform already reports a form that cannot be opened.
            }
        };
        void run();
    };

    /** Card tooltip from the help table row (HelpCardN = name|shows|how): what it shows, then how it is calculated. */
    const cardHelp = (key: string): string => {
        const [, shows, how] = getString(key).split("|");
        return shows && how ? `${shows}.${HELP_LINE_BREAK}${how}` : "";
    };

    const kpis = (data: Analysis): KpiItem[] => {
        const longOverdue = data.overdue.filter((item) => item.days >= LONG_OVERDUE_DAYS).length;
        const slip = data.finishSlip;
        const contractual = data.contractual;
        return [
            {
                label: getString("KpiOverdueTasks"),
                help: cardHelp("HelpCard1"),
                value: whole(data.overdue.length),
                hint: fill(getString("KpiOverdueTasksHint"), whole(longOverdue)),
                tone: countTone(data.overdue.length, "red"),
            },
            {
                label: getString("KpiOverdueMilestones"),
                help: cardHelp("HelpCard2"),
                value: whole(data.milestones.length),
                hint: data.milestones[0]?.task.name || undefined,
                tone: countTone(data.milestones.length, "red"),
            },
            {
                label: getString("KpiContractual"),
                help: cardHelp("HelpCard3"),
                value: contractual === null ? notAvailable : whole(contractual.length),
                hint: contractual === null
                    ? getString("KpiContractualNone")
                    : fill(getString("KpiContractualHint"), whole(contractual.length), whole(data.contractualCount)),
                tone: contractual === null ? "neutral" : countTone(contractual.length, "amber"),
            },
            {
                label: getString("KpiSlipped"),
                help: cardHelp("HelpCard4"),
                value: bundle?.baselineTasks ? whole(data.slipped.length) : notAvailable,
                hint: getString("KpiSlippedHint"),
                tone: bundle?.baselineTasks ? countTone(data.slipped.length, "amber") : "neutral",
            },
            {
                label: getString("KpiFinishSlip"),
                help: cardHelp("HelpCard5"),
                value: slip === null ? notAvailable : fill(getString("DaysShort"), formatSigned(locale, slip.days, 0, dash)),
                hint: slip === null
                    ? getString("KpiFinishSlipNoBaseline")
                    : fill(getString("FinishSlipHint"), day(slip.baselineFinish), day(slip.currentFinish)),
                tone: slip === null ? "neutral" : slip.days > 0 ? "red" : "green",
            },
            {
                label: getString("DependencyConflicts"),
                value: data.conflicts === null ? dash : whole(data.conflicts.length),
                tone: data.conflicts !== null && data.conflicts.length > 0 ? "amber" : "neutral",
                help: getString("DependencyConflictsHelp"),
            },
        ];
    };

    const conflictsSection = (data: Analysis): JSX.Element => {
        const conflicts = data.conflicts ?? [];
        const columns: Column[] = [
            { key: "predecessor", label: getString("Predecessor") },
            { key: "successor", label: getString("Successor") },
            { key: "type", label: getString("LinkType"), fit: true },
            { key: "predecessorDate", label: getString("PredecessorDate"), fit: true },
            { key: "successorDate", label: getString("SuccessorDate"), fit: true },
            { key: "days", label: getString("OverlapDays"), numeric: true },
        ];
        const label = (end: DependencyConflict["predecessor"]): string => `${end.wbs} ${end.name || dash}`;
        const rows: SortableRow[] = conflicts.map((item) => ({
            cells: [label(item.predecessor), label(item.successor), item.type, day(item.predecessor.date), day(item.successor.date), whole(item.days)],
            sortKeys: [label(item.predecessor), label(item.successor), item.type, item.predecessor.date, item.successor.date, item.days],
            openIds: [item.predecessor.id, item.successor.id, null, null, null, null],
        }));
        const exportConflicts = (): void => {
            const kind = getString("DependencyConflicts");
            const lines = conflicts.map((item) => [
                label(item.predecessor), label(item.successor), item.type, dayDate(item.predecessor.date), dayDate(item.successor.date),
                roundedNumber(item.days),
            ]);
            downloadXlsx(exportFileName(selected?.name ?? "", kind), kind, columns.map((column) => column.label), lines);
        };
        return (
            <section className={styles.section}>
                <h3 className={styles.label}>{getString("DependencyConflicts")}</h3>
                <div className={styles.box}>
                    <div className={styles.switch}>
                        <p className={styles.meta}>{getString("DependencyConflictsHelp")}</p>
                        <Button
                            className={styles.exportButton}
                            size="small"
                            icon={<DownloadIcon />}
                            title={getString("ExportHint")}
                            disabled={conflicts.length === 0}
                            onClick={exportConflicts}
                        >
                            {getString("Export")}
                        </Button>
                    </div>
                    <SortableGrid
                        columns={columns}
                        rows={rows}
                        empty={getString(data.conflicts === null ? "DependencyLoadError" : "NoDependencyConflicts")}
                        onOpen={openTask}
                    />
                </div>
            </section>
        );
    };

    const tasksSection = (data: Analysis): JSX.Element => {
        const overdueColumns: Column[] = [
            { key: "wbs", label: getString("ColWbs"), fit: true },
            { key: "task", label: getString("ColTask") },
            { key: "owner", label: getString("ColOwner") },
            { key: "end", label: getString("ColEnd"), fit: true },
            { key: "days", label: getString("ColDaysLate"), numeric: true },
            { key: "percent", label: getString("ColPercent"), numeric: true },
        ];
        const slippedColumns: Column[] = [
            { key: "wbs", label: getString("ColWbs"), fit: true },
            { key: "task", label: getString("ColTask") },
            { key: "baseline", label: getString("ColBaselineFinish"), fit: true },
            { key: "end", label: getString("ColCurrentFinish"), fit: true },
            { key: "days", label: getString("ColDays"), numeric: true },
        ];
        const items = tab === "overdue" ? data.overdue : data.slipped;
        const limit = printing ? PRINT_MAX_ROWS : MAX_ROWS;
        const shownItems = items.slice(0, limit);
        const rows = tab === "overdue"
            ? data.overdue.slice(0, limit).map((item) => [
                wbsOf(data.wbs, item.task.id), item.task.name || dash, assigneesText(data.assignees.get(item.task.id), dash),
                day(item.task.end), whole(item.days), formatPercent(locale, item.task.percent ?? 0, dash),
            ])
            : data.slipped.slice(0, limit).map((item) => [
                wbsOf(data.wbs, item.task.id), item.task.name || dash, day(item.baselineFinish), day(item.task.end), whole(item.days),
            ]);
        const daysColumn = 4;
        const negative = shownItems.map(() => Array.from({ length: rows[0]?.length ?? 0 }, (_, index) => index === daysColumn));
        const exportTasks = (): void => {
            const header = (tab === "overdue" ? overdueColumns : slippedColumns).map((column) => column.label);
            const lines = tab === "overdue"
                ? data.overdue.map((item) => [
                    wbsOf(data.wbs, item.task.id), item.task.name, assigneesText(data.assignees.get(item.task.id), dash),
                    dayDate(item.task.end), roundedNumber(item.days), roundedNumber(item.task.percent ?? 0),
                ])
                : data.slipped.map((item) => [
                    wbsOf(data.wbs, item.task.id), item.task.name, dayDate(item.baselineFinish), dayDate(item.task.end),
                    roundedNumber(item.days),
                ]);
            const kind = getString(tab === "overdue" ? "FileOverdue" : "FileSlipped");
            downloadXlsx(exportFileName(selected?.name ?? "", kind), kind, header, lines);
        };
        const more = items.length > limit ? fill(getString("MoreRows"), whole(items.length - limit)) : undefined;
        return (
            <section className={styles.section}>
                <h3 className={styles.label}>{getString("TasksTitle")}</h3>
                <div className={styles.box} data-print-tasks={items.length}>
                    <p className={styles.printOnly} data-print-only="true">
                        {fill(getString(tab === "overdue" ? "TabOverdue" : "TabSlipped"), whole(items.length))}
                    </p>
                    <div className={styles.switch} data-noprint="true">
                        <Button
                            size="small"
                            appearance={tab === "overdue" ? "primary" : "secondary"}
                            aria-pressed={tab === "overdue"}
                            onClick={() => setTab("overdue")}
                        >
                            {fill(getString("TabOverdue"), whole(data.overdue.length))}
                        </Button>
                        <Button
                            size="small"
                            appearance={tab === "slipped" ? "primary" : "secondary"}
                            aria-pressed={tab === "slipped"}
                            onClick={() => setTab("slipped")}
                        >
                            {fill(getString("TabSlipped"), whole(data.slipped.length))}
                        </Button>
                        <Button
                            className={styles.exportButton}
                            size="small"
                            icon={<DownloadIcon />}
                            title={getString("ExportHint")}
                            disabled={items.length === 0}
                            onClick={exportTasks}
                        >
                            {getString("Export")}
                        </Button>
                    </div>
                    <Grid
                        columns={tab === "overdue" ? overdueColumns : slippedColumns}
                        rows={rows}
                        negative={negative}
                        empty={getString(tab === "overdue" ? "NoOverdueTasks" : "NoSlippedTasks")}
                        more={more}
                        ids={shownItems.map((item) => item.task.id)}
                        onOpen={openTask}
                    />
                </div>
            </section>
        );
    };

    const pageHeight = height > 0 ? `${height}px` : `${MIN_HEIGHT_PX}px`;
    const pageWidth = width > 0 ? `${width}px` : "100%";

    return (
        <FluentProvider theme={theme} applyStylesToPortals={false} style={{ width: "100%", height: "100%", minWidth: 0, flex: "1 1 auto" }}>
            <div className={styles.page} style={{ height: pageHeight, width: pageWidth }}>
                <ProjectList
                    projects={projects}
                    selectedId={selectedId}
                    portfolio={portfolio}
                    loadingMore={loadingProjects}
                    counts={counts}
                    loadingCounts={loadingCounts}
                    rules={rules}
                    onRefresh={refreshCounts}
                    onSelect={selectProject}
                    onSelectPortfolio={() => setPortfolio(true)}
                    collapsed={projectPaneCollapsed}
                    onToggleCollapsed={() => setProjectPaneCollapsed((value) => !value)}
                    selectedName={portfolio ? fill(getString("AllProjects"), whole(projects.length)) : selected?.name ?? ""}
                    labels={{
                        title: fill(getString("ProjectsTitle"), whole(projects.length)),
                        allProjects: fill(getString("AllProjects"), whole(projects.length)),
                        search: getString("SearchPlaceholder"),
                        empty: getString("NoProjects"),
                        noMatches: getString("NoMatches"),
                        loadingMore: getString("LoadingMore"),
                        endOf: (finish) => fill(getString("EndLabel"), day(finish)),
                        dash,
                        refresh: getString("Refresh"),
                        sortBy: getString("SortBy"),
                        sortOptions: {
                            name: getString("SortName"),
                            overdueTasks: getString("SortOverdueTasks"),
                            overdueMilestones: getString("SortOverdueMilestones"),
                            spi: getString("SortLowestSpi"),
                            cpi: getString("SortLowestCpi"),
                        },
                        overdueTasks: (count) => fill(getString("ChipOverdue"), whole(count)),
                        overdueMilestones: (count) => fill(getString("ChipMilestones"), whole(count)),
                        collapse: getString("CollapseProjectPane"),
                        expand: getString("ExpandProjectPane"),
                    }}
                />
                <div className={styles.panel}>
                    {portfolio ? (
                        <div className={styles.switch}>
                            <Button
                                size="small"
                                appearance={portfolioTab === "schedule" ? "primary" : "secondary"}
                                aria-pressed={portfolioTab === "schedule"}
                                onClick={() => setPortfolioTab("schedule")}
                            >
                                {getString("TabSchedule")}
                            </Button>
                            <Button
                                size="small"
                                appearance={portfolioTab === "risks" ? "primary" : "secondary"}
                                aria-pressed={portfolioTab === "risks"}
                                onClick={() => setPortfolioTab("risks")}
                            >
                                {getString("TabRisks")}
                            </Button>
                            <Button
                                size="small"
                                appearance={portfolioTab === "trend" ? "primary" : "secondary"}
                                aria-pressed={portfolioTab === "trend"}
                                onClick={() => setPortfolioTab("trend")}
                            >
                                {getString("TabTrend")}
                            </Button>
                            <span className={styles.switchSpacer} />
                            <HelpDialog getString={getString} />
                        </div>
                    ) : null}
                    {portfolio && portfolioTab === "schedule" ? (
                        <PortfolioView
                            projects={projects}
                            counts={counts}
                            deltas={deltas}
                            snapshots={trend}
                            onNeedSnapshots={ensureTrend}
                            rules={rules}
                            locale={locale}
                            getString={getString}
                            onOpenProject={selectProject}
                        />
                    ) : null}
                    {portfolio && portfolioTab === "risks" ? (
                        <RiskPortfolioView
                            projects={projects}
                            risks={risks}
                            status={riskStatus}
                            locale={locale}
                            getString={getString}
                            onOpenRisk={(id) => openRiskRecord("msdyn_projectrisk", id)}
                            onOpenProject={(id) => openRiskRecord("msdyn_project", id)}
                        />
                    ) : null}
                    {portfolio && portfolioTab === "trend" ? (
                        <TrendPortfolioView projects={projects} snapshots={trend} status={trendStatus} locale={locale} getString={getString} />
                    ) : null}
                    {!portfolio && selected ? (
                        <>
                            <div className={styles.bar}>
                                <div>
                                    <h2 className={styles.name}>{selected.name || dash}</h2>
                                    <p className={styles.meta}>
                                        {getString("BaselineLabel")}: {baselineName}
                                        {" · "}{getString("BaselineFinish")}: {day(analysis?.finishSlip?.baselineFinish ?? null)}
                                        {" · "}{getString("CurrentFinish")}: {day(analysis?.currentFinish ?? null)}
                                        {bundle ? <>{" · "}{fill(getString("EvaluatedOn"), day(evaluated))}</> : null}
                                    </p>
                                </div>
                                <div className={styles.actions}>
                                    <div className={styles.modes}>
                                        <Button
                                            size="small"
                                            appearance={!useCutoff ? "primary" : "secondary"}
                                            aria-pressed={!useCutoff}
                                            onClick={() => setEvalMode("today")}
                                        >
                                            {getString("Today")}
                                        </Button>
                                        <Button
                                            size="small"
                                            appearance={useCutoff ? "primary" : "secondary"}
                                            aria-pressed={useCutoff}
                                            disabledFocusable={!bundle || cutoff === null}
                                            title={bundle && cutoff === null ? getString("NoEvmSnapshot") : undefined}
                                            onClick={() => setEvalMode("close")}
                                        >
                                            {getString("LastClose")}
                                        </Button>
                                    </div>
                                    <HelpDialog getString={getString} />
                                    <Button disabled={!analysis || printing} onClick={() => { setPopupBlocked(false); setPrinting(true); }}>
                                        {getString("ReportPdf")}
                                    </Button>
                                    <div className={styles.exportWrap} ref={exportWrapRef} data-noprint="true">
                                        <Button
                                            disabled={!bundle || exporting}
                                            aria-haspopup="menu"
                                            aria-expanded={exportMenuOpen}
                                            onClick={() => setExportMenuOpen((value) => !value)}
                                        >
                                            {getString(exporting ? "Exporting" : "ExportPlan")}
                                        </Button>
                                        {exportMenuOpen ? (
                                            <div className={styles.exportMenu} role="menu">
                                                {PLAN_FORMATS.map((item) => (
                                                    <Button
                                                        key={item.format}
                                                        className={styles.exportOption}
                                                        appearance="subtle"
                                                        size="small"
                                                        role="menuitem"
                                                        onClick={() => exportPlanAs(item.format)}
                                                    >
                                                        {getString(item.label)}
                                                    </Button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>
                                    <Button appearance="primary" onClick={openProject}>{getString("OpenProject")}</Button>
                                </div>
                            </div>
                            {popupBlocked ? (
                                <MessageBar intent="warning"><MessageBarBody>{getString("PopupBlocked")}</MessageBarBody></MessageBar>
                            ) : null}
                            {exportFailed ? (
                                <MessageBar intent="error"><MessageBarBody>{getString("PlanExportError")}</MessageBarBody></MessageBar>
                            ) : null}
                            {loading ? <div className={styles.center}><Spinner label={getString("LoadingProject")} /></div> : null}
                            {error ? (
                                <MessageBar intent="error"><MessageBarBody>{getString("LoadError")}: {error}</MessageBarBody></MessageBar>
                            ) : null}
                            {analysis ? (
                                <>
                                <div ref={reportRef}>
                                    <KpiGrid items={kpis(analysis)} />
                                    <section className={styles.section}>
                                        <h3 className={styles.label}>{getString("MilestonesTitle")}</h3>
                                        <div className={styles.box}>
                                            <MilestoneTimeline
                                                rows={analysis.timeline}
                                                today={analysis.today}
                                                todayLabel={todayLabel}
                                                printing={printing}
                                                locale={locale}
                                                getString={getString}
                                                projectName={selected.name}
                                                onOpen={openTask}
                                            />
                                        </div>
                                    </section>
                                    {tasksSection(analysis)}
                                </div>
                                {conflictsSection(analysis)}
                                </>
                            ) : null}
                        </>
                    ) : null}
                </div>
            </div>
        </FluentProvider>
    );
};
