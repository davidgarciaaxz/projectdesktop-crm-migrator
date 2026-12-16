import * as React from "react";
import { Button, makeStyles } from "@fluentui/react-components";
import { dayDate, downloadXlsx, exportFileName, roundedNumber } from "../excel";
import { MilestoneRow, MilestoneStatus, NO_WBS } from "../schedule";
import { dayNumber, fill } from "../util";
import { DownloadIcon } from "./DownloadIcon";
import { formatDay, formatPercent, formatSigned } from "./format";
import { palette } from "./palette";
import { PRINT_SVG_WIDTH_PX } from "./print";

export interface MilestoneTimelineProps {
    rows: MilestoneRow[];
    today: string;
    /** Text above the vertical line: "Today" or the cutoff date. */
    todayLabel: string;
    /** Report mode: only the first rows, no scroll area. */
    printing: boolean;
    locale: string;
    getString: (key: string) => string;
    projectName: string;
    /** Opens the task of the clicked row. */
    onOpen: (taskId: string) => void;
}

type Filter = "pending" | "all";
type SortKey = "wbs" | "name" | "days" | "date";

interface SortState {
    key: SortKey | null;
    dir: "asc" | "desc";
}

const NO_SORT: SortState = { key: null, dir: "asc" };

interface HoverState {
    id: string;
    x: number;
    y: number;
}

const ROW_H = 30;
const MAX_VISIBLE_ROWS = 15;
const NAME_W = 280;
const WBS_W = 44;
const DEV_W = 56;
const AXIS_H = 34;
const PAD_R = 16;
const HALF = 5;
const DEFAULT_WIDTH = 800;
const MARGIN = 0.03;
const MIN_TICK_PX = 48;
const QUARTERLY_OVER_DAYS = 548;
const ARROW_MIN_PX = 6;
const CHAR_PX = 6.4;
const TOOLTIP_W = 260;
const DAY_MS = 86400000;
/** Report only: the SVG is drawn 1:1 at the width of its container (no scaling), with the same 12 px text as the tables. */
const PRINT_NAME_SHARE = 0.36;
const PRINT_WBS_CHAR_PX = 6.8;
const PRINT_LINE_DY = 12;
const PRINT_FONT = 12;
const PRINT_ROW_H = 22;
const PRINT_ROW_H_WRAPPED = 28;

const STATUS_COLOR: Record<MilestoneStatus, string> = {
    completed: palette.good,
    overdue: palette.bad,
    atRisk: palette.warning,
    late: palette.warning,
    onTime: palette.good,
};

const STATUS_KEY: Record<MilestoneStatus, string> = {
    completed: "StatusCompleted",
    overdue: "StatusOverdue",
    atRisk: "StatusAtRisk",
    late: "StatusLate",
    onTime: "StatusOnTime",
};

