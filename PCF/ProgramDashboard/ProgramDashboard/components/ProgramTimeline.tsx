import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { fill } from "../metrics";
import { ProgramProject } from "../models";
import { AxisTick, MilestoneRow, TimelineRange, axisTicks, dayNumber, statusTone, timelineRange } from "../programSchedule";
import { formatDay, formatMonth } from "./format";
import { deviationText } from "./MilestonesTable";
import { palette, toneColor } from "./palette";

export interface ProgramTimelineProps {
    projects: ProgramProject[];
    milestones: MilestoneRow[];
    today: string;
    locale: string;
    getString: (key: string) => string;
    /** Print mode: fixed SVG width in px instead of the measured container width. */
    fixedWidth?: number;
}

const LABEL_WIDTH = 190;
const RIGHT_PAD = 24;
const AXIS_HEIGHT = 30;
const ROW_HEIGHT = 38;
const BAR_HEIGHT = 10;
/** Narrower project bars (e.g. start = finish) are drawn this wide, centred on their dates, so they stay visible. */
const MIN_BAR_WIDTH = 4;
const DIAMOND = 7;
const MIN_WIDTH = 480;
const DEFAULT_WIDTH = 900;
const CHAR_WIDTH = 6.5;
const TODAY_AREA = 22;

const useStyles = makeStyles({
    container: { width: "100%", minWidth: 0, boxSizing: "border-box", overflowX: "hidden" },
    svg: { display: "block", fontSize: "12px" },
    legend: { display: "flex", flexWrap: "wrap", gap: "6px 18px", marginTop: "8px", fontSize: "12px", color: palette.textMuted },
    legendItem: { display: "inline-flex", alignItems: "center", gap: "6px" },
    swatch: { display: "inline-block", width: "14px", height: "8px", borderRadius: "2px" },
    diamond: { display: "inline-block", width: "9px", height: "9px", transform: "rotate(45deg)" },
    todaySwatch: { display: "inline-block", width: "0", height: "12px", borderLeft: `2px dashed ${palette.bad}` },
});

function truncate(value: string, maxChars: number): string {
    return value.length > maxChars ? `${value.slice(0, Math.max(1, maxChars - 1))}…` : value;
}

function tickLabel(tick: AxisTick, locale: string, getString: (key: string) => string): string {
    if (tick.kind === "year") return String(tick.year);
    if (tick.kind === "quarter") return fill(getString("TimelineQuarter"), String(tick.quarter), String(tick.year));
    return formatMonth(`${tick.year}-${tick.month < 10 ? "0" : ""}${tick.month}`, locale);
}

