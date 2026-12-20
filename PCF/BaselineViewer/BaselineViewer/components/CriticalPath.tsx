import * as React from "react";
import { MessageBar, MessageBarBody, Switch, makeStyles } from "@fluentui/react-components";
import { BaselineRow } from "../baseline";
import { CpResult } from "../criticalPath";
import { fill, formatDay, formatNumber } from "../util";
import { Gantt, GanttCritical } from "./Gantt";
import { palette } from "./palette";

interface CriticalPathProps {
    result: CpResult;
    /** Every row of the current plan: the scale of the chart does not change with the filter or the folding. */
    rows: BaselineRow[];
    /** Rows to draw: already filtered by "Only critical", folded and searched. */
    shown: BaselineRow[];
    critical: Map<string, GanttCritical>;
    onlyCritical: boolean;
    onOnlyCritical: (value: boolean) => void;
    collapsed: Set<string>;
    searching: boolean;
    query: string;
    onQuery: (value: string) => void;
    onToggle: (key: string) => void;
    onExpandAll: () => void;
    onCollapseAll: () => void;
    getString: (key: string) => string;
    locale: string;
}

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
    cardValue: { margin: "4px 0 0", color: palette.text, fontSize: "20px", fontWeight: 700 },
    panel: {
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderRadius: "8px",
        padding: "10px 12px",
        minWidth: 0,
    },
    filter: { marginBottom: "4px" },
});

/** Slack and critical flag of every row of the view, by row key. Summaries use the values rolled up by the calculation. */
export function criticalByKey(rows: BaselineRow[], result: CpResult): Map<string, GanttCritical> {
    const map = new Map<string, GanttCritical>();
    for (const row of rows) {
        // Keys are "r:<task id>" for a task and "t:<task id>" for a summary of the plan.
        if (!row.key.startsWith("r:") && !row.key.startsWith("t:")) continue;
        const entry = result.tasks.get(row.key.slice(2));
        if (entry) map.set(row.key, { critical: entry.critical, slackDays: entry.slackDays });
    }
    return map;
}

/** Rows that are critical, with the summaries that contain a critical task. */
export function onlyCriticalRows(rows: BaselineRow[], critical: Map<string, GanttCritical>): BaselineRow[] {
    return rows.filter((row) => critical.get(row.key)?.critical === true);
}

export const CriticalPath: React.FC<CriticalPathProps> = ({
    result, rows, shown, critical, onlyCritical, onOnlyCritical, collapsed, searching, query, onQuery, onToggle, onExpandAll, onCollapseAll,
    getString, locale,
}) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const summary = result.summary;
    const cards: { label: string; value: string; color?: string }[] = [
        { label: getString("CpCritical"), value: formatNumber(locale, summary.criticalCount, 0, dash) },
        {
            label: getString("CpDelayed"),
            value: formatNumber(locale, summary.delayedCriticalCount, 0, dash),
            color: summary.delayedCriticalCount > 0 ? palette.critical : undefined,
        },
        { label: getString("CpFinish"), value: formatDay(summary.projectFinish, dash) },
        {
            label: getString("CpLinks"),
            value: `${formatNumber(locale, summary.usedLinks, 0, dash)} / ${formatNumber(locale, summary.ignoredLinks, 0, dash)}`,
        },
    ];

    return (
        <>
            {summary.cycleTasks.length > 0 ? (
                <MessageBar intent="warning">
                    <MessageBarBody>{fill(getString("CpCycles"), summary.cycleTasks.join(", "))}</MessageBarBody>
                </MessageBar>
            ) : null}
            {summary.calendarFallback ? (
                <MessageBar intent="info"><MessageBarBody>{getString("CpCalendarFallback")}</MessageBarBody></MessageBar>
            ) : null}
            {rows.length === 0 ? <MessageBar intent="info"><MessageBarBody>{getString("CpNoTasks")}</MessageBarBody></MessageBar> : null}
            <div className={styles.cards}>
                {cards.map((card) => (
                    <div key={card.label} className={styles.card}>
                        <p className={styles.cardLabel}>{card.label}</p>
                        <p className={styles.cardValue} style={card.color ? { color: card.color } : undefined}>{card.value}</p>
                    </div>
                ))}
            </div>
            {rows.length > 0 ? (
                <div className={styles.panel}>
                    <Switch
                        className={styles.filter}
                        checked={onlyCritical}
                        label={getString("CpOnlyCritical")}
                        onChange={(_, data) => onOnlyCritical(data.checked)}
                    />
                    <Gantt
                        key="critical"
                        rows={shown}
                        allRows={rows}
                        collapsed={collapsed}
                        searching={searching}
                        query={query}
                        onQuery={onQuery}
                        onToggle={onToggle}
                        onExpandAll={onExpandAll}
                        onCollapseAll={onCollapseAll}
                        getString={getString}
                        locale={locale}
                        critical={critical}
                    />
                </div>
            ) : null}
        </>
    );
};
