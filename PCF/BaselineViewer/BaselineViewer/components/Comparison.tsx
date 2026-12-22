import * as React from "react";
import { Button, Switch, makeStyles } from "@fluentui/react-components";
import { CompareFilter, CompareStatus, Comparison as ComparisonData, ComparisonRow } from "../baseline";
import { fill, formatDay, formatNumber } from "../util";
import { Gantt } from "./Gantt";
import { palette, statusColors } from "./palette";

interface ComparisonProps {
    comparison: ComparisonData;
    /** Rows to draw: already filtered by status and, like the other tabs, folded and searched. */
    shown: ComparisonRow[];
    filter: CompareFilter;
    onFilter: (filter: CompareFilter) => void;
    collapsed: Set<string>;
    searching: boolean;
    query: string;
    onQuery: (value: string) => void;
    onToggle: (key: string) => void;
    onExpandAll: () => void;
    onCollapseAll: () => void;
    /** Name of the target (the current plan or a baseline), for the column header and the card. */
    targetName: string;
    planTarget: boolean;
    /** Changes when the baseline or the target changes: the chart starts again. */
    resetKey: string;
    /** Which rule counts the working days. Null while the project calendar loads. */
    calendarNote: string | null;
    /** Shows the cost, hours and EV columns in the left part of the chart. Off by default. */
    showValues: boolean;
    onShowValues: (value: boolean) => void;
    /** True when the PM percent could not be read: the EV column stays empty. */
    percentFailed: boolean;
    getString: (key: string) => string;
    locale: string;
}

const FILTERS: { value: CompareFilter; key: string }[] = [
    { value: "all", key: "CmpFilterAll" },
    { value: "changed", key: "CmpFilterChanged" },
    { value: "late", key: "CmpFilterLate" },
];

const LEGEND: CompareStatus[] = ["early", "same", "slight", "late", "new", "removed"];

