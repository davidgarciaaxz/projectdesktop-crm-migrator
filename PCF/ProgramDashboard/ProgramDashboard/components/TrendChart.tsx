import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { ThresholdRule, fill } from "../metrics";
import { ProgramTrend, TrendMonth } from "../programTrend";
import { formatMonth, formatNumber } from "./format";
import { palette } from "./palette";

export interface TrendChartProps {
    trend: ProgramTrend;
    cpiRule: ThresholdRule | undefined;
    spiRule: ThresholdRule | undefined;
    /** Number of active projects of the program (the "M" of "N of M projects"). */
    projectTotal: number;
    locale: string;
    getString: (key: string) => string;
    /** Print mode: fixed SVG width in px instead of the measured container width. */
    fixedWidth?: number;
}

type Metric = "cpi" | "spi";

const HEIGHT = 280;
const MARGIN = { top: 14, right: 18, bottom: 44, left: 48 };
const DEFAULT_WIDTH = 640;
const MIN_WIDTH = 300;
const NARROW_STEP = 0.05;
const WIDE_STEP = 0.1;
const WIDE_RANGE = 0.6;
const REFERENCE = 1;
const CPI_COLOR = palette.navy;
const SPI_COLOR = palette.teal;
const AMBER_BAND = "#FFF4CE";
const RED_BAND = "#FDE7E9";
const EPSILON = 1e-9;

const useStyles = makeStyles({
    box: { width: "100%", minWidth: 0 },
    legend: { display: "flex", flexWrap: "wrap", gap: "16px", margin: "6px 0 0", color: palette.textMuted, fontSize: "12px" },
    legendItem: { display: "inline-flex", alignItems: "center", gap: "6px" },
    swatch: { display: "inline-block", width: "14px", height: "3px", borderRadius: "2px" },
    band: { display: "inline-block", width: "12px", height: "12px", borderRadius: "2px", border: `1px solid ${palette.border}` },
    strong: { color: palette.text, fontWeight: 600 },
});

