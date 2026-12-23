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
    td: {
        padding: "6px 8px",
        borderBottomWidth: "1px",
        borderBottomStyle: "solid",
        borderBottomColor: palette.border,
        verticalAlign: "top",
        color: palette.text,
    },
    bold: { fontWeight: 700, backgroundColor: palette.soft },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
    sortButton: {
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        color: "inherit",
        font: "inherit",
        fontWeight: 600,
        cursor: "pointer",
        whiteSpace: "nowrap",
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
});

export interface Column {
    key: string;
    label: string;
    numeric?: boolean;
    /** Fixed width in pixels. Optional: the columns without width share the rest. */
    width?: number;
}

export interface GridRow {
    key: string;
    cells: string[];
    /** Rich content per column shown instead of the plain text of `cells`. */
    nodes?: (React.ReactNode | null)[];
    bold?: boolean;
}

export interface SortState {
    column: number;
    descending: boolean;
}

interface SortableGridProps {
    columns: Column[];
    rows: GridRow[];
    empty: string;
    sort: SortState | null;
    onSort: (column: number) => void;
}

/** Table with sortable headers. Sorting is decided by the caller: it receives the rows already in the order to show. */
export const SortableGrid: React.FC<SortableGridProps> = ({ columns, rows, empty, sort, onSort }) => {
    const styles = useStyles();
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    const headClass = (column: Column): string => [styles.th, column.numeric ? styles.thNum : ""].join(" ").trim();
    const cellClass = (column: Column, bold: boolean | undefined): string => [
        styles.td, column.numeric ? styles.num : "", bold ? styles.bold : "",
    ].join(" ").trim();
    const ariaSort = (index: number): "ascending" | "descending" | "none" => {
        if (!sort || sort.column !== index) return "none";
        return sort.descending ? "descending" : "ascending";
    };
    return (
        <div className={styles.wrap}>
            <table className={styles.table} style={{ tableLayout: "fixed" }}>
                <colgroup>
                    {columns.map((column) => <col key={column.key} style={column.width ? { width: `${column.width}px` } : undefined} />)}
                </colgroup>
                <thead className={styles.head}>
                    <tr>
                        {columns.map((column, index) => (
                            <th key={column.key} className={headClass(column)} style={{ whiteSpace: "normal" }} aria-sort={ariaSort(index)}>
                                <button
                                    type="button"
                                    className={styles.sortButton}
                                    style={{ whiteSpace: "normal", textAlign: "inherit" }}
                                    onClick={() => onSort(index)}
                                >
                                    {column.label}{sort && sort.column === index ? (sort.descending ? " ▼" : " ▲") : ""}
                                </button>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.key}>
                            {row.cells.map((cell, cellIndex) => (
                                <td key={columns[cellIndex].key} className={cellClass(columns[cellIndex], row.bold)}>
                                    {row.nodes?.[cellIndex] ?? cell}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};
