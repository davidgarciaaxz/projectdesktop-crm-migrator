import * as React from "react";
import { Button, tokens } from "@fluentui/react-components";
import { ChevronDown16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { Formatters, PivotData, PivotNode, Translate, format, groupColor } from "../model";

interface PivotTableProps {
    pivot: PivotData;
    fmt: Formatters;
    t: Translate;
    /** Adds the total hours column and the hours of each cell to its tooltip (professional category grouping). */
    showHours: boolean;
}

type Column =
    | { type: "month"; year: number; month: number }
    | { type: "year"; year: number }
    | { type: "total" }
    | { type: "hours" };

const cellBase: React.CSSProperties = { padding: "4px 10px", textAlign: "right", whiteSpace: "nowrap", borderBottom: `1px solid ${tokens.colorNeutralStroke2}` };
const stickyBase: React.CSSProperties = { position: "sticky", left: 0, zIndex: 1, background: tokens.colorNeutralBackground1, textAlign: "left" };

export const PivotTable: React.FC<PivotTableProps> = ({ pivot, fmt, t, showHours }) => {
    const [expandedYears, setExpandedYears] = React.useState<number[]>([]);
    const [collapsedGroups, setCollapsedGroups] = React.useState<string[]>([]);
    const monthNames = t("monthsShort").split(",");

    const toggle = (list: number[] | string[], value: number | string): number[] | string[] =>
        (list as (number | string)[]).includes(value) ? (list as (number | string)[]).filter((v) => v !== value) as never : [...list, value] as never;

    const columns: Column[] = [];
    pivot.years.forEach((year) => {
        if (expandedYears.includes(year)) {
            for (let month = 0; month < 12; month++) columns.push({ type: "month", year, month });
        }
        columns.push({ type: "year", year });
    });
    columns.push({ type: "total" });
    if (showHours) columns.push({ type: "hours" });

    const valueOf = (node: PivotNode, col: Column): number | undefined => {
        if (col.type === "month") return node.months[col.year * 12 + col.month];
        if (col.type === "year") return node.years[col.year];
        if (col.type === "hours") return node.hours === 0 ? undefined : node.hours;
        return node.total;
    };

    const hoursOf = (node: PivotNode, col: Column): number => {
        if (col.type === "month") return node.hoursMonths[col.year * 12 + col.month] ?? 0;
        if (col.type === "year") return node.hoursYears[col.year] ?? 0;
        return node.hours;
    };

    const tooltip = (node: PivotNode, col: Column, value: number): string => {
        const hours = hoursOf(node, col);
        return showHours && hours !== 0 ? `${fmt.money2(value)} · ${format(t("hoursValue"), fmt.hours(hours))}` : fmt.money2(value);
    };

    const renderCells = (node: PivotNode, bold: boolean): React.ReactNode[] =>
        columns.map((col, i) => {
            const value = valueOf(node, col);
            const isSummary = col.type !== "month";
            const style: React.CSSProperties = { ...cellBase, fontWeight: bold || isSummary ? 600 : 400 };
            if (value === undefined) {
                return <td key={i} style={{ ...style, color: tokens.colorNeutralForeground4 }}>—</td>;
            }
            if (col.type === "hours") return <td key={i} style={style}>{fmt.hours(value)}</td>;
            return <td key={i} style={style} title={tooltip(node, col, value)}>{fmt.money0(value)}</td>;
        });

    const renderHeader = (col: Column, i: number): React.ReactNode => {
        const base: React.CSSProperties = { ...cellBase, fontWeight: 600, background: tokens.colorNeutralBackground3 };
        if (col.type === "month") {
            return <th key={i} style={{ ...base, fontWeight: 400 }}>{`${monthNames[col.month]} ${String(col.year).slice(2)}`}</th>;
        }
        if (col.type === "total") return <th key={i} style={base}>{t("total")}</th>;
        if (col.type === "hours") return <th key={i} style={base}>{t("colHours")}</th>;
        const expanded = expandedYears.includes(col.year);
        const label = format(t(expanded ? "collapseYear" : "expandYear"), col.year);
        return (
            <th key={i} style={base}>
                <Button
                    appearance="transparent"
                    size="small"
                    icon={expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    title={label}
                    aria-label={label}
                    aria-expanded={expanded}
                    onClick={() => setExpandedYears(toggle(expandedYears, col.year) as number[])}
                >
                    {col.year}
                </Button>
            </th>
        );
    };

    const rows: React.ReactNode[] = [];
    pivot.roots.forEach((root, rootIndex) => {
        const hasChildren = root.children.length > 0;
        const collapsed = collapsedGroups.includes(root.key);
        rows.push(
            <tr key={root.key}>
                <td style={{ ...cellBase, ...stickyBase, fontWeight: 600 }}>
                    {hasChildren ? (
                        <Button
                            appearance="transparent"
                            size="small"
                            icon={collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                            title={t(collapsed ? "expandGroup" : "collapseGroup")}
                            aria-label={t(collapsed ? "expandGroup" : "collapseGroup")}
                            aria-expanded={!collapsed}
                            onClick={() => setCollapsedGroups(toggle(collapsedGroups, root.key) as string[])}
                        />
                    ) : (
                        <span style={{ display: "inline-block", width: 28 }} />
                    )}
                    <span style={{ display: "inline-block", width: 10, height: 10, background: groupColor(rootIndex), marginRight: 6 }} />
                    {root.label}
                </td>
                {renderCells(root, true)}
            </tr>
        );
        if (!collapsed) {
            root.children.forEach((child) => {
                rows.push(
                    <tr key={child.key}>
                        <td style={{ ...cellBase, ...stickyBase, paddingLeft: 52 }}>{child.label}</td>
                        {renderCells(child, false)}
                    </tr>
                );
            });
        }
    });

    return (
        <div style={{ overflowX: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: 4 }}>
            <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 13, minWidth: "100%" }}>
                <thead>
                    <tr>
                        <th style={{ ...cellBase, ...stickyBase, background: tokens.colorNeutralBackground3 }} />
                        {columns.map(renderHeader)}
                    </tr>
                </thead>
                <tbody>
                    {rows}
                    <tr>
                        <td style={{ ...cellBase, ...stickyBase, fontWeight: 700, background: tokens.colorNeutralBackground3 }}>{t("total")}</td>
                        {renderCells(pivot.totalRow, true)}
                    </tr>
                </tbody>
            </table>
        </div>
    );
};
