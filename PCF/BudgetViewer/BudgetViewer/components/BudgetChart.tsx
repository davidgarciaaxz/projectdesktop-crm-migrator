import * as React from "react";
import { ChartPoint, Cutoff } from "../model/budget";
import { GetString } from "../model/types";
import { Formatters, template } from "./format";
import { CHART_COLORS, useStyles } from "./styles";

export interface BudgetChartProps {
    points: readonly ChartPoint[];
    /** Σ budget with contingency (horizontal line). */
    ceiling: number;
    /** BAC of the current EVM baseline (horizontal line); undefined: not drawn. */
    bac?: number;
    cutoff: Cutoff;
    fmt: Formatters;
    getString: GetString;
}

const W = 760;
const H = 250;
const LEFT = 60;
const RIGHT = 10;
const TOP = 12;
const BOTTOM = 30;
const GRID_LINES = 4;
const MAX_LABELS = 12;

interface SwatchProps {
    color: string;
    dashed?: boolean;
    thick?: boolean;
}

const Swatch: React.FC<SwatchProps> = ({ color, dashed, thick }) => (
    <svg width="20" height="8" aria-hidden="true">
        <line x1="1" x2="19" y1="4" y2="4" stroke={color} strokeWidth={thick ? 3 : 2} strokeDasharray={dashed ? "4 3" : undefined} />
    </svg>
);

/** Cumulative budget, actual and forecast by month, with the ceiling (budget with contingency) and the EVM baseline BAC. */
export const BudgetChart: React.FC<BudgetChartProps> = ({ points, ceiling, bac, cutoff, fmt, getString }) => {
    const styles = useStyles();
    const n = points.length;
    if (n === 0) return <span className={styles.note}>{getString("chartNoData")}</span>;
    const first = points[0].index;
    const step = (W - LEFT - RIGHT) / n;
    const x = (position: number): number => LEFT + step * (position + 0.5);
    const last = points[n - 1];
    const peak = Math.max(ceiling, bac ?? 0, ...points.map((point) => Math.max(point.budget, point.actual ?? 0, point.forecast ?? 0)));
    const max = Math.max(peak, 1) * 1.08;
    const y = (value: number): number => TOP + (H - TOP - BOTTOM) * (1 - value / max);
    const line = (values: (number | undefined)[]): string => values
        .map((value, position) => value === undefined ? "" : `${x(position).toFixed(1)},${y(value).toFixed(1)}`)
        .filter((point) => point !== "")
        .join(" ");
    const actual = points.map((point) => point.actual);
    const forecast = points.map((point) => point.forecast);
    const labelEvery = Math.ceil(n / MAX_LABELS);
    const boundary = cutoff.currentMonth - first;
    const cutX = boundary >= 0 && boundary <= n ? LEFT + step * boundary : undefined;
    const single = (values: (number | undefined)[], color: string): React.ReactElement | null => {
        const defined = values.map((value, position): [number, number | undefined] => [position, value]).filter(([, value]) => value !== undefined);
        if (defined.length !== 1) return null;
        const [position, value] = defined[0];
        return <circle cx={x(position)} cy={y(value ?? 0)} r={3} fill={color} />;
    };

    return (
        <>
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={getString("chartTitle")}>
                {Array.from({ length: GRID_LINES + 1 }, (_unused, grid) => {
                    const value = (max * grid) / GRID_LINES;
                    return (
                        <g key={`grid${grid}`}>
                            <line x1={LEFT} x2={W - RIGHT} y1={y(value)} y2={y(value)} stroke={CHART_COLORS.grid} />
                            <text x={LEFT - 6} y={y(value) + 4} fontSize="10" textAnchor="end" fill={CHART_COLORS.text}>
                                {template(getString("chartAxis"), fmt.thousands(value))}
                            </text>
                        </g>
                    );
                })}
                {points.map((point, position) => position % labelEvery === 0 && (
                    <text key={`month${point.index}`} x={x(position)} y={H - 12} fontSize="10" textAnchor="middle" fill={CHART_COLORS.text}>
                        {fmt.month(point.index)}
                    </text>
                ))}
                {cutX !== undefined && (
                    <g>
                        <line x1={cutX} x2={cutX} y1={TOP} y2={H - BOTTOM} stroke={CHART_COLORS.today} strokeDasharray="3 3" />
                        <text x={cutX + 4} y={TOP + 10} fontSize="10" fill={CHART_COLORS.text}>
                            {template(getString("chartCutoff"), fmt.day(cutoff.closedEnd))}
                        </text>
                    </g>
                )}
                <line x1={LEFT} x2={W - RIGHT} y1={y(ceiling)} y2={y(ceiling)} stroke={CHART_COLORS.ceiling} strokeWidth={1}>
                    <title>{`${getString("chartCeiling")}: ${fmt.money(ceiling)}`}</title>
                </line>
                {bac !== undefined && (
                    <line x1={LEFT} x2={W - RIGHT} y1={y(bac)} y2={y(bac)} stroke={CHART_COLORS.bac} strokeWidth={1} strokeDasharray="6 3">
                        <title>{`${getString("chartBac")}: ${fmt.money(bac)}`}</title>
                    </line>
                )}
                <polyline fill="none" stroke={CHART_COLORS.budget} strokeWidth={2} points={line(points.map((point) => point.budget))} />
                <polyline fill="none" stroke={CHART_COLORS.forecast} strokeWidth={2} strokeDasharray="6 4" points={line(forecast)} />
                <polyline fill="none" stroke={CHART_COLORS.actual} strokeWidth={3} points={line(actual)} />
                {single(points.map((point) => point.budget), CHART_COLORS.budget)}
                {single(forecast, CHART_COLORS.forecast)}
                {single(actual, CHART_COLORS.actual)}
                {points.map((point, position) => (
                    <rect key={`hit${point.index}`} x={x(position) - step / 2} y={TOP} width={step} height={H - TOP - BOTTOM} fill="transparent">
                        <title>
                            {template(getString("chartPointTip"), fmt.month(point.index), fmt.money(point.budget), fmt.money(point.actual), fmt.money(point.forecast))}
                        </title>
                    </rect>
                ))}
            </svg>
            <div className={styles.legend}>
                <span className={styles.legendItem}><Swatch color={CHART_COLORS.budget} />{getString("chartBudget")}</span>
                <span className={styles.legendItem}><Swatch color={CHART_COLORS.actual} thick />{getString("chartActual")}</span>
                <span className={styles.legendItem}><Swatch color={CHART_COLORS.forecast} dashed />{getString("chartForecast")}</span>
                <span className={styles.legendItem}><Swatch color={CHART_COLORS.ceiling} />{`${getString("chartCeiling")} (${fmt.money(ceiling)})`}</span>
                {bac !== undefined && (
                    <span className={styles.legendItem}><Swatch color={CHART_COLORS.bac} dashed />{`${getString("chartBac")} (${fmt.money(bac)})`}</span>
                )}
                <span className={styles.legendItem}>{template(getString("chartEnd"), fmt.month(last.index), fmt.money(last.budget), fmt.money(last.forecast))}</span>
            </div>
        </>
    );
};