function useWidth(fixedWidth: number | undefined): [React.RefObject<HTMLDivElement>, number] {
    const ref = React.useRef<HTMLDivElement>(null);
    const [width, setWidth] = React.useState(DEFAULT_WIDTH);
    React.useEffect(() => {
        const element = ref.current;
        if (!element || fixedWidth !== undefined) return undefined;
        const update = (): void => {
            const measured = element.clientWidth;
            if (measured > 0) setWidth(Math.max(MIN_WIDTH, measured));
        };
        update();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [fixedWidth]);
    return [ref, fixedWidth ?? width];
}

function tooltip(row: MilestoneRow, locale: string, getString: (key: string) => string): string {
    const dash = getString("Dash");
    return [
        fill(getString("TipProject"), row.projectName || getString("Unnamed")),
        fill(getString("TipMilestone"), row.name || getString("Unnamed")),
        fill(getString("TipBaseline"), formatDay(locale, row.baselineDate, dash)),
        fill(getString("TipForecast"), formatDay(locale, row.forecastDate, dash)),
        fill(getString("TipDeviation"), deviationText(row, getString)),
    ].join("\n");
}

export const ProgramTimeline: React.FC<ProgramTimelineProps> = ({ projects, milestones, today, locale, getString, fixedWidth }) => {
    const styles = useStyles();
    const [ref, width] = useWidth(fixedWidth);
    const range: TimelineRange | null = React.useMemo(() => timelineRange(projects, milestones), [projects, milestones]);
    const ticks = React.useMemo(() => (range ? axisTicks(range) : []), [range]);
    const byProject = React.useMemo(() => {
        const map = new Map<string, MilestoneRow[]>();
        for (const row of milestones) {
            const list = map.get(row.projectId);
            if (list) list.push(row);
            else map.set(row.projectId, [row]);
        }
        return map;
    }, [milestones]);

    if (!range) return <p>{getString("TimelineNoDates")}</p>;

    const plotWidth = Math.max(100, width - LABEL_WIDTH - RIGHT_PAD);
    const origin = dayNumber(range.min);
    const span = Math.max(1, dayNumber(range.max) - origin);
    const xOf = (day: string): number => LABEL_WIDTH + ((dayNumber(day) - origin) / span) * plotWidth;
    const rowsBottom = AXIS_HEIGHT + projects.length * ROW_HEIGHT;
    const height = rowsBottom + TODAY_AREA;
    const todayText = getString("TimelineToday");
    const todayHalf = (todayText.length * CHAR_WIDTH) / 2 + 2;
    const todayLabelX = Math.min(Math.max(xOf(today), todayHalf), width - todayHalf);
    const maxChars = Math.floor((LABEL_WIDTH - 12) / CHAR_WIDTH);
    const showToday = today >= range.min && today <= range.max;
    const dash = getString("Dash");

    return (
        <div ref={ref} className={styles.container}>
            <svg className={styles.svg} width={width} height={height} role="img" aria-label={getString("TimelineAria")}>
                {ticks.map((tick) => (
                    <g key={tick.day}>
                        <line x1={xOf(tick.day)} x2={xOf(tick.day)} y1={AXIS_HEIGHT - 6} y2={rowsBottom} stroke={palette.border} />
                        <text x={xOf(tick.day) + 4} y={AXIS_HEIGHT - 10} fill={palette.textMuted}>{tickLabel(tick, locale, getString)}</text>
                    </g>
                ))}
                <line x1={LABEL_WIDTH} x2={LABEL_WIDTH + plotWidth} y1={AXIS_HEIGHT} y2={AXIS_HEIGHT} stroke={palette.border} />
                {projects.map((project, index) => {
                    const top = AXIS_HEIGHT + index * ROW_HEIGHT;
                    const middle = top + ROW_HEIGHT / 2;
                    const [start, finish] = project.start !== null && project.finish !== null ? [project.start, project.finish].sort() : ["", ""];
                    const hasDates = start !== "";
                    const name = project.name || getString("Unnamed");
                    return (
                        <g key={project.id}>
                            <line x1={0} x2={LABEL_WIDTH + plotWidth} y1={top + ROW_HEIGHT} y2={top + ROW_HEIGHT} stroke={palette.border} strokeOpacity={0.5} />
                            <text x={4} y={middle + 4} fill={palette.text} fontWeight={600}>
                                <title>{name}</title>
                                {truncate(name, maxChars)}
                            </text>
                            {hasDates ? (
                                <rect
                                    x={Math.min(xOf(start), (xOf(start) + xOf(finish)) / 2 - MIN_BAR_WIDTH / 2)}
                                    y={middle - BAR_HEIGHT / 2}
                                    width={Math.max(MIN_BAR_WIDTH, xOf(finish) - xOf(start))}
                                    height={BAR_HEIGHT}
                                    rx={3} fill={palette.teal} fillOpacity={0.55}
                                >
                                    <title>{`${name}\n${formatDay(locale, start, dash)} – ${formatDay(locale, finish, dash)}`}</title>
                                </rect>
                            ) : (
                                <text x={LABEL_WIDTH + 4} y={middle + 4} fill={palette.textMuted}>{getString("TimelineNoDates")}</text>
                            )}
                            {(byProject.get(project.id) ?? []).map((row) => {
                                const cx = xOf(row.forecastDate);
                                const points = `${cx},${middle - DIAMOND} ${cx + DIAMOND},${middle} ${cx},${middle + DIAMOND} ${cx - DIAMOND},${middle}`;
                                return (
                                    <polygon key={row.id} points={points} fill={toneColor(statusTone(row.status, row.completedLate))} stroke={palette.card} strokeWidth={1}>
                                        <title>{tooltip(row, locale, getString)}</title>
                                    </polygon>
                                );
                            })}
                        </g>
                    );
                })}
                {showToday && (
                    <g>
                        <line x1={xOf(today)} x2={xOf(today)} y1={AXIS_HEIGHT - 6} y2={rowsBottom + 2} stroke={palette.bad} strokeWidth={1.5} strokeDasharray="4 3" />
                        <text x={todayLabelX} y={rowsBottom + 16} textAnchor="middle" fill={palette.bad} fontWeight={600}>{todayText}</text>
                    </g>
                )}
            </svg>
            <div className={styles.legend}>
                <span className={styles.legendItem}>
                    <span className={styles.swatch} style={{ backgroundColor: palette.teal, opacity: 0.55 }} />{getString("LegendDuration")}
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.diamond} style={{ backgroundColor: palette.green }} />{getString("LegendMsOnTime")}
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.diamond} style={{ backgroundColor: palette.amber }} />{getString("LegendMsDelayed")}
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.diamond} style={{ backgroundColor: palette.red }} />{getString("LegendMsOverdue")}
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.diamond} style={{ backgroundColor: palette.neutral }} />{getString("LegendMsNoBaseline")}
                </span>
                <span className={styles.legendItem}><span className={styles.todaySwatch} />{getString("LegendToday")}</span>
            </div>
        </div>
    );
};
