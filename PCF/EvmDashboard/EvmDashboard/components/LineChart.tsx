import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { palette } from "./palette";

export interface ChartSeries {
    label: string;
    color: string;
    dashed?: boolean;
    /** Draws the point circles (default true). When false only the line is drawn. */
    showDots?: boolean;
    /** Point shape; when set the point is 50% larger than the default. */
    marker?: "circle" | "diamond";
    /** With a marker, draws it only on the last point of the series (the line is drawn as usual). */
    markerLastOnly?: boolean;
    /** Marker radius (half the diagonal for the diamond). Default 5.25 with a marker, 3.5 without. */
    markerSize?: number;
    /** Draws a 1.5 px border in the card colour around the marker. */
    markerOutline?: boolean;
    /** Horizontal shift of the marker when another series with a marker has a value in the same category. */
    markerNudge?: number;
    /** When set, the legend shows "<label> <legendValue>" with the value in bold. */
    legendValue?: string;
    /** When this series' single-point label would overlap another series' label, it is drawn below the point. */
    labelBelowOnOverlap?: boolean;
    values: (number | null)[];
}

interface LineChartProps {
    categories: string[];
    series: ChartSeries[];
    formatY: (value: number) => string;
    /** Forces the lower end of the vertical axis to 0. */
    minZero?: boolean;
    empty: string;
    label: string;
    /** Hides the value labels drawn over single points. */
    hidePointLabels?: boolean;
    /** Vertical dashed line at the given category index, with a text at its top right. */
    cutoff?: { index: number; label: string };
    /** The vertical axis always includes this lower value (widened if the data go beyond it; data are never clipped). */
    yMin?: number;
    /** The vertical axis always includes this upper value (widened if the data go beyond it; data are never clipped). */
    yMax?: number;
    /** Thin dashed horizontal line at the given value, with an optional small label at its right end. */
    refLine?: { value: number; label?: string };
    /** On mouse over, draws a vertical guide at the nearest X point and a box with the value of every series at it (excluded from the PDF). */
    hoverTooltip?: boolean;
}

const useStyles = makeStyles({
    empty: { color: palette.muted, fontSize: "13px", padding: "24px 0" },
    svg: { width: "100%", height: "auto", display: "block" },
    legend: { display: "flex", flexWrap: "wrap", gap: "12px", marginTop: "6px" },
    item: { display: "flex", alignItems: "center", gap: "6px", color: palette.muted, fontSize: "12px" },
    swatch: { width: "16px", height: "3px", borderRadius: "2px" },
    symbol: { display: "block", flexShrink: 0 },
});

const MARKER_OUTLINE_WIDTH = 1.5;

function markerRadius(item: ChartSeries): number {
    return item.markerSize ?? (item.marker ? 5.25 : 3.5);
}

function renderMarker(item: ChartSeries, x: number, y: number, key: string): React.ReactElement {
    const radius = markerRadius(item);
    const outline = item.markerOutline ? { stroke: palette.card, strokeWidth: MARKER_OUTLINE_WIDTH } : {};
    if (item.marker === "diamond") {
        const points = `${x},${y - radius} ${x + radius},${y} ${x},${y + radius} ${x - radius},${y}`;
        return <polygon key={key} points={points} fill={item.color} {...outline} />;
    }
    return <circle key={key} cx={x} cy={y} r={radius} fill={item.color} {...outline} />;
}

const hasNumber = (value: number | null | undefined): boolean => value !== null && value !== undefined && Number.isFinite(value);

