import * as React from "react";
import { makeStyles, tokens } from "@fluentui/react-components";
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
        ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
        ":focus-visible": { backgroundColor: palette.soft, outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
    negative: { color: palette.bad },
    link: { color: tokens.colorBrandForegroundLink },
    underline: { textDecorationLine: "underline" },
    num: { textAlign: "right", whiteSpace: "nowrap" },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "8px 0" },
    more: { color: palette.textMuted, fontSize: "12px", margin: "6px 8px 0" },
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
    linkButton: {
        padding: 0,
        border: "none",
        backgroundColor: "transparent",
        font: "inherit",
        textAlign: "left",
        cursor: "pointer",
        color: tokens.colorBrandForegroundLink,
        ":hover": { textDecorationLine: "underline" },
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.tealText },
    },
});

export interface Column {
    key: string;
    label: string;
    numeric?: boolean;
    fit?: boolean;
    /** Fixed width in pixels. Optional: without it the column keeps its automatic width. */
    width?: number;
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
    const [hoveredRow, setHoveredRow] = React.useState<number | null>(null);
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    const headClass = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    const cellClass = (column: Column): string => [styles.td, column.numeric ? styles.num : "", column.fit || column.numeric ? styles.fit : ""].join(" ").trim();
    const linkClass = (column: Column, index: number): string => {
        if (!onOpen || !ids?.[index] || column.key !== "task") return "";
        return hoveredRow === index ? `${styles.link} ${styles.underline}` : styles.link;
    };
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
                            onMouseEnter={open ? () => setHoveredRow(index) : undefined}
                            onMouseLeave={open ? () => setHoveredRow(null) : undefined}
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
                                    className={[cellClass(columns[cellIndex]), negative?.[index]?.[cellIndex] ? styles.negative : "", linkClass(columns[cellIndex], index)].join(" ").trim()}
                                    data-link={open && columns[cellIndex].key === "task" ? "true" : undefined}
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

export interface SortableRow {
    cells: string[];
    /** Value each column sorts by. Null sorts last whatever the direction. */
    sortKeys: (string | number | null)[];
    /** Record to open when the cell of that column is clicked. Null when the cell is plain text. */
    openIds: (string | null)[];
    /** Optional rich content per column shown instead of the plain text of `cells` (which still feeds the accessible name). */
    nodes?: (React.ReactNode | null)[];
}

interface SortableGridProps {
    columns: Column[];
    rows: SortableRow[];
    empty: string;
    onOpen: (id: string) => void;
}

function compareKeys(a: string | number, b: string | number): number {
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Table with sortable headers (click to sort, click again to reverse) and cells that open a record in a new tab. */
export const SortableGrid: React.FC<SortableGridProps> = ({ columns, rows, empty, onOpen }) => {
    const styles = useStyles();
    const [sort, setSort] = React.useState<{ column: number; descending: boolean } | null>(null);
    const ordered = React.useMemo(() => {
        if (!sort) return rows;
        const direction = sort.descending ? -1 : 1;
        return [...rows].sort((a, b) => {
            const left = a.sortKeys[sort.column];
            const right = b.sortKeys[sort.column];
            if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
            return direction * compareKeys(left, right);
        });
    }, [rows, sort]);
    if (rows.length === 0) return <p className={styles.empty}>{empty}</p>;
    // With fixed column widths the table uses a fixed layout: the columns without width share the rest equally.
    const fixed = columns.some((column) => column.width !== undefined);
    const shrink = (column: Column): string => (!fixed && (column.fit || column.numeric) ? styles.fit : "");
    const headClass = (column: Column): string => [styles.th, column.numeric ? styles.thNum : "", shrink(column)].join(" ").trim();
    const cellClass = (column: Column): string => [styles.td, column.numeric ? styles.num : "", shrink(column)].join(" ").trim();
    const toggle = (column: number): void => {
        setSort((current) => (current && current.column === column ? { column, descending: !current.descending } : { column, descending: false }));
    };
    const ariaSort = (index: number): "ascending" | "descending" | "none" => {
        if (!sort || sort.column !== index) return "none";
        return sort.descending ? "descending" : "ascending";
    };
    return (
        <div className={styles.wrap}>
            <table className={styles.table} style={fixed ? { tableLayout: "fixed" } : undefined}>
                {fixed ? (
                    <colgroup>
                        {columns.map((column) => <col key={column.key} style={column.width ? { width: `${column.width}px` } : undefined} />)}
                    </colgroup>
                ) : null}
                <thead className={styles.head}>
                    <tr>
                        {columns.map((column, index) => (
                            <th
                                key={column.key}
                                className={headClass(column)}
                                style={fixed ? { whiteSpace: "normal" } : undefined}
                                aria-sort={ariaSort(index)}
                            >
                                <button
                                    type="button"
                                    className={styles.sortButton}
                                    style={fixed ? { whiteSpace: "normal", textAlign: "inherit" } : undefined}
                                    onClick={() => toggle(index)}
                                >
                                    {column.label}{sort && sort.column === index ? (sort.descending ? " ▼" : " ▲") : ""}
                                </button>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {ordered.map((row, index) => (
                        <tr key={index}>
                            {row.cells.map((cell, cellIndex) => {
                                const id = row.openIds[cellIndex];
                                const content = row.nodes?.[cellIndex] ?? cell;
                                return (
                                    <td
                                        key={columns[cellIndex].key}
                                        className={cellClass(columns[cellIndex])}
                                    >
                                        {id ? <button type="button" className={styles.linkButton} onClick={() => onOpen(id)}>{content}</button> : content}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};
