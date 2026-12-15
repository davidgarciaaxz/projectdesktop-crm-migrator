import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { EvmTask, SnapshotHeader, UnitMode, compareWbs, taskCv, taskSv, taskSvHours } from "../metrics";
import { palette } from "./palette";

const useStyles = makeStyles({
    wrap: { width: "100%", overflowX: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    head: { backgroundColor: palette.navy, color: "#fff", textAlign: "left" },
    th: { padding: "7px 8px", fontWeight: 600, whiteSpace: "nowrap" },
    td: { padding: "6px 8px", borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: palette.line, verticalAlign: "top" },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    row: { cursor: "pointer" },
    selected: { backgroundColor: palette.soft },
    empty: { color: palette.muted, fontSize: "13px", margin: "8px 0" },
    title: { margin: "12px 0 6px", color: palette.navy, fontSize: "13px", fontWeight: 700 },
    link: { background: "none", border: "none", color: palette.teal, cursor: "pointer", fontWeight: 700, padding: 0 },
});

interface Column {
    key: string;
    label: string;
    numeric?: boolean;
}

function Grid({ columns, rows }: { columns: Column[]; rows: string[][] }): JSX.Element {
    const styles = useStyles();
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((column) => <th key={column.key} className={styles.th}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row, index) => (
                        <tr key={index}>
                            {row.map((cell, cellIndex) => (
                                <td key={columns[cellIndex].key} className={columns[cellIndex].numeric ? `${styles.td} ${styles.num}` : styles.td}>{cell}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export const BoardTable: React.FC<{ rows: string[][]; columns: string[]; empty: string }> = ({ rows, columns, empty }) => {
    const styles = useStyles();
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    return <Grid columns={columns.map((label, index) => ({ key: label, label, numeric: index === 2 }))} rows={rows} />;
};

interface SnapshotTableProps {
    rows: SnapshotHeader[];
    selectedId: string | null;
    labels: { month: string; cutoff: string; baseline: string; pv: string; ev: string; ac: string; spi: string; cpi: string; source: string };
    month: (value: string | null) => string;
    day: (value: string | null) => string;
    money: (value: number | null) => string;
    index: (value: number | null) => string;
    source: (row: SnapshotHeader) => string;
    onSelect: (id: string) => void;
}

export const SnapshotTable: React.FC<SnapshotTableProps> = ({ rows, selectedId, labels, month, day, money, index, source, onSelect }) => {
    const styles = useStyles();
    const columns = [labels.month, labels.cutoff, labels.baseline, labels.pv, labels.ev, labels.ac, labels.spi, labels.cpi, labels.source];
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((label) => <th key={label} className={styles.th}>{label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr
                            key={row.id}
                            className={row.id === selectedId ? `${styles.row} ${styles.selected}` : styles.row}
                            onClick={() => onSelect(row.id)}
                            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(row.id); } }}
                            tabIndex={0}
                        >
                            <td className={styles.td}>{month(row.header.reportingMonth)}</td>
                            <td className={styles.td}>{day(row.header.cutoffDate)}</td>
                            <td className={styles.td}>{row.header.baselineName || "—"}</td>
                            <td className={`${styles.td} ${styles.num}`}>{money(row.header.pv)}</td>
                            <td className={`${styles.td} ${styles.num}`}>{money(row.header.ev)}</td>
                            <td className={`${styles.td} ${styles.num}`}>{money(row.header.ac)}</td>
                            <td className={`${styles.td} ${styles.num}`}>{index(row.header.spi)}</td>
                            <td className={`${styles.td} ${styles.num}`}>{index(row.header.cpi)}</td>
                            <td className={styles.td}>{source(row)}</td>
                        </tr>
                    ))}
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
        ? [columns.wbs, columns.task, columns.bac, columns.percent, columns.pv, columns.ev, columns.ac, columns.sv]
        : [columns.wbs, columns.task, columns.bac, columns.percent, columns.pv, columns.ev, columns.ac, columns.cv, columns.sv];
    const body = ordered.map((task) => unit === "hours"
        ? [task.wbs || "—", task.name || "—", amount(task.bacHours), percent(task.percent), amount(task.pvHours), amount(task.evHours), amount(task.acHours), hours(taskSvHours(task))]
        : [task.wbs || "—", task.name || "—", amount(task.bac), percent(task.percent), amount(task.pv), amount(task.ev), amount(task.ac), money(taskCv(task)), money(taskSv(task))]);
    return (
        <div>
            <h3 className={styles.title}>{title}</h3>
            {body.length === 0 ? <p className={styles.empty}>—</p> : <Grid columns={headers.map((label) => ({ key: label, label, numeric: label !== columns.wbs && label !== columns.task }))} rows={body} />}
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

export const TextButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => {
    const styles = useStyles();
    return <button type="button" className={styles.link} onClick={onClick}>{label}</button>;
};
