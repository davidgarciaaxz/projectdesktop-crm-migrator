import * as React from "react";
import { tokens } from "@fluentui/react-components";
import { ChartMonth, Formatters, PivotData, Translate, buildChartMonths, groupColor, niceMax } from "../model";

interface ForecastChartProps {
    pivot: PivotData;
    width: number;
    fmt: Formatters;
    t: Translate;
}

const MARGIN = { left: 64, right: 46, top: 12, bottom: 42 };
const HEIGHT = 280;
const MIN_BAND = 14;
const TICKS = [0, 0.25, 0.5, 0.75, 1];

export const ForecastChart: React.FC<ForecastChartProps> = ({ pivot, width, fmt, t }) => {
    const months: ChartMonth[] = React.useMemo(() => buildChartMonths(pivot), [pivot]);
    const monthNames = t("monthsShort").split(",");
    const n = months.length;
    if (n === 0) return null;

    const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
    const plotW = Math.max(width - MARGIN.left - MARGIN.right, n * MIN_BAND);
    const svgW = plotW + MARGIN.left + MARGIN.right;
    const band = plotW / n;
    const maxValue = niceMax(Math.max(...months.map((m) => m.total)));
    const labelStep = Math.max(1, Math.ceil(26 / band));
    const showQuarters = n > 36;
    const baseY = MARGIN.top + plotH;
    const text = tokens.colorNeutralForeground2;

    const linePoints = months.map((m, i) => `${MARGIN.left + i * band + band / 2},${MARGIN.top + plotH * (1 - m.cumulativePct / 100)}`).join(" ");

    return (
        <div style={{ overflowX: "auto" }}>
            <svg width={svgW} height={HEIGHT} role="img" aria-label={t("chartAria")} style={{ display: "block", fontSize: 11 }}>
                {TICKS.map((tick) => {
                    const y = MARGIN.top + plotH * (1 - tick);
                    return (
                        <g key={tick}>
                            <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={y} y2={y} stroke={tokens.colorNeutralStroke2} />
                            <text x={MARGIN.left - 6} y={y + 4} textAnchor="end" fill={text}>{fmt.compact(maxValue * tick)}</text>
                            <text x={MARGIN.left + plotW + 6} y={y + 4} textAnchor="start" fill={text}>{`${tick * 100}%`}</text>
                        </g>
                    );
                })}
                {months.map((m, i) => {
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
                                    <rect key={s.rootIndex} x={x} y={top} width={band * 0.7} height={height} fill={groupColor(s.rootIndex)}>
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
                                <text x={MARGIN.left + i * band} y={baseY + 30} fill={tokens.colorNeutralForeground1} fontWeight={600}>{m.year}</text>
                            )}
                        </g>
                    );
                })}
                <polyline points={linePoints} fill="none" stroke={tokens.colorNeutralForeground1} strokeWidth={2} strokeDasharray="5 3" />
                {n <= 60 && months.map((m, i) => (
                    <circle key={m.index} cx={MARGIN.left + i * band + band / 2} cy={MARGIN.top + plotH * (1 - m.cumulativePct / 100)} r={2.5} fill={tokens.colorNeutralForeground1}>
                        <title>{`${t("chartCumulative")}: ${m.cumulativePct.toFixed(1)}%`}</title>
                    </circle>
                ))}
            </svg>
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
