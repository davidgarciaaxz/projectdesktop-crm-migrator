import * as React from "react";
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    FluentProvider,
    MessageBar,
    MessageBarBody,
    Spinner,
    Tab,
    TabList,
    Theme,
    makeStyles,
} from "@fluentui/react-components";
import { calculateEvm, loadDashboard, loadLines, openSnapshot, openSnapshotList } from "../api";
import { CostExportFormat, exportCosts } from "../costExport";
import { DEFAULT_CURRENCY, DashboardBundle, LiveResult } from "../models";
import {
    EvmHeader,
    EvmTask,
    Notice,
    Rag,
    UnitMode,
    EvolutionRow,
    MONTHS_RULE,
    baselineChanges,
    ThresholdRule,
    costSummary,
    eacByPerformance,
    mainEac,
    marginPct,
    vacPct,
    vacRule,
    costVariance,
    currentMonth,
    cutoffDateIso,
    cvRag,
    evolutionRows,
    scheduleVariance,
    unitValues,
    variancePct,
    lastDayOfMonthText,
    monthRelation,
    eacDeviation,
    eacHours,
    fill,
    indexThresholds,
    marginAtCompletion,
    monthlyPoints,
    percentHours,
    pointsGap,
    cpiOfPeriod,
    cpiOfType,
    previousByMonth,
    rag,
    ruleFor,
    sCurve,
    taskCv,
    taskSv,
    topDeviations,
    topRisks,
    trendDelta,
} from "../metrics";
import { formatDay, formatMoney, formatMonth, formatNumber, formatPercent, formatSigned } from "./format";
import { HelpIcon, KpiGrid, KpiItem } from "./KpiGrid";
import { HelpText } from "./HelpText";
import { LineChart } from "./LineChart";
import { Phase2Blocks } from "./Phase2";
import { riskScore } from "../risk";
import { palette } from "./palette";
import { formatGenerated, openPrintReport } from "./print";
import { BoardLine, BoardTable, CostSummaryTable, EvolutionTable, SnapshotTable, TaskDetail, TextButton } from "./Tables";
import { ChangesTab } from "./ChangesTab";

export interface DashboardProps {
    projectId: string;
    entityName: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    canSave: boolean;
    disabled: boolean;
    locale: string;
    theme: Theme;
}

interface LineEntry {
    rows?: EvmTask[];
    error?: boolean;
}

interface Banner {
    intent: "error" | "warning" | "success";
    text: string;
}

const useStyles = makeStyles({
    page: {
        boxSizing: "border-box",
        width: "100%",
        minHeight: "640px",
        padding: "16px",
        backgroundColor: palette.paper,
        color: palette.text,
        "@media print": { backgroundColor: palette.card, padding: "0" },
    },
    meta: { margin: 0, color: palette.textMuted, fontSize: "13px" },
    chip: { margin: "6px 0 0", color: palette.purple, fontWeight: 700, fontSize: "13px" },
    hint: { margin: "2px 0 0", color: palette.textMuted, fontSize: "11px" },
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
    baseline: { margin: 0, color: palette.text, fontSize: "13px" },
    savingHint: { margin: 0, color: palette.textMuted, fontSize: "12px" },
    actions: { display: "flex", gap: "8px", flexWrap: "wrap" },
    exportWrap: { position: "relative", display: "inline-block" },
    exportMenu: {
        position: "absolute",
        top: "100%",
        right: 0,
        zIndex: 10,
        marginTop: "4px",
        minWidth: "200px",
        display: "flex",
        flexDirection: "column",
        padding: "4px",
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "6px",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
    },
    exportItem: {
        textAlign: "left",
        padding: "6px 10px",
        border: "none",
        borderRadius: "4px",
        backgroundColor: "transparent",
        color: palette.text,
        font: "inherit",
        cursor: "pointer",
        ":hover": { backgroundColor: palette.headerBg },
    },
    section: { marginTop: "14px" },
    labelRow: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", marginBottom: "8px" },
    label: { margin: 0, color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    split: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1.25fr) minmax(280px, 0.9fr)",
        gap: "12px",
        "@media (max-width: 1100px)": { gridTemplateColumns: "1fr" },
        "@media print": { gridTemplateColumns: "minmax(0, 1.25fr) minmax(280px, 0.9fr)" },
    },
    panel: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    trend: { display: "flex", gap: "16px", flexWrap: "wrap", marginTop: "8px", color: palette.text, fontSize: "13px" },
    switch: { display: "flex", gap: "4px" },
    zoomRow: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" },
    month: { border: `1px solid ${palette.border}`, borderRadius: "4px", padding: "6px 8px", font: "inherit" },
    noPrint: { "@media print": { display: "none" } },
    stack: { display: "flex", flexDirection: "column", gap: "8px" },
    helpSurface: { maxWidth: "760px" },
    helpBody: { display: "flex", flexDirection: "column", gap: "8px", maxHeight: "60vh", overflowY: "auto" },
    helpTable: { width: "100%", borderCollapse: "collapse", fontSize: "13px", color: palette.text },
    helpTh: {
        textAlign: "left",
        padding: "6px 8px",
        backgroundColor: palette.headerBg,
        borderBottom: `1px solid ${palette.border}`,
        fontWeight: 600,
    },
    helpTd: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top" },
    helpName: { fontWeight: 600, whiteSpace: "nowrap" },
    helpSection: { margin: "8px 0 0", color: palette.tealText, fontSize: "14px", fontWeight: 700 },
    views: { marginBottom: "4px", "@media print": { display: "none" } },
});

const HELP_ROWS: [string, string][] = [
    ["KpiEv", "HelpEvPct"],
    ["KpiCpi", "HelpCpi"],
    ["KpiSpi", "HelpSpi"],
    ["KpiCv", "HelpCv"],
    ["KpiSv", "HelpSv"],
    ["KpiSvt", "HelpSvt"],
    ["KpiEac", "HelpEac"],
    ["KpiEact", "HelpEact"],
    ["KpiMargin", "HelpMargin"],
    ["KpiCollection", "HelpCollection"],
    ["KpiBac", "HelpBac"],
    ["KpiPv", "HelpPv"],
    ["KpiEvAmount", "HelpEv"],
    ["KpiAc", "HelpAc"],
    ["KpiEtc", "HelpEtc"],
    ["KpiVac", "HelpVac"],
    ["KpiTcpi", "HelpTcpi"],
    ["KpiHours", "HelpHoursPct"],
    ["KpiReserve", "HelpReserve"],
    ["Trend", "HelpTrend"],
    ["SectionEvolution", "HelpEvolution"],
    ["ChartS", "HelpScurve"],
];

/** Help section of the «What changed» tab: [element, how it is calculated]. */
const CHANGES_HELP_ROWS: [string, string][] = [
    ["ChgCompare", "HelpChgCompare"],
    ["ChgSummaryTitle", "HelpChgSummary"],
    ["KpiCpi", "HelpChgCpi"],
    ["KpiSpi", "HelpChgSpi"],
    ["ChgCardSvt", "HelpChgSvt"],
    ["ExpEac", "HelpChgEac"],
    ["ChgCardEvMonth", "HelpChgEvMonth"],
    ["ChgCardAcMonth", "HelpChgAcMonth"],
    ["ChgBridgeTitle", "HelpChgBridge"],
    ["ChgTypesTitle", "HelpChgTypes"],
    ["ChgTasksTitle", "HelpChgTasks"],
    ["ChgFinishTitle", "HelpChgFinish"],
    ["ChgChecksTitle", "HelpChgChecks"],
    ["ChgExport", "HelpChgExport"],
];

const EVOLUTION_MONTHS = 12;

/** S-curve markers: EV diamond (half diagonal) and AC circle radius, in chart units; when they share a month EV shifts left and AC right. */
const EV_MARKER_SIZE = 8;
const AC_MARKER_SIZE = 7;
const AC_MARKER_NUDGE = 4;

