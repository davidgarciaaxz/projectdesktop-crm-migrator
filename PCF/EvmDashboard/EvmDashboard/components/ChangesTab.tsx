import * as React from "react";
import { Button, MessageBar, MessageBarBody, Spinner, makeStyles } from "@fluentui/react-components";
import { ChangeLine, FinishRow, MonthProgressData, ProgressNote, loadChangeLines, loadFinishes, loadMilestoneIds, loadMonthProgress, loadProgressNotes } from "../api";
import {
    BridgeKey,
    CHANGES_TOP,
    ChangeCards,
    ChangeTypeKey,
    DeltaValue,
    FinishChange,
    PlanChecks,
    ScheduleMode,
    TaskChange,
    TopShare,
    TypeRow,
    WorstType,
    changeCards,
    closingFinishChanges,
    comparable,
    eacBridge,
    evByTypeMissing,
    finishChanges,
    hasClosingFinishes,
    notesWindow,
    olderThan,
    planChecks,
    roundsToZero,
    taskChanges,
    taskMoved,
    topShare,
    typeRows,
    worstType,
} from "../changes";
import { exportChanges } from "../changesExport";
import { MONTHS_RULE, Rag, SnapshotHeader, eacDeviation, fill, lastDayOfMonth, rag } from "../metrics";
import { formatDay, formatMonth, formatNumber, formatSigned } from "./format";
import { HelpIcon, KpiGrid, KpiItem } from "./KpiGrid";
import { palette, toneColor } from "./palette";
import { TextButton } from "./Tables";

export interface ChangesTabProps {
    snapshots: SnapshotHeader[];
    webAPI: ComponentFramework.WebApi;
    projectId: string;
    projectName: string;
    /** Current baseline of the project: used for the schedule table when closing A has no baseline. */
    currentBaselineId: string | null;
    getString: (key: string) => string;
    locale: string;
    money: (value: number | null) => string;
    index: (value: number | null) => string;
    tone: (key: "cpi" | "spi" | "eac", value: number | null) => Rag;
    onHelp: () => void;
}

interface Loaded<T> {
    rows?: T;
    error?: boolean;
}

const TYPE_LABEL: Record<ChangeTypeKey, string> = { labor: "CostLabor", material: "CostMaterial", expense: "CostExpense", total: "CostTotal" };
const BRIDGE_LABEL: Record<BridgeKey, string> = {
    start: "ChgBridgeStart", labor: "CostLabor", material: "CostMaterial", expense: "CostExpense", rest: "ChgBridgeRest",
    variation: "ChgBridgeVariation", baseline: "ChgBridgeBaseline", end: "ChgBridgeEnd",
};
const BRIDGE_HEIGHT = 150;
/** Part of the bridge range added below the lowest level, so the axis does not start at zero but the bars stay readable. */
const BRIDGE_PADDING = 0.5;

