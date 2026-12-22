import * as React from "react";
import { Button, makeStyles } from "@fluentui/react-components";
import {
    BaselineRow, CompareStatus, ComparisonRow, ScaleUnit, TimeScale, barSpan, defaultScale, ganttRange, spanOf, timeScale,
} from "../baseline";
import { dayKey, fill, formatDay, formatNumber } from "../util";
import { palette, statusColors } from "./palette";

/** Optional data that turns the chart into the comparison view: two bars per row and finish columns with the deviation. */
export interface GanttCompare {
    /** Comparison data of every row, by row key. */
    byKey: Map<string, ComparisonRow>;
    statusLabel: (status: CompareStatus) => string;
    /** Header of the column with the finish of the target. */
    targetHeader: string;
    /** Shows the Δ cost, Δ cost %, Δ hours, Δ hours % and EV columns. */
    showValues: boolean;
    /** False when the target has no cost per task (the current plan): the cost deviation shows "n/a". */
    costAvailable: boolean;
}

/** Optional data that paints the critical tasks and adds the slack column. Ignored when the chart is a comparison. */
export interface GanttCritical {
    critical: boolean;
    slackDays: number | null;
}

interface GanttProps {
    /** Rows to draw, already folded and filtered like the Tasks tab. */
    rows: BaselineRow[];
    /** Every row of the baseline: the scale does not change when something is folded. */
    allRows: BaselineRow[];
    collapsed: Set<string>;
    searching: boolean;
    query: string;
    onQuery: (value: string) => void;
    onToggle: (key: string) => void;
    onExpandAll: () => void;
    onCollapseAll: () => void;
    getString: (key: string) => string;
    locale: string;
    /** Comparison mode. Without it the chart is the plain baseline Gantt. */
    compare?: GanttCompare;
    /** Critical path mode, by row key. Without it the chart is the plain baseline Gantt. */
    critical?: Map<string, GanttCritical>;
}

interface Tip {
    row: BaselineRow;
    x: number;
    y: number;
}

const ROW_H = 28;
const HEADER_H = 40;
const LEFT_DEFAULT = 560;
const LEFT_MIN = 300;
const LEFT_MAX_SHARE = 0.6;
const HANDLE_W = 6;
const STORAGE_KEY = "BaselineViewer.ganttLeftWidth";
const WBS_W = 70;
const DATE_W = 85;
const INDENT_PX = 16;
const VIEW_H = 560;
const VIRTUAL_FROM = 400;
const MARGIN_ROWS = 20;
const BLOCK_ROWS = 10;
const TASK_H = 14;
const SUMMARY_H = 6;
const BRACKET = 7;
const HALF_DIAMOND = 5;
const MIN_BAR_W = 3;
const DELTA_W = 80;
const MONEY_W = 95;
const HOURS_W = 75;
const PERCENT_W = 70;
const VALUES_W = 2 * MONEY_W + HOURS_W + 2 * PERCENT_W;
const PANE_MAX_SHARE = 0.85;
const BASE_BAR_H = 6;
const BASE_BAR_OFFSET = 5;
const TARGET_LIFT = 5;
const TIP_W = 250;
const SCALES: { unit: ScaleUnit; key: string }[] = [
    { unit: "month", key: "ScaleMonth" },
    { unit: "quarter", key: "ScaleQuarter" },
    { unit: "year", key: "ScaleYear" },
];