export const LineChart: React.FC<LineChartProps> = ({ categories, series, formatY, minZero, empty, label, hidePointLabels, cutoff, yMin, yMax, refLine, hoverTooltip }) => {
    const styles = useStyles();
    const svgRef = React.useRef<SVGSVGElement>(null);
    const [hoverIndex, setHoverIndex] = React.useState<number | null>(null);
    const values = series.flatMap((item) => item.values.filter((value): value is number => value !== null && Number.isFinite(value)));
    if (categories.length === 0 || values.length === 0) return <p className={styles.empty}>{empty}</p>;

    const width = 640;
    const height = 220;
    const pad = { left: 76, right: 16, top: 22, bottom: 32 };
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padValue = low === high ? (Math.abs(low) * 0.1 || 1) : 0;
    const baseMin = minZero ? Math.min(0, low - padValue) : low - padValue;
    const min = yMin !== undefined && Number.isFinite(yMin) ? Math.min(baseMin, yMin) : baseMin;
    const baseMax = high + padValue;
    const max = yMax !== undefined && Number.isFinite(yMax) ? Math.max(baseMax, yMax) : baseMax;
    const span = max - min || 1;
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const xAt = (index: number) => pad.left + (categories.length === 1 ? innerW / 2 : (innerW * index) / (categories.length - 1));
    const yAt = (value: number) => pad.top + innerH * (1 - (value - min) / span);
    const step = Math.ceil(categories.length / 6);
    const labelHeight = 12;
    const singles = series.map((item) => {
        const found = item.values.flatMap((value, index) => (value !== null && Number.isFinite(value) ? [{ x: xAt(index), y: yAt(value) }] : []));
        return found.length === 1 ? found[0] : null;
    });

    const tickSets = [[min, min + span / 2, max], [min, max]];
    const ticks = tickSets.find((set) => new Set(set.map((tick) => formatY(tick))).size === set.length) ?? [max];
    const refY = refLine && Number.isFinite(refLine.value) && refLine.value >= min && refLine.value <= max ? yAt(refLine.value) : null;

    const cutoffX = cutoff && Number.isInteger(cutoff.index) && cutoff.index >= 0 && cutoff.index < categories.length ? xAt(cutoff.index) : null;

    const prepared = series.map((item, seriesIndex) => {
        const dots: { x: number; y: number; value: number; index: number }[] = [];
        let open = false;
        const commands: string[] = [];
        item.values.forEach((value, index) => {
            if (value === null || !Number.isFinite(value)) { open = false; return; }
            const x = xAt(index);
            const y = yAt(value);
            commands.push(`${open ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
            open = true;
            dots.push({ x, y, value, index });
        });
        const single = dots.length === 1 ? dots[0] : null;
        const below = !!single && !!item.labelBelowOnOverlap
            && singles.some((other, otherIndex) => otherIndex !== seriesIndex && !!other
                && Math.abs(other.x - single.x) < 1 && Math.abs(other.y - single.y) < labelHeight);
        return { item, dots, commands, single, below };
    });

    const sharesCategory = (seriesIndex: number, index: number): boolean => series.some((other, otherIndex) => (
        otherIndex !== seriesIndex && !!other.marker && other.showDots !== false && hasNumber(other.values[index])
    ));

    const hasValue = (index: number): boolean => series.some((item) => {
        const value = item.values[index];
        return value !== null && value !== undefined && Number.isFinite(value);
    });
    const handleMove = (event: React.MouseEvent<SVGSVGElement>): void => {
        const box = svgRef.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        const cursorX = ((event.clientX - box.left) / box.width) * width;
        const cursorY = ((event.clientY - box.top) / box.height) * height;
        if (cursorX < pad.left - 8 || cursorX > width - pad.right + 8 || cursorY < pad.top - 8 || cursorY > pad.top + innerH + 8) {
            setHoverIndex(null);
            return;
        }
        let nearest: number | null = null;
        categories.forEach((_, index) => {
            if (hasValue(index) && (nearest === null || Math.abs(xAt(index) - cursorX) < Math.abs(xAt(nearest) - cursorX))) nearest = index;
        });
        setHoverIndex((current) => (current === nearest ? current : nearest));
    };
    const tipRows = hoverTooltip && hoverIndex !== null
        ? series.flatMap((item) => {
            const value = item.values[hoverIndex];
            return value !== null && value !== undefined && Number.isFinite(value) ? [{ item, text: formatY(value) }] : [];
        })
        : [];
    const tipTitle = hoverIndex !== null ? categories[hoverIndex] ?? "" : "";
    const tipLine = 15;
    const tipChar = 6.4;
    const tipWidth = hoverIndex === null ? 0 : Math.ceil(Math.max(
        tipTitle.length * tipChar,
        ...tipRows.map((row) => 18 + (row.item.label.length + row.text.length) * tipChar + 10),
    )) + 16;
    const tipHeight = 12 + tipLine * (tipRows.length + 1);
    const tipCursorX = hoverIndex === null ? 0 : xAt(hoverIndex);
    const tipX = tipCursorX + 10 + tipWidth <= width - pad.right ? tipCursorX + 10 : Math.max(pad.left, tipCursorX - 10 - tipWidth);
    const tipY = pad.top + 4;

    return (
        <div>
            <svg
                ref={svgRef}
                className={styles.svg}
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label={label}
                onMouseMove={hoverTooltip ? handleMove : undefined}
                onMouseLeave={hoverTooltip ? () => setHoverIndex(null) : undefined}
            >
                {ticks.map((tick) => (
                    <g key={tick}>
                        <line x1={pad.left} x2={width - pad.right} y1={yAt(tick)} y2={yAt(tick)} stroke={palette.line} />
                        <text x={pad.left - 6} y={yAt(tick) + 4} textAnchor="end" fontSize="10" fill={palette.muted}>{formatY(tick)}</text>
                    </g>
                ))}
                {refY === null || !refLine ? null : (
                    <g>
                        <line x1={pad.left} x2={width - pad.right} y1={refY} y2={refY} stroke={palette.neutral} strokeWidth="1" strokeDasharray="4 3" />
                        {refLine.label ? (
                            <text x={width - pad.right - 2} y={refY - 3} textAnchor="end" fontSize="9" fill={palette.neutral}>{refLine.label}</text>
                        ) : null}
                    </g>
                )}
                {prepared.map(({ item, dots, commands }, seriesIndex) => (
                    <g key={item.label}>
                        {commands.length > 0 ? (
                            <path d={commands.join(" ")} fill="none" stroke={item.color} strokeWidth={item.dashed ? 1.5 : 2} strokeDasharray={item.dashed ? "6 4" : undefined} />
                        ) : null}
                        {item.showDots === false ? null : (item.marker && item.markerLastOnly ? dots.slice(-1) : dots).map((dot) => {
                            const nudge = item.markerNudge && sharesCategory(seriesIndex, dot.index) ? item.markerNudge : 0;
                            return renderMarker(item, dot.x + nudge, dot.y, `${item.label}-${dot.x}`);
                        })}
                    </g>
                ))}
                {cutoffX === null || !cutoff ? null : (
                    <g>
                        <line x1={cutoffX} x2={cutoffX} y1={pad.top} y2={pad.top + innerH} stroke={palette.textMuted} strokeWidth="1" strokeDasharray="4 3" />
                        <text
                            x={cutoffX > width - pad.right - 90 ? cutoffX - 4 : cutoffX + 4}
                            y={pad.top - 8}
                            textAnchor={cutoffX > width - pad.right - 90 ? "end" : "start"}
                            fontSize="9"
                            fill={palette.textMuted}
                            paintOrder="stroke"
                            stroke={palette.card}
                            strokeWidth={3}
                            strokeLinejoin="round"
                        >
                            {cutoff.label}
                        </text>
                    </g>
                )}
                {prepared.map(({ item, single, below }) => (single && !hidePointLabels ? (
                    <text
                        key={`${item.label}-value`}
                        x={single.x}
                        y={Math.min(Math.max(below ? single.y + 16 : single.y - 8, pad.top + 10), pad.top + innerH - 4)}
                        textAnchor={single.x > width - pad.right - 40 ? "end" : "middle"}
                        fontSize="10"
                        fill={item.color}
                        paintOrder="stroke"
                        stroke={palette.card}
                        strokeWidth={3}
                        strokeLinejoin="round"
                    >
                        {formatY(single.value)}
                    </text>
                ) : null))}
                {categories.map((category, index) => {
                    const last = categories.length - 1;
                    const visible = index === last || (index % step === 0 && last - index >= step);
                    if (!visible) return null;
                    return (
                        <text key={`${category}-${index}`} x={xAt(index)} y={height - 8} textAnchor={index === last && last > 0 ? "end" : "middle"} fontSize="10" fill={palette.muted}>{category}</text>
                    );
                })}
                {hoverTooltip && hoverIndex !== null && tipRows.length > 0 ? (
                    <g data-noprint="true" pointerEvents="none">
                        <line x1={tipCursorX} x2={tipCursorX} y1={pad.top} y2={pad.top + innerH} stroke={palette.neutral} strokeWidth="1" strokeDasharray="3 3" />
                        <g transform={`translate(${tipX},${tipY})`}>
                            <rect width={tipWidth} height={tipHeight} rx="4" fill={palette.card} stroke={palette.neutral} strokeWidth="1" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.25))" }} />
                            <text x="8" y="16" fontSize="11" fontWeight="700" fill={palette.text}>{tipTitle}</text>
                            {tipRows.map((row, rowIndex) => (
                                <g key={row.item.label} transform={`translate(8,${16 + tipLine * (rowIndex + 1) - 4})`}>
                                    <rect y="-7" width="10" height="3" rx="1.5" fill={row.item.color} />
                                    <text x="16" fontSize="11" fill={palette.muted}>{row.item.label}</text>
                                    <text x={tipWidth - 16} fontSize="11" fontWeight="700" textAnchor="end" fill={palette.text}>{row.text}</text>
                                </g>
                            ))}
                        </g>
                    </g>
                ) : null}
            </svg>
            <div className={styles.legend}>
                {series.map((item) => (
                    <span key={item.label} className={styles.item}>
                        {item.marker && item.showDots !== false ? (
                            <svg className={styles.symbol} width="20" height="16" viewBox="-10 -8 20 16" aria-hidden="true">
                                <line x1={-10} x2={10} y1={0} y2={0} stroke={item.color} strokeWidth={2} />
                                {renderMarker(item, 0, 0, `${item.label}-legend`)}
                            </svg>
                        ) : (
                            <span className={styles.swatch} style={{ backgroundColor: item.color }} />
                        )}
                        {item.label}
                        {item.legendValue ? <strong>{item.legendValue}</strong> : null}
                    </span>
                ))}
            </div>
        </div>
    );
};
