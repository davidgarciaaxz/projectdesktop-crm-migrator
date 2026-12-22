import * as React from "react";
import { makeStyles, tokens } from "@fluentui/react-components";
import { CostKey, CostRow, EvmTask, EvolutionRow, Rag, SnapshotHeader, UnitMode, compareWbs, taskCv, taskCvHours, taskSv, taskSvHours } from "../metrics";
import { RiskSeverity } from "../risk";
import { palette, toneColor } from "./palette";

const useStyles = makeStyles({
    wrap: { width: "100%", overflowX: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px", tableLayout: "auto" },
    head: { backgroundColor: palette.headerBg, color: palette.text },
    th: {
        padding: "7px 8px",
        fontWeight: 600,
        whiteSpace: "nowrap",
        textAlign: "left",
        borderBottom: `1px solid ${palette.border}`,
    },
    thNum: { textAlign: "right" },
    fit: { width: "1%", whiteSpace: "nowrap" },
    td: { padding: "6px 8px", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: palette.border, verticalAlign: "top" },
    negative: { color: palette.bad },
    severityLow: { color: palette.good },
    severityMedium: { color: palette.warning },
    severityHigh: { color: palette.bad, fontWeight: 600 },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    row: { cursor: "pointer", ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover } },
    selected: { backgroundColor: palette.soft, ":hover": { backgroundColor: palette.soft } },
    selectedFirst: { boxShadow: `inset 3px 0 0 ${palette.teal}` },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
    title: {
        margin: "12px 0 6px",
        color: palette.tealText,
        fontSize: "11px",
        fontWeight: 700,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
    },
    bold: { fontWeight: 700 },
    varianceBad: { color: "#C50F1F" },
    varianceGood: { color: "#107C10" },
    link: { background: "none", border: "none", color: palette.tealText, cursor: "pointer", fontWeight: 700, padding: 0 },
});

interface Column {
    key: string;
    label: string;
    numeric?: boolean;
    fit?: boolean;
}