const useStyles = makeStyles({
    top: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "12px" },
    spacer: { flexGrow: 1 },
    select: { border: `1px solid ${palette.border}`, borderRadius: "4px", padding: "4px 8px", font: "inherit", backgroundColor: palette.card },
    text: { margin: 0, color: palette.text, fontSize: "13px" },
    summary: {
        backgroundColor: palette.card,
        borderLeft: `4px solid ${palette.teal}`,
        borderRadius: "4px",
        padding: "10px 14px",
        margin: "0 0 12px",
        lineHeight: "1.55",
        fontSize: "13px",
    },
    grid2: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
        gap: "12px",
        marginTop: "12px",
        "@media (max-width: 1100px)": { gridTemplateColumns: "1fr" },
    },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    single: { marginTop: "12px" },
    title: { display: "flex", alignItems: "center", gap: "2px", margin: 0, color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    explain: { margin: "2px 0 8px", color: palette.textMuted, fontSize: "11px" },
    note: { margin: "6px 0 0", color: palette.textMuted, fontSize: "11px" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    th: { padding: "6px 8px", fontWeight: 600, textAlign: "left", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`, whiteSpace: "nowrap" },
    thNum: { textAlign: "right" },
    td: { padding: "5px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top" },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    total: { fontWeight: 700 },
    comment: { fontStyle: "italic", color: palette.textMuted, maxWidth: "280px" },
    bad: { color: palette.bad },
    good: { color: palette.good },
    pill: { display: "inline-block", borderRadius: "10px", padding: "1px 8px", fontSize: "11px", fontWeight: 600 },
    wf: { position: "relative", display: "flex", gap: "6px", height: `${BRIDGE_HEIGHT}px`, borderBottom: `1px solid ${palette.border}` },
    wfCol: { position: "relative", flex: "1 1 0" },
    wfBar: { position: "absolute", left: "15%", width: "70%", borderRadius: "3px", minHeight: "1px" },
    wfLabels: { display: "flex", gap: "6px" },
    wfLabel: { flex: "1 1 0", textAlign: "center", fontSize: "11px", color: palette.textMuted, paddingTop: "4px", minWidth: 0, overflowWrap: "anywhere" },
    wfValue: { display: "block", fontWeight: 700, color: palette.text },
});

function useLoaded<T>(key: string | null, load: () => Promise<T>): Loaded<T> | null {
    const [state, setState] = React.useState<Record<string, Loaded<T>>>({});
    React.useEffect(() => {
        if (key === null || state[key]) return undefined;
        let cancel = false;
        const run = async (): Promise<void> => {
            try {
                const rows = await load();
                if (!cancel) setState((prev) => ({ ...prev, [key]: { rows } }));
            } catch (reason: unknown) {
                console.warn(`EvmDashboard: «What changed» query failed: ${reason instanceof Error ? reason.message : String(reason)}`);
                if (!cancel) setState((prev) => ({ ...prev, [key]: { error: true } }));
            }
        };
        void run();
        return () => { cancel = true; };
    }, [key]);
    return key === null ? null : state[key] ?? null;
}

const pillColors: Record<Rag, { color: string; backgroundColor: string }> = {
    red: { color: palette.bad, backgroundColor: "#FDE7E9" },
    amber: { color: palette.warning, backgroundColor: "#FFF4CE" },
    green: { color: palette.good, backgroundColor: "#DFF6DD" },
    neutral: { color: palette.textMuted, backgroundColor: palette.headerBg },
};

export const ChangesTab: React.FC<ChangesTabProps> = ({
    snapshots, webAPI, projectId, projectName, currentBaselineId, getString, locale, money, index, tone, onHelp,
}) => {
    const styles = useStyles();
    const text = getString;
    const dash = text("Dash");
    const closings = React.useMemo(() => comparable(snapshots), [snapshots]);
    const [aId, setAId] = React.useState<string | null>(closings[0]?.id ?? null);
    const [bId, setBId] = React.useState<string | null>(closings[1]?.id ?? null);
    const [allTasks, setAllTasks] = React.useState(false);
    const [allFinishes, setAllFinishes] = React.useState(false);
    const [exportBusy, setExportBusy] = React.useState(false);
    const [exportError, setExportError] = React.useState(false);

    React.useEffect(() => {
        if (!closings.some((row) => row.id === aId)) {
            setAId(closings[0]?.id ?? null);
            setBId(closings[1]?.id ?? null);
        }
    }, [closings]);

    const a = closings.find((row) => row.id === aId) ?? null;
    const olderOptions = olderThan(closings, aId);
    const b = olderOptions.find((row) => row.id === bId) ?? null;
    const noteWindow = a && b ? notesWindow(a.header, b.header) : null;
    const ownBaseline = a?.baselineId ?? "";
    const baselineId = a ? (ownBaseline !== "" ? ownBaseline : currentBaselineId) : null;

    const linesA = useLoaded<ChangeLine[]>(a ? `lines:${a.id}` : null, () => loadChangeLines(webAPI, a?.id ?? ""));
    const linesB = useLoaded<ChangeLine[]>(b ? `lines:${b.id}` : null, () => loadChangeLines(webAPI, b?.id ?? ""));
    const linesLoaded = linesA?.rows && linesB?.rows ? { a: linesA.rows, b: linesB.rows } : null;
    const linesFailed = linesA?.error === true || linesB?.error === true;
    // Schedule table mode: against the previous closing when both closings saved the planned finish of a common task, else against the baseline.
    const scheduleMode: ScheduleMode | null = linesLoaded && hasClosingFinishes(taskChanges(linesLoaded.a, linesLoaded.b, []))
        ? "closing" : linesLoaded || linesFailed ? "baseline" : null;
    const notes = useLoaded<ProgressNote[]>(
        noteWindow ? `notes:${noteWindow.after ?? ""}:${noteWindow.until}` : null,
        () => loadProgressNotes(webAPI, projectId, noteWindow?.after ?? null, noteWindow?.until ?? ""),
    );
    const finishes = useLoaded<FinishRow[]>(
        scheduleMode === "baseline" && baselineId ? `finish:${baselineId}` : null,
        () => loadFinishes(webAPI, projectId, baselineId ?? ""),
    );
    const milestones = useLoaded<string[]>(scheduleMode === "closing" ? `milestones:${projectId}` : null, () => loadMilestoneIds(webAPI, projectId));
    const monthEnd = a?.header.reportingMonth ? lastDayOfMonth(a.header.reportingMonth) : null;
    const monthProgress = useLoaded<MonthProgressData>(monthEnd ? `month:${monthEnd}` : null, () => loadMonthProgress(webAPI, projectId, monthEnd ?? ""));

    const selectA = (id: string): void => {
        setAId(id);
        setBId(olderThan(closings, id)[0]?.id ?? null);
        setAllTasks(false);
        setAllFinishes(false);
    };

    if (closings.length < 2) {
        return <MessageBar intent="info"><MessageBarBody>{text("ChgNeedTwo")}</MessageBarBody></MessageBar>;
    }

    const closingLabel = (row: SnapshotHeader): string => fill(
        text("ChgClosingOption"),
        row.header.reportingMonth ? formatMonth(row.header.reportingMonth, locale) : dash,
        formatDay(locale, row.header.cutoffDate, dash),
    );
    const signedMoney = (value: number | null): string => (value !== null && value > 0 ? `+${money(value)}` : money(value));
    const signedIndex = (value: number | null): string => formatSigned(locale, value, 2, dash);
    const months = (value: number | null): string => formatSigned(locale, value, 1, dash);
    const plainPercent = (value: number | null): string => formatNumber(locale, value, 0, dash);
    const fromTo = (before: number | null, after: number | null): string => fill(text("ChgPercentFromTo"), plainPercent(before), plainPercent(after));
    /** A delta that is zero at the decimals it is shown with: «= 0,00», no arrow and neutral colour. */
    const isZero = (value: number, digits: number): boolean => roundsToZero(value, digits);
    const arrow = (value: number, digits: number): string => (isZero(value, digits) ? "=" : value > 0 ? "▲" : "▼");
    const points = (value: number | null): string => (value !== null && isZero(value, 1) ? `= ${formatNumber(locale, 0, 1, dash)}` : formatSigned(locale, value, 1, dash));
    /** "▼ −0,03 (antes 1,01)": change vs B and value of B; «= 0,00 (antes 1,01)» when the change rounds to zero. */
    const deltaHint = (value: DeltaValue, format: (value: number | null) => string, show: (value: number | null) => string, digits: number, zero: string): string => {
        if (value.delta === null) return fill(text("ChgPreviousValue"), show(value.b));
        if (isZero(value.delta, digits)) return fill(text("ChgDeltaHint"), "=", zero, show(value.b));
        return fill(text("ChgDeltaHint"), arrow(value.delta, digits), format(value.delta), show(value.b));
    };
    const zeroIndex = formatNumber(locale, 0, 2, dash);
    const zeroMonths = formatNumber(locale, 0, 1, dash);

    const top = (
        <div className={styles.top} data-noprint>
            <span className={styles.text}>{text("ChgCompare")}</span>
            <select className={styles.select} aria-label={text("ChgClosingA")} value={aId ?? ""} onChange={(event) => selectA(event.target.value)}>
                {closings.slice(0, -1).map((row) => <option key={row.id} value={row.id}>{closingLabel(row)}</option>)}
            </select>
            <span className={styles.text}>{text("ChgWith")}</span>
            <select className={styles.select} aria-label={text("ChgClosingB")} value={bId ?? ""} onChange={(event) => setBId(event.target.value)}>
                {olderOptions.map((row) => <option key={row.id} value={row.id}>{closingLabel(row)}</option>)}
            </select>
            <span className={styles.spacer} />
            <Button
                appearance="secondary"
                disabled={!a || !b || exportBusy || !linesA?.rows || !linesB?.rows}
                onClick={() => { void runExport(); }}
            >
                {exportBusy ? text("Exporting") : text("ChgExport")}
            </Button>
            <Button appearance="secondary" onClick={onHelp}>{text("HowCalculated")}</Button>
        </div>
    );

    if (!a || !b) return <>{top}<MessageBar intent="info"><MessageBarBody>{text("ChgNeedTwo")}</MessageBarBody></MessageBar></>;

    const cards = changeCards(a.header, b.header);
    const types = typeRows(a.header, b.header);
    const bridge = eacBridge(a, b);
    const evMissing = evByTypeMissing(a.header, b.header);
    const linesReady = linesLoaded;
    const linesError = linesFailed;
    const noteRows = notes?.rows ?? [];
    const tasks = linesReady ? taskChanges(linesReady.a, linesReady.b, noteRows) : null;
    const matched = (tasks ?? []).filter((row) => row.status === "both");
    const movedTasks = matched.filter(taskMoved);
    const shownTasks = allTasks ? movedTasks : movedTasks.slice(0, CHANGES_TOP);
    const byClosing = scheduleMode === "closing";
    // Milestone flags only mark rows: if they cannot be read, the table is shown without them.
    const milestonesReady = milestones?.rows || milestones?.error ? new Set(milestones.rows ?? []) : null;
    let moved: FinishChange[] | null = null;
    if (byClosing && tasks && milestonesReady) moved = closingFinishChanges(tasks, milestonesReady);
    else if (scheduleMode === "baseline" && finishes?.rows) moved = finishChanges(finishes.rows);
    const shownFinishes = moved ? (allFinishes ? moved : moved.slice(0, CHANGES_TOP)) : [];
    const checks = planChecks(a, b, tasks, monthProgress?.rows ?? null, cards.acMonth);
    const share = tasks ? topShare(tasks) : null;
    const worst = worstType(types);
    const later = moved ? String(moved.filter((row) => row.days > 0).length) : "";
    const finishTotal = moved ? fill(
        text(byClosing ? "ChgFinishTotalPrev" : "ChgFinishTotal"),
        String(moved.length),
        String(moved.filter((row) => !row.milestone).length),
        String(moved.filter((row) => row.milestone).length),
        later,
    ) : null;
    const acDown = cards.acMonth !== null && cards.acMonth < 0 && !roundsToZero(cards.acMonth, 2) ? fill(text("ChgAcDown"), money(-cards.acMonth)) : null;
    const summary = summaryText(text, cards, share, worst, finishTotal, acDown, checks, index, money, months);

    async function runExport(): Promise<void> {
        if (!a || !b || !tasks) return;
        setExportBusy(true);
        setExportError(false);
        try {
            await exportChanges({
                projectName, a, b, cards, types, tasks, finishes: moved ?? [], scheduleMode: byClosing ? "closing" : "baseline", checks, summary, getString,
            });
        } catch (reason: unknown) {
            console.warn(`EvmDashboard: «What changed» export failed: ${reason instanceof Error ? reason.message : String(reason)}`);
            setExportError(true);
        } finally {
            setExportBusy(false);
        }
    }

    const eacDev = eacDeviation(cards.eac.a, a.header.bac);
    const items: KpiItem[] = [
        { label: text("KpiCpi"), value: index(cards.cpi.a), hint: deltaHint(cards.cpi, signedIndex, index, 2, zeroIndex), tone: tone("cpi", cards.cpi.a), help: text("HelpChgCpi") },
        { label: text("KpiSpi"), value: index(cards.spi.a), hint: deltaHint(cards.spi, signedIndex, index, 2, zeroIndex), tone: tone("spi", cards.spi.a), help: text("HelpChgSpi") },
        {
            label: text("ChgCardSvt"),
            value: months(cards.svt.a),
            hint: deltaHint(cards.svt, months, months, 1, zeroMonths),
            tone: rag(cards.svt.a, MONTHS_RULE),
            negative: cards.svt.a !== null && cards.svt.a < 0,
            help: text("HelpChgSvt"),
        },
        { label: text("ExpEac"), value: money(cards.eac.a), hint: deltaHint(cards.eac, signedMoney, money, 2, money(0)), tone: tone("eac", eacDev), help: text("HelpChgEac") },
        {
            label: text("ChgCardEvMonth"),
            value: money(cards.evMonth),
            hint: cards.progress.delta === null ? undefined : fill(text("ChgEvMonthHint"), points(cards.progress.delta), fromTo(cards.progress.b, cards.progress.a)),
            tone: "neutral",
            negative: cards.evMonth !== null && cards.evMonth < 0,
            help: text("HelpChgEvMonth"),
        },
        {
            label: text("ChgCardAcMonth"),
            value: money(cards.acMonth),
            hint: acDown ?? (cards.cpiMonth === null ? text("ChgCpiMonthNa") : fill(text("ChgCpiMonthValue"), index(cards.cpiMonth))),
            tone: tone("cpi", cards.cpiMonth),
            help: text("HelpChgAcMonth"),
        },
    ];

    const amountClass = (value: number | null, digits = 2): string => (value === null || isZero(value, digits) ? "" : value < 0 ? styles.bad : styles.good);
    const boxTitle = (key: string, help: string): JSX.Element => (
        <h3 className={styles.title}>{text(key)}<HelpIcon help={text(help)} label={text("HowCalculated")} /></h3>
    );
    const pill = (rule: Rag, label: string): JSX.Element => <span className={styles.pill} style={pillColors[rule]}>{label}</span>;

    return (
        <div>
            {top}
            {exportError ? <MessageBar intent="error"><MessageBarBody>{text("ExportError")}</MessageBarBody></MessageBar> : null}
            {checks.baselineChanged ? (
                <MessageBar intent="error">
                    <MessageBarBody>{fill(text("ChgBaselineChangedNotice"), b.header.baselineName || dash, a.header.baselineName || dash)}</MessageBarBody>
                </MessageBar>
            ) : null}
            {evMissing.a || evMissing.b ? (
                <MessageBar intent="warning"><MessageBarBody>{text("ChgEvTypeMissing")}</MessageBarBody></MessageBar>
            ) : null}

            <p className={styles.summary}><strong>{text("ChgSummaryLabel")}</strong> {summary}</p>

            <KpiGrid items={items} detail helpLabel={text("HowCalculated")} />

            <div className={styles.grid2}>
                <section className={styles.box}>
                    {boxTitle("ChgBridgeTitle", "HelpChgBridge")}
                    <p className={styles.explain}>{text("ChgBridgeExplain")}</p>
                    {bridge ? <BridgeChart bridge={bridge} label={(key) => text(BRIDGE_LABEL[key])} money={money} signedMoney={signedMoney} styles={styles} /> : <p className={styles.note}>{text("ChgBridgeNone")}</p>}
                    {bridge ? <p className={styles.note}>{text(bridge.minimal ? (bridge.split ? "ChgBridgeMinimal" : "ChgBridgeNoSplitMinimal") : bridge.split ? "ChgBridgeAxis" : "ChgBridgeNoSplit")}</p> : null}
                </section>
                <section className={styles.box}>
                    {boxTitle("ChgTypesTitle", "HelpChgTypes")}
                    <p className={styles.explain}>{text("ChgTypesExplain")}</p>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                <th className={styles.th}>{text("ColType")}</th>
                                <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColEvMonth")}</th>
                                <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColAcMonth")}</th>
                                <th className={`${styles.th} ${styles.thNum}`}>{text("ChgCpiMonth")}</th>
                                <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColCpiCumulative")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {types.map((row: TypeRow) => (
                                <tr key={row.key} className={row.key === "total" ? styles.total : undefined}>
                                    <td className={styles.td}>{text(TYPE_LABEL[row.key])}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{money(row.evMonth)}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{money(row.acMonth)}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{row.cpiMonth === null ? dash : pill(tone("cpi", row.cpiMonth), index(row.cpiMonth))}</td>
                                    <td className={`${styles.td} ${styles.num}`}>
                                        {index(row.cpi.a)}{" "}
                                        <span className={amountClass(row.cpi.delta)}>
                                            {row.cpi.delta === null ? "" : isZero(row.cpi.delta, 2) ? `= ${zeroIndex}` : `${arrow(row.cpi.delta, 2)}${signedIndex(row.cpi.delta)}`}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {evMissing.b ? <p className={styles.note}>{text("ChgTypesNoEv")}</p> : null}
                </section>
            </div>

            <section className={`${styles.box} ${styles.single}`}>
                {boxTitle("ChgTasksTitle", "HelpChgTasks")}
                <p className={styles.explain}>{text("ChgTasksExplain")}</p>
                {linesError ? <MessageBar intent="error"><MessageBarBody>{text("LinesError")}</MessageBarBody></MessageBar> : null}
                {!tasks && !linesError ? <Spinner size="tiny" /> : null}
                {notes?.error ? <p className={styles.note}>{text("ChgNotesError")}</p> : null}
                {tasks ? (
                    <>
                        {movedTasks.length > 0 ? <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th className={styles.th}>{text("ColTask")}</th>
                                    <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColProgress")}</th>
                                    <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColEvMonth")}</th>
                                    <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColAcMonth")}</th>
                                    <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColImpact")}</th>
                                    <th className={styles.th}>{text("ChgColComment")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shownTasks.map((row: TaskChange) => (
                                    <tr key={row.key}>
                                        <td className={styles.td}>{row.wbs ? `${row.wbs} ${row.name}` : row.name}</td>
                                        <td className={`${styles.td} ${styles.num}`}>{fromTo(row.percentB, row.percentA)}</td>
                                        <td className={`${styles.td} ${styles.num}`}>{money(row.evDelta)}</td>
                                        <td className={`${styles.td} ${styles.num}`}>{money(row.acDelta)}</td>
                                        <td className={`${styles.td} ${styles.num} ${amountClass(row.impact)}`}>{signedMoney(row.impact)}</td>
                                        <td className={`${styles.td} ${styles.comment}`}>{row.comment ? fill(text("ChgQuoted"), row.comment) : dash}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table> : null}
                        {matched.length === 0 ? <p className={styles.note}>{text("ChgTasksEmpty")}</p> : null}
                        {matched.length > 0 && movedTasks.length === 0 ? <p className={styles.note}>{text("ChgTasksNoChange")}</p> : null}
                        <p className={styles.note}>
                            {fill(text("ChgTasksCount"), String(matched.length), String(checks.newTasks), String(checks.removedTasks))}
                            {movedTasks.length > CHANGES_TOP ? <>{" · "}<TextButton label={allTasks ? text("ChgSeeTop") : text("ChgSeeAll")} onClick={() => setAllTasks((value) => !value)} /></> : null}
                        </p>
                    </>
                ) : null}
            </section>

            <div className={styles.grid2}>
                <section className={styles.box}>
                    {boxTitle(byClosing ? "ChgFinishTitlePrev" : "ChgFinishTitle", "HelpChgFinish")}
                    <p className={styles.explain}>{text(byClosing ? "ChgFinishExplainPrev" : "ChgFinishExplain")}</p>
                    {scheduleMode === "baseline" && !baselineId ? <p className={styles.note}>{text("ChgFinishNoBaseline")}</p> : null}
                    {scheduleMode === "baseline" && finishes?.error ? <MessageBar intent="error"><MessageBarBody>{text("ChgFinishError")}</MessageBarBody></MessageBar> : null}
                    {!moved && !(scheduleMode === "baseline" && (!baselineId || finishes?.error)) ? <Spinner size="tiny" /> : null}
                    {moved ? (
                        <>
                            <table className={styles.table}>
                                <thead>
                                    <tr>
                                        <th className={styles.th}>{text("ChgColTaskMilestone")}</th>
                                        <th className={`${styles.th} ${styles.thNum}`}>{text(byClosing ? "ChgColFinishB" : "ChgColBaselineFinish")}</th>
                                        <th className={`${styles.th} ${styles.thNum}`}>{text(byClosing ? "ChgColFinishA" : "ChgColCurrentFinish")}</th>
                                        <th className={`${styles.th} ${styles.thNum}`}>{text("ChgColDays")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {shownFinishes.map((row, position) => (
                                        <tr key={`${row.wbs}|${row.name}|${position}`}>
                                            <td className={styles.td}>{row.milestone ? "◆ " : ""}{row.wbs ? `${row.wbs} ${row.name}` : row.name}</td>
                                            <td className={`${styles.td} ${styles.num}`}>{formatDay(locale, row.before, dash)}</td>
                                            <td className={`${styles.td} ${styles.num}`}>{formatDay(locale, row.after, dash)}</td>
                                            <td className={`${styles.td} ${styles.num} ${row.days > 0 ? styles.bad : styles.good}`}>{formatSigned(locale, row.days, 0, dash)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <p className={styles.note}>
                                {byClosing ? finishTotal : fill(text("ChgFinishCount"), finishTotal ?? "", later)}
                                {moved.length > CHANGES_TOP ? <>{" · "}<TextButton label={allFinishes ? text("ChgSeeTop") : text("ChgSeeAll")} onClick={() => setAllFinishes((value) => !value)} /></> : null}
                            </p>
                        </>
                    ) : null}
                    {scheduleMode === "baseline" ? <p className={styles.note}>{text("ChgFinishBaselineNote")}</p> : null}
                </section>
                <section className={styles.box}>
                    {boxTitle("ChgChecksTitle", "HelpChgChecks")}
                    <p className={styles.explain}>{text("ChgChecksExplain")}</p>
                    <ChecksTable checks={checks} linesReady={tasks !== null} text={text} money={money} signedMoney={signedMoney} pill={pill} styles={styles} />
                </section>
            </div>
        </div>
    );
};

function summaryText(
    text: (key: string) => string,
    cards: ChangeCards,
    share: TopShare | null,
    worst: WorstType | null,
    finishTotal: string | null,
    acDown: string | null,
    checks: PlanChecks,
    index: (value: number | null) => string,
    money: (value: number | null) => string,
    months: (value: number | null) => string,
): string {
    const parts: string[] = [];
    const cpi = cards.cpi;
    if (cpi.a !== null && cpi.b !== null) {
        const key = cpi.delta === null || Math.abs(cpi.delta) < 0.005 ? "ChgSumCpiSame" : cpi.delta > 0 ? "ChgSumCpiUp" : "ChgSumCpiDown";
        parts.push(fill(text(key), index(cpi.b), index(cpi.a)));
    }
    if (cards.evMonth !== null && cards.acMonth !== null) {
        parts.push(acDown !== null ? fill(text("ChgSumMonthAcDown"), acDown, money(cards.evMonth)) : cards.cpiMonth === null
            ? fill(text("ChgSumMonthNoCpi"), money(cards.acMonth), money(cards.evMonth))
            : fill(text("ChgSumMonth"), money(cards.acMonth), money(cards.evMonth), index(cards.cpiMonth)));
    }
    if (share && share.share !== null && share.names.length > 0) {
        const percentText = String(Math.round(share.share));
        parts.push(share.names.length === 2
            ? fill(text("ChgSumTop2"), percentText, share.names[0], share.names[1])
            : fill(text("ChgSumTop1"), percentText, share.names[0]));
    }
    if (worst) parts.push(fill(text("ChgSumType"), text(TYPE_LABEL[worst.key]), money(worst.value)));
    if (cards.svt.a !== null && cards.svt.b !== null) parts.push(fill(text("ChgSumSvt"), months(cards.svt.b), months(cards.svt.a)));
    if (finishTotal !== null) parts.push(fill(text("ChgSumFinish"), finishTotal));
    parts.push(checks.baselineChanged ? fill(text("ChgSumBaselineChanged"), checks.baselineB || text("Dash"), checks.baselineA || text("Dash")) : text("ChgSumBaselineSame"));
    return parts.join(" ");
}

interface BridgeChartProps {
    bridge: NonNullable<ReturnType<typeof eacBridge>>;
    label: (key: BridgeKey) => string;
    money: (value: number | null) => string;
    signedMoney: (value: number | null) => string;
    styles: ReturnType<typeof useStyles>;
}

/** Waterfall in plain divs: start and end bars from the axis, each contribution floats from the running level. */
const BridgeChart: React.FC<BridgeChartProps> = ({ bridge, label, money, signedMoney, styles }) => {
    let level = 0;
    const bars = bridge.steps.map((step) => {
        if (step.key === "start" || step.key === "end") {
            level = step.value;
            return { step, low: 0, high: step.value, total: true };
        }
        const from = level;
        level += step.value;
        return { step, low: Math.min(from, level), high: Math.max(from, level), total: false };
    });
    const levels = bars.flatMap((bar) => (bar.total ? [bar.high] : [bar.low, bar.high]));
    const max = Math.max(...levels, 0);
    const min = Math.min(...levels);
    const range = max - min;
    const axis = range === 0 || bridge.minimal ? Math.min(0, min) : Math.max(Math.min(0, min), min - range * BRIDGE_PADDING);
    const span = max - axis || 1;
    const y = (value: number): number => ((value - axis) / span) * BRIDGE_HEIGHT;
    const color = (bar: (typeof bars)[number]): string => {
        if (bar.step.key === "start") return palette.neutral;
        if (bar.step.key === "end") return palette.navy;
        if (bar.step.key === "baseline") return palette.purple;
        return bar.step.value > 0 ? toneColor("red") : toneColor("green");
    };
    return (
        <div>
            <div className={styles.wf} role="img" aria-label={bars.map((bar) => `${label(bar.step.key)} ${bar.total ? money(bar.step.value) : signedMoney(bar.step.value)}`).join(", ")}>
                {bars.map((bar) => {
                    const bottom = bar.total ? 0 : y(bar.low);
                    const height = bar.total ? y(bar.high) : y(bar.high) - y(bar.low);
                    return (
                        <div key={bar.step.key} className={styles.wfCol}>
                            <div className={styles.wfBar} style={{ bottom: `${Math.max(0, bottom)}px`, height: `${Math.max(1, height)}px`, backgroundColor: color(bar) }} />
                        </div>
                    );
                })}
            </div>
            <div className={styles.wfLabels}>
                {bars.map((bar) => (
                    <div key={bar.step.key} className={styles.wfLabel}>
                        {label(bar.step.key)}
                        <span className={styles.wfValue} style={bar.total || bar.step.value === 0 ? undefined : { color: bar.step.value > 0 ? palette.bad : palette.good }}>
                            {bar.total ? money(bar.step.value) : signedMoney(bar.step.value)}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
};

interface ChecksTableProps {
    checks: PlanChecks;
    linesReady: boolean;
    text: (key: string) => string;
    money: (value: number | null) => string;
    signedMoney: (value: number | null) => string;
    pill: (rule: Rag, label: string) => JSX.Element;
    styles: ReturnType<typeof useStyles>;
}

const ChecksTable: React.FC<ChecksTableProps> = ({ checks, linesReady, text, money, signedMoney, pill, styles }) => {
    const dash = text("Dash");
    const informedRule: Rag = !checks.inProgress ? "neutral" : (checks.informed ?? 0) >= checks.inProgress ? "green" : "amber";
    const rows: [string, React.ReactNode][] = [
        [text("ChgCheckBaseline"), checks.baselineChanged
            ? <>{pill("red", text("ChgBaselineChanged"))} {fill(text("ChgFromTo"), checks.baselineB || dash, checks.baselineA || dash)}</>
            : <>{pill("green", text("ChgBaselineSame"))} {checks.baselineA || dash}</>],
        [text("KpiBac"), <>{money(checks.bac.a)} {checks.bac.delta === null || roundsToZero(checks.bac.delta, 2) ? "=" : signedMoney(checks.bac.delta)}</>],
        [text("ChgCheckNewRemoved"), linesReady ? fill(text("ChgCheckNewRemovedValue"), String(checks.newTasks), String(checks.removedTasks)) : dash],
        [text("ChgCheckInformed"), checks.inProgress !== null && checks.informed !== null
            ? pill(informedRule, fill(text("ChgCheckInformedValue"), String(checks.informed), String(checks.inProgress))) : dash],
        [text("ChgCheckAc"), checks.acLoaded === null ? dash : checks.acLoaded ? pill("green", text("ChgCheckAcYes")) : pill("red", text("ChgCheckAcNo"))],
        [text("ChgCheckJumps"), linesReady ? fill(text("ChgCheckJumpsValue"), String(checks.jumps), String(checks.jumpsWithComment)) : dash],
    ];
    return (
        <table className={styles.table}>
            <tbody>
                {rows.map(([name, value]) => (
                    <tr key={name}>
                        <td className={styles.td}>{name}</td>
                        <td className={styles.td}>{value}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
};
