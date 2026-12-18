import * as React from "react";
import { Button, tokens } from "@fluentui/react-components";
import { ZoomOut16Regular } from "@fluentui/react-icons";
import { ChartMonth, Formatters, PivotData, Translate, buildChartMonths, groupColor, niceMax } from "../model";

interface ForecastChartProps {
    pivot: PivotData;
    width: number;
    fmt: Formatters;
    t: Translate;
    resetZoomLabel: string;
    zoomRangeLabel: string;
    zoomHintLabel: string;
}

/** Inclusive range of positions in the full month list. */
interface ZoomRange {
    from: number;
    to: number;
}

interface DragState {
    start: number;
    current: number;
}

const MARGIN = { left: 64, right: 46, top: 12, bottom: 42 };
const HEIGHT = 280;
const MIN_BAND = 14;
const TICKS = [0, 0.25, 0.5, 0.75, 1];
const SELECTION_FILL = "rgba(15,108,189,0.15)";
const CROSSHAIR: React.CSSProperties = { cursor: "crosshair" };

export const ForecastChart: React.FC<ForecastChartProps> = ({ pivot, width, fmt, t, resetZoomLabel, zoomRangeLabel, zoomHintLabel }) => {
    const months: ChartMonth[] = React.useMemo(() => buildChartMonths(pivot), [pivot]);
    const [zoom, setZoom] = React.useState<ZoomRange | null>(null);
    const [drag, setDrag] = React.useState<DragState | null>(null);
    const [hoverYear, setHoverYear] = React.useState<number | null>(null);

    // New data or series (project, refresh, measure, type, grouping): back to the full range.
    React.useEffect(() => {
        setZoom(null);
        setDrag(null);
    }, [pivot]);

    const monthNames = t("monthsShort").split(",");
    const total = months.length;
    if (total === 0) return null;

    const offset = zoom === null ? 0 : Math.min(zoom.from, total - 1);
    const visible = zoom === null ? months : months.slice(offset, Math.min(zoom.to, total - 1) + 1);
    const n = visible.length;
    const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
    const plotW = Math.max(width - MARGIN.left - MARGIN.right, n * MIN_BAND);
    const svgW = plotW + MARGIN.left + MARGIN.right;
    const band = plotW / n;
    const peak = Math.max(...visible.map((m) => m.total));
    const maxValue = peak > 0 ? niceMax(peak) : 1;
    const labelStep = Math.max(1, Math.ceil(26 / band));
    const showQuarters = n > 36;
    const baseY = MARGIN.top + plotH;
    const text = tokens.colorNeutralForeground2;
    const brand = tokens.colorBrandBackground;

    const linePoints = visible.map((m, i) => `${MARGIN.left + i * band + band / 2},${MARGIN.top + plotH * (1 - m.cumulativePct / 100)}`).join(" ");

    // The SVG rect already moves with the horizontal scroll of the wrapper, so clientX - rect.left is the x inside the SVG.
    const pointerToPlot = (e: React.PointerEvent<SVGSVGElement>): { index: number; inPlot: boolean } => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left - MARGIN.left;
        const y = e.clientY - rect.top;
        const index = Math.min(n - 1, Math.max(0, Math.floor(x / band)));
        return { index, inPlot: x >= 0 && x <= plotW && y >= MARGIN.top && y <= baseY };
    };

    const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>): void => {
        if (e.button !== 0) return;
        const { index, inPlot } = pointerToPlot(e);
        if (!inPlot) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ start: index, current: index });
    };

    const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>): void => {
        if (drag === null) return;
        const { index } = pointerToPlot(e);
        if (index !== drag.current) setDrag({ start: drag.start, current: index });
    };

    const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>): void => {
        if (drag === null) return;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        const { index } = pointerToPlot(e);
        const first = Math.min(drag.start, index);
        const last = Math.max(drag.start, index);
        setDrag(null);
        if (last - first >= 1) setZoom({ from: offset + first, to: offset + last });
    };

    const zoomToYear = (year: number): void => {
        let from = -1;
        let to = -1;
        months.forEach((m, i) => {
            if (m.year !== year) return;
            if (from < 0) from = i;
            to = i;
        });
        if (from >= 0) setZoom({ from, to });
    };

    const first = visible[0];
    const last = visible[n - 1];
    const selection = drag === null ? null : { from: Math.min(drag.start, drag.current), to: Math.max(drag.start, drag.current) };

    return (
        <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 28, marginBottom: 4, fontSize: 12 }}>
                {zoom === null ? (
                    <span style={{ color: tokens.colorNeutralForeground3 }}>{zoomHintLabel}</span>
                ) : (
                    <>
                        <span>{`${zoomRangeLabel} ${monthNames[first.month]} ${first.year} – ${monthNames[last.month]} ${last.year}`}</span>
                        <Button appearance="subtle" size="small" icon={<ZoomOut16Regular />} onClick={() => setZoom(null)}>{resetZoomLabel}</Button>
                    </>
                )}
            </div>
            <div style={{ overflowX: "auto" }}>
                <svg
                    width={svgW}
                    height={HEIGHT}
                    role="img"
                    aria-label={t("chartAria")}
                    style={{ display: "block", fontSize: 11, userSelect: "none" }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={() => setDrag(null)}
                >
                    <rect x={MARGIN.left} y={MARGIN.top} width={plotW} height={plotH} fill="transparent" style={CROSSHAIR} />
                    {TICKS.map((tick) => {
                        const y = MARGIN.top + plotH * (1 - tick);
                        return (
                            <g key={tick}>
                                <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={y} y2={y} stroke={tokens.colorNeutralStroke2} pointerEvents="none" />
                                <text x={MARGIN.left - 6} y={y + 4} textAnchor="end" fill={text}>{fmt.compact(maxValue * tick)}</text>
                                <text x={MARGIN.left + plotW + 6} y={y + 4} textAnchor="start" fill={text}>{`${tick * 100}%`}</text>
                            </g>
                        );
                    })}
                    {visible.map((m, i) => {
                        const x = MARGIN.left + i * band + band * 0.15;
                        let accumulated = 0;
                        const monthTitle = `${monthNames[m.month]} ${m.year}`;
                        return (
                            <g key={m.index}>
                                {m.segments.map((s) => {
                                    const top = baseY - (plotH * (accumulated + s.value)) / maxValue;
                                    const height = (plotH * s.value) / maxValue;
                                    accumulated += s.value;
                                    return (
                                        <rect key={s.rootIndex} x={x} y={top} width={band * 0.7} height={height} fill={groupColor(s.rootIndex)} style={CROSSHAIR}>
                                            <title>{`${s.label} · ${monthTitle}: ${fmt.money2(s.value)}`}</title>
                                        </rect>
                                    );
                                })}
                                {showQuarters && m.month % 3 === 0 && (
                                    <text x={MARGIN.left + i * band + band / 2} y={baseY + 14} textAnchor="middle" fill={text}>{`${t("quarterPrefix")}${m.month / 3 + 1}`}</text>
                                )}
                                {!showQuarters && i % labelStep === 0 && (
                                    <text x={MARGIN.left + i * band + band / 2} y={baseY + 14} textAnchor="middle" fill={text}>{monthNames[m.month]}</text>
                                )}
                                {(i === 0 || m.month === 0) && (
                                    <text
                                        x={MARGIN.left + i * band}
                                        y={baseY + 30}
                                        fill={tokens.colorNeutralForeground1}
                                        fontWeight={600}
                                        textDecoration={hoverYear === m.year ? "underline" : "none"}
                                        style={{ cursor: "pointer" }}
                                        onPointerEnter={() => setHoverYear(m.year)}
                                        onPointerLeave={() => setHoverYear(null)}
                                        onClick={() => zoomToYear(m.year)}
                                    >
                                        {m.year}
                                    </text>
                                )}
                            </g>
                        );
                    })}
                    <polyline points={linePoints} fill="none" stroke={tokens.colorNeutralForeground1} strokeWidth={2} strokeDasharray="5 3" pointerEvents="none" />
                    {n <= 60 && visible.map((m, i) => (
                        <circle
                            key={m.index}
                            cx={MARGIN.left + i * band + band / 2}
                            cy={MARGIN.top + plotH * (1 - m.cumulativePct / 100)}
                            r={2.5}
                            fill={tokens.colorNeutralForeground1}
                            style={CROSSHAIR}
                        >
                            <title>{`${t("chartCumulative")}: ${m.cumulativePct.toFixed(1)}%`}</title>
                        </circle>
                    ))}
                    {selection !== null && (
                        <rect
                            x={MARGIN.left + selection.from * band}
                            y={MARGIN.top}
                            width={(selection.to - selection.from + 1) * band}
                            height={plotH}
                            fill={SELECTION_FILL}
                            stroke={brand}
                            strokeWidth={1}
                            pointerEvents="none"
                        />
                    )}
                </svg>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 4, fontSize: 12 }}>
                {pivot.roots.map((root, i) => (
                    <span key={root.key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <span style={{ width: 10, height: 10, background: groupColor(i), display: "inline-block" }} />
                        {root.label}
                    </span>
                ))}
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span style={{ width: 16, borderTop: `2px dashed ${tokens.colorNeutralForeground1}`, display: "inline-block" }} />
                    {t("chartCumulative")}
                </span>
            </div>
        </div>
    );
};