function useWidth(fixedWidth: number | undefined): [React.RefObject<HTMLDivElement>, number] {
    const ref = React.useRef<HTMLDivElement>(null);
    const [width, setWidth] = React.useState(DEFAULT_WIDTH);
    React.useEffect(() => {
        const element = ref.current;
        if (!element || fixedWidth !== undefined) return undefined;
        const measure = (): void => {
            const next = Math.floor(element.getBoundingClientRect().width);
            if (next > 0) setWidth(Math.max(MIN_WIDTH, next));
        };
        measure();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [fixedWidth]);
    return [ref, fixedWidth ?? width];
}

function monthLabel(month: string, locale: string): string {
    const [year, part] = month.split("-").map(Number);
    return new Intl.DateTimeFormat(locale, { month: "short" }).format(new Date(year, part - 1, 1));
}

interface Scale {
    min: number;
    max: number;
    step: number;
    ticks: number[];
}

/** Axis range that always includes 1.00, padded one step, with ticks every 0.05 (0.10 when the range is wide). */
function buildScale(values: number[]): Scale {
    const all = [...values, REFERENCE];
    const low = Math.min(...all);
    const high = Math.max(...all);
    const step = high - low > WIDE_RANGE ? WIDE_STEP : NARROW_STEP;
    const min = Math.floor(low / step + EPSILON) * step - step;
    const max = Math.ceil(high / step - EPSILON) * step + step;
    const ticks: number[] = [];
    for (let tick = min; tick <= max + EPSILON; tick += step) ticks.push(Math.round(tick * 100) / 100);
    return { min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100, step, ticks };
}

function sameRule(a: ThresholdRule | undefined, b: ThresholdRule | undefined): ThresholdRule | undefined {
    if (a && b) return a.higherIsBetter === b.higherIsBetter && a.amber === b.amber && a.red === b.red ? a : undefined;
    return a ?? b;
}

export const TrendChart: React.FC<TrendChartProps> = ({ trend, cpiRule, spiRule, projectTotal, locale, getString, fixedWidth }) => {
    const styles = useStyles();
    const [ref, width] = useWidth(fixedWidth);
    const dash = getString("Dash");
    const months = trend.months;
    const values = months.flatMap((item) => [item.cpi, item.spi]).filter((value): value is number => value !== null);
    const scale = buildScale(values);
    const plotLeft = MARGIN.left;
    const plotRight = width - MARGIN.right;
    const plotTop = MARGIN.top;
    const plotBottom = HEIGHT - MARGIN.bottom;
    const slot = months.length === 0 ? 0 : (plotRight - plotLeft) / months.length;
    const xOf = (index: number): number => plotLeft + slot * (index + 0.5);
    const yOf = (value: number): number => plotBottom - ((value - scale.min) / (scale.max - scale.min)) * (plotBottom - plotTop);
    const clampY = (value: number): number => yOf(Math.min(scale.max, Math.max(scale.min, value)));

    // Threshold bands only when CPI and SPI share the same rule (one set of bands cannot describe two different rules).
    const rule = sameRule(cpiRule, spiRule);
    const bands = rule && rule.higherIsBetter && Number.isFinite(rule.amber) && Number.isFinite(rule.red) ? rule : undefined;
    const upper = bands ? Math.max(bands.amber, bands.red) : 0;
    const lower = bands ? Math.min(bands.amber, bands.red) : 0;

    const pathOf = (metric: Metric): string => {
        let path = "";
        let open = false;
        months.forEach((item, index) => {
            const value = item[metric];
            if (value === null) {
                open = false;
                return;
            }
            path += `${open ? "L" : "M"}${xOf(index).toFixed(1)} ${yOf(value).toFixed(1)} `;
            open = true;
        });
        return path.trim();
    };

    const latest = (metric: Metric): TrendMonth | undefined => [...months].reverse().find((item) => item[metric] !== null);
    const legendValue = (metric: Metric): string => {
        const item = latest(metric);
        return item ? formatNumber(locale, item[metric], 2, dash) : dash;
    };

    const tooltip = (item: TrendMonth, metric: Metric): string => {
        const included = metric === "cpi" ? item.cpiCount : item.projectCount;
        return fill(
            getString("TrendTip"), formatMonth(item.month, locale), getString(metric === "cpi" ? "KpiCpi" : "KpiSpi"),
            formatNumber(locale, item[metric], 2, dash), String(included), String(projectTotal),
        );
    };

    const dots = (metric: Metric, color: string): React.ReactNode => months.map((item, index) => {
        const value = item[metric];
        if (value === null) return null;
        return (
            <circle key={`${metric}-${item.month}`} cx={xOf(index)} cy={yOf(value)} r={4.5} fill={color} stroke="#FFFFFF" strokeWidth={1.5}>
                <title>{tooltip(item, metric)}</title>
            </circle>
        );
    });

    return (
        <div className={styles.box} ref={ref}>
            <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={getString("TrendAria")}>
                {bands ? (
                    <>
                        <rect x={plotLeft} y={clampY(upper)} width={plotRight - plotLeft} height={Math.max(0, clampY(lower) - clampY(upper))} fill={AMBER_BAND} />
                        <rect x={plotLeft} y={clampY(lower)} width={plotRight - plotLeft} height={Math.max(0, plotBottom - clampY(lower))} fill={RED_BAND} />
                    </>
                ) : null}
                {scale.ticks.map((tick) => (
                    <g key={tick}>
                        <line x1={plotLeft} x2={plotRight} y1={yOf(tick)} y2={yOf(tick)} stroke={palette.border} strokeWidth={1} />
                        <text x={plotLeft - 8} y={yOf(tick)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill={palette.textMuted}>
                            {formatNumber(locale, tick, 2, dash)}
                        </text>
                    </g>
                ))}
                <line x1={plotLeft} x2={plotRight} y1={yOf(REFERENCE)} y2={yOf(REFERENCE)} stroke={palette.text} strokeWidth={1.2} strokeDasharray="5 4" />
                {months.map((item, index) => {
                    const showYear = index === 0 || item.month.endsWith("-01");
                    return (
                        <text key={item.month} x={xOf(index)} y={plotBottom + 16} textAnchor="middle" fontSize={11} fill={item.hasData ? palette.text : palette.textMuted}>
                            {monthLabel(item.month, locale)}
                            {showYear ? <tspan x={xOf(index)} dy={14} fill={palette.textMuted}>{item.month.slice(0, 4)}</tspan> : null}
                        </text>
                    );
                })}
                <path d={pathOf("cpi")} fill="none" stroke={CPI_COLOR} strokeWidth={2} strokeLinejoin="round" />
                <path d={pathOf("spi")} fill="none" stroke={SPI_COLOR} strokeWidth={2} strokeLinejoin="round" />
                {dots("cpi", CPI_COLOR)}
                {dots("spi", SPI_COLOR)}
            </svg>
            <p className={styles.legend}>
                <span className={styles.legendItem}>
                    <span className={styles.swatch} style={{ backgroundColor: CPI_COLOR }} />
                    {getString("KpiCpi")} <span className={styles.strong}>{legendValue("cpi")}</span>
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.swatch} style={{ backgroundColor: SPI_COLOR }} />
                    {getString("KpiSpi")} <span className={styles.strong}>{legendValue("spi")}</span>
                </span>
                {bands ? (
                    <>
                        <span className={styles.legendItem}><span className={styles.band} style={{ backgroundColor: AMBER_BAND }} />{getString("LegendWatch")}</span>
                        <span className={styles.legendItem}><span className={styles.band} style={{ backgroundColor: RED_BAND }} />{getString("LegendOut")}</span>
                    </>
                ) : null}
            </p>
        </div>
    );
};
