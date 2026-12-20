import * as React from "react";
import {
    MessageBar, MessageBarBody, Radio, RadioGroup, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, makeStyles,
} from "@fluentui/react-components";
import { fill } from "../metrics";
import { ForecastSource } from "../models";
import { BudgetRow, BudgetSummary } from "../programBudget";
import { formatMoney, formatMonth, formatNumber } from "./format";
import { palette } from "./palette";

/** Financial forecast not ready yet: progress of the load, or the error that stopped it. */
export type ForecastLoadView = { status: "loading"; done: number; total: number } | { status: "error"; message: string };

export interface BudgetTabProps {
    budget: BudgetSummary;
    currency: string;
    locale: string;
    getString: (key: string) => string;
    source: ForecastSource;
    /** Without it (print report) the selector is not shown. */
    onSourceChange?: (source: ForecastSource) => void;
    forecastLoad?: ForecastLoadView;
}

const ACTUAL_COLOR = palette.teal;
const FORECAST_COLOR = "#424242";

const useStyles = makeStyles({
    root: { display: "flex", flexDirection: "column", gap: "12px" },
    title: { margin: 0, fontSize: "15px", fontWeight: 600, color: palette.text },
    header: { margin: 0, fontSize: "13px", color: palette.text },
    bars: { display: "flex", flexDirection: "column", gap: "10px" },
    barRow: {
        display: "grid",
        gridTemplateColumns: "minmax(0, 28%) minmax(0, 1fr) 260px",
        alignItems: "center",
        columnGap: "12px",
    },
    name: { minWidth: 0, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "2px" },
    nameText: {
        maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "13px", fontWeight: 600,
    },
    track: { position: "relative", height: "14px", width: "100%" },
    trackBudget: {
        position: "absolute", top: 0, left: 0, height: "100%", backgroundColor: palette.soft, border: `1px solid ${palette.border}`,
        boxSizing: "border-box", borderRadius: "3px",
    },
    trackActual: { position: "absolute", top: "3px", left: 0, height: "8px", borderRadius: "2px" },
    marker: { position: "absolute", top: "-2px", width: "3px", height: "18px", marginLeft: "-1px", borderRadius: "1px" },
    actualLabel: { marginTop: "2px", fontSize: "11px", color: palette.textMuted, whiteSpace: "nowrap" },
    side: { fontSize: "12px", color: palette.textMuted, whiteSpace: "nowrap", textAlign: "end" },
    legend: { display: "flex", flexWrap: "wrap", gap: "16px", color: palette.textMuted, fontSize: "12px" },
    swatch: { display: "inline-block", width: "10px", height: "10px", marginRight: "4px", borderRadius: "2px" },
    markerSwatch: { display: "inline-block", width: "3px", height: "12px", marginRight: "5px", verticalAlign: "middle" },
    note: { margin: 0, fontSize: "12px", color: palette.textMuted },
    number: { textAlign: "end", whiteSpace: "nowrap", justifyContent: "flex-end" },
    total: { fontWeight: 700, borderTop: `2px solid ${palette.border}` },
    selector: { display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: "12px" },
    selectorLabel: { fontSize: "13px", fontWeight: 600, color: palette.text },
    center: { display: "flex", justifyContent: "center", padding: "32px" },
    error: { margin: 0, color: palette.bad, fontSize: "13px" },
    tag: {
        display: "inline-block", padding: "0 6px", borderRadius: "8px", fontSize: "11px", fontWeight: 600,
    },
});