const useStyles = makeStyles({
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
    group: { display: "flex", gap: "4px", alignItems: "center" },
    wrap: { position: "relative", minWidth: 0 },
    scroller: { overflow: "auto", border: `1px solid ${palette.border}`, borderRadius: "4px", backgroundColor: palette.card },
    flexRow: { display: "flex" },
    headLeft: {
        position: "sticky",
        left: 0,
        zIndex: 4,
        display: "flex",
        alignItems: "center",
        flex: "none",
        boxSizing: "border-box",
        height: `${HEADER_H}px`,
        backgroundColor: palette.headerBg,
        borderBottom: `1px solid ${palette.border}`,
        borderRight: `1px solid ${palette.border}`,
        color: palette.text,
        fontSize: "12px",
        fontWeight: 700,
    },
    left: {
        position: "sticky",
        left: 0,
        zIndex: 2,
        flex: "none",
        boxSizing: "border-box",
        backgroundColor: palette.card,
        borderRight: `1px solid ${palette.border}`,
    },
    leftRow: {
        display: "flex",
        alignItems: "center",
        boxSizing: "border-box",
        height: `${ROW_H}px`,
        borderBottom: `1px solid ${palette.headerBg}`,
        fontSize: "12px",
        color: palette.text,
    },
    cell: { boxSizing: "border-box", padding: "0 6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: "none" },
    taskCell: { display: "flex", alignItems: "center", flex: "1 1 auto", minWidth: 0, padding: "0 6px", overflow: "hidden", whiteSpace: "nowrap" },
    toggle: {
        width: `${INDENT_PX}px`,
        flex: "none",
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        color: palette.tealText,
        font: "inherit",
        cursor: "pointer",
        ":disabled": { cursor: "default", color: palette.textMuted },
    },
    spacer: { display: "inline-block", width: `${INDENT_PX}px`, flex: "none" },
    nameButton: {
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        color: "inherit",
        font: "inherit",
        cursor: "pointer",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        textAlign: "left",
    },
    name: { overflow: "hidden", textOverflow: "ellipsis" },
    handle: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        zIndex: 5,
        width: `${HANDLE_W}px`,
        cursor: "col-resize",
        touchAction: "none",
        ":hover": { backgroundColor: palette.border },
    },
    header: { position: "sticky", top: 0, zIndex: 3, display: "flex" },
    tip: {
        position: "absolute",
        zIndex: 10,
        boxSizing: "border-box",
        width: `${TIP_W}px`,
        padding: "8px 10px",
        backgroundColor: palette.card,
        border: `1px solid ${palette.neutral}`,
        borderRadius: "4px",
        boxShadow: "0 1px 4px rgba(0, 0, 0, 0.25)",
        fontSize: "12px",
        pointerEvents: "none",
    },
    tipName: { margin: "0 0 4px", fontWeight: 700, color: palette.text, overflowWrap: "anywhere" },
    tipLine: { display: "flex", justifyContent: "space-between", gap: "12px", margin: "1px 0", color: palette.textMuted },
    tipValue: { color: palette.text, fontWeight: 600 },
    empty: { margin: "8px 0", color: palette.textMuted, fontSize: "13px" },
});

function storedLeft(): number {
    try {
        const value = Number(window.localStorage.getItem(STORAGE_KEY));
        return Number.isFinite(value) && value >= LEFT_MIN ? value : LEFT_DEFAULT;
    } catch {
        return LEFT_DEFAULT;
    }
}

function signed(locale: string, value: number | null, decimals: number, dash: string, fixed = false): string {
    if (value === null) return dash;
    return `${value > 0 ? "+" : ""}${formatNumber(locale, value, decimals, dash, fixed)}`;
}

/** More cost or hours than the baseline in red, less in green, none without colour. */
function deviationColor(value: number | null): string | undefined {
    if (value === null || value === 0) return undefined;
    return value > 0 ? palette.danger : palette.success;
}

interface Handlers {
    onMouseMove: (event: React.MouseEvent) => void;
    onMouseLeave: () => void;
}

