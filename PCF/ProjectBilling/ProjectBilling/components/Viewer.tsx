import * as React from "react";
import { Button, FluentProvider, MessageBar, MessageBarBody, Spinner, Theme, makeStyles } from "@fluentui/react-components";
import { BillingData, MaxValueReader, loadBillingData } from "../api";
import {
    ADMIN_OVERDUE_DAYS,
    BillingView,
    CalendarBucket,
    GapStatus,
    MilestoneRow,
    MilestoneState,
    PROGRESS_GAP_POINTS,
    WarningKind,
    buildBilling,
    sortMilestones,
} from "../billing";
import { exportBilling } from "../billingExport";
import { ExcelCell, roundedNumber } from "../excel";
import { fill, formatDay, formatMoney, formatMonth, formatNumber, formatPercent, todayKey } from "../util";
import { HelpDialog, HelpLegendItem, HelpTab } from "./HelpDialog";
import { palette, progressColors, severityColors, stateColors } from "./palette";
import { Column, GridRow, SortState, SortableGrid } from "./SortableGrid";

export interface ViewerProps {
    projectId: string;
    entityName: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    /** Opens a record in the app (context.navigation.openForm). */
    openRecord: (entityName: string, entityId: string) => void;
    /** MaxValue of a numeric column from the metadata (scale of msdyn_progress). */
    readMaxValue: MaxValueReader;
}

const MILESTONE_ENTITY = "msdyn_contractlinescheduleofvalue";
const EXPORT_MESSAGE_MS = 6000;
const FULL_BAR = 100;

const STATE_KEYS: Record<MilestoneState, string> = { invoiced: "StateInvoiced", ready: "StateReady", future: "StateFuture" };
const WARNING_KEYS: Record<WarningKind, string> = {
    earlyInvoice: "WarnEarlyInvoice",
    pmToMarkReady: "WarnPmToMarkReady",
    adminToInvoice: "WarnAdminToInvoice",
    overdue: "WarnOverdue",
    noTask: "WarnNoTask",
};
const GAP_KEYS: Record<GapStatus, string> = { ahead: "GapAhead", behind: "GapBehind", inline: "GapInline", unknown: "GapUnknown" };

type HelpTabName = "overview" | "kpis" | "progress" | "warnings" | "calendar" | "limits";