const useStyles = makeStyles({
    cards: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px", margin: "12px 0" },
    card: {
        padding: "10px 12px",
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        minWidth: 0,
    },
    cardLabel: {
        margin: 0,
        color: palette.tealText,
        fontSize: "11px",
        fontWeight: 700,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
    },
    cardValue: { margin: "4px 0 0", fontSize: "20px", fontWeight: 700 },
    hint: { margin: "2px 0 0", color: palette.textMuted, fontSize: "11px" },
    panel: {
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        padding: "10px 12px",
        minWidth: 0,
    },
    filters: { display: "flex", gap: "4px", alignItems: "center", marginBottom: "8px" },
    legend: { display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap", marginTop: "8px", fontSize: "12px", color: palette.text },
    legendItem: { display: "inline-flex", gap: "6px", alignItems: "center" },
    legendHint: { margin: "4px 0 0", color: palette.textMuted, fontSize: "11px" },
});

function signed(locale: string, value: number | null, dash: string): string {
    if (value === null) return dash;
    return `${value > 0 ? "+" : ""}${formatNumber(locale, value, 0, dash)}`;
}

export const Comparison: React.FC<ComparisonProps> = ({
    comparison, shown, filter, onFilter, collapsed, searching, query, onQuery, onToggle, onExpandAll, onCollapseAll,
    targetName, planTarget, resetKey, calendarNote, showValues, onShowValues, percentFailed, getString, locale,
}) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const totals = comparison.totals;
    const byKey = React.useMemo(() => new Map(comparison.rows.map((row) => [row.key, row] as const)), [comparison]);
    const statusLabel = React.useCallback(
        (status: CompareStatus): string => getString(`CmpStatus_${status}`),
        [getString],
    );
    const gantt = React.useMemo(
        () => ({
            byKey,
            statusLabel,
            targetHeader: getString(planTarget ? "CmpColFinishCurrent" : "CmpColFinishTarget"),
            showValues,
            // The current plan has no cost per task: the cost deviation is only available against another baseline.
            costAvailable: !planTarget,
        }),
        [byKey, statusLabel, getString, planTarget, showValues],
    );

    const days = totals.endWorkingDays;
    const endColor = days === null || days === 0 ? palette.neutral : days > 0 ? palette.danger : palette.success;
    const targetShort = planTarget ? getString("CmpShortCurrent") : targetName;
    const count = (value: number): string => formatNumber(locale, value, 0, dash);
    const cards: { key: string; label: string; value: string; color: string }[] = [
        { key: "late", label: getString("CmpCardLate"), value: count(totals.late), color: palette.danger },
        { key: "slight", label: getString("CmpCardSlight"), value: count(totals.slight), color: palette.warning },
        { key: "early", label: getString("CmpCardEarly"), value: count(totals.early), color: palette.success },
        { key: "same", label: getString("CmpCardSame"), value: count(totals.same), color: palette.neutral },
        { key: "added", label: getString("CmpCardAddedRemoved"), value: `${count(totals.added)} / ${count(totals.removed)}`, color: palette.brand },
    ];

    return (
        <>
            <div className={styles.cards}>
                <div className={styles.card}>
                    <p className={styles.cardLabel}>{getString("CmpCardEnd")}</p>
                    <p className={styles.cardValue} style={{ color: endColor }}>
                        {days === null ? dash : `${signed(locale, days, dash)} ${getString("CmpDaysUnit")}`}
                    </p>
                    <p className={styles.hint}>
                        {fill(getString("CmpEndHint"), formatDay(totals.baseFinish, dash), targetShort, formatDay(totals.targetFinish, dash))}
                    </p>
                    {totals.endCalendarDays === null ? null : (
                        <p className={styles.hint}>{fill(getString("CmpEndCalendar"), signed(locale, totals.endCalendarDays, dash))}</p>
                    )}
                </div>
                {cards.map((card) => (
                    <div key={card.key} className={styles.card}>
                        <p className={styles.cardLabel}>{card.label}</p>
                        <p className={styles.cardValue} style={{ color: card.color }}>{card.value}</p>
                    </div>
                ))}
            </div>
            <div className={styles.panel}>
                <div className={styles.filters} role="group" aria-label={getString("CmpFilterLabel")}>
                    {FILTERS.map((item) => (
                        <Button
                            key={item.value}
                            size="small"
                            appearance={filter === item.value ? "primary" : "secondary"}
                            aria-pressed={filter === item.value}
                            onClick={() => onFilter(item.value)}
                        >
                            {getString(item.key)}
                        </Button>
                    ))}
                    <Switch
                        checked={showValues}
                        label={getString("CmpShowValues")}
                        onChange={(_, data) => onShowValues(data.checked)}
                    />
                </div>
                <Gantt
                    key={resetKey}
                    rows={shown}
                    allRows={comparison.rows}
                    collapsed={collapsed}
                    searching={searching}
                    query={query}
                    onQuery={onQuery}
                    onToggle={onToggle}
                    onExpandAll={onExpandAll}
                    onCollapseAll={onCollapseAll}
                    getString={getString}
                    locale={locale}
                    compare={gantt}
                />
                <div className={styles.legend}>
                    {LEGEND.map((status) => (
                        <span key={status} className={styles.legendItem}>
                            <span
                                style={{
                                    display: "inline-block",
                                    width: 22,
                                    height: 10,
                                    borderRadius: 2,
                                    boxSizing: "border-box",
                                    backgroundColor: status === "removed" ? palette.baselineBar : statusColors[status],
                                    border: status === "removed" ? `1px dashed ${palette.neutral}` : "none",
                                }}
                            />
                            {statusLabel(status)}
                        </span>
                    ))}
                </div>
                <p className={styles.legendHint}>{fill(getString("CmpLegendHint"), targetName)}</p>
                {calendarNote ? <p className={styles.legendHint}>{calendarNote}</p> : null}
                {showValues && planTarget ? <p className={styles.legendHint}>{getString("CmpCostPlanHint")}</p> : null}
                {showValues && percentFailed ? <p className={styles.legendHint}>{getString("CmpEvUnavailable")}</p> : null}
            </div>
        </>
    );
};