function Grid(
    { columns, rows, negative, extraClass }: { columns: Column[]; rows: string[][]; negative?: boolean[][]; extraClass?: (row: number, cell: number) => string },
): JSX.Element {
    const styles = useStyles();
    const headClass = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    const cellClass = (column: Column): string => [styles.td, column.numeric ? styles.num : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((column) => <th key={column.key} className={headClass(column)}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row, index) => (
                        <tr key={index}>
                            {row.map((cell, cellIndex) => (
                                <td
                                    key={columns[cellIndex].key}
                                    className={[cellClass(columns[cellIndex]), negative?.[index]?.[cellIndex] ? styles.negative : "", extraClass?.(index, cellIndex) ?? ""].join(" ").trim()}
                                >
                                    {cell}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export interface BoardLine {
    cells: string[];
    severity?: RiskSeverity | null;
}

export const BoardTable: React.FC<{ rows: BoardLine[]; columns: string[]; empty: string }> = ({ rows, columns, empty }) => {
    const styles = useStyles();
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    const severityClass = (row: number, cell: number): string => {
        const severity = rows[row]?.severity;
        if (cell !== 2 || !severity) return "";
        if (severity === "Low") return styles.severityLow;
        if (severity === "Medium") return styles.severityMedium;
        return styles.severityHigh;
    };
    return (
        <Grid
            columns={columns.map((label, index) => ({ key: label, label, numeric: index === 2, fit: index === 0 || index === 4 }))}
            rows={rows.map((row) => row.cells)}
            extraClass={severityClass}
        />
    );
};

interface CostSummaryTableProps {
    rows: CostRow[];
    names: Record<CostKey, string>;
    labels: { type: string; budget: string; actual: string; consumed: string; remaining: string; eac: string; vac: string };
    money: (value: number | null) => string;
    percent: (value: number | null) => string;
}

export const CostSummaryTable: React.FC<CostSummaryTableProps> = ({ rows, names, labels, money, percent }) => {
    const styles = useStyles();
    const columns: Column[] = [
        { key: "type", label: labels.type, fit: true },
        { key: "budget", label: labels.budget, numeric: true },
        { key: "actual", label: labels.actual, numeric: true },
        { key: "consumed", label: labels.consumed, numeric: true },
        { key: "remaining", label: labels.remaining, numeric: true },
        { key: "eac", label: labels.eac, numeric: true },
        { key: "vac", label: labels.vac, numeric: true },
    ];
    const body = rows.map((row) => [names[row.key], money(row.budget), money(row.actual), percent(row.consumed), money(row.remaining), money(row.eac), money(row.vac)]);
    const extraClass = (rowIndex: number, cellIndex: number): string => {
        const row = rows[rowIndex];
        const bold = row.key === "total" ? styles.bold : "";
        const variance = cellIndex === 6 && row.vac !== null && row.vac !== 0 ? (row.vac < 0 ? styles.varianceBad : styles.varianceGood) : "";
        return [bold, variance].join(" ").trim();
    };
    return <Grid columns={columns} rows={body} extraClass={extraClass} />;
};

interface SnapshotTableProps {
    rows: SnapshotHeader[];
    selectedId: string | null;
    labels: { month: string; cutoff: string; baseline: string; pv: string; ev: string; ac: string; spi: string; cpi: string; source: string; open: string };
    month: (value: string | null) => string;
    day: (value: string | null) => string;
    money: (value: number | null) => string;
    index: (value: number | null) => string;
    source: (row: SnapshotHeader) => string;
    onSelect: (id: string) => void;
    onOpen: (id: string) => void;
}

export const SnapshotTable: React.FC<SnapshotTableProps> = ({ rows, selectedId, labels, month, day, money, index, source, onSelect, onOpen }) => {
    const styles = useStyles();
    const columns: Column[] = [
        { key: "month", label: labels.month, fit: true },
        { key: "cutoff", label: labels.cutoff, fit: true },
        { key: "baseline", label: labels.baseline },
        { key: "pv", label: labels.pv, numeric: true },
        { key: "ev", label: labels.ev, numeric: true },
        { key: "ac", label: labels.ac, numeric: true },
        { key: "spi", label: labels.spi, numeric: true },
        { key: "cpi", label: labels.cpi, numeric: true },
        { key: "source", label: labels.source, fit: true },
        { key: "open", label: "", fit: true },
    ];
    const fit = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((column) => <th key={column.key} className={fit(column)} data-noprint={column.key === "open" ? "" : undefined}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        const selected = row.id === selectedId;
                        const first = selected ? `${styles.td} ${styles.fit} ${styles.selectedFirst}` : `${styles.td} ${styles.fit}`;
                        const numeric = `${styles.td} ${styles.num} ${styles.fit}`;
                        const text = `${styles.td} ${styles.fit}`;
                        return (
                            <tr
                                key={row.id}
                                className={selected ? `${styles.row} ${styles.selected}` : styles.row}
                                onClick={() => onSelect(row.id)}
                                onKeyDown={(event) => {
                                    if (event.target !== event.currentTarget) return;
                                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(row.id); }
                                }}
                                tabIndex={0}
                            >
                                <td className={first}>{month(row.header.reportingMonth)}</td>
                                <td className={text}>{day(row.header.cutoffDate)}</td>
                                <td className={styles.td}>{row.header.baselineName || "—"}</td>
                                <td className={numeric}>{money(row.header.pv)}</td>
                                <td className={numeric}>{money(row.header.ev)}</td>
                                <td className={numeric}>{money(row.header.ac)}</td>
                                <td className={numeric}>{index(row.header.spi)}</td>
                                <td className={numeric}>{index(row.header.cpi)}</td>
                                <td className={text}>{source(row)}</td>
                                <td className={text} data-noprint="">
                                    <button type="button" className={styles.link} onClick={(event) => { event.stopPropagation(); onOpen(row.id); }}>{labels.open}</button>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};

interface TaskDetailProps {
    tasks: EvmTask[];
    unit: UnitMode;
    title: string;
    outsideTitle: string;
    outsideNone: string;
    columns: { wbs: string; task: string; bac: string; percent: string; pv: string; ev: string; ac: string; cv: string; sv: string };
    money: (value: number | null) => string;
    hours: (value: number | null) => string;
    percent: (value: number | null) => string;
}

export const TaskDetail: React.FC<TaskDetailProps> = ({ tasks, unit, title, outsideTitle, outsideNone, columns, money, hours, percent }) => {
    const styles = useStyles();
    const amount = unit === "hours" ? hours : money;
    const ordered = [...tasks].filter((task) => !task.outsideBaseline).sort((a, b) => compareWbs(a.wbs, b.wbs));
    const outside = tasks.filter((task) => task.outsideBaseline);
    const outsideTotal = outside.reduce((sum, task) => sum + (task.ac ?? 0), 0);
    const headers = unit === "hours"
        ? [columns.wbs, columns.task, columns.bac, columns.percent, columns.pv, columns.ev, columns.ac, columns.cv, columns.sv]
        : [columns.wbs, columns.task, columns.bac, columns.percent, columns.pv, columns.ev, columns.ac, columns.cv, columns.sv];
    const negatives = ordered.map((task) => {
        const cv = unit === "hours" ? taskCvHours(task) : taskCv(task);
        const sv = unit === "hours" ? taskSvHours(task) : taskSv(task);
        return [false, false, false, false, false, false, false, cv !== null && cv < 0, sv !== null && sv < 0];
    });
    const body = ordered.map((task) => unit === "hours"
        ? [task.wbs || "—", task.name || "—", amount(task.bacHours), percent(task.percent), amount(task.pvHours), amount(task.evHours), amount(task.acHours), hours(taskCvHours(task)), hours(taskSvHours(task))]
        : [task.wbs || "—", task.name || "—", amount(task.bac), percent(task.percent), amount(task.pv), amount(task.ev), amount(task.ac), money(taskCv(task)), money(taskSv(task))]);
    return (
        <div>
            <h3 className={styles.title}>{title}</h3>
            {body.length === 0 ? <p className={styles.empty}>—</p> : <Grid columns={headers.map((label) => ({ key: label, label, numeric: label !== columns.wbs && label !== columns.task, fit: label === columns.wbs }))} rows={body} negative={negatives} />}
            <h3 className={styles.title}>{outsideTitle}</h3>
            {outside.length === 0 ? <p className={styles.empty}>{outsideNone}</p> : (
                <Grid
                    columns={[{ key: "task", label: columns.task }, { key: "ac", label: columns.ac, numeric: true }]}
                    rows={[...outside.map((task) => [task.name || "—", money(task.ac)]), [outsideTitle, money(outsideTotal)]]}
                />
            )}
        </div>
    );
};

interface EvolutionTableProps {
    rows: EvolutionRow[];
    labels: { month: string; pv: string; ev: string; ac: string; cv: string; sv: string; cpi: string; spi: string };
    empty: string;
    month: (value: string) => string;
    amount: (value: number | null) => string;
    variance: (value: number | null) => string;
    index: (value: number | null) => string;
    tone: (row: EvolutionRow, key: "cv" | "sv" | "cpi" | "spi") => Rag;
}

export const EvolutionTable: React.FC<EvolutionTableProps> = ({ rows, labels, empty, month, amount, variance, index, tone }) => {
    const styles = useStyles();
    const columns: Column[] = [
        { key: "month", label: labels.month, fit: true },
        { key: "pv", label: labels.pv, numeric: true },
        { key: "ev", label: labels.ev, numeric: true },
        { key: "ac", label: labels.ac, numeric: true },
        { key: "cv", label: labels.cv, numeric: true },
        { key: "sv", label: labels.sv, numeric: true },
        { key: "cpi", label: labels.cpi, numeric: true },
        { key: "spi", label: labels.spi, numeric: true },
    ];
    const head = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", styles.fit].join(" ").trim();
    const numeric = `${styles.td} ${styles.num} ${styles.fit}`;
    const colored = (row: EvolutionRow, key: "cv" | "sv" | "cpi" | "spi"): React.CSSProperties | undefined => {
        const rag = tone(row, key);
        return rag === "neutral" ? undefined : { color: toneColor(rag), fontWeight: 600 };
    };
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((column) => <th key={column.key} className={head(column)}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.length === 0 ? (
                        <tr><td className={`${styles.td} ${styles.empty}`} colSpan={columns.length}>{empty}</td></tr>
                    ) : rows.map((row) => (
                        <tr key={row.month}>
                            <td className={`${styles.td} ${styles.fit}`}>{month(row.month)}</td>
                            <td className={numeric}>{amount(row.pv)}</td>
                            <td className={numeric}>{amount(row.ev)}</td>
                            <td className={numeric}>{amount(row.ac)}</td>
                            <td className={numeric} style={colored(row, "cv")}>{variance(row.cv)}</td>
                            <td className={numeric} style={colored(row, "sv")}>{variance(row.sv)}</td>
                            <td className={numeric} style={colored(row, "cpi")}>{index(row.cpi)}</td>
                            <td className={numeric} style={colored(row, "spi")}>{index(row.spi)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

export const TextButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => {
    const styles = useStyles();
    return <button type="button" className={styles.link} onClick={onClick}>{label}</button>;
};