const useStyles = makeStyles({
    page: {
        boxSizing: "border-box",
        width: "100%",
        minHeight: "480px",
        padding: "16px",
        backgroundColor: palette.paper,
        color: palette.text,
    },
    bar: {
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        alignItems: "center",
        flexWrap: "wrap",
        marginBottom: "12px",
        padding: "10px 12px",
        backgroundColor: palette.card,
        borderRadius: "8px",
        border: `1px solid ${palette.border}`,
    },
    projectLine: { margin: 0, color: palette.text, fontSize: "14px" },
    projectName: { fontWeight: 700 },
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
        marginTop: "12px",
    },
    panelTitle: { margin: "0 0 8px", color: palette.tealText, fontSize: "13px", fontWeight: 700 },
    panelHint: { margin: "0 0 8px", color: palette.textMuted, fontSize: "12px" },
    twoColumns: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "12px" },
    barRow: { display: "grid", gridTemplateColumns: "minmax(150px, 220px) 1fr 70px", gap: "8px", alignItems: "center", margin: "6px 0", fontSize: "12px" },
    barLabel: { color: palette.text },
    barTrack: { position: "relative", height: "12px", backgroundColor: palette.track, borderRadius: "6px", overflow: "hidden" },
    barFill: { position: "absolute", top: 0, left: 0, bottom: 0, borderRadius: "6px" },
    barValue: { textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" },
    gapText: { margin: "8px 0 0", fontSize: "13px", fontWeight: 600 },
    link: {
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        color: palette.brand,
        font: "inherit",
        textAlign: "left",
        textDecoration: "underline",
        cursor: "pointer",
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
    pill: {
        display: "inline-block",
        padding: "1px 8px",
        borderRadius: "10px",
        color: "#FFFFFF",
        fontSize: "11px",
        fontWeight: 600,
        whiteSpace: "nowrap",
    },
    warnList: { display: "flex", flexDirection: "column", gap: "2px" },
    warn: { fontWeight: 600, fontSize: "12px" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    th: {
        padding: "6px 8px",
        fontWeight: 600,
        textAlign: "left",
        backgroundColor: palette.headerBg,
        borderBottom: `1px solid ${palette.border}`,
    },
    td: { padding: "5px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top" },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
});

function errorText(reason: unknown, fallback: string): string {
    if (reason instanceof Error && reason.message !== "") return reason.message;
    const message = (reason as { message?: unknown } | null)?.message;
    return typeof message === "string" && message !== "" ? message : fallback;
}

export const Viewer: React.FC<ViewerProps> = ({ projectId, entityName, webAPI, getString, locale, theme, openRecord, readMaxValue }) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const blocked = entityName !== "" && entityName !== "msdyn_project";
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [data, setData] = React.useState<BillingData | null>(null);
    const [sort, setSort] = React.useState<SortState | null>(null);
    const [helpOpen, setHelpOpen] = React.useState(false);
    const [exportBusy, setExportBusy] = React.useState(false);
    const [exportMessage, setExportMessage] = React.useState<string | null>(null);
    const exportTimer = React.useRef<number | undefined>(undefined);

    React.useEffect(() => {
        if (!projectId || blocked) { setLoading(false); return undefined; }
        let cancel = false;
        setLoading(true);
        setError(null);
        const load = async (): Promise<void> => {
            try {
                const result = await loadBillingData(webAPI, projectId, readMaxValue);
                if (cancel) return;
                setData(result);
                setSort(null);
                setLoading(false);
            } catch (reason: unknown) {
                if (cancel) return;
                setError(errorText(reason, getString("LoadError")));
                setLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [projectId, blocked]);

    React.useEffect(() => () => window.clearTimeout(exportTimer.current), []);

    const view: BillingView | null = React.useMemo(() => (data ? buildBilling(data, todayKey()) : null), [data]);
    const shownRows = React.useMemo(() => (view ? sortMilestones(view.rows, sort) : []), [view, sort]);
    const closeHelp = React.useCallback(() => setHelpOpen(false), []);

    const currency = data?.currency ?? "EUR";
    const money = (value: number | null): string => formatMoney(locale, currency, value, dash);
    const percent = (value: number | null): string => formatPercent(locale, value, dash);
    const stateLabel = (state: MilestoneState): string => getString(STATE_KEYS[state]);
    const warningsText = (row: MilestoneRow): string => row.warnings.map((warning) => getString(WARNING_KEYS[warning.kind])).join("; ");
    const bucketLabel = (bucket: CalendarBucket): string => {
        if (bucket.kind === "overdue") return getString("CalOverdue");
        if (bucket.kind === "noDate") return getString("CalNoDate");
        return formatMonth(locale, bucket.month, dash);
    };
    const contractSourceText = (source: BillingView["kpis"]["contractSource"]): string => {
        if (source === "lines") return getString("CardContractLines");
        if (source === "project") return getString("CardContractProject");
        return getString("CardContractNone");
    };
    const pmLabel = view?.progress.pmSource === "tasks" ? getString("BarPmTasks") : getString("BarPm");
    const evLabel = view?.progress.evMonth ? fill(getString("BarEv"), formatMonth(locale, view.progress.evMonth, dash)) : getString("BarEvNone");
    const gapText = (): string => {
        const gap = view?.progress.gap ?? null;
        const status = view?.progress.status ?? "unknown";
        const points = gap === null ? dash : formatNumber(locale, status === "behind" ? -gap : gap, 1, dash);
        return fill(getString(GAP_KEYS[status]), points, formatNumber(locale, PROGRESS_GAP_POINTS, 0, dash));
    };

    const failExport = (reason: unknown): void => {
        console.warn(`ProjectBilling: Excel export failed: ${errorText(reason, "unknown error")}`);
        window.clearTimeout(exportTimer.current);
        setExportMessage(getString("ExportError"));
        exportTimer.current = window.setTimeout(() => setExportMessage(null), EXPORT_MESSAGE_MS);
    };

    const exportExcel = async (): Promise<void> => {
        if (!view || !data) return;
        setExportBusy(true);
        try {
            const totals = view.kpis;
            const progress = view.progress;
            const summaryRows: ExcelCell[][] = [
                [getString("CardContract"), roundedNumber(totals.contractValue), contractSourceText(totals.contractSource)],
                [getString("CardInvoiced"), roundedNumber(totals.invoiced), fill(getString("CardCount"), String(totals.invoicedCount))],
                [getString("CardReady"), roundedNumber(totals.ready), fill(getString("CardCount"), String(totals.readyCount))],
                [getString("CardFuture"), roundedNumber(totals.future), fill(getString("CardCount"), String(totals.futureCount))],
                [getString("CardPending"), roundedNumber(totals.pendingOnContract), getString("CardPendingHint")],
                [getString("CardMilestones"), roundedNumber(totals.milestonesTotal), fill(getString("CardCount"), String(totals.milestoneCount))],
                [getString("XlsUnplanned"), roundedNumber(totals.unplanned), ""],
                [getString("BarInvoiced"), roundedNumber(progress.invoicedPercent), ""],
                [pmLabel, roundedNumber(progress.pmPercent), ""],
                [evLabel, roundedNumber(progress.evPercent), ""],
                [getString("XlsGap"), roundedNumber(progress.gap), gapText()],
                [getString("XlsCurrency"), null, currency],
            ];
            await exportBilling({
                projectName: data.project.name,
                fileKind: getString("XlsFileKind"),
                view,
                milestonesSheet: getString("XlsSheetMilestones"),
                milestonesHeader: [
                    getString("ColMilestone"), getString("ColContract"), getString("ColSapPosition"), getString("ColDate"), getString("ColAmount"),
                    getString("ColStatus"), getString("ColPoStatus"), getString("ColSapInvoice"), getString("ColTask"), getString("ColTaskProgress"),
                    getString("ColWarnings"),
                ],
                stateLabel: (row) => stateLabel(row.state),
                warningsLabel: warningsText,
                summarySheet: getString("XlsSheetSummary"),
                summaryHeader: [getString("XlsIndicator"), getString("XlsValue"), getString("XlsNote")],
                summaryRows,
                calendarSheet: getString("XlsSheetCalendar"),
                calendarHeader: [getString("ColMonth"), getString("ColPending"), getString("ColCount")],
                bucketLabel,
            });
        } catch (reason: unknown) {
            failExport(reason);
        } finally {
            setExportBusy(false);
        }
    };

    const onSort = (column: number): void => {
        setSort((current) => {
            if (!current || current.column !== column) return { column, descending: false };
            return current.descending ? null : { column, descending: true };
        });
    };

    const columns: Column[] = [
        { key: "name", label: getString("ColMilestone") },
        { key: "contract", label: getString("ColContract") },
        { key: "sap", label: getString("ColSapPosition"), width: 70 },
        { key: "date", label: getString("ColDate"), width: 92 },
        { key: "amount", label: getString("ColAmount"), numeric: true, width: 120 },
        { key: "state", label: getString("ColStatus"), width: 110 },
        { key: "invoice", label: getString("ColSapInvoice"), width: 120 },
        { key: "task", label: getString("ColTask") },
        { key: "progress", label: getString("ColTaskProgress"), numeric: true, width: 80 },
        { key: "warnings", label: getString("ColWarnings"), width: 220 },
    ];

    const warningsNode = (row: MilestoneRow): React.ReactNode => (
        <span className={styles.warnList}>
            {row.warnings.map((warning) => (
                <span key={warning.kind} className={styles.warn} style={{ color: severityColors[warning.severity] }}>
                    <span aria-hidden="true">{warning.severity === "info" ? "ⓘ " : "⚠ "}</span>
                    {getString(WARNING_KEYS[warning.kind])}
                </span>
            ))}
        </span>
    );

    const gridRows: GridRow[] = shownRows.map((row) => ({
        key: row.id,
        cells: [
            row.name,
            row.contractName || dash,
            row.sapPosition || dash,
            formatDay(row.date, dash),
            money(row.amount),
            stateLabel(row.state),
            row.sapInvoiceNumber || dash,
            row.taskName || dash,
            formatNumber(locale, row.taskPercent, 1, dash),
            warningsText(row),
        ],
        nodes: [
            <button key="open" type="button" className={styles.link} title={getString("OpenMilestone")} onClick={() => openRecord(MILESTONE_ENTITY, row.id)}>
                {row.name || dash}
            </button>,
            null, null, null, null,
            <span key="state" className={styles.pill} style={{ backgroundColor: stateColors[row.state] }}>{stateLabel(row.state)}</span>,
            null, null, null,
            warningsNode(row),
        ],
    }));
    if (view && view.rows.length > 0) {
        gridRows.push({
            key: "total",
            cells: [getString("Total"), "", "", "", money(view.kpis.milestonesTotal), "", "", "", "", ""],
            bold: true,
        });
    }

    const progressBar = (key: string, label: string, value: number | null, color: string): React.ReactNode => (
        <div key={key} className={styles.barRow}>
            <span className={styles.barLabel}>{label}</span>
            <span className={styles.barTrack}>
                <span className={styles.barFill} style={{ width: `${Math.max(0, Math.min(FULL_BAR, value ?? 0))}%`, backgroundColor: color }} />
            </span>
            <span className={styles.barValue}>{percent(value)}</span>
        </div>
    );

    const maxBucket = view ? Math.max(0, ...view.calendar.map((bucket) => bucket.amount)) : 0;

    const helpLabels = { legend: getString("HLegend"), keyPoints: getString("HKeyPoints"), details: getString("HDetails") };
    const helpKeys = (prefix: string, letter: string, count: number): string[] => (
        Array.from({ length: count }, (_, index) => fill(getString(`${prefix}${letter}${index + 1}`), String(ADMIN_OVERDUE_DAYS), String(PROGRESS_GAP_POINTS)))
    );
    const legendItems = (prefix: string, shapes: [HelpLegendItem["shape"], string][]): HelpLegendItem[] => (
        shapes.map(([shape, color], index) => ({ shape, color, label: getString(`${prefix}L${index + 1}`) }))
    );
    const helpTab = (value: HelpTabName, prefix: string, points: number, details: number, legend: HelpLegendItem[]): HelpTab => ({
        value,
        label: getString(`${prefix}Tab`),
        lead: getString(`${prefix}Lead`),
        legend,
        points: helpKeys(prefix, "B", points),
        details: helpKeys(prefix, "D", details),
    });
    const helpTabs: HelpTab[] = [
        helpTab("overview", "HOverview", 5, 2, legendItems("HOverview", [
            ["pill", stateColors.invoiced], ["pill", stateColors.ready], ["pill", stateColors.future],
        ])),
        helpTab("kpis", "HKpis", 6, 0, []),
        helpTab("progress", "HProgress", 4, 1, legendItems("HProgress", [
            ["bar", progressColors.invoiced], ["bar", progressColors.pm], ["bar", progressColors.ev],
        ])),
        helpTab("warnings", "HWarnings", 5, 0, legendItems("HWarnings", [
            ["dot", severityColors.red], ["dot", severityColors.amber], ["dot", severityColors.info],
        ])),
        helpTab("calendar", "HCalendar", 3, 0, []),
        helpTab("limits", "HLimits", 4, 0, []),
    ];

    const statusMessage = !projectId ? "NoProject" : null;
    const ready = !loading && !blocked && !!projectId && !error && view !== null;
    const kpis = view?.kpis ?? null;

    return (
        <FluentProvider theme={theme} applyStylesToPortals={false} style={{ width: "100%", minWidth: 0, flex: "1 1 auto" }}>
            <div className={styles.page}>
                <div className={styles.bar}>
                    <p className={styles.projectLine}>
                        {getString("Project")}: <span className={styles.projectName}>{(data?.project.name ?? "") || dash}</span>
                    </p>
                    <div className={styles.actions}>
                        <Button appearance="secondary" disabled={!ready || !view || view.empty || exportBusy} onClick={() => { void exportExcel(); }}>
                            {exportBusy ? getString("Exporting") : getString("Excel")}
                        </Button>
                        <Button appearance="secondary" onClick={() => setHelpOpen(true)}>{getString("HowRead")}</Button>
                    </div>
                </div>

                {loading ? <Spinner label={getString("Loading")} /> : null}
                {!loading && blocked ? <MessageBar intent="error"><MessageBarBody>{getString("WrongEntity")}</MessageBarBody></MessageBar> : null}
                {!loading && !blocked && statusMessage ? <MessageBar intent="info"><MessageBarBody>{getString(statusMessage)}</MessageBarBody></MessageBar> : null}
                {error ? <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null}
                {exportMessage ? <MessageBar intent="error"><MessageBarBody>{exportMessage}</MessageBarBody></MessageBar> : null}
                {ready && view.empty ? <MessageBar intent="info"><MessageBarBody>{getString("NoBilling")}</MessageBarBody></MessageBar> : null}

                {ready && !view.empty && kpis ? (
                    <>
                        <div className={styles.cards}>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardContract")}</p>
                                <p className={styles.cardValue}>{money(kpis.contractValue)}</p>
                                <p className={styles.hint}>{contractSourceText(kpis.contractSource)}</p>
                            </div>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardInvoiced")}</p>
                                <p className={styles.cardValue} style={{ color: palette.good }}>{money(kpis.invoiced)}</p>
                                <p className={styles.hint}>
                                    {fill(getString("CardInvoicedHint"), percent(kpis.invoicedPercent), formatNumber(locale, kpis.invoicedCount, 0, dash))}
                                </p>
                            </div>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardReady")}</p>
                                <p className={styles.cardValue} style={{ color: palette.brand }}>{money(kpis.ready)}</p>
                                <p className={styles.hint}>{fill(getString("CardCount"), formatNumber(locale, kpis.readyCount, 0, dash))}</p>
                            </div>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardFuture")}</p>
                                <p className={styles.cardValue}>{money(kpis.future)}</p>
                                <p className={styles.hint}>{fill(getString("CardCount"), formatNumber(locale, kpis.futureCount, 0, dash))}</p>
                            </div>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardPending")}</p>
                                <p className={styles.cardValue}>{money(kpis.pendingOnContract)}</p>
                                <p className={styles.hint}>{getString("CardPendingHint")}</p>
                            </div>
                            <div className={styles.card}>
                                <p className={styles.cardLabel}>{getString("CardMilestones")}</p>
                                <p className={styles.cardValue}>{money(kpis.milestonesTotal)}</p>
                                <p className={styles.hint}>{fill(getString("CardCount"), formatNumber(locale, kpis.milestoneCount, 0, dash))}</p>
                            </div>
                        </div>

                        {kpis.unplanned !== null ? (
                            <MessageBar intent="warning">
                                <MessageBarBody>
                                    {kpis.unplanned > 0
                                        ? fill(getString("UnplannedPositive"), money(kpis.unplanned))
                                        : fill(getString("UnplannedNegative"), money(-kpis.unplanned))}
                                </MessageBarBody>
                            </MessageBar>
                        ) : null}

                        <div className={styles.panel}>
                            <p className={styles.panelTitle}>{getString("ProgressTitle")}</p>
                            {progressBar("invoiced", getString("BarInvoiced"), view.progress.invoicedPercent, progressColors.invoiced)}
                            {progressBar("pm", pmLabel, view.progress.pmPercent, progressColors.pm)}
                            {progressBar("ev", evLabel, view.progress.evPercent, progressColors.ev)}
                            <p
                                className={styles.gapText}
                                style={{ color: view.progress.status === "inline" ? palette.good : view.progress.status === "unknown" ? palette.textMuted : palette.warning }}
                            >
                                {gapText()}
                            </p>
                        </div>

                        <div className={styles.panel}>
                            <p className={styles.panelTitle}>{getString("SectionMilestones")}</p>
                            <SortableGrid columns={columns} rows={gridRows} empty={getString("NoMilestones")} sort={sort} onSort={onSort} />
                        </div>

                        <div className={styles.twoColumns}>
                            <div className={styles.panel}>
                                <p className={styles.panelTitle}>{getString("SectionCalendar")}</p>
                                <p className={styles.panelHint}>{getString("CalHint")}</p>
                                {view.calendar.length === 0 ? <p className={styles.empty}>{getString("CalEmpty")}</p> : (
                                    <table className={styles.table}>
                                        <thead>
                                            <tr>
                                                <th className={styles.th}>{getString("ColMonth")}</th>
                                                <th className={styles.th} style={{ width: "40%" }} aria-hidden="true" />
                                                <th className={`${styles.th} ${styles.num}`}>{getString("ColPending")}</th>
                                                <th className={`${styles.th} ${styles.num}`}>{getString("ColCount")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {view.calendar.map((bucket) => (
                                                <tr key={bucket.key}>
                                                    <td className={styles.td} style={bucket.kind === "overdue" ? { color: palette.bad, fontWeight: 600 } : undefined}>
                                                        {bucketLabel(bucket)}
                                                    </td>
                                                    <td className={styles.td}>
                                                        <span className={styles.barTrack} style={{ display: "block" }}>
                                                            <span
                                                                className={styles.barFill}
                                                                style={{
                                                                    width: `${maxBucket > 0 ? Math.max(0, (bucket.amount / maxBucket) * FULL_BAR) : 0}%`,
                                                                    backgroundColor: bucket.kind === "overdue" ? palette.bad : palette.teal,
                                                                }}
                                                            />
                                                        </span>
                                                    </td>
                                                    <td className={`${styles.td} ${styles.num}`}>{money(bucket.amount)}</td>
                                                    <td className={`${styles.td} ${styles.num}`}>{formatNumber(locale, bucket.count, 0, dash)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </div>

                            <div className={styles.panel}>
                                <p className={styles.panelTitle}>{getString("SectionContracts")}</p>
                                {view.contracts.length === 0 ? <p className={styles.empty}>{getString("NoContracts")}</p> : (
                                    <table className={styles.table}>
                                        <thead>
                                            <tr>
                                                <th className={styles.th}>{getString("ColContract")}</th>
                                                <th className={styles.th}>{getString("ColSapOrder")}</th>
                                                <th className={styles.th}>{getString("ColCustomerOrder")}</th>
                                                <th className={styles.th}>{getString("ColPep")}</th>
                                                <th className={styles.th}>{getString("ColPoState")}</th>
                                                <th className={`${styles.th} ${styles.num}`}>{getString("ColLinesValue")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {view.contracts.map((contract) => (
                                                <tr key={contract.id}>
                                                    <td className={styles.td}>
                                                        {contract.name || dash}
                                                        {contract.orderNumber ? <span className={styles.hint} style={{ display: "block" }}>{contract.orderNumber}</span> : null}
                                                    </td>
                                                    <td className={styles.td}>{contract.sapOrderNumber || dash}</td>
                                                    <td className={styles.td}>{contract.customerOrderNumber || dash}</td>
                                                    <td className={styles.td}>{contract.sapPep || dash}</td>
                                                    <td className={styles.td}>{contract.stateLabel || dash}</td>
                                                    <td className={`${styles.td} ${styles.num}`}>{money(contract.linesValue)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>
                    </>
                ) : null}

                <HelpDialog
                    open={helpOpen}
                    title={getString("HowRead")}
                    closeLabel={getString("Close")}
                    labels={helpLabels}
                    tabs={helpTabs}
                    activeTab="overview"
                    onClose={closeHelp}
                />
            </div>
        </FluentProvider>
    );
};