export const BudgetTab: React.FC<BudgetTabProps> = ({
    budget, currency, locale, getString, source, onSourceChange, forecastLoad,
}) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const money = (value: number | null): string => formatMoney(locale, currency, value, dash, 0);
    const percent = (value: number | null): string => (value === null ? dash : `${formatNumber(locale, value, 0, dash)} %`);
    const deviationStyle = (value: number | null): React.CSSProperties | undefined => {
        if (value === null || value === 0) return undefined;
        return { color: value < 0 ? palette.bad : palette.good };
    };
    const totals = budget.totals;
    const scale = budget.scaleMax;
    const at = (value: number | null): string => `${scale > 0 && value !== null ? Math.min(100, (value / scale) * 100) : 0}%`;

    const renderTag = (row: BudgetRow): React.ReactNode => {
        const tags: React.ReactNode[] = [];
        if (row.status === "none") {
            tags.push(<span key="none" className={styles.tag} style={{ color: palette.textMuted, backgroundColor: palette.headerBg }}>{getString("NoSnapshot")}</span>);
        } else if (row.status === "older" && row.snapshotMonth) {
            const label = fill(getString("SnapshotOf"), formatMonth(row.snapshotMonth, locale));
            tags.push(<span key="older" className={styles.tag} style={{ color: palette.warning, backgroundColor: palette.warningBg }}>{label}</span>);
        }
        if (row.labourWarning !== null) {
            tags.push(
                <span key="labour" className={styles.tag} style={{ color: palette.warning, backgroundColor: palette.warningBg }} title={row.labourWarning}>
                    {getString("LabourNotAvailable")}
                </span>,
            );
        }
        return tags.length === 0 ? null : <>{tags}</>;
    };

    const renderBar = (row: BudgetRow): React.ReactNode => {
        const name = row.name || getString("Unnamed");
        const nameCell = (
            <div className={styles.name}>
                <span className={styles.nameText} title={name}>{name}</span>
                {renderTag(row)}
            </div>
        );
        if (row.status === "none" && row.forecast === null) {
            return <div key={row.projectId} className={styles.barRow}>{nameCell}<div /><div /></div>;
        }
        const markerColor = row.overBudget ? palette.bad : FORECAST_COLOR;
        const actualLabel = fill(getString("BudgetActualLabel"), money(row.actual), percent(row.consumedPercent));
        const side = fill(getString("BudgetSide"), money(row.budget), money(row.forecast));
        return (
            <div key={row.projectId} className={styles.barRow}>
                {nameCell}
                <div>
                    <div className={styles.track}>
                        {row.budget === null ? null : <div className={styles.trackBudget} style={{ width: at(row.budget) }} />}
                        {row.actual === null ? null : (
                            <div className={styles.trackActual} style={{ width: at(row.actual), backgroundColor: ACTUAL_COLOR }} />
                        )}
                        {row.forecast === null ? null : (
                            <div className={styles.marker} style={{ left: at(row.forecast), backgroundColor: markerColor }} />
                        )}
                    </div>
                    <div className={styles.actualLabel}>{row.status === "none" ? dash : actualLabel}</div>
                </div>
                <div className={styles.side}>{side}</div>
            </div>
        );
    };

    const renderRow = (row: BudgetRow): React.ReactNode => {
        const hasData = row.status !== "none";
        return (
            <TableRow key={row.projectId}>
                <TableCell>
                    <div>{row.name || getString("Unnamed")}</div>
                    {renderTag(row)}
                </TableCell>
                <TableCell className={styles.number}>{hasData ? money(row.budget) : dash}</TableCell>
                <TableCell className={styles.number}>{hasData ? money(row.actual) : dash}</TableCell>
                <TableCell className={styles.number}>{hasData ? percent(row.consumedPercent) : dash}</TableCell>
                <TableCell className={styles.number}>{money(row.forecast)}</TableCell>
                <TableCell className={styles.number} style={deviationStyle(row.deviation)}>{money(row.deviation)}</TableCell>
            </TableRow>
        );
    };

    const totalClass = `${styles.number} ${styles.total}`;
    const headers = ["ColProject", "ColBudget", "ColActual", "ColConsumed", "ColForecastCompletion", "ColDeviation"];
    const coverage = totals && totals.eacCount < totals.snapshotCount
        ? fill(getString("BudgetCoverage"), String(totals.eacCount), String(totals.snapshotCount))
        : null;
    const withoutSnapshot = totals && totals.forecastCount > totals.eacCount && source === "financial"
        ? fill(getString("BudgetForecastNoSnapshot"), String(totals.forecastCount - totals.eacCount))
        : null;
    const financial = source === "financial";

    const selector = onSourceChange ? (
        <div className={styles.selector}>
            <span className={styles.selectorLabel} id="axz-pd-forecast-source">{getString("ForecastSourceLabel")}</span>
            <RadioGroup
                layout="horizontal"
                aria-labelledby="axz-pd-forecast-source"
                value={source}
                onChange={(_, data) => onSourceChange(data.value === "financial" ? "financial" : "eac")}
            >
                <Radio value="eac" label={getString("ForecastSourceEac")} />
                <Radio value="financial" label={getString("ForecastSourceFinancial")} />
            </RadioGroup>
        </div>
    ) : null;

    if (forecastLoad) {
        return (
            <div className={styles.root}>
                <h2 className={styles.title}>{getString("BudgetTitle")}</h2>
                {selector}
                {forecastLoad.status === "error" ? (
                    <MessageBar intent="error"><MessageBarBody>{fill(getString("ForecastLoadError"), forecastLoad.message)}</MessageBarBody></MessageBar>
                ) : (
                    <div className={styles.center}>
                        <Spinner label={fill(getString("LoadingForecast"), String(forecastLoad.done), String(forecastLoad.total))} />
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className={styles.root}>
            <h2 className={styles.title}>{getString("BudgetTitle")}</h2>
            {selector}
            {/* TODO: add a program-level budget field (axz_program) and "budget not allocated to projects" once OESIA confirms what a program is. */}
            <p className={styles.header}>
                {fill(
                    getString("BudgetHeader"),
                    money(totals?.budget ?? null),
                    money(totals?.actual ?? null),
                    percent(totals?.consumedPercent ?? null),
                    money(totals?.forecast ?? null),
                )}
            </p>
            <div className={styles.bars} role="img" aria-label={getString("BudgetAria")}>
                {budget.rows.map(renderBar)}
            </div>
            <div className={styles.legend}>
                <span><span className={styles.swatch} style={{ backgroundColor: palette.soft, border: `1px solid ${palette.border}` }} />{getString("LegendBudget")}</span>
                <span><span className={styles.swatch} style={{ backgroundColor: ACTUAL_COLOR }} />{getString("LegendActual")}</span>
                <span><span className={styles.markerSwatch} style={{ backgroundColor: FORECAST_COLOR }} />{getString(financial ? "LegendForecastFinancial" : "LegendForecastEac")}</span>
                <span><span className={styles.markerSwatch} style={{ backgroundColor: palette.bad }} />{getString("LegendForecastOver")}</span>
            </div>
            <Table size="small" aria-label={getString("BudgetTitle")}>
                <TableHeader>
                    <TableRow>
                        {headers.map((key, position) => (
                            <TableHeaderCell key={key} className={position === 0 ? undefined : styles.number}>{getString(key)}</TableHeaderCell>
                        ))}
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {budget.rows.map(renderRow)}
                    <TableRow>
                        <TableCell className={styles.total}>{getString("TotalRow")}</TableCell>
                        <TableCell className={totalClass}>{money(totals?.budget ?? null)}</TableCell>
                        <TableCell className={totalClass}>{money(totals?.actual ?? null)}</TableCell>
                        <TableCell className={totalClass}>{percent(totals?.consumedPercent ?? null)}</TableCell>
                        <TableCell className={totalClass}>{money(totals?.forecast ?? null)}</TableCell>
                        <TableCell className={totalClass} style={deviationStyle(totals?.deviation ?? null)}>
                            {money(totals?.deviation ?? null)}
                        </TableCell>
                    </TableRow>
                </TableBody>
            </Table>
            {coverage ? <p className={styles.note}>{coverage}</p> : null}
            {withoutSnapshot ? <p className={styles.note}>{withoutSnapshot}</p> : null}
            <p className={styles.note}>{getString(financial ? "BudgetSourceFinancial" : "BudgetSource")}</p>
        </div>
    );
};