/** Shapes of one comparison row: the baseline in light grey (under) and the target coloured by status (over). */
function compareShapes(row: ComparisonRow, scale: TimeScale, centre: number, handlers: Handlers): React.ReactNode {
    const baseSpan = row.base ? spanOf(row.base.start, row.base.finish) : null;
    const targetSpan = row.target ? spanOf(row.target.start, row.target.finish) : null;
    if (!baseSpan && !targetSpan) return null;
    const removed = row.status === "removed";
    const color = statusColors[row.status];
    const dash = removed ? { stroke: palette.neutral, strokeDasharray: "3 2" } : {};
    const diamond = (x: number): string => `${x},${centre - HALF_DIAMOND} ${x + HALF_DIAMOND},${centre} ${x},${centre + HALF_DIAMOND} ${x - HALF_DIAMOND},${centre}`;
    if (row.kind === "milestone") {
        const baseX = baseSpan ? scale.x(baseSpan.start) : null;
        const targetX = targetSpan ? scale.x(targetSpan.start) : null;
        return (
            <g key={row.key} {...handlers}>
                {baseX !== null && targetX !== null && baseX !== targetX ? (
                    <line x1={baseX} x2={targetX} y1={centre} y2={centre} stroke={palette.baselineBar} strokeWidth={1.5} />
                ) : null}
                {baseX !== null ? <polygon points={diamond(baseX)} fill={palette.baselineBar} {...dash} /> : null}
                {targetX !== null ? <polygon points={diamond(targetX)} fill={color} /> : null}
            </g>
        );
    }
    const middle = centre - TARGET_LIFT;
    return (
        <g key={row.key} {...handlers}>
            {baseSpan ? (
                <rect
                    x={scale.x(baseSpan.start)}
                    y={centre + BASE_BAR_OFFSET}
                    width={Math.max(MIN_BAR_W, scale.x(baseSpan.finish) - scale.x(baseSpan.start))}
                    height={BASE_BAR_H}
                    rx={2}
                    fill={palette.baselineBar}
                    {...dash}
                />
            ) : null}
            {targetSpan && row.kind === "summary" ? (() => {
                const x1 = scale.x(targetSpan.start);
                const right = x1 + Math.max(MIN_BAR_W, scale.x(targetSpan.finish) - x1);
                const top = middle - SUMMARY_H;
                const edge = middle;
                return (
                    <g fill={palette.navy}>
                        <rect x={x1} y={top} width={right - x1} height={SUMMARY_H} />
                        <polygon points={`${x1},${edge} ${x1 + BRACKET},${edge} ${x1},${edge + BRACKET}`} />
                        <polygon points={`${right - BRACKET},${edge} ${right},${edge} ${right},${edge + BRACKET}`} />
                    </g>
                );
            })() : null}
            {targetSpan && row.kind !== "summary" ? (
                <rect
                    x={scale.x(targetSpan.start)}
                    y={middle - TASK_H / 2}
                    width={Math.max(MIN_BAR_W, scale.x(targetSpan.finish) - scale.x(targetSpan.start))}
                    height={TASK_H}
                    rx={3}
                    fill={color}
                />
            ) : null}
        </g>
    );
}