/** Below this number of months with EV or AC in the S-curve range, a note explains where those points come from. */
const SCURVE_MIN_SNAPSHOTS = 2;

/** yyyy-MM as mmm-yy in the user's language, e.g. dic-26 / Dec-26. */
function shortMonth(month: string, locale: string): string {
    const year = Number(month.slice(0, 4));
    const number = Number(month.slice(5, 7));
    if (!Number.isFinite(year) || !Number.isFinite(number)) return month;
    const name = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, number - 1, 1))).replace(/\.$/, "");
    return `${name}-${month.slice(2, 4)}`;
}

function helpText(text: (key: string) => string, key: string, hoursMode = false): string {
    return hoursMode ? `${text(key)}${text("HelpHoursSuffix")}` : text(key);
}

type ZoomMode = "all" | "1y" | "6m";

const ZOOM_OPTIONS: { value: ZoomMode; label: string; months: number }[] = [
    { value: "all", label: "ZoomAll", months: 0 },
    { value: "1y", label: "Zoom1y", months: 12 },
    { value: "6m", label: "Zoom6m", months: 6 },
];

const ZOOM_MIN_SPAN_MONTHS = 24;

const EXPORT_MESSAGE_MS = 6000;

const EXPORT_OPTIONS: { format: CostExportFormat; label: string }[] = [
    { format: "xlsx", label: "ExportExcel" },
    { format: "csv-tasks", label: "ExportCsvTasks" },
    { format: "csv-monthly", label: "ExportCsvMonthly" },
    { format: "json", label: "ExportJson" },
];

function monthNumber(value: string | null | undefined): number | null {
    const match = /^(\d{4})-(\d{2})/.exec(value ?? "");
    return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
}

function shown(value: string | null | undefined, fallback: string): string {
    if (!value) return fallback;
    return value;
}

function noticeBanner(notice: Notice, text: (key: string) => string): Banner | null {
    if (notice.code === "calculated") return null;
    const message = notice.code === "noBaseline" ? text("Msg_NoBaseline")
        : notice.code === "exists" ? text("Msg_SnapshotExists")
            : notice.code === "noTasks" ? text("Msg_NoTasks")
                : notice.code === "saved" ? text("Msg_Saved")
                    : notice.text;
    const intent = notice.code === "saved" ? "success" : notice.code === "exists" ? "warning" : "error";
    return { intent, text: message };
}

function todayKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const CLOSING_GRACE_DAYS = 5;

export function isPastReportingMonth(month: Date, today: Date): boolean {
    const monthsBack = (today.getFullYear() - month.getFullYear()) * 12 + today.getMonth() - month.getMonth();
    if (monthsBack > 1) return true;
    return monthsBack === 1 && today.getDate() > CLOSING_GRACE_DAYS;
}

function clip(value: string): string {
    const clean = value.replace(/\s+/g, " ").trim();
    return clean.length > 180 ? `${clean.slice(0, 179)}…` : clean;
}

