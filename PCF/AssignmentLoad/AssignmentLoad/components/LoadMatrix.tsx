import * as React from "react";
import { mergeClasses } from "@fluentui/react-components";
import { GetString } from "../models";
import { EPSILON } from "../workload/compute";
import { GridWindow, PeriodCell, ResourceRow, todayKey } from "../matrix/matrix";
import { formatHours, formatNumber, formatPercent, formatRange, lastDayOf, periodSubtitle, periodTitle, template } from "./format";
import { FLAG_COLORS, LEVEL_COLORS, OTHER_PROJECTS_COLOR, THIS_PROJECT_COLOR, useStyles } from "./styles";

export type Unit = "percent" | "hours";

export interface LoadMatrixProps {
    rows: ResourceRow[];
    grid: GridWindow;
    unit: Unit;
    getString: GetString;
    locale: string;
    onSelect: (row: ResourceRow, cell: PeriodCell) => void;
}

/** Widths of the stacked bar: relative to capacity, or to the load when it is above capacity (or there is no capacity). */
function barWidths(cell: PeriodCell): { own: number; other: number } {
    const base = Math.max(cell.capacity, cell.load);
    if (base <= 0) return { own: 0, other: 0 };
    return { own: (cell.thisLoad / base) * 100, other: (cell.otherLoad / base) * 100 };
}

export const LoadMatrix: React.FC<LoadMatrixProps> = (props) => {
    const { rows, grid, unit, getString, locale, onSelect } = props;
    const styles = useStyles();
    const today = todayKey();
    const hours = (value: number): string => formatHours(value, locale, getString);

    const cellText = (cell: PeriodCell): string => {
        if (cell.load <= EPSILON) return "—";
        if (unit === "hours" || cell.ratio === undefined) return hours(cell.load);
        return formatPercent(cell.ratio, locale);
    };

    const cellTip = (row: ResourceRow, cell: PeriodCell): string => {
        const lines = [
            `${row.member.name} · ${formatRange(cell.period.start, lastDayOf(cell.period), locale)}`,
            `${getString("capacity")}: ${hours(cell.capacity)}`,
            `${getString("load")}: ${hours(cell.load)}${cell.ratio === undefined ? "" : ` (${formatPercent(cell.ratio, locale)})`}`,
            `${getString("legendThis")}: ${hours(cell.thisLoad)}`,
            row.member.generic ? getString("genericTip") : `${getString("legendOther")}: ${hours(cell.otherLoad)}`,
        ];
        if (cell.unbooked > EPSILON) lines.push(`${getString("kpiUnbooked")}: ${hours(cell.unbooked)}`);
        if (cell.load > EPSILON && cell.capacity <= 0) lines.push(getString("noCapacity"));
        lines.push(getString("cellOpen"));
        return lines.join("\n");
    };

    const renderCell = (row: ResourceRow, cell: PeriodCell): React.ReactElement => {
        const colors = LEVEL_COLORS[cell.level];
        const widths = barWidths(cell);
        const hasLoad = cell.load > EPSILON;
        return (
            <td key={cell.period.start} className={styles.td}>
                <button type="button" className={styles.cell} title={cellTip(row, cell)} onClick={() => onSelect(row, cell)}>
                    <span className={styles.value} style={{ backgroundColor: colors.background, color: colors.color }}>
                        {cellText(cell)}
                        {cell.unbooked > EPSILON && (
                            <span className={styles.flag} style={FLAG_COLORS.unbooked}>{getString("flagUnbooked")}</span>
                        )}
                        {cell.otherLoad > EPSILON && (
                            <span className={styles.flag} style={FLAG_COLORS.other}>{template(getString("flagOther"), formatNumber(cell.otherLoad, locale, 0))}</span>
                        )}
                    </span>
                    {hasLoad && (
                        <span className={styles.stack} aria-hidden="true">
                            <span style={{ width: `${widths.own}%`, backgroundColor: THIS_PROJECT_COLOR }} />
                            <span style={{ width: `${widths.other}%`, backgroundColor: OTHER_PROJECTS_COLOR }} />
                        </span>
                    )}
                </button>
            </td>
        );
    };

    const renderRow = (row: ResourceRow): React.ReactElement => {
        const category = row.member.category ?? "—";
        const capacity = template(getString("capacityWeek"), formatNumber(row.weeklyCapacity, locale));
        return (
            <tr key={row.member.id}>
                <th scope="row" className={styles.nameCell} style={{ textAlign: "left", fontWeight: "normal" }}>
                    <span className={styles.name} title={row.member.name}>
                        {row.member.name}
                        {row.member.generic && <span className={styles.generic}> {getString("generic")}</span>}
                    </span>
                    <span className={styles.sub}>
                        {category} · {capacity}
                        {row.load.capacitySource === "standard" && <> · {getString("capacityStandardShort")}</>}
                        {row.capacityMissing && <span className={styles.alert}> · ⚠ {getString("noCalendarShort")}</span>}
                    </span>
                </th>
                {row.cells.map((cell) => renderCell(row, cell))}
                <td className={styles.totalCell}>
                    <strong>{hours(row.thisTotal)}</strong>
                    {!row.member.generic && <span className={styles.sub}>{template(getString("otherTotal"), formatNumber(row.otherTotal, locale))}</span>}
                </td>
            </tr>
        );
    };

    return (
        <div className={styles.scroller}>
            <table className={styles.table}>
                <thead>
                    <tr>
                        <th className={mergeClasses(styles.th, styles.thName)}>{getString("colResource")}</th>
                        {grid.periods.map((period) => {
                            const current = today >= period.start && today < period.end;
                            const subtitle = periodSubtitle(period, grid, locale);
                            return (
                                <th key={period.start} className={mergeClasses(styles.th, current && styles.thToday)}
                                    title={formatRange(period.start, lastDayOf(period), locale)}>
                                    {periodTitle(period, grid, locale, getString)}
                                    {subtitle && <span className={styles.thSub}>{subtitle}</span>}
                                </th>
                            );
                        })}
                        <th className={styles.th}>{getString("colTotal")}</th>
                    </tr>
                </thead>
                <tbody>{rows.map(renderRow)}</tbody>
            </table>
        </div>
    );
};