export const Gantt: React.FC<GanttProps> = ({
    rows, allRows, collapsed, searching, query, onQuery, onToggle, onExpandAll, onCollapseAll, getString, locale, compare, critical,
}) => {
    const styles = useStyles();
    const cp = compare ? undefined : critical;
    const dash = getString("Dash");
    const quarterPrefix = getString("QuarterPrefix");
    const scrollRef = React.useRef<HTMLDivElement>(null);
    const wrapRef = React.useRef<HTMLDivElement>(null);
    const [choice, setChoice] = React.useState<ScaleUnit | null>(null);
    const [block, setBlock] = React.useState(0);
    const [tip, setTip] = React.useState<Tip | null>(null);
    const [viewW, setViewW] = React.useState(0);
    const [savedLeft, setSavedLeft] = React.useState(storedLeft);
    const drag = React.useRef<{ startX: number; startW: number } | null>(null);
    // Never wider than 60 % of the area, never narrower than the minimum.
    const leftW = viewW > 0 ? Math.min(Math.max(savedLeft, LEFT_MIN), Math.max(LEFT_MIN, viewW * LEFT_MAX_SHARE)) : savedLeft;
    // The cost, hours and EV columns widen the left part, up to 85 % of the area so some of the chart stays visible.
    const valuesOn = compare?.showValues === true;
    const paneW = valuesOn ? Math.max(leftW, Math.min(leftW + VALUES_W, viewW > 0 ? viewW * PANE_MAX_SHARE : leftW + VALUES_W)) : leftW;
    const todayKey = React.useMemo(() => dayKey(new Date().toISOString()), []);
    const range = React.useMemo(() => ganttRange(allRows), [allRows]);
    const unit = choice ?? (range ? defaultScale(range.min, range.max) : "month");
    const available = Math.max(0, viewW - paneW);
    const scale = React.useMemo(
        () => (range ? timeScale(range.min, range.max, unit, { locale, quarterPrefix }, available) : null),
        [range, unit, locale, quarterPrefix, available],
    );
    const hasChart = scale !== null && rows.length > 0;
    React.useEffect(() => {
        const element = scrollRef.current;
        if (!element) return undefined;
        const update = (): void => setViewW(element.clientWidth);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [hasChart]);
    const todayX = scale && todayKey !== null && scale.contains(todayKey) ? scale.x(todayKey) : null;

    const total = rows.length;
    const virtual = total > VIRTUAL_FROM;
    const first = virtual ? Math.max(0, block * BLOCK_ROWS - MARGIN_ROWS) : 0;
    const last = virtual ? Math.min(total, block * BLOCK_ROWS + BLOCK_ROWS + Math.ceil(VIEW_H / ROW_H) + MARGIN_ROWS) : total;
    const slice = React.useMemo(() => rows.slice(first, last), [rows, first, last]);
    const bodyH = total * ROW_H;

    const onScroll = (event: React.UIEvent<HTMLDivElement>): void => {
        if (!virtual) return;
        const next = Math.floor(event.currentTarget.scrollTop / (ROW_H * BLOCK_ROWS));
        setBlock((current) => (current === next ? current : next));
    };
    const goToday = (): void => {
        const element = scrollRef.current;
        if (!element || todayX === null) return;
        element.scrollTo({ left: Math.max(0, todayX - (element.clientWidth - paneW) / 2), behavior: "smooth" });
    };
    const showTip = (row: BaselineRow, event: React.MouseEvent): void => {
        const box = wrapRef.current?.getBoundingClientRect();
        if (!box) return;
        const x = event.clientX - box.left;
        setTip({ row, x: x + 14 + TIP_W > box.width ? Math.max(0, x - 14 - TIP_W) : x + 14, y: event.clientY - box.top + 14 });
    };
    const hideTip = (): void => setTip(null);
    const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startX: event.clientX, startW: leftW };
    };
    const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (!drag.current) return;
        const limit = viewW > 0 ? Math.max(LEFT_MIN, viewW * LEFT_MAX_SHARE) : Number.MAX_SAFE_INTEGER;
        setSavedLeft(Math.round(Math.min(Math.max(drag.current.startW + event.clientX - drag.current.startX, LEFT_MIN), limit)));
    };
    const endDrag = (): void => {
        if (!drag.current) return;
        drag.current = null;
        try {
            window.localStorage.setItem(STORAGE_KEY, String(savedLeft));
        } catch {
            // Storage can be blocked: the width just is not remembered.
        }
    };

    /** Δ cost, Δ cost %, Δ hours, Δ hours % and EV of a comparison row. Without a cost on the target the cost columns show "n/a". */
    const valueCells = (info: ComparisonRow | undefined): React.ReactNode => {
        const costAvailable = compare?.costAvailable === true;
        const value = (width: number, text: string, color?: string): React.ReactNode => (
            <span className={styles.cell} style={{ width, color, textAlign: "right" }}>{text}</span>
        );
        const percent = (number: number | null): string => (number === null ? dash : fill(getString("CmpPercentValue"), signed(locale, number, 1, dash)));
        const notAvailable = (width: number): React.ReactNode => (
            <span className={styles.cell} style={{ width, color: palette.textMuted, textAlign: "right" }} title={getString("CmpCostPlanHint")}>
                {getString("CmpNotAvailable")}
            </span>
        );
        const costDelta = info?.costDelta ?? null;
        const hoursDelta = info?.hoursDelta ?? null;
        return (
            <>
                {costAvailable ? value(MONEY_W, signed(locale, costDelta, 2, dash, true), deviationColor(costDelta)) : notAvailable(MONEY_W)}
                {costAvailable ? value(PERCENT_W, percent(info?.costDeltaPercent ?? null), deviationColor(costDelta)) : notAvailable(PERCENT_W)}
                {value(HOURS_W, signed(locale, hoursDelta, 2, dash), deviationColor(hoursDelta))}
                {value(PERCENT_W, percent(info?.hoursDeltaPercent ?? null), deviationColor(hoursDelta))}
                {value(MONEY_W, formatNumber(locale, info?.earnedValue ?? null, 2, dash, true))}
            </>
        );
    };

    const leftRows = React.useMemo(() => slice.map((row) => {
        const summary = row.kind === "summary";
        const open = searching || !collapsed.has(row.key);
        const foldable = row.hasChildren && !searching;
        const label = `${row.kind === "milestone" ? "◆ " : ""}${row.name}`;
        const cpInfo = cp?.get(row.key);
        const info = compare?.byKey.get(row.key);
        const isNewOrRemoved = info?.status === "new" || info?.status === "removed";
        const deltaColor = info ? (info.status === "same" ? palette.textMuted : statusColors[info.status]) : palette.textMuted;
        const deltaText = !info || info.group ? dash : isNewOrRemoved ? compare?.statusLabel(info.status) ?? dash : signed(locale, info.finishDays, 0, dash);
        return (
            <div key={row.key} className={styles.leftRow}>
                <span className={styles.cell} style={{ width: WBS_W }}>{row.wbs || dash}</span>
                <span className={styles.taskCell} style={{ paddingLeft: 6 + row.level * INDENT_PX }}>
                    {row.hasChildren ? (
                        <button
                            type="button"
                            className={styles.toggle}
                            disabled={searching}
                            aria-label={getString(open ? "ToggleCollapse" : "ToggleExpand")}
                            aria-expanded={open}
                            onClick={() => onToggle(row.key)}
                        >
                            {open ? "▾" : "▸"}
                        </button>
                    ) : <span className={styles.spacer} />}
                    {foldable ? (
                        <button type="button" className={styles.nameButton} style={{ fontWeight: summary ? 700 : 400 }} title={row.name} onClick={() => onToggle(row.key)}>
                            {label}
                        </button>
                    ) : (
                        <span className={styles.name} style={{ fontWeight: summary ? 700 : 400 }} title={row.name}>{label}</span>
                    )}
                </span>
                {compare ? (
                    <>
                        <span className={styles.cell} style={{ width: DATE_W }}>{formatDay(info?.base?.finish ?? null, dash)}</span>
                        <span className={styles.cell} style={{ width: DATE_W }}>{formatDay(info?.target?.finish ?? null, dash)}</span>
                        <span className={styles.cell} style={{ width: DELTA_W, color: deltaColor, fontWeight: 700, textAlign: "right" }}>{deltaText}</span>
                        {valuesOn ? valueCells(info) : null}
                    </>
                ) : (
                    <>
                        <span className={styles.cell} style={{ width: DATE_W }}>{formatDay(row.start, dash)}</span>
                        <span className={styles.cell} style={{ width: DATE_W }}>{formatDay(row.finish, dash)}</span>
                        {cp ? (
                            <span
                                className={styles.cell}
                                style={{ width: DELTA_W, color: cpInfo?.critical ? palette.critical : palette.textMuted, fontWeight: cpInfo?.critical ? 700 : 400, textAlign: "right" }}
                            >
                                {formatNumber(locale, cpInfo?.slackDays ?? null, 0, dash)}
                            </span>
                        ) : null}
                    </>
                )}
            </div>
        );
    }), [slice, collapsed, searching, dash, styles, getString, onToggle, compare, cp, locale, valuesOn]);

    const bars = React.useMemo(() => {
        if (!scale) return null;
        return slice.map((row, offset) => {
            const centre = (first + offset) * ROW_H + ROW_H / 2;
            const handlers = { onMouseMove: (event: React.MouseEvent) => showTip(row, event), onMouseLeave: hideTip };
            if (compare) {
                const info = compare.byKey.get(row.key);
                return info ? compareShapes(info, scale, centre, handlers) : null;
            }
            const span = barSpan(row);
            if (!span) return null;
            const x1 = scale.x(span.start);
            const x2 = scale.x(span.finish);
            if (row.kind === "milestone") {
                const points = `${x1},${centre - HALF_DIAMOND} ${x1 + HALF_DIAMOND},${centre} ${x1},${centre + HALF_DIAMOND} ${x1 - HALF_DIAMOND},${centre}`;
                return <polygon key={row.key} points={points} fill={cp?.get(row.key)?.critical ? palette.critical : palette.purple} {...handlers} />;
            }
            const width = Math.max(MIN_BAR_W, x2 - x1);
            if (row.kind === "summary") {
                const top = centre - SUMMARY_H;
                const edge = top + SUMMARY_H;
                const right = x1 + width;
                return (
                    <g key={row.key} fill={palette.navy} {...handlers}>
                        <rect x={x1} y={top} width={width} height={SUMMARY_H} />
                        <polygon points={`${x1},${edge} ${x1 + BRACKET},${edge} ${x1},${edge + BRACKET}`} />
                        <polygon points={`${right - BRACKET},${edge} ${right},${edge} ${right},${edge + BRACKET}`} />
                    </g>
                );
            }
            return <rect key={row.key} x={x1} y={centre - TASK_H / 2} width={width} height={TASK_H} rx={3} fill={cp?.get(row.key)?.critical ? palette.critical : palette.teal} {...handlers} />;
        });
    }, [slice, first, scale, compare, cp]);

    const tipInfo = tip && compare ? compare.byKey.get(tip.row.key) : undefined;
    const slackLine: [string, string][] = tip && cp
        ? [[getString("CpSlack"), formatNumber(locale, cp.get(tip.row.key)?.slackDays ?? null, 0, dash)]]
        : [];
    const tipLines: [string, string][] = tip && compare ? (tipInfo ? [
        [getString("CmpColStatus"), compare.statusLabel(tipInfo.status)],
        [getString("ColWbs"), tip.row.wbs || dash],
        [getString("CmpXStartBase"), formatDay(tipInfo.base?.start ?? null, dash)],
        [getString("CmpXFinishBase"), formatDay(tipInfo.base?.finish ?? null, dash)],
        [getString("CmpXEffortBase"), formatNumber(locale, tipInfo.base?.effort ?? null, 2, dash)],
        [getString("CmpXStartTarget"), formatDay(tipInfo.target?.start ?? null, dash)],
        [getString("CmpXFinishTarget"), formatDay(tipInfo.target?.finish ?? null, dash)],
        [getString("CmpXEffortTarget"), formatNumber(locale, tipInfo.target?.effort ?? null, 2, dash)],
        [getString("CmpXDeltaStart"), signed(locale, tipInfo.startDays, 0, dash)],
        [getString("CmpXDeltaFinish"), signed(locale, tipInfo.finishDays, 0, dash)],
        [getString("CmpColHoursDelta"), signed(locale, tipInfo.hoursDelta, 2, dash)],
    ] : []) : tip ? [
        [getString("ColWbs"), tip.row.wbs || dash],
        [getString("ColStart"), formatDay(tip.row.start, dash)],
        [getString("ColFinish"), formatDay(tip.row.finish, dash)],
        [getString("ColDuration"), formatNumber(locale, tip.row.durationDays, 2, dash)],
        [getString("ColEffort"), formatNumber(locale, tip.row.effort, 2, dash)],
        [getString("ColCost"), formatNumber(locale, tip.row.cost, 2, dash, true)],
        ...slackLine,
    ] : [];

    return (
        <div>
            <div className={styles.toolbar}>
                <input
                    type="search"
                    className={styles.search}
                    value={query}
                    placeholder={getString("Search")}
                    aria-label={getString("Search")}
                    onChange={(event) => onQuery(event.target.value)}
                />
                <Button size="small" appearance="secondary" disabled={searching} onClick={onExpandAll}>{getString("ExpandAll")}</Button>
                <Button size="small" appearance="secondary" disabled={searching} onClick={onCollapseAll}>{getString("CollapseAll")}</Button>
                <div className={styles.group} role="group" aria-label={getString("ScaleLabel")}>
                    {SCALES.map((item) => (
                        <Button
                            key={item.unit}
                            size="small"
                            appearance={unit === item.unit ? "primary" : "secondary"}
                            aria-pressed={unit === item.unit}
                            onClick={() => setChoice(item.unit)}
                        >
                            {getString(item.key)}
                        </Button>
                    ))}
                </div>
                <Button size="small" appearance="secondary" disabled={todayX === null} onClick={goToday}>{getString("GoToday")}</Button>
            </div>
            {!scale || total === 0 ? <p className={styles.empty}>{getString("NoRows")}</p> : (
                <div ref={wrapRef} className={styles.wrap}>
                    <div ref={scrollRef} className={styles.scroller} style={{ maxHeight: VIEW_H }} onScroll={onScroll}>
                        <div style={{ width: paneW + scale.width }}>
                            <div className={styles.header}>
                                <div className={styles.headLeft} style={{ width: paneW }}>
                                    <span className={styles.cell} style={{ width: WBS_W }}>{getString("ColWbs")}</span>
                                    <span className={styles.taskCell}>{getString("ColTask")}</span>
                                    {compare ? (
                                        <>
                                            <span className={styles.cell} style={{ width: DATE_W }}>{getString("CmpColFinishBase")}</span>
                                            <span className={styles.cell} style={{ width: DATE_W }}>{compare.targetHeader}</span>
                                            <span className={styles.cell} style={{ width: DELTA_W, textAlign: "right" }}>{getString("CmpColDelta")}</span>
                                            {valuesOn ? (
                                                <>
                                                    <span className={styles.cell} style={{ width: MONEY_W, textAlign: "right" }}>{getString("CmpColCostDelta")}</span>
                                                    <span className={styles.cell} style={{ width: PERCENT_W, textAlign: "right" }}>{getString("CmpColCostDeltaPct")}</span>
                                                    <span className={styles.cell} style={{ width: HOURS_W, textAlign: "right" }}>{getString("CmpColHoursDelta")}</span>
                                                    <span className={styles.cell} style={{ width: PERCENT_W, textAlign: "right" }}>{getString("CmpColHoursDeltaPct")}</span>
                                                    <span className={styles.cell} style={{ width: MONEY_W, textAlign: "right" }} title={getString("CmpEvTitle")}>
                                                        {getString("CmpColEv")}
                                                    </span>
                                                </>
                                            ) : null}
                                        </>
                                    ) : (
                                        <>
                                            <span className={styles.cell} style={{ width: DATE_W }}>{getString("ColStart")}</span>
                                            <span className={styles.cell} style={{ width: DATE_W }}>{getString("ColFinish")}</span>
                                            {cp ? <span className={styles.cell} style={{ width: DELTA_W, textAlign: "right" }}>{getString("CpSlack")}</span> : null}
                                        </>
                                    )}
                                </div>
                                <svg width={scale.width} height={HEADER_H} style={{ display: "block", flex: "none" }} aria-hidden="true">
                                    <rect width={scale.width} height={HEADER_H} fill={palette.headerBg} />
                                    <line x1={0} x2={scale.width} y1={HEADER_H - 0.5} y2={HEADER_H - 0.5} stroke={palette.border} />
                                    {scale.ticks.map((tick) => (
                                        <g key={tick.date}>
                                            {tick.x >= 0 ? (
                                                <line x1={tick.x} x2={tick.x} y1={0} y2={HEADER_H} stroke={tick.yearStart ? palette.neutral : palette.border} />
                                            ) : null}
                                            <text x={tick.labelX} y={17} textAnchor="middle" fontSize="11" fill={palette.textMuted}>{tick.label}</text>
                                        </g>
                                    ))}
                                    {todayX === null ? null : (
                                        <g>
                                            <line x1={todayX} x2={todayX} y1={22} y2={HEADER_H} stroke={palette.bad} strokeWidth={1.5} strokeDasharray="4 3" />
                                            <text x={todayX} y={34} textAnchor="middle" fontSize="10" fontWeight="700" fill={palette.bad} paintOrder="stroke" stroke={palette.headerBg} strokeWidth={3}>
                                                {getString("Today")}
                                            </text>
                                        </g>
                                    )}
                                </svg>
                            </div>
                            <div className={styles.flexRow}>
                                <div className={styles.left} style={{ width: paneW }}>
                                    <div
                                        className={styles.handle}
                                        role="separator"
                                        aria-orientation="vertical"
                                        onPointerDown={startDrag}
                                        onPointerMove={moveDrag}
                                        onPointerUp={endDrag}
                                        onPointerCancel={endDrag}
                                    />
                                    <div style={{ height: first * ROW_H }} />
                                    {leftRows}
                                    <div style={{ height: (total - last) * ROW_H }} />
                                </div>
                                <svg width={scale.width} height={bodyH} style={{ display: "block", flex: "none" }} role="img" aria-label={getString("GanttLabel")}>
                                    {scale.ticks.filter((tick) => tick.x >= 0).map((tick) => (
                                        <line
                                            key={tick.date}
                                            x1={tick.x}
                                            x2={tick.x}
                                            y1={0}
                                            y2={bodyH}
                                            stroke={tick.yearStart ? palette.neutral : palette.border}
                                            strokeWidth={tick.yearStart ? 1.5 : 1}
                                        />
                                    ))}
                                    {slice.map((row, offset) => (
                                        <line
                                            key={row.key}
                                            x1={0}
                                            x2={scale.width}
                                            y1={(first + offset + 1) * ROW_H - 0.5}
                                            y2={(first + offset + 1) * ROW_H - 0.5}
                                            stroke={palette.headerBg}
                                        />
                                    ))}
                                    {bars}
                                    {todayX === null ? null : (
                                        <line x1={todayX} x2={todayX} y1={0} y2={bodyH} stroke={palette.bad} strokeWidth={1.5} strokeDasharray="4 3" pointerEvents="none" />
                                    )}
                                </svg>
                            </div>
                        </div>
                    </div>
                    {tip ? (
                        <div className={styles.tip} style={{ left: tip.x, top: tip.y }} role="tooltip">
                            <p className={styles.tipName}>{tip.row.name}</p>
                            {tipLines.map(([label, value]) => (
                                <p key={label} className={styles.tipLine}><span>{label}</span><span className={styles.tipValue}>{value}</span></p>
                            ))}
                        </div>
                    ) : null}
                </div>
            )}
        </div>
    );
};