const useStyles = makeStyles({
    root: { position: "relative", minWidth: 0 },
    head: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px" },
    switch: { display: "flex", gap: "4px", alignItems: "center" },
    exportButton: { marginLeft: "8px" },
    printOnly: { display: "none", margin: "0 0 6px", color: palette.text, fontSize: "12px", fontWeight: 600 },
    rowLink: { cursor: "pointer" },
    legend: { display: "flex", gap: "14px", alignItems: "center", color: palette.textMuted, fontSize: "12px" },
    legendItem: { display: "inline-flex", gap: "5px", alignItems: "center" },
    headRow: { display: "flex", alignItems: "stretch", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}` },
    headLeft: { display: "flex", width: `${NAME_W - 8}px`, flex: "0 0 auto" },
    headCell: { display: "flex", minWidth: 0 },
    sortButton: {
        width: "100%",
        padding: "5px 0",
        font: "inherit",
        fontSize: "12px",
        fontWeight: 600,
        color: palette.text,
        backgroundColor: "transparent",
        border: "none",
        textAlign: "inherit",
        whiteSpace: "nowrap",
        cursor: "pointer",
        ":hover": { backgroundColor: palette.soft, textDecorationLine: "underline" },
    },
    scroll: { overflowY: "auto", overflowX: "hidden" },
    empty: { margin: 0, color: palette.textMuted, fontSize: "13px" },
    tooltip: {
        position: "absolute",
        zIndex: 2,
        width: `${TOOLTIP_W}px`,
        boxSizing: "border-box",
        padding: "8px 10px",
        pointerEvents: "none",
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "6px",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        fontSize: "12px",
        lineHeight: "1.5",
    },
    tooltipName: { margin: "0 0 4px", fontWeight: 700, overflowWrap: "anywhere" },
    tooltipLine: { display: "flex", justifyContent: "space-between", gap: "8px" },
    tooltipLabel: { color: palette.textMuted },
});

function diamond(x: number, cy: number): string {
    return `${x},${cy - HALF} ${x + HALF},${cy} ${x},${cy + HALF} ${x - HALF},${cy}`;
}

function hasWbs(row: MilestoneRow): boolean {
    return row.wbs !== "" && row.wbs !== NO_WBS;
}

function isEmptyValue(row: MilestoneRow, key: SortKey): boolean {
    switch (key) {
        case "wbs": return !hasWbs(row);
        case "name": return row.name === "";
        case "days": return row.deviationDays === null;
        default: return row.currentDate === "";
    }
}

/** Natural order of WBS codes: numeric segments compare as numbers, so "2.1.9" < "2.1.11" < "2.2". */
function compareWbs(left: string, right: string, collator: Intl.Collator): number {
    const a = left.split(".");
    const b = right.split(".");
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const numeric = /^\d+$/.test(a[i]) && /^\d+$/.test(b[i]);
        const order = numeric ? Number(a[i]) - Number(b[i]) : collator.compare(a[i], b[i]);
        if (order !== 0) return order;
    }
    return a.length - b.length;
}

/** Empty values always go last, in both directions. Ties are broken by name. */
function compareMilestones(left: MilestoneRow, right: MilestoneRow, sort: SortState, collator: Intl.Collator): number {
    const key = sort.key;
    if (key === null) return 0;
    const emptyLeft = isEmptyValue(left, key);
    const emptyRight = isEmptyValue(right, key);
    if (emptyLeft !== emptyRight) return emptyLeft ? 1 : -1;
    let order = 0;
    if (!emptyLeft) {
        switch (key) {
            case "wbs": order = compareWbs(left.wbs, right.wbs, collator); break;
            case "name": order = collator.compare(left.name, right.name); break;
            case "days": order = (left.deviationDays ?? 0) - (right.deviationDays ?? 0); break;
            default: order = dayNumber(left.currentDate) - dayNumber(right.currentDate);
        }
        if (sort.dir === "desc") order = -order;
    }
    return order || collator.compare(left.name, right.name);
}

function makeCollator(locale: string): Intl.Collator {
    try {
        return new Intl.Collator(locale, { sensitivity: "base" });
    } catch {
        return new Intl.Collator(undefined, { sensitivity: "base" });
    }
}

function truncate(value: string, maxChars: number): string {
    return value.length <= maxChars ? value : `${value.slice(0, Math.max(1, maxChars - 1))}…`;
}

/** At most two lines, breaking at a space when there is one; the second line is cut with an ellipsis. */
function wrapLines(value: string, maxChars: number): string[] {
    if (value.length <= maxChars) return [value];
    const cut = value.lastIndexOf(" ", maxChars);
    const end = cut > 0 ? cut : maxChars;
    return [value.slice(0, end).trimEnd(), truncate(value.slice(end).trimStart(), maxChars)];
}

interface Tick {
    day: number;
    label: string;
}

/** Month (or quarter, when the range is long) ticks, thinned out until labels are at least MIN_TICK_PX apart. */
function buildTicks(minDay: number, maxDay: number, pxPerDay: number, locale: string): Tick[] {
    let step = maxDay - minDay > QUARTERLY_OVER_DAYS ? 3 : 1;
    while (step * 30.4 * pxPerDay < MIN_TICK_PX && step < 120) step *= 2;
    let format: Intl.DateTimeFormat | null = null;
    try {
        format = new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit" });
    } catch {
        format = null;
    }
    const first = new Date(minDay * DAY_MS);
    let monthIndex = first.getUTCFullYear() * 12 + first.getUTCMonth();
    monthIndex += (step - (monthIndex % step)) % step;
    const ticks: Tick[] = [];
    for (let guard = 0; guard < 400; guard++, monthIndex += step) {
        const year = Math.floor(monthIndex / 12);
        const month = monthIndex % 12;
        const day = Math.round(Date.UTC(year, month, 1) / DAY_MS);
        if (day > maxDay) break;
        if (day < minDay) continue;
        const label = format ? format.format(new Date(year, month, 1)) : `${year}-${String(month + 1).padStart(2, "0")}`;
        ticks.push({ day, label });
    }
    return ticks;
}

export const MilestoneTimeline: React.FC<MilestoneTimelineProps> = ({ rows, today, todayLabel, printing, locale, getString, projectName, onOpen }) => {
    const styles = useStyles();
    const [filter, setFilter] = React.useState<Filter>("pending");
    const [hover, setHover] = React.useState<HoverState | null>(null);
    const [width, setWidth] = React.useState(DEFAULT_WIDTH);
    const rootRef = React.useRef<HTMLDivElement>(null);
    const scrollRef = React.useRef<HTMLDivElement>(null);
    const dash = getString("Dash");
    const hasRows = rows.length > 0;

    const [sort, setSort] = React.useState<SortState>(NO_SORT);

    // A different project starts again from the default order.
    React.useEffect(() => setSort(NO_SORT), [projectName]);

    const ordered = React.useMemo(() => {
        if (sort.key === null) return rows;
        const collator = makeCollator(locale);
        return [...rows].sort((a, b) => compareMilestones(a, b, sort, collator));
    }, [rows, sort, locale]);
    const pending = React.useMemo(() => ordered.filter((row) => row.status !== "completed"), [ordered]);
    const filtered = filter === "pending" ? pending : ordered;
    const visible = printing ? filtered.slice(0, MAX_VISIBLE_ROWS) : filtered;
    const hiddenRows = filtered.length - visible.length;

    React.useEffect(() => {
        const element = scrollRef.current;
        if (!element) return;
        const update = (): void => {
            if (element.clientWidth > 0) setWidth(element.clientWidth);
        };
        update();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [hasRows, visible.length]);

    if (!hasRows) return <p className={styles.empty}>{getString("NoMilestones")}</p>;

    const day = (value: string | null): string => formatDay(locale, value, dash);

    // Time scale over every visible date plus today, with a 3 % margin on both sides.
    const todayDay = dayNumber(today);
    const days: number[] = [todayDay];
    for (const row of visible) {
        days.push(dayNumber(row.currentDate));
        if (row.baselineDate !== null) days.push(dayNumber(row.baselineDate));
        if (row.contractualDate !== null) days.push(dayNumber(row.contractualDate));
    }
    let low = Math.min(...days);
    let high = Math.max(...days);
    if (high - low < 1) {
        low -= 15;
        high += 15;
    }
    const margin = (high - low) * MARGIN;
    const minDay = low - margin;
    const maxDay = high + margin;
    // Report: fixed layout width, EDT column sized to its text, wide name column, no Days column when every value is empty.
    const layoutWidth = printing ? PRINT_SVG_WIDTH_PX : width;
    const showDays = !printing || visible.some((row) => row.deviationDays !== null);
    const wbsChars = Math.max(getString("ColWbs").length, ...visible.map((row) => (hasWbs(row) ? row.wbs.length : 0)));
    const wbsW = printing ? Math.max(WBS_W, Math.ceil(wbsChars * PRINT_WBS_CHAR_PX) + 12) : WBS_W;
    const nameX = 4 + wbsW;
    const nameW = printing ? Math.round(layoutWidth * PRINT_NAME_SHARE) : NAME_W - DEV_W - WBS_W - 12;
    const daysEndX = printing ? nameX + nameW + (showDays ? DEV_W : 0) : NAME_W - 8;
    // The header cells use these same x positions as the SVG text (wbsW + 4 = nameX, daysEndX, left), so both stay aligned.
    const size = (px: number): string => `${px}px`;
    const empty = visible.length === 0;
    const completedCount = rows.filter((row) => row.status === "completed").length;
    const emptyText = fill(getString("NoPendingMilestones"), String(rows.length), String(completedCount));
    const left = daysEndX + 16;
    const right = Math.max(left + 50, layoutWidth - PAD_R);
    const pxPerDay = (right - left) / (maxDay - minDay);
    const xOf = (key: string | number): number => left + ((typeof key === "number" ? key : dayNumber(key)) - minDay) * pxPerDay;
    const ticks = buildTicks(minDay, maxDay, pxPerDay, locale);
    const todayX = xOf(todayDay);
    const nameChars = Math.floor((printing ? nameW - 8 : nameW) / CHAR_PX);
    // Report: compact rows (taller only when a name needs two lines) and the same 12 px text as the tables.
    const wraps = printing && visible.some((row) => (row.name || dash).length > nameChars);
    const rowH = printing ? (wraps ? PRINT_ROW_H_WRAPPED : PRINT_ROW_H) : ROW_H;
    const textSize = printing ? PRINT_FONT : 11;
    const bodyHeight = visible.length * rowH;
    const maxHeight = MAX_VISIBLE_ROWS * ROW_H;

    const hovered = hover ? visible.find((row) => row.id === hover.id) ?? null : null;
    const follow = (event: React.MouseEvent, id: string): void => {
        const box = rootRef.current?.getBoundingClientRect();
        if (!box) return;
        setHover({ id, x: event.clientX - box.left, y: event.clientY - box.top });
    };

    const statusName = (row: MilestoneRow): string => getString(row.completedLate ? "StatusCompletedLate" : STATUS_KEY[row.status]);
    const colorOf = (row: MilestoneRow): string => (row.completedLate ? palette.warning : STATUS_COLOR[row.status]);
    const sortBy = (key: SortKey): void => {
        setSort((current) => {
            if (current.key !== key) return { key, dir: "asc" };
            return current.dir === "asc" ? { key, dir: "desc" } : NO_SORT;
        });
    };
    const ariaSort = (key: SortKey): "ascending" | "descending" | "none" => {
        if (sort.key !== key) return "none";
        return sort.dir === "asc" ? "ascending" : "descending";
    };
    const sortLabel = (key: SortKey, label: string): string => `${label}${sort.key === key ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}`;
    const deviationText = (row: MilestoneRow): string => (
        row.deviationDays === null ? dash : fill(getString("DaysShort"), formatSigned(locale, row.deviationDays, 0, dash))
    );

    const exportMilestones = (): void => {
        const header = [
            getString("ColWbs"), getString("ColMilestone"), getString("LegendBaseline"), getString("ColActual"),
            getString("ColContractual"), getString("ColDeviation"), getString("ColStatus"), getString("ColPercent"),
        ];
        const lines = visible.map((row) => [
            row.wbs, row.name, dayDate(row.baselineDate), dayDate(row.currentDate), dayDate(row.contractualDate),
            roundedNumber(row.deviationDays), statusName(row), roundedNumber(row.percent),
        ]);
        const kind = getString("MilestonesTitle");
        downloadXlsx(exportFileName(projectName, kind), kind, header, lines);
    };

    const renderRow = (row: MilestoneRow, index: number): JSX.Element => {
        const top = index * rowH;
        const cy = top + rowH / 2;
        const color = colorOf(row);
        const strong = row.status === "overdue" || row.status === "atRisk";
        const currentX = xOf(row.currentDate);
        const baselineX = row.baselineDate === null ? null : xOf(row.baselineDate);
        const contractualX = row.contractualDate === null ? null : xOf(row.contractualDate);
        const arrowDx = baselineX === null ? 0 : currentX - baselineX;
        const showArrow = baselineX !== null && Math.abs(arrowDx) > ARROW_MIN_PX;
        const sign = arrowDx >= 0 ? 1 : -1;
        const tip = currentX - sign * HALF;
        const nameText = row.name || dash;
        const nameLines = printing ? wrapLines(nameText, nameChars) : [truncate(nameText, nameChars)];
        const nameY = cy + 4 - ((nameLines.length - 1) * PRINT_LINE_DY) / 2;
        return (
            <g
                key={row.id}
                className={styles.rowLink}
                role="link"
                tabIndex={0}
                aria-label={row.name || dash}
                onClick={() => onOpen(row.id)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        onOpen(row.id);
                    }
                }}
                onMouseMove={(event) => follow(event, row.id)}
                onMouseLeave={() => setHover(null)}
            >
                <rect
                    data-noprint="true"
                    x={0}
                    y={top}
                    width={layoutWidth}
                    height={rowH}
                    fill={hover?.id === row.id ? palette.soft : "transparent"}
                />
                <line x1={0} x2={layoutWidth} y1={top + rowH - 0.5} y2={top + rowH - 0.5} stroke={palette.border} strokeWidth={1} />
                {hasWbs(row) ? (
                    <text x={4} y={cy + 4} fontSize={textSize} fill={palette.textMuted}>{printing ? row.wbs : truncate(row.wbs, 7)}</text>
                ) : null}
                <text x={nameX} y={nameY} fontSize={12} fontWeight={strong ? 700 : 400} fill={palette.text}>
                    {nameLines.map((line, lineIndex) => (
                        <tspan
                            key={lineIndex}
                            x={nameX}
                            dy={lineIndex === 0 ? 0 : PRINT_LINE_DY}
                            textDecoration={hover?.id === row.id ? "underline" : undefined}
                        >
                            {line}
                        </tspan>
                    ))}
                </text>
                {showDays ? (
                    <text x={daysEndX} y={cy + 4} fontSize={12} fontWeight={600} textAnchor="end" fill={color}>{deviationText(row)}</text>
                ) : null}
                {contractualX !== null ? (
                    <g>
                        <line x1={contractualX} x2={contractualX} y1={top + 4} y2={top + rowH - 4} stroke={palette.bad} strokeWidth={1.5} />
                        <polygon
                            points={`${contractualX},${top + 4} ${contractualX + 8},${top + 7.5} ${contractualX},${top + 11}`}
                            fill={palette.bad}
                        />
                    </g>
                ) : null}
                {showArrow && baselineX !== null ? (
                    <g>
                        <line x1={baselineX} x2={tip} y1={cy} y2={cy} stroke={color} strokeWidth={1.5} />
                        <polygon points={`${tip},${cy} ${tip - sign * 6},${cy - 3.5} ${tip - sign * 6},${cy + 3.5}`} fill={color} />
                    </g>
                ) : null}
                {baselineX !== null ? (
                    <polygon points={diamond(baselineX, cy)} fill={palette.card} stroke={palette.neutral} strokeWidth={1.5} />
                ) : null}
                <polygon points={diamond(currentX, cy)} fill={color} stroke={color} strokeWidth={1} />
            </g>
        );
    };

    const legendIcon = (content: JSX.Element): JSX.Element => <svg width={14} height={14} aria-hidden="true">{content}</svg>;

    return (
        <div className={styles.root} ref={rootRef}>
            {empty ? null : (
                <p className={styles.printOnly} data-print-only="true">
                    {fill(getString(filter === "pending" ? "MsPending" : "MsAll"), String(filter === "pending" ? pending.length : rows.length))}
                </p>
            )}
            <div className={styles.head}>
                <div className={styles.switch} data-noprint="true">
                    <Button
                        size="small"
                        appearance={filter === "pending" ? "primary" : "secondary"}
                        aria-pressed={filter === "pending"}
                        onClick={() => setFilter("pending")}
                    >
                        {fill(getString("MsPending"), String(pending.length))}
                    </Button>
                    <Button
                        size="small"
                        appearance={filter === "all" ? "primary" : "secondary"}
                        aria-pressed={filter === "all"}
                        onClick={() => setFilter("all")}
                    >
                        {fill(getString("MsAll"), String(rows.length))}
                    </Button>
                    <Button
                        className={styles.exportButton}
                        size="small"
                        icon={<DownloadIcon />}
                        title={getString("ExportHint")}
                        disabled={visible.length === 0}
                        onClick={exportMilestones}
                    >
                        {getString("Export")}
                    </Button>
                </div>
                <div className={styles.legend} style={empty ? { display: "none" } : undefined}>
                    <span className={styles.legendItem}>
                        {legendIcon(<polygon points={diamond(7, 7)} fill={palette.card} stroke={palette.neutral} strokeWidth={1.5} />)}
                        {getString("LegendBaseline")}
                    </span>
                    <span className={styles.legendItem}>
                        {legendIcon(<polygon points={diamond(7, 7)} fill={palette.navy} stroke={palette.navy} strokeWidth={1} />)}
                        {getString("LegendCurrent")}
                    </span>
                    <span className={styles.legendItem}>
                        {legendIcon(
                            <g>
                                <line x1={3} x2={3} y1={1} y2={13} stroke={palette.bad} strokeWidth={1.5} />
                                <polygon points="3,1 11,4.5 3,8" fill={palette.bad} />
                            </g>,
                        )}
                        {getString("LegendContractual")}
                    </span>
                </div>
            </div>
            {empty ? <p className={styles.empty}>{emptyText}</p> : (
            <>
            <div className={styles.headRow} role="row">
                <div className={styles.headLeft} style={{ width: size(daysEndX) }}>
                    <div className={styles.headCell} style={{ width: size(wbsW + 4), paddingLeft: "4px", boxSizing: "border-box" }} role="columnheader" aria-sort={ariaSort("wbs")}>
                        <button type="button" className={styles.sortButton} onClick={() => sortBy("wbs")}>{sortLabel("wbs", getString("ColWbs"))}</button>
                    </div>
                    <div className={styles.headCell} style={{ flex: "1 1 auto", textAlign: "left" }} role="columnheader" aria-sort={ariaSort("name")}>
                        <button type="button" className={styles.sortButton} onClick={() => sortBy("name")}>{sortLabel("name", getString("ColMilestone"))}</button>
                    </div>
                    {showDays ? (
                        <div className={styles.headCell} style={{ width: size(DEV_W + 24), textAlign: "right" }} role="columnheader" aria-sort={ariaSort("days")}>
                            <button type="button" className={styles.sortButton} onClick={() => sortBy("days")}>{sortLabel("days", getString("ColDays"))}</button>
                        </div>
                    ) : null}
                </div>
                <div className={styles.headCell} style={{ marginLeft: size(16), textAlign: "left" }} role="columnheader" aria-sort={ariaSort("date")}>
                    <button type="button" className={styles.sortButton} onClick={() => sortBy("date")}>{sortLabel("date", getString("ColActual"))}</button>
                </div>
            </div>
            <svg
                width={layoutWidth}
                height={AXIS_H}
                viewBox={`0 0 ${layoutWidth} ${AXIS_H}`}
                style={{ maxWidth: "100%", height: "auto" }}
                data-print-fit="true"
                role="img"
                aria-label={getString("MilestonesTitle")}
            >
                <text x={todayX} y={11} fontSize={textSize} fontWeight={700} textAnchor="middle" fill={palette.today}>{todayLabel}</text>
                {ticks.map((tick) => (
                    <text key={tick.day} x={xOf(tick.day)} y={AXIS_H - 6} fontSize={textSize} textAnchor="middle" fill={palette.textMuted}>
                        {tick.label}
                    </text>
                ))}
                <line x1={0} x2={layoutWidth} y1={AXIS_H - 0.5} y2={AXIS_H - 0.5} stroke={palette.border} strokeWidth={1} />
            </svg>
            <div ref={scrollRef} className={styles.scroll} style={printing ? undefined : { maxHeight: `${maxHeight}px` }}>
                <svg
                    width={layoutWidth}
                    height={Math.max(bodyHeight, 1)}
                    viewBox={`0 0 ${layoutWidth} ${Math.max(bodyHeight, 1)}`}
                    style={{ maxWidth: "100%", height: "auto" }}
                    data-print-fit="true"
                    data-print-rows={filtered.length}
                    data-print-row-h={rowH}
                    role="presentation"
                >
                    {ticks.map((tick) => (
                        <line key={tick.day} x1={xOf(tick.day)} x2={xOf(tick.day)} y1={0} y2={bodyHeight} stroke={palette.border} strokeWidth={1} />
                    ))}
                    <line
                        x1={todayX}
                        x2={todayX}
                        y1={0}
                        y2={bodyHeight}
                        stroke={palette.today}
                        strokeWidth={1.5}
                        strokeDasharray="5 4"
                    />
                    {visible.map(renderRow)}
                </svg>
            </div>
            </>
            )}
            {hiddenRows > 0 ? <p className={styles.empty}>{fill(getString("MoreRows"), String(hiddenRows))}</p> : null}
            {hover && hovered ? (
                <div
                    className={styles.tooltip}
                    data-noprint="true"
                    style={{ left: Math.max(0, Math.min(hover.x + 12, width - TOOLTIP_W)), top: hover.y + 14 }}
                >
                    <p className={styles.tooltipName}>{hovered.name || dash}</p>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("ColWbs")}</span><span>{hasWbs(hovered) ? hovered.wbs : dash}</span>
                    </div>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("LegendBaseline")}</span><span>{day(hovered.baselineDate)}</span>
                    </div>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("LegendCurrent")}</span><span>{day(hovered.currentDate)}</span>
                    </div>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("LegendContractual")}</span><span>{day(hovered.contractualDate)}</span>
                    </div>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("ColDays")}</span>
                        <span style={{ color: colorOf(hovered), fontWeight: 600 }}>
                            {deviationText(hovered)} · {statusName(hovered)}
                        </span>
                    </div>
                    <div className={styles.tooltipLine}>
                        <span className={styles.tooltipLabel}>{getString("ColPercent")}</span>
                        <span>{formatPercent(locale, hovered.percent, dash)}</span>
                    </div>
                </div>
            ) : null}
        </div>
    );
};
