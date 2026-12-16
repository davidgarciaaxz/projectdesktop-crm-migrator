import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { palette } from "./palette";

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
    clickable: {
        cursor: "pointer",
        ":hover": { backgroundColor: palette.soft },
        ":focus-visible": { backgroundColor: palette.soft, outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
    negative: { color: palette.bad },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
    more: { color: palette.textMuted, fontSize: "12px", margin: "6px 8px 0" },
});

export interface Column {
    key: string;
    label: string;
    numeric?: boolean;
    fit?: boolean;
}

interface GridProps {
    columns: Column[];
    rows: string[][];
    negative?: boolean[][];
    empty: string;
    more?: string;
    /** Record id of each row. With onOpen, a click or Enter on the row opens that record. */
    ids?: string[];
    onOpen?: (id: string) => void;
}

export const Grid: React.FC<GridProps> = ({ columns, rows, negative, empty, more, ids, onOpen }) => {
    const styles = useStyles();
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    const headClass = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    const cellClass = (column: Column): string => [styles.td, column.numeric ? styles.num : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    return (
        <div className={styles.wrap}>
            <table className={styles.table}>
                <thead className={styles.head}>
                    <tr>{columns.map((column) => <th key={column.key} className={headClass(column)}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row, index) => {
                        const id = ids?.[index];
                        const open = onOpen && id ? (): void => onOpen(id) : undefined;
                        return (
                        <tr
                            key={index}
                            className={open ? styles.clickable : undefined}
                            tabIndex={open ? 0 : undefined}
                            onClick={open}
                            onKeyDown={open ? (event) => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    open();
                                }
                            } : undefined}
                        >
                            {row.map((cell, cellIndex) => (
                                <td
                                    key={columns[cellIndex].key}
                                    className={[cellClass(columns[cellIndex]), negative?.[index]?.[cellIndex] ? styles.negative : ""].join(" ").trim()}
                                >
                                    {cell}
                                </td>
                            ))}
                        </tr>
                        );
                    })}
                </tbody>
            </table>
            {more ? <p className={styles.more}>{more}</p> : null}
        </div>
    );
};