export const Dashboard: React.FC<DashboardProps> = ({
    projectId, entityName, webAPI, getString, canSave, disabled, locale, theme,
}) => {
    const styles = useStyles();
    const [bundle, setBundle] = React.useState<DashboardBundle | null>(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [reloadToken, setReloadToken] = React.useState(0);
    const [selectedId, setSelectedId] = React.useState<string | null>(null);
    const [mode, setMode] = React.useState<"snapshot" | "live">("snapshot");
    const [live, setLive] = React.useState<LiveResult | null>(null);
    const [lines, setLines] = React.useState<Record<string, LineEntry>>({});
    const [linesLoading, setLinesLoading] = React.useState(false);
    const [unit, setUnit] = React.useState<UnitMode>("cost");
    const [tab, setTab] = React.useState<"trend" | "scurve">("trend");
    const [view, setView] = React.useState<"main" | "changes">("main");
    const [zoom, setZoom] = React.useState<ZoomMode>("all");
    const [detail, setDetail] = React.useState(false);
    const [banner, setBanner] = React.useState<Banner | null>(null);
    const [busy, setBusy] = React.useState<"calc" | "save" | null>(null);
    const [saveOpen, setSaveOpen] = React.useState(false);
    const [savingSeconds, setSavingSeconds] = React.useState(0);
    const [pendingConfirm, setPendingConfirm] = React.useState<string | null>(null);
    const confirmResolver = React.useRef<((accepted: boolean) => void) | null>(null);

    React.useEffect(() => {
        if (busy !== "save") return undefined;
        setSavingSeconds(0);
        const timer = window.setInterval(() => setSavingSeconds((value) => value + 1), 1000);
        return () => window.clearInterval(timer);
    }, [busy]);
    const [helpOpen, setHelpOpen] = React.useState(false);
    const [month, setMonth] = React.useState(currentMonth());
    const [exportBusy, setExportBusy] = React.useState(false);
    const [exportMenuOpen, setExportMenuOpen] = React.useState(false);
    const [exportMessage, setExportMessage] = React.useState<string | null>(null);
    const exportTimer = React.useRef<number | undefined>(undefined);
    const pendingMonth = React.useRef<string | null>(null);
    const rootRef = React.useRef<HTMLDivElement>(null);
    const linesRef = React.useRef(lines);
    linesRef.current = lines;
    const dash = getString("Dash");
    const blocked = entityName !== "" && entityName !== "msdyn_project";

    React.useEffect(() => {
        if (!projectId || blocked) { setLoading(false); return; }
        let cancel = false;
        setLoading(true);
        setError(null);
        linesRef.current = {};
        setLines({});
        const load = async (): Promise<void> => {
            try {
                const data = await loadDashboard(webAPI, projectId);
                if (cancel) return;
                const wanted = pendingMonth.current;
                pendingMonth.current = null;
                const match = wanted ? data.snapshots.find((row) => row.header.reportingMonth === wanted) : undefined;
                setBundle(data);
                setSelectedId((match ?? data.snapshots[0])?.id ?? null);
                setMode("snapshot");
                setLive(null);
                setLoading(false);
            } catch (reason: unknown) {
                if (cancel) return;
                setError(reason instanceof Error ? reason.message : getString("LoadError"));
                setLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [projectId, blocked, reloadToken]);

    React.useEffect(() => {
        if (mode !== "snapshot" || !selectedId || linesRef.current[selectedId]) return;
        let cancel = false;
        setLinesLoading(true);
        const load = async (): Promise<void> => {
            try {
                const rows = await loadLines(webAPI, selectedId);
                if (cancel) return;
                setLines((prev) => ({ ...prev, [selectedId]: { rows } }));
                setLinesLoading(false);
            } catch {
                if (cancel) return;
                setLines((prev) => ({ ...prev, [selectedId]: { error: true } }));
                setLinesLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [selectedId, mode, reloadToken]);

    const currency = bundle?.currency ?? DEFAULT_CURRENCY;
    const money = React.useCallback((value: number | null) => formatMoney(locale, currency, value, dash), [locale, currency, dash]);
    const percent = React.useCallback((value: number | null) => formatPercent(locale, value, dash), [locale, dash]);
    const index = React.useCallback((value: number | null) => formatNumber(locale, value, 2, dash), [locale, dash]);
    const signed = React.useCallback((value: number | null) => formatSigned(locale, value, 2, dash), [locale, dash]);
    const hours = React.useCallback((value: number | null) => value === null ? dash : `${formatNumber(locale, value, 2, dash)} h`, [locale, dash]);
    const monthLabel = React.useCallback((value: string | null) => value ? formatMonth(value, locale) : dash, [locale, dash]);

    const snapshot = bundle?.snapshots.find((row) => row.id === selectedId) ?? null;
    const latestId = bundle?.snapshots[0]?.id ?? null;
    const notLatest = mode === "snapshot" && selectedId !== null && latestId !== null && selectedId !== latestId;
    const header: EvmHeader | null = mode === "live" && live ? live.header : snapshot?.header ?? null;
    const tasks = mode === "live" && live ? live.tasks : selectedId ? lines[selectedId]?.rows ?? null : null;
    const tasksError = mode === "snapshot" && !!selectedId && lines[selectedId]?.error === true;
    const rules = indexThresholds(bundle?.thresholds ?? []);
    const tone = (key: "cpi" | "spi" | "ev" | "eac" | "hours" | "tcpi" | "cpiHours" | "spiHours", value: number | null): Rag => rag(value, ruleFor(rules, key));

    const saveRelation = month ? monthRelation(month) : "current";

    const askConfirm = (message: string): Promise<boolean> => new Promise<boolean>((resolve) => {
        confirmResolver.current = resolve;
        setPendingConfirm(message);
    });

    const answerConfirm = (accepted: boolean): void => {
        const resolve = confirmResolver.current;
        confirmResolver.current = null;
        setPendingConfirm(null);
        resolve?.(accepted);
    };

    const run = async (save: boolean, reportingMonth: string) => {
        if (confirmResolver.current) return;
        if (save) {
            const monthIndex = monthNumber(reportingMonth);
            const chosen = monthIndex === null ? null : new Date(Math.floor(monthIndex / 12), monthIndex % 12, 1);
            if (chosen && isPastReportingMonth(chosen, new Date())) {
                if (!(await askConfirm(fill(getString("ConfirmPastMonth"), formatMonth(reportingMonth, locale))))) return;
            }
            const existing = bundle?.snapshots.find((row) => row.header.reportingMonth === reportingMonth);
            if (existing) {
                const question = fill(getString("ConfirmOverwriteSnapshot"), formatMonth(reportingMonth, locale), formatDay(locale, existing.header.cutoffDate, dash));
                if (!(await askConfirm(question))) return;
            }
        }
        setBusy(save ? "save" : "calc");
        setBanner(null);
        try {
            const cutoffDate = save ? cutoffDateIso(reportingMonth) : null;
            const outcome = await calculateEvm(projectId, { save, month: reportingMonth, cutoffDate });
            const next = noticeBanner(outcome.notice, getString);
            if (outcome.notice.code === "calculated" && outcome.live) {
                setLive(outcome.live);
                setMode("live");
                setDetail(false);
            } else if (outcome.notice.code === "saved") {
                pendingMonth.current = reportingMonth;
                setReloadToken((value) => value + 1);
            }
            setBanner(next);
        } catch (reason: unknown) {
            const detail = reason instanceof Error ? reason.message : (reason as { message?: unknown } | null)?.message;
            setBanner({ intent: "error", text: typeof detail === "string" && detail ? detail : getString("LoadError") });
        } finally {
            if (save) setSaveOpen(false);
            setBusy(null);
        }
    };

    const printReport = (): void => {
        const root = rootRef.current;
        if (!root) return;
        const projectName = shown(bundle?.projectName, dash);
        const monthText = mode === "live" ? getString("CalculatedNow") : monthLabel(header?.reportingMonth ?? null);
        const generatedAt = new Date();
        const generated = formatGenerated(locale, generatedAt);
        const opened = openPrintReport(root, {
            title: getString("ReportTitle"),
            windowTitle: `${projectName} - ${monthText}`,
            generatedAt,
            details: [
                `${getString("Project")}: ${projectName}`,
                `${getString("Contract")}: ${shown(bundle?.contract, dash)}`,
                monthText,
                `${getString("ReportGenerated")}: ${generated}`,
            ],
        });
        if (!opened) setBanner({ intent: "error", text: getString("PopupBlocked") });
    };

    React.useEffect(() => () => window.clearTimeout(exportTimer.current), []);

    const showExportMessage = (value: string): void => {
        window.clearTimeout(exportTimer.current);
        setExportMessage(value);
        exportTimer.current = window.setTimeout(() => setExportMessage(null), EXPORT_MESSAGE_MS);
    };

    const exportCostFile = async (format: CostExportFormat): Promise<void> => {
        setExportMenuOpen(false);
        if (!header) return;
        setExportBusy(true);
        try {
            const result = await exportCosts({
                webAPI,
                projectId,
                projectName: bundle?.projectName ?? "",
                header,
                tasks: tasks ?? [],
                snapshotId: mode === "live" && live ? null : selectedId,
                currentBaselineId: bundle?.baselineId ?? null,
                format,
                getString,
            });
            if (result.monthlyError !== null) showExportMessage(fill(getString("ExportMonthlyError"), result.monthlyError));
        } catch (reason: unknown) {
            console.warn(`EvmDashboard: cost export failed: ${reason instanceof Error ? reason.message : String(reason)}`);
            showExportMessage(getString("ExportError"));
        } finally {
            setExportBusy(false);
        }
    };

    const taskPercent = React.useCallback((value: number | null) => {
        if (value === null) return dash;
        const formattedValue = percent(value);
        return value === 0 && formattedValue === dash ? `${new Intl.NumberFormat(locale).format(0)} %` : formattedValue;
    }, [locale, dash, percent]);

    const openRecord = async (id: string): Promise<void> => {
        const keepMonth = mode === "snapshot" ? snapshot?.header.reportingMonth ?? null : null;
        try {
            await openSnapshot(id);
        } catch (reason: unknown) {
            setBanner({ intent: "error", text: reason instanceof Error ? reason.message : getString("LoadError") });
            return;
        }
        pendingMonth.current = keepMonth;
        setReloadToken((value) => value + 1);
    };

    const previous = header ? previousByMonth(
        (bundle?.snapshots ?? []).flatMap((row) => row.header.reportingMonth ? [{ month: row.header.reportingMonth, header: row.header }] : []),
        header.reportingMonth,
    ) : null;
    // A.19: CPI of labor, of material and of the month under the CPI card ("—" parts are left out).
    const cpiHint = header ? [
        { key: "CpiHintLabor", value: cpiOfType(header.evLabor, header.acLabor) },
        { key: "CpiHintMaterial", value: cpiOfType(header.evMaterial, header.acMaterial) },
        { key: "CpiHintPeriod", value: cpiOfPeriod(header, previous?.header ?? null) },
    ].filter((part) => part.value !== null).map((part) => fill(getString(part.key), index(part.value))).join(" · ") : "";
    const extra: KpiExtra = {
        cpiHint: cpiHint || undefined,
        months: (value) => (value === null ? dash : fill(getString("MonthsValue"), formatSigned(locale, value, 1, dash))),
        plainMonths: (value) => (value === null ? dash : formatNumber(locale, value, 1, dash)),
        monthLabel,
        vacRule: vacRule(ruleFor(rules, "vac")),
    };
    const primary = header ? kpiPrimary(header, unit, bundle?.contractPrice ?? null, getString, money, percent, index, hours, signed, tone, extra) : [];
    const secondary = header ? kpiDetail(header, unit, bundle?.reserve ?? null, getString, money, percent, index, hours, signed, tone, extra) : [];
    const board = boardRows(tasks ?? [], bundle?.risks ?? [], getString, money);
    const chartMonths = monthlyPoints((bundle?.snapshots ?? []).flatMap((row) => row.header.reportingMonth ? [{
        month: row.header.reportingMonth, cpi: row.header.cpi, spi: row.header.spi, ev: row.header.ev, ac: row.header.ac,
        evHours: row.header.evHours, acHours: row.header.acHours,
    }] : []));
    const curve = sCurve(bundle?.plan ?? [], chartMonths, unit === "hours" ? header?.bacHours ?? null : header?.bac ?? null, unit,
        header?.reportingMonth ? { month: header.reportingMonth, ac: header.ac, ev: header.ev, rows: header.forecast } : undefined);
    const hasForecast = curve.acForecast.some((value) => value !== null);
    /** Months whose snapshot was calculated with another baseline (new complete or partial baseline): BAC, PV and EV can jump there. */
    const baselineChangeList = React.useMemo(() => baselineChanges(bundle?.snapshots ?? []), [bundle]);
    const snapshotPv = new Map((bundle?.snapshots ?? []).flatMap((row) => row.header.reportingMonth ? [[row.header.reportingMonth, unit === "hours" ? row.header.pvHours : row.header.pv] as const] : []));
    const hasPlan = (bundle?.plan.length ?? 0) > 0;
    const pvSeries = hasPlan ? curve.pv : curve.months.map((month) => snapshotPv.get(month) ?? null);
    const monthNumbers = curve.months.map((item) => monthNumber(item));
    const firstMonth = monthNumbers.length > 0 ? monthNumbers[0] : null;
    const lastMonth = monthNumbers.length > 0 ? monthNumbers[monthNumbers.length - 1] : null;
    const showZoom = firstMonth !== null && lastMonth !== null && lastMonth - firstMonth > ZOOM_MIN_SPAN_MONTHS;
    const zoomMonths = ZOOM_OPTIONS.find((option) => option.value === zoom)?.months ?? 0;
    const cutoffMonth = monthNumber(header?.cutoffDate) ?? monthNumber(header?.reportingMonth);
    const windowKeep = monthNumbers.map((value) => value !== null && cutoffMonth !== null && value >= cutoffMonth - zoomMonths && value <= cutoffMonth + zoomMonths);
    const zoomActive = showZoom && zoomMonths > 0 && cutoffMonth !== null && windowKeep.some(Boolean);
    const inZoom = <T,>(items: T[]): T[] => (zoomActive ? items.filter((_, position) => windowKeep[position]) : items);
    const visibleMonths = inZoom(curve.months);
    const visibleEv = inZoom(curve.ev);
    const visibleAc = inZoom(curve.ac);
    const isPoint = (value: number | null | undefined): boolean => value !== null && value !== undefined && Number.isFinite(value);
    const snapshotPointMonths = visibleMonths.filter((_, position) => isPoint(visibleEv[position]) || isPoint(visibleAc[position]));
    const cutoffIndex = header?.reportingMonth ? visibleMonths.indexOf(header.reportingMonth) : -1;
    const cutoffValue = (hoursValue: number | null | undefined, costValue: number | null | undefined): string | undefined => (
        header ? (unit === "hours" ? hours(hoursValue ?? null) : money(costValue ?? null)) : undefined
    );
    const headerByMonth = new Map((bundle?.snapshots ?? []).flatMap((row) => row.header.reportingMonth ? [[row.header.reportingMonth, row.header] as const] : []));
    const trendValue = (month: string, key: "cpi" | "spi"): number | null => {
        const source = headerByMonth.get(month);
        if (!source) return null;
        const value = unit === "hours" ? (key === "cpi" ? source.cpiHours : source.spiHours) : source[key];
        return value !== null && value !== undefined && Number.isFinite(value) ? value : null;
    };
    const costs = header ? costSummary(header, bundle?.plan ?? []) : null;
    const costPercent = (value: number | null): string => (value === null ? dash : `${formatNumber(locale, value, 1, dash)} %`);
    const noPreviousText =previous ? getString("TrendNoPreviousValue") : getString("NoPrevious");
    const evolutionUntil = header?.reportingMonth ?? null;
    const evolution = evolutionRows(bundle?.snapshots ?? [], evolutionUntil, unit, EVOLUTION_MONTHS);
    const evolutionAmount = unit === "hours" ? hours : money;
    const evolutionVariance = (value: number | null): string => signedAmount(value, unit, money, hours, signed);
    const evolutionTone = (row: EvolutionRow, key: "cv" | "sv" | "cpi" | "spi"): Rag => {
        if (key === "cv") return cvRag(row.cv, row.ev);
        if (key === "cpi") return tone(unit === "hours" ? "cpiHours" : "cpi", row.cpi);
        return tone(unit === "hours" ? "spiHours" : "spi", row.spi);
    };

    const changesHelp = (
        <>
            <h3 className={styles.helpSection}>{getString("ChgHelpSection")}</h3>
            <div className={styles.baseline}><HelpText text={getString("HelpChgIntro")} /></div>
            <table className={styles.helpTable}>
                <thead>
                    <tr>
                        <th className={styles.helpTh}>{getString("ChgHelpElement")}</th>
                        <th className={styles.helpTh}>{getString("HowCalculated")}</th>
                    </tr>
                </thead>
                <tbody>
                    {CHANGES_HELP_ROWS.map(([label, help]) => (
                        <tr key={help}>
                            <td className={`${styles.helpTd} ${styles.helpName}`}>{getString(label)}</td>
                            <td className={styles.helpTd}><HelpText text={getString(help)} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className={styles.baseline}><HelpText text={getString("HelpChgWarnings")} /></div>
        </>
    );

    return (
        <FluentProvider theme={theme} applyStylesToPortals={false} style={{ width: "100%", minWidth: 0, flex: "1 1 auto" }}>
        <div ref={rootRef} className={styles.page}>
            <style>{`@page { size: A4 landscape; margin: 8mm; }`}</style>
            <p className={styles.meta} data-print-hide="">
                {getString("Project")}: {shown(bundle?.projectName, dash)}
                {" · "}{getString("Contract")}: {shown(bundle?.contract, dash)}
                {" · "}{getString("ReviewDate")}: {formatDay(locale, header?.cutoffDate ?? null, dash)}
                {mode === "live" && live ? <span data-noprint className={styles.noPrint}>{" · "}{fill(getString("PreviewNotSaved"), formatDay(locale, todayKey(), dash))}</span> : null}
            </p>
            {bundle ? (
                <div data-noprint className={styles.views}>
                    <TabList selectedValue={view} onTabSelect={(_, data) => setView(data.value === "changes" ? "changes" : "main")}>
                        <Tab value="main">{getString("ViewMain")}</Tab>
                        <Tab value="changes">{getString("ViewChanges")}</Tab>
                    </TabList>
                </div>
            ) : null}
            {view === "main" ? (<>
            <p className={styles.chip}>
                {mode === "live" ? getString("CalculatedNow") : header?.reportingMonth ? fill(getString("SnapshotOf"), monthLabel(header.reportingMonth)) : ""}
                {notLatest ? <span data-noprint className={styles.noPrint}>{" · "}<TextButton label={getString("BackToLatest")} onClick={() => setSelectedId(latestId)} /></span> : null}
            </p>
            <div className={styles.bar}>
                <div>
                    <p className={styles.baseline}>{getString("Baseline")}: {shown(bundle?.baselineName, dash)}</p>
                    {header && (header.acOpening ?? 0) !== 0 && header.acOpening !== null
                        ? <p className={styles.baseline}>{fill(getString("OpeningAc"), money(header.acOpening))}</p> : null}
                </div>
                <div data-noprint className={`${styles.actions} ${styles.noPrint}`}>
                    <Button appearance="primary" disabled={disabled || !projectId || blocked || busy !== null} onClick={() => { void run(false, currentMonth()); }}>
                        {busy === "calc" ? getString("Calculating") : getString("Calculate")}
                    </Button>
                    <span title={canSave ? undefined : getString("SaveDisabled")}>
                        <Button appearance="secondary" disabled={disabled || !canSave || !projectId || blocked || busy !== null} onClick={() => { setMonth(currentMonth()); setSaveOpen(true); }}>
                            {busy === "save" ? getString("Saving") : getString("Save")}
                        </Button>
                    </span>
                    <Button appearance="secondary" disabled={loading || !header || busy !== null} onClick={printReport}>
                        {getString("PrintReport")}
                    </Button>
                    <div
                        className={styles.exportWrap}
                        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setExportMenuOpen(false); }}
                    >
                        <Button
                            appearance="secondary"
                            disabled={loading || !header || linesLoading || exportBusy || busy !== null}
                            aria-haspopup="menu"
                            aria-expanded={exportMenuOpen}
                            onClick={() => setExportMenuOpen((value) => !value)}
                        >
                            {exportBusy ? getString("Exporting") : getString("ExportCosts")}
                        </Button>
                        {exportMenuOpen ? (
                            <div className={styles.exportMenu} role="menu">
                                {EXPORT_OPTIONS.map((option) => (
                                    <button
                                        key={option.format}
                                        type="button"
                                        role="menuitem"
                                        className={styles.exportItem}
                                        onClick={() => { void exportCostFile(option.format); }}
                                    >
                                        {getString(option.label)}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                    <Button data-noprint appearance="secondary" onClick={() => setHelpOpen(true)}>
                        {getString("HowCalculated")}
                    </Button>
                </div>
            </div>
            </>) : null}

            {loading ? <Spinner label={getString("Loading")} /> : null}
            {!loading && blocked ? <MessageBar intent="error"><MessageBarBody>{getString("WrongEntity")}</MessageBarBody></MessageBar> : null}
            {!loading && !blocked && !projectId ? <MessageBar intent="info"><MessageBarBody>{getString("NoProject")}</MessageBarBody></MessageBar> : null}
            {error ? <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null}
            {exportMessage ? <div data-noprint><MessageBar intent="error"><MessageBarBody>{exportMessage}</MessageBarBody></MessageBar></div> : null}
            {banner ? <div data-noprint><MessageBar intent={banner.intent}><MessageBarBody>{banner.text}</MessageBarBody></MessageBar></div> : null}
            {view === "main" && header?.warnings.length ? <MessageBar intent="warning"><MessageBarBody>{header.warnings.join(" ")}</MessageBarBody></MessageBar> : null}

            {view === "changes" && bundle ? (
                <ChangesTab
                    snapshots={bundle.snapshots}
                    webAPI={webAPI}
                    projectId={projectId}
                    projectName={bundle.projectName}
                    currentBaselineId={bundle.baselineId}
                    getString={getString}
                    locale={locale}
                    money={money}
                    index={index}
                    tone={tone}
                    onHelp={() => setHelpOpen(true)}
                />
            ) : null}

            {view === "main" ? (<>
            {!loading && bundle && !header ? <p className={styles.baseline}>{getString("EmptySnapshots")}</p> : null}
            {header ? (
                <>
                    <section className={styles.section}>
                        <div className={styles.labelRow}>
                            <h2 className={styles.label}>{getString("SectionKpi")}</h2>
                            <div data-noprint className={`${styles.switch} ${styles.noPrint}`}>
                                <Button appearance={unit === "cost" ? "primary" : "secondary"} onClick={() => setUnit("cost")}>{getString("Cost")}</Button>
                                <Button appearance={unit === "hours" ? "primary" : "secondary"} onClick={() => setUnit("hours")}>{getString("Hours")}</Button>
                            </div>
                        </div>
                        <KpiGrid items={primary} helpLabel={getString("HowCalculated")} />
                        <div className={styles.trend}>
                            <span>{getString("Trend")}<HelpIcon help={getString("HelpTrend")} label={getString("HowCalculated")} /></span>
                            <Trend label={unit === "hours" ? getString("KpiCpiHours") : getString("KpiCpi")} value={trendDelta(unit === "hours" ? header.cpiHours : header.cpi, previous ? (unit === "hours" ? previous.header.cpiHours : previous.header.cpi) : null)} text={signed} none={noPreviousText} />
                            <Trend label={unit === "hours" ? getString("KpiSpiHours") : getString("KpiSpi")} value={trendDelta(unit === "hours" ? header.spiHours : header.spi, previous ? (unit === "hours" ? previous.header.spiHours : previous.header.spi) : null)} text={signed} none={noPreviousText} />
                        </div>
                    </section>
                    <section className={styles.section}>
                        <h2 className={styles.label}>{getString("SectionDetail")}</h2>
                        <KpiGrid items={secondary} detail helpLabel={getString("HowCalculated")} />
                    </section>
                    {costs ? (
                        <section className={styles.section}>
                            <h2 className={styles.label}>{getString("CostSummary")}</h2>
                            {unit === "hours" ? <p className={styles.hint}>{fill(getString("CostAmountsIn"), currency)}</p> : null}
                            <CostSummaryTable
                                rows={costs.rows}
                                names={{ labor: getString("CostLabor"), material: getString("CostMaterial"), expense: getString("CostExpense"), total: getString("CostTotal") }}
                                labels={{ type: getString("ColType"), budget: getString("CostBudget"), actual: getString("CostActual"), consumed: getString("CostConsumed"), remaining: getString("CostRemaining"), eac: getString("CostEac"), vac: getString("KpiVac") }}
                                money={money}
                                percent={costPercent}
                            />
                            <p className={styles.baseline}>
                                {fill(getString("CostOrigin"), money(costs.acOpening), money(costs.acProjectOps))}
                                {costs.acOutsideBaseline !== null && costs.acOutsideBaseline !== 0 ? (
                                    <>
                                        {" · "}{fill(getString("CostOutside"), money(costs.acOutsideBaseline))}{" "}
                                        <span data-noprint className={styles.noPrint} title={getString("HelpOutsideBaseline")} aria-label={getString("HelpOutsideBaseline")} role="img">ⓘ</span>
                                    </>
                                ) : null}
                            </p>
                        </section>
                    ) : null}
                </>
            ) : null}

            <section className={styles.section}>
                <div data-print-split className={styles.split}>
                    <div className={styles.panel}>
                        <div className={styles.labelRow}>
                            <h2 className={styles.label}>{getString("SectionVariance")}</h2>
                            {tasks && tasks.length > 0 ? <span data-noprint className={styles.noPrint}><TextButton label={detail ? getString("HideDetail") : getString("ViewDetail")} onClick={() => setDetail((value) => !value)} /></span> : null}
                        </div>
                        {linesLoading && mode === "snapshot" ? <Spinner size="tiny" /> : null}
                        {tasksError ? <MessageBar intent="error"><MessageBarBody>{getString("LinesError")}</MessageBarBody></MessageBar> : null}
                        <BoardTable rows={board} columns={[getString("ColType"), getString("ColDescription"), getString("ColImpact"), getString("ColAction"), getString("ColOwner")]} empty={getString("EmptyRows")} />
                        {detail && tasks ? (
                            <TaskDetail
                                tasks={tasks}
                                unit={unit}
                                title={getString("DetailTitle")}
                                outsideTitle={getString("OutsideBaseline")}
                                outsideNone={getString("OutsideNone")}
                                columns={{ wbs: getString("ColWbs"), task: getString("ColTask"), bac: getString("KpiBac"), percent: getString("ColPercent"), pv: getString("KpiPv"), ev: getString("KpiEvAmount"), ac: getString("KpiAc"), cv: getString("ColCv"), sv: getString("ColSv") }}
                                money={money}
                                hours={hours}
                                percent={taskPercent}
                            />
                        ) : null}
                    </div>
                    <div className={styles.panel}>
                        <div data-noprint className={`${styles.labelRow} ${styles.noPrint}`}>
                            <TabList selectedValue={tab} onTabSelect={(_, data) => setTab(data.value === "scurve" ? "scurve" : "trend")}>
                                <Tab value="trend">{getString("TabTrend")}</Tab>
                                <Tab value="scurve">{getString("TabScurve")}</Tab>
                            </TabList>
                        </div>
                        <div className={styles.zoomRow}>
                            <h2 className={styles.label}>{tab === "scurve" ? getString("ChartS") : getString("ChartCpiSpi")}</h2>
                            {tab === "scurve" && showZoom ? (
                                <div data-noprint className={`${styles.switch} ${styles.noPrint}`}>
                                    {ZOOM_OPTIONS.map((option) => (
                                        <Button key={option.value} size="small" appearance={zoom === option.value ? "primary" : "secondary"} onClick={() => setZoom(option.value)}>
                                            {getString(option.label)}
                                        </Button>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                        {tab === "trend" ? (
                            <LineChart
                                label={getString("ChartCpiSpi")}
                                empty={getString("NoChart")}
                                categories={chartMonths.map((point) => formatMonth(point.month, locale))}
                                formatY={(value) => formatNumber(locale, value, 2, dash)}
                                yMin={0.8}
                                yMax={1.2}
                                refLine={{ value: 1 }}
                                hidePointLabels
                                series={[
                                    {
                                        label: unit === "hours" ? getString("KpiCpiHours") : getString("KpiCpi"),
                                        color: palette.teal,
                                        legendValue: unit === "hours" ? index(header?.cpiHours ?? null) : index(header?.cpi ?? null),
                                        values: chartMonths.map((point) => trendValue(point.month, "cpi")),
                                    },
                                    {
                                        label: unit === "hours" ? getString("KpiSpiHours") : getString("KpiSpi"),
                                        color: palette.purple,
                                        legendValue: unit === "hours" ? index(header?.spiHours ?? null) : index(header?.spi ?? null),
                                        values: chartMonths.map((point) => trendValue(point.month, "spi")),
                                    },
                                ]}
                            />
                        ) : (
                            <LineChart
                                label={getString("ChartS")}
                                empty={getString("NoChart")}
                                categories={visibleMonths.map((item) => formatMonth(item, locale))}
                                formatY={(value) => (unit === "hours" ? hours(value) : money(value))}
                                minZero
                                hoverTooltip
                                hidePointLabels
                                cutoff={cutoffIndex >= 0 ? { index: cutoffIndex, label: `${getString("CutoffShort")} ${formatDay(locale, header?.cutoffDate ?? null, dash)}` } : undefined}
                                series={[
                                    { label: getString("SeriesPv"), color: palette.teal, showDots: false, legendValue: cutoffValue(header?.pvHours, header?.pv), values: inZoom(pvSeries) },
                                    { label: getString("SeriesEv"), color: palette.purple, marker: "diamond", markerSize: EV_MARKER_SIZE, markerNudge: -AC_MARKER_NUDGE, legendValue: cutoffValue(header?.evHours, header?.ev), values: visibleEv },
                                    {
                                        label: getString("SeriesAc"),
                                        color: palette.navy,
                                        marker: "circle",
                                        markerSize: AC_MARKER_SIZE,
                                        markerOutline: true,
                                        markerNudge: AC_MARKER_NUDGE,
                                        labelBelowOnOverlap: true,
                                        legendValue: cutoffValue(header?.acHours, header?.ac),
                                        values: visibleAc,
                                    },
                                    { label: getString("SeriesBac"), color: palette.neutral, showDots: false, dashed: true, legendValue: cutoffValue(header?.bacHours, header?.bac), values: inZoom(curve.bac) },
                                    ...(hasForecast ? [
                                        { label: getString("SeriesEacForecast"), color: palette.navy, showDots: false, dashed: true, legendValue: header ? money(mainEac(header)) : undefined, values: inZoom(curve.acForecast) },
                                        { label: getString("SeriesEvForecast"), color: palette.purple, showDots: false, dashed: true, legendValue: header ? money(header.bac) : undefined, values: inZoom(curve.evForecast) },
                                    ] : []),
                                ]}
                            />
                        )}
                        {tab === "scurve" && baselineChangeList.length > 0 ? (
                            <p className={styles.hint}>
                                {fill(getString("BaselineChanges"), baselineChangeList.map((item) => `${formatMonth(item.month, locale)} (${item.baseline})`).join(", "))}
                            </p>
                        ) : null}
                        {tab === "scurve" && visibleMonths.length > 0 && snapshotPointMonths.length < SCURVE_MIN_SNAPSHOTS ? (
                            <p className={styles.hint}>
                                {fill(getString("ScurveFewSnapshots"), snapshotPointMonths.length === 1 ? formatMonth(snapshotPointMonths[0], locale) : getString("ScurveNoSnapshot"))}
                            </p>
                        ) : null}
                    </div>
                </div>
            </section>

            {bundle && bundle.snapshots.length > 0 ? (
                <section className={styles.section}>
                    <div className={styles.labelRow}>
                        <div>
                            <h2 className={styles.label}>{getString("SectionSnapshots")}</h2>
                            <p data-noprint className={`${styles.hint} ${styles.noPrint}`}>{getString("SnapshotsHint")}</p>
                        </div>
                        <span data-noprint className={styles.noPrint}><TextButton label={getString("ViewAll")} onClick={() => { void openSnapshotList(projectId).catch((reason: unknown) => setBanner({ intent: "error", text: reason instanceof Error ? reason.message : getString("LoadError") })); }} /></span>
                    </div>
                    <SnapshotTable
                        rows={bundle.snapshots}
                        selectedId={mode === "snapshot" ? selectedId : null}
                        labels={{ month: getString("ColMonth"), cutoff: getString("ColCutoff"), baseline: getString("ColBaseline"), pv: getString("KpiPv"), ev: getString("KpiEvAmount"), ac: getString("KpiAc"), spi: getString("KpiSpi"), cpi: getString("KpiCpi"), source: getString("ColSource"), open: getString("OpenSnapshot") }}
                        month={monthLabel}
                        day={(value) => formatDay(locale, value, dash)}
                        money={money}
                        index={index}
                        source={(row) => shown(row.sourceLabel, row.source === "automatic" ? getString("SourceAutomatic") : getString("SourceManual"))}
                        onSelect={(id) => { setMode("snapshot"); setSelectedId(id); setDetail(false); }}
                        onOpen={(id) => { void openRecord(id); }}
                    />
                </section>
            ) : null}

            {bundle ? (
                <section className={styles.section}>
                    <h2 className={styles.label}>
                        {getString("SectionEvolution")}
                        <HelpIcon help={helpText(getString, "HelpEvolution")} label={getString("HowCalculated")} />
                    </h2>
                    <EvolutionTable
                        rows={evolution}
                        labels={{
                            month: getString("ColMonthShort"), pv: getString("KpiPv"), ev: getString("KpiEvAmount"), ac: getString("KpiAc"),
                            cv: getString("ColCv"), sv: getString("ColSv"), cpi: getString("KpiCpi"), spi: getString("KpiSpi"),
                        }}
                        empty={getString("EvolutionEmpty")}
                        month={(value) => shortMonth(value, locale)}
                        amount={evolutionAmount}
                        variance={evolutionVariance}
                        index={index}
                        tone={evolutionTone}
                    />
                </section>
            ) : null}

            <Phase2Blocks
                visible={false}
                text={getString}
                schedule={header ? tone("spi", header.spi) : "neutral"}
                financial={header ? tone("cpi", header.cpi) : "neutral"}
                signed={formatDay(locale, bundle?.contractSigned ?? null, getString("NotAvailable"))}
            />
            </>) : null}

            <Dialog open={saveOpen} onOpenChange={(_, data) => { if (!data.open && busy !== "save") setSaveOpen(false); }}>
                <DialogSurface>
                    <DialogBody>
                        <DialogTitle>{getString("SaveTitle")}</DialogTitle>
                        <DialogContent className={styles.stack}>
                            <p className={styles.baseline}>
                                {saveRelation === "past" ? fill(getString("SaveHelpPast"), lastDayOfMonthText(month)) : getString("SaveHelp")}
                            </p>
                            <label className={styles.baseline}>
                                {getString("SaveMonth")}
                                <input className={styles.month} type="month" value={month} disabled={busy === "save"} onChange={(event) => setMonth(event.target.value)} />
                            </label>
                            {saveRelation === "future" ? <p className={styles.baseline} role="alert">{getString("SaveFutureMonth")}</p> : null}
                            {busy === "save" ? (
                                <>
                                    <Spinner size="small" label={fill(getString("SavingProgress"), String(savingSeconds))} />
                                    <p className={styles.savingHint}>{getString("SavingHint")}</p>
                                </>
                            ) : null}
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="secondary" disabled={busy === "save"} onClick={() => setSaveOpen(false)}>{getString("Cancel")}</Button>
                            <Button appearance="primary" disabled={!month || saveRelation === "future" || busy !== null || pendingConfirm !== null} onClick={() => { void run(true, month); }}>{getString("SaveConfirm")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>

            <Dialog open={pendingConfirm !== null} onOpenChange={(_, data) => { if (!data.open) answerConfirm(false); }}>
                <DialogSurface>
                    <DialogBody>
                        <DialogTitle>{getString("ConfirmTitle")}</DialogTitle>
                        <DialogContent>
                            <p className={styles.baseline}>{pendingConfirm}</p>
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="secondary" onClick={() => answerConfirm(false)}>{getString("Cancel")}</Button>
                            <Button appearance="primary" onClick={() => answerConfirm(true)}>{getString("Continue")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>

            <Dialog open={helpOpen} onOpenChange={(_, data) => setHelpOpen(data.open)}>
                <DialogSurface className={styles.helpSurface}>
                    <DialogBody>
                        <DialogTitle>{getString("HowCalculated")}</DialogTitle>
                        <DialogContent className={styles.helpBody}>
                            {view === "changes" ? changesHelp : null}
                            <table className={styles.helpTable}>
                                <thead>
                                    <tr>
                                        <th className={styles.helpTh}>{getString("ColIndicator")}</th>
                                        <th className={styles.helpTh}>{getString("HowCalculated")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {HELP_ROWS.map(([label, help]) => (
                                        <tr key={label}>
                                            <td className={`${styles.helpTd} ${styles.helpName}`}>{getString(label)}</td>
                                            <td className={styles.helpTd}>
                                                <HelpText text={help === "HelpEac" && unit === "hours" ? `${getString(help)} ${getString("HelpEacHours")}` : getString(help)} />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <div className={styles.baseline}><HelpText text={getString("LegendIndices")} /></div>
                            <div className={styles.baseline}><HelpText text={getString("LegendColors")} /></div>
                            <div className={styles.baseline}><HelpText text={getString("LegendCalcSave")} /></div>
                            <div className={styles.baseline}><HelpText text={getString("LegendCutoff")} /></div>
                            <div className={styles.baseline}><HelpText text={getString("LegendVariances")} /></div>
                            <div className={styles.baseline}><HelpText text={getString("LegendRiskScore")} /></div>
                            {view === "main" ? changesHelp : null}
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="secondary" onClick={() => setHelpOpen(false)}>{getString("Close")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>
        </div>
        </FluentProvider>
    );
};

function Trend({ label, value, text, none }: { label: string; value: number | null; text: (value: number | null) => string; none: string }) {
    if (value === null) return <span>{label} {none}</span>;
    const arrow = value > 0 ? "▲" : value < 0 ? "▼" : "–";
    const color = value > 0 ? palette.good : value < 0 ? palette.bad : palette.textMuted;
    return <span>{label} <strong style={{ color }}>{arrow} {text(value)}</strong></span>;
}

/** Variance with a visible sign: amount (+ for positive) in Cost mode, signed hours in Hours mode. */
function signedAmount(
    value: number | null,
    unit: UnitMode,
    money: (value: number | null) => string,
    hours: (value: number | null) => string,
    signed: (value: number | null) => string,
): string {
    if (value === null) return unit === "hours" ? hours(null) : money(null);
    if (unit === "hours") return `${signed(value)} h`;
    return value > 0 ? `+${money(value)}` : money(value);
}

/** CV and SV cards. CV colour: green ≥ 0, amber down to −5 % of EV, red below. SV colour: the SPI card's colour. */
function varianceCards(
    header: EvmHeader,
    unit: UnitMode,
    text: (key: string) => string,
    money: (value: number | null) => string,
    hours: (value: number | null) => string,
    signed: (value: number | null) => string,
    tone: (key: "spi" | "spiHours", value: number | null) => Rag,
): KpiItem[] {
    const values = unitValues(header, unit);
    const cv = costVariance(values.ev, values.ac);
    const sv = scheduleVariance(values.ev, values.pv);
    const cvPct = variancePct(cv, values.ev);
    const svPct = variancePct(sv, values.pv);
    const hoursMode = unit === "hours";
    return [
        {
            label: text("KpiCv"),
            subtitle: text("KpiCvSubtitle"),
            value: signedAmount(cv, unit, money, hours, signed),
            hint: cvPct === null ? undefined : fill(text("CvPctOfEv"), `${signed(cvPct)} %`),
            tone: cvRag(cv, values.ev),
            help: helpText(text, "HelpCv", hoursMode),
        },
        {
            label: text("KpiSv"),
            subtitle: text("KpiSvSubtitle"),
            value: signedAmount(sv, unit, money, hours, signed),
            hint: svPct === null ? undefined : fill(text("SvPctOfPv"), `${signed(svPct)} %`),
            tone: tone(hoursMode ? "spiHours" : "spi", values.spi),
            help: helpText(text, "HelpSv", hoursMode),
        },
    ];
}

interface KpiExtra {
    /** A.19: "Labor 0.98 · Material 0.61 · Month 0.90" under the CPI card (cost view only). */
    cpiHint?: string;
    /** Signed months, e.g. "-1.9 months". */
    months: (value: number | null) => string;
    plainMonths: (value: number | null) => string;
    monthLabel: (value: string | null) => string;
    vacRule: ThresholdRule;
}

/** SV_t card (Earned Schedule in months, PMO OESIA 22/12/2026). */
function scheduleMonthsCard(header: EvmHeader, text: (key: string) => string, extra: KpiExtra): KpiItem {
    const hint = header.esMonths === null || header.atMonths === null
        ? undefined
        : fill(text("SvtHint"), extra.plainMonths(header.esMonths), extra.plainMonths(header.atMonths));
    return {
        label: text("KpiSvt"),
        value: header.svtMonths === null ? text("NotAvailable") : extra.months(header.svtMonths),
        hint,
        tone: rag(header.svtMonths, MONTHS_RULE),
        negative: header.svtMonths !== null && header.svtMonths < 0,
        help: helpText(text, "HelpSvt"),
    };
}

/** Forecast end card: EAC_t (last month with planned cost) vs SCD (last month with PV), VAC_t and EAC_t by Earned Schedule. */
function forecastEndCard(header: EvmHeader, text: (key: string) => string, extra: KpiExtra): KpiItem {
    const parts: string[] = [];
    if (header.scd) parts.push(fill(text("EactVsScd"), extra.monthLabel(header.scd)));
    if (header.vactMonths !== null) parts.push(fill(text("VactValue"), extra.months(header.vactMonths)));
    if (header.vactEsMonths !== null) parts.push(fill(text("VactEsValue"), extra.months(header.vactEsMonths)));
    return {
        label: text("KpiEact"),
        value: header.eact ? extra.monthLabel(header.eact) : text("NotAvailable"),
        hint: parts.length > 0 ? parts.join(" · ") : undefined,
        tone: rag(header.vactMonths, MONTHS_RULE),
        negative: header.vactMonths !== null && header.vactMonths < 0,
        help: helpText(text, "HelpEact"),
    };
}

function kpiPrimary(
    header: EvmHeader,
    unit: UnitMode,
    contractPrice: number | null,
    text: (key: string) => string,
    money: (value: number | null) => string,
    percent: (value: number | null) => string,
    index: (value: number | null) => string,
    hours: (value: number | null) => string,
    signed: (value: number | null) => string,
    tone: (key: "cpi" | "spi" | "ev" | "eac" | "hours" | "cpiHours" | "spiHours", value: number | null) => Rag,
    extra: KpiExtra,
): KpiItem[] {
    const hoursPct = percentHours(header.acHours, header.bacHours);
    const eac = mainEac(header);
    const deviation = eacDeviation(eac, header.bac);
    const margin = marginAtCompletion(contractPrice, eac);
    const marginPercent = marginPct(contractPrice, eac);
    const marginCard: KpiItem = {
        label: text("KpiMargin"),
        value: margin === null ? text("NotAvailable") : money(margin),
        hint: marginPercent === null ? undefined : fill(text("MarginPctHint"), `${signed(marginPercent)} %`),
        tone: margin === null ? "neutral" : margin < 0 ? "red" : "neutral",
        negative: margin !== null && margin < 0,
        help: helpText(text, "HelpMargin"),
    };
    const collection: KpiItem = { label: text("KpiCollection"), value: text("NotAvailable"), tone: "neutral", help: helpText(text, "HelpCollection") };
    if (unit === "hours") {
        const eacH = eacHours(header.bacHours, header.evHours, header.acHours);
        const deviationH = eacH === null || header.bacHours === null ? null : eacH - header.bacHours;
        const deviationHPct = eacDeviation(eacH, header.bacHours);
        const vsBac = deviationHPct === null ? "" : fill(text("VsBac"), `${signed(deviationHPct)} %`);
        const eacHint = deviationH === null ? undefined : `${signed(deviationH)} h · ${vsBac}`;
        return [
            { label: text("KpiHours"), value: percent(hoursPct), hint: pointsGap(hoursPct, header.percentComplete) === null ? undefined : fill(text("PointsVsEv"), signed(pointsGap(hoursPct, header.percentComplete))), tone: tone("hours", hoursPct), help: helpText(text, "HelpHoursPct") },
            { label: text("KpiCpiHours"), value: index(header.cpiHours), tone: tone("cpiHours", header.cpiHours), help: helpText(text, "HelpCpi", true) },
            { label: text("KpiSpiHours"), value: index(header.spiHours), tone: tone("spiHours", header.spiHours), help: helpText(text, "HelpSpi", true) },
            ...varianceCards(header, unit, text, money, hours, signed, tone),
            {
                label: text("KpiEac"),
                value: eacH === null ? text("NotApplicable") : hours(eacH),
                hint: eacHint,
                tone: tone("eac", deviationHPct),
                help: `${text("HelpEac")} ${text("HelpEacHours")}`,
            },
            { label: text("KpiMargin"), value: text("NotAvailable"), tone: "neutral", help: helpText(text, "HelpMargin") },
            collection,
        ];
    }
    return [
        { label: text("KpiEv"), value: percent(header.percentComplete), tone: tone("ev", header.percentComplete), help: helpText(text, "HelpEvPct") },
        { label: text("KpiCpi"), value: index(header.cpi), hint: extra.cpiHint, tone: tone("cpi", header.cpi), help: helpText(text, "HelpCpi") },
        { label: text("KpiSpi"), value: index(header.spi), tone: tone("spi", header.spi), help: helpText(text, "HelpSpi") },
        ...varianceCards(header, unit, text, money, hours, signed, tone),
        scheduleMonthsCard(header, text, extra),
        {
            label: text("KpiEac"),
            value: money(eac),
            hint: [
                deviation === null ? "" : fill(text("VsBac"), `${signed(deviation)} %`),
                header.eacPlan === null ? "" : fill(text("EacByPerformance"), money(eacByPerformance(header))),
            ].filter((part) => part !== "").join(" · ") || undefined,
            tone: tone("eac", deviation),
            help: helpText(text, "HelpEac"),
        },
        marginCard,
    ];
}

function kpiDetail(
    header: EvmHeader,
    unit: UnitMode,
    reserveAmount: number | null,
    text: (key: string) => string,
    money: (value: number | null) => string,
    percent: (value: number | null) => string,
    index: (value: number | null) => string,
    hours: (value: number | null) => string,
    signed: (value: number | null) => string,
    tone: (key: "hours" | "tcpi", value: number | null) => Rag,
    extra: KpiExtra,
): KpiItem[] {
    const hoursPct = percentHours(header.acHours, header.bacHours);
    const reserve: KpiItem = { label: text("KpiReserve"), value: reserveAmount === null ? text("NotAvailable") : money(reserveAmount), tone: "neutral", help: helpText(text, "HelpReserve") };
    const gap = pointsGap(hoursPct, header.percentComplete);
    const hoursCard: KpiItem = {
        label: text("KpiHours"),
        value: percent(hoursPct),
        hint: gap === null ? undefined : fill(text("PointsVsEv"), signed(gap)),
        tone: tone("hours", hoursPct),
        help: helpText(text, "HelpHoursPct"),
    };
    if (unit === "hours") {
        return [
            { label: text("KpiBac"), value: hours(header.bacHours), tone: "neutral", help: helpText(text, "HelpBac", true) },
            { label: text("KpiPv"), value: hours(header.pvHours), tone: "neutral", help: helpText(text, "HelpPv", true) },
            { label: text("KpiEvAmount"), value: hours(header.evHours), tone: "neutral", help: helpText(text, "HelpEv", true) },
            { label: text("KpiAc"), value: hours(header.acHours), tone: "neutral", help: helpText(text, "HelpAc", true) },
            hoursCard,
            reserve,
        ];
    }
    const vac = header.vacPlan ?? header.vac;
    const vacPercent = vacPct(vac, header.bac);
    const opening = header.acOpening === null && header.acProjectOps === null
        ? undefined
        : fill(text("OpeningPlusPo"), money(header.acOpening ?? 0), money(header.acProjectOps ?? 0));
    return [
        { label: text("KpiBac"), value: money(header.bac), tone: "neutral", help: helpText(text, "HelpBac") },
        { label: text("KpiPv"), value: money(header.pv), tone: "neutral", help: helpText(text, "HelpPv") },
        { label: text("KpiEvAmount"), value: money(header.ev), tone: "neutral", help: helpText(text, "HelpEv") },
        { label: text("KpiAc"), value: money(header.ac), hint: opening, tone: "neutral", help: helpText(text, "HelpAc") },
        { label: text("KpiEtc"), value: money(header.etcPlan ?? header.etc), tone: "neutral", help: helpText(text, "HelpEtc") },
        {
            label: text("KpiVac"),
            value: money(vac),
            hint: [
                vacPercent === null ? "" : `${signed(vacPercent)} %`,
                header.vacPlan === null || header.vacCpi === null ? "" : fill(text("VacByPerformance"), money(header.vacCpi)),
            ].filter((part) => part !== "").join(" · ") || undefined,
            tone: rag(vacPercent, extra.vacRule),
            negative: vac !== null && vac < 0,
            help: helpText(text, "HelpVac"),
        },
        forecastEndCard(header, text, extra),
        { label: text("KpiTcpi"), value: index(header.tcpi), tone: tone("tcpi", header.tcpi), help: helpText(text, "HelpTcpi") },
        hoursCard,
        reserve,
        { label: text("KpiCollection"), value: text("NotAvailable"), tone: "neutral", help: helpText(text, "HelpCollection") },
    ];
}

function boardRows(
    tasks: EvmTask[],
    risks: DashboardBundle["risks"],
    text: (key: string) => string,
    money: (value: number | null) => string,
): BoardLine[] {
    const deviations = topDeviations(tasks).map((task) => {
        const cv = taskCv(task);
        const sv = taskSv(task);
        const impact = Math.abs(cv ?? 0) >= Math.abs(sv ?? 0) ? fill(text("CvImpact"), money(cv)) : fill(text("SvImpact"), money(sv));
        const name = task.wbs ? `${task.wbs} ${task.name}` : task.name;
        return { cells: [text("TypeDeviation"), shown(name, text("Dash")), impact, text("Dash"), text("Dash")] };
    });
    const flagged = risks.filter((risk) => risk.showstopper);
    const riskRows = topRisks(risks.filter((risk) => !risk.showstopper)).map((risk) => riskLine(risk, text("TypeRisk"), text));
    const blockers = topRisks(flagged, flagged.length).map((risk) => riskLine(risk, text("TypeShowstopper"), text));
    return [...blockers, ...riskRows, ...deviations];
}

function riskLine(
    risk: DashboardBundle["risks"][number],
    kind: string,
    text: (key: string) => string,
): BoardLine {
    const { score, severity } = riskScore(risk.probability, risk.impactLabel);
    const impact = score === null || severity === null ? text("Dash") : `${text("RiskScore")} ${score} · ${text(`Severity_${severity}`)}`;
    return { cells: [kind, shown(risk.subject, text("Dash")), impact, shown(clip(risk.action), text("Dash")), shown(risk.owner, text("Dash"))], severity };
}
