import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { palette } from "./palette";

export interface ChartSeries {
    label: string;
    color: string;
    dashed?: boolean;
    values: (number | null)[];
}

interface LineChartProps {
    categories: string[];
    series: ChartSeries[];
    formatY: (value: number) => string;
    empty: string;
    label: string;
}

const useStyles = makeStyles({
    empty: { color: palette.muted, fontSize: "13px", padding: "24px 0" },
    svg: { width: "100%", height: "auto", display: "block" },
    legend: { display: "flex", flexWrap: "wrap", gap: "12px", marginTop: "6px" },
    item: { display: "flex", alignItems: "center", gap: "6px", color: palette.muted, fontSize: "12px" },
    swatch: { width: "16px", height: "3px", borderRadius: "2px" },
});

export const LineChart: React.FC<LineChartProps> = ({ categories, series, formatY, empty, label }) => {
    const styles = useStyles();
    const values = series.flatMap((item) => item.values.filter((value): value is number => value !== null && Number.isFinite(value)));
    if (categories.length === 0 || values.length === 0) return <p className={styles.empty}>{empty}</p>;

    const width = 640;
    const height = 220;
    const pad = { left: 76, right: 16, top: 22, bottom: 32 };
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padValue = low === high ? (Math.abs(low) * 0.1 || 1) : 0;
    const min = low - padValue;
    const max = high + padValue;
    const span = max - min || 1;
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const xAt = (index: number) => pad.left + (categories.length === 1 ? innerW / 2 : (innerW * index) / (categories.length - 1));
    const yAt = (value: number) => pad.top + innerH * (1 - (value - min) / span);
    const step = Math.ceil(categories.length / 6);

    return (
        <div>
            <svg className={styles.svg} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
                {[min, min + span / 2, max].map((tick) => (
                    <g key={tick}>
                        <line x1={pad.left} x2={width - pad.right} y1={yAt(tick)} y2={yAt(tick)} stroke={palette.line} />
                        <text x={pad.left - 6} y={yAt(tick) + 4} textAnchor="end" fontSize="10" fill={palette.muted}>{formatY(tick)}</text>
                    </g>
                ))}
                {series.map((item) => {
                    const dots: { x: number; y: number; value: number }[] = [];
                    let open = false;
                    const commands: string[] = [];
                    item.values.forEach((value, index) => {
                        if (value === null || !Number.isFinite(value)) { open = false; return; }
                        const x = xAt(index);
                        const y = yAt(value);
                        commands.push(`${open ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
                        open = true;
                        dots.push({ x, y, value });
                    });
                    const single = dots.length === 1 ? dots[0] : null;
                    return (
                        <g key={item.label}>
                            {commands.length > 0 ? <path d={commands.join(" ")} fill="none" stroke={item.color} strokeWidth="2" strokeDasharray={item.dashed ? "5 4" : undefined} /> : null}
                            {dots.map((dot) => <circle key={`${item.label}-${dot.x}`} cx={dot.x} cy={dot.y} r="3.5" fill={item.color} />)}
                            {single ? (
                                <text x={single.x} y={single.y - 8} textAnchor={single.x > width - pad.right - 40 ? "end" : "middle"} fontSize="10" fill={item.color}>
                                    {formatY(single.value)}
                                </text>
                            ) : null}
                        </g>
                    );
                })}
                {categories.map((category, index) => {
                    const last = categories.length - 1;
                    const visible = index === last || (index % step === 0 && last - index >= step);
                    if (!visible) return null;
                    return (
                        <text key={`${category}-${index}`} x={xAt(index)} y={height - 8} textAnchor={index === last && last > 0 ? "end" : "middle"} fontSize="10" fill={palette.muted}>{category}</text>
                    );
                })}
            </svg>
            <div className={styles.legend}>
                {series.map((item) => (
                    <span key={item.label} className={styles.item}>
                        <span className={styles.swatch} style={{ backgroundColor: item.color }} />
                        {item.label}
                    </span>
                ))}
            </div>
        </div>
    );
};
