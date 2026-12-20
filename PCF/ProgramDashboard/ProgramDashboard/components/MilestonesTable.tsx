import * as React from "react";
import { Switch, makeStyles } from "@fluentui/react-components";
import { fill } from "../metrics";
import { MilestoneRow, MilestoneStatus, countMilestones, isDelayed, statusRank, statusTone } from "../programSchedule";
import { formatDay } from "./format";
import { palette, toneBackground, toneColor } from "./palette";

export interface MilestonesTableProps {
    milestones: MilestoneRow[];
    locale: string;
    getString: (key: string) => string;
    /** Print mode: every milestone, no toggle and no sorting controls. */
    print?: boolean;
    /** Portfolio mode: program name by project id; adds the Program column. Undefined in program mode. */
    programNames?: ReadonlyMap<string, string>;
}

type SortKey = "project" | "program" | "milestone" | "baseline" | "forecast" | "deviation" | "status";
type SortDirection = "asc" | "desc";

const STATUS_LABELS: Record<MilestoneStatus, string> = {
    onTime: "StatusOnTime",
    late: "StatusLate",
    atRisk: "StatusAtRisk",
    overdue: "StatusOverdue",
    completed: "StatusCompleted",
    noBaseline: "StatusNoBaseline",
};

const useStyles = makeStyles({
    header: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "8px" },
    title: { margin: 0, fontSize: "16px", fontWeight: 600 },
    counter: { color: palette.textMuted, fontSize: "13px" },
    wrap: { overflowX: "auto", marginTop: "8px" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "13px", tableLayout: "fixed" },
    projectCell: { maxWidth: "28%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
    plain: { whiteSpace: "nowrap" },
    th: {
        textAlign: "start", padding: "6px 8px", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`,
        whiteSpace: "nowrap", cursor: "pointer", userSelect: "none", fontWeight: 600,
    },
    td: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}` },
    num: { textAlign: "end", whiteSpace: "nowrap" },
    pill: { display: "inline-block", padding: "1px 8px", borderRadius: "10px", fontSize: "12px", whiteSpace: "nowrap" },
});

/** "+91 d" for a delay, "on time" when the forecast is not after the baseline, the dash without baseline. */
export function deviationText(row: MilestoneRow, getString: (key: string) => string): string {
    if (row.deviationDays === null) return getString("Dash");
    return row.deviationDays <= 0 ? getString("DeviationOnTime") : fill(getString("DeviationDays"), String(row.deviationDays));
}

function compareBy(key: SortKey, a: MilestoneRow, b: MilestoneRow, programOf: (row: MilestoneRow) => string): number {
    switch (key) {
        case "project": return a.projectIndex - b.projectIndex;
        case "program": return programOf(a).localeCompare(programOf(b));
        case "milestone": return a.name.localeCompare(b.name);
        case "baseline": return (a.baselineDate ?? "9999").localeCompare(b.baselineDate ?? "9999");
        case "deviation": return (a.deviationDays ?? Number.MAX_SAFE_INTEGER) - (b.deviationDays ?? Number.MAX_SAFE_INTEGER);
        case "status": return statusRank(a.status) - statusRank(b.status);
        default: return a.forecastDate.localeCompare(b.forecastDate);
    }
}

export const MilestonesTable: React.FC<MilestonesTableProps> = ({ milestones, locale, getString, print = false, programNames }) => {
    const styles = useStyles();
    const [onlyDelayed, setOnlyDelayed] = React.useState(false);
    const [sort, setSort] = React.useState<{ key: SortKey; direction: SortDirection }>({ key: "forecast", direction: "asc" });
    const counts = React.useMemo(() => countMilestones(milestones), [milestones]);
    const programOf = React.useCallback((row: MilestoneRow): string => programNames?.get(row.projectId) ?? "", [programNames]);
    const rows = React.useMemo(() => {
        const factor = sort.direction === "asc" ? 1 : -1;
        const visible = onlyDelayed && !print ? milestones.filter(isDelayed) : milestones;
        return [...visible].sort((a, b) => (
            factor * compareBy(sort.key, a, b, programOf) || a.forecastDate.localeCompare(b.forecastDate) || a.projectIndex - b.projectIndex
        ));
    }, [milestones, onlyDelayed, print, sort, programOf]);

    if (milestones.length === 0) return <p>{getString("NoMilestones")}</p>;

    const dash = getString("Dash");
    const toggle = (key: SortKey): void => setSort((current) => ({
        key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
    }));
    const arrow = (key: SortKey): string => (sort.key === key ? (sort.direction === "asc" ? " ▲" : " ▼") : "");
    const ariaSort = (key: SortKey): "ascending" | "descending" | "none" => (
        sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"
    );
    const columns: { key: SortKey; label: string; numeric: boolean }[] = [
        { key: "project", label: "ColProject", numeric: false },
        ...(programNames ? [{ key: "program" as SortKey, label: "ColProgram", numeric: false }] : []),
        { key: "milestone", label: "ColMilestone", numeric: false },
        { key: "baseline", label: "ColBaseline", numeric: true },
        { key: "forecast", label: "ColForecast", numeric: true },
        { key: "deviation", label: "ColMsDeviation", numeric: true },
        { key: "status", label: "ColStatus", numeric: false },
    ];

    return (
        <div>
            <div className={styles.header}>
                <div>
                    <h3 className={styles.title}>{getString("MilestonesTitle")}</h3>
                    <span className={styles.counter}>
                        {fill(getString("MilestoneCounter"), String(counts.total), String(counts.delayed), String(counts.overdue))}
                    </span>
                </div>
                {print ? null : (
                    <Switch checked={onlyDelayed} label={getString("OnlyDelayed")} onChange={(_, data) => setOnlyDelayed(data.checked)} />
                )}
            </div>
            <div className={styles.wrap}>
                <table className={styles.table}>
                    <colgroup>
                        <col style={{ width: programNames ? "20%" : "28%" }} />
                        {programNames ? <col style={{ width: "16%" }} /> : null}
                        <col />
                        <col style={{ width: "110px" }} />
                        <col style={{ width: "110px" }} />
                        <col style={{ width: "100px" }} />
                        <col style={{ width: "120px" }} />
                    </colgroup>
                    <thead>
                        <tr>
                            {columns.map((column) => (
                                <th
                                    key={column.key}
                                    className={`${styles.th} ${column.numeric ? styles.num : ""}`}
                                    aria-sort={ariaSort(column.key)}
                                    onClick={print ? undefined : () => toggle(column.key)}
                                >
                                    {getString(column.label)}{print ? "" : arrow(column.key)}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => {
                            const tone = statusTone(row.status, row.completedLate);
                            return (
                                <tr key={row.id}>
                                    <td className={`${styles.td} ${styles.projectCell}`} title={row.projectName || getString("Unnamed")}>
                                        {row.projectName || getString("Unnamed")}
                                    </td>
                                    {programNames ? (
                                        <td className={`${styles.td} ${styles.projectCell}`} title={programOf(row)}>{programOf(row)}</td>
                                    ) : null}
                                    <td className={styles.td}>{row.name || getString("Unnamed")}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{formatDay(locale, row.baselineDate, dash)}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{formatDay(locale, row.forecastDate, dash)}</td>
                                    <td className={`${styles.td} ${styles.num}`}>{deviationText(row, getString)}</td>
                                    <td className={`${styles.td} ${styles.plain}`}>
                                        <span
                                            className={styles.pill}
                                            style={{
                                                color: toneColor(tone),
                                                backgroundColor: tone === "neutral" ? palette.headerBg : toneBackground(tone),
                                            }}
                                        >
                                            {getString(STATUS_LABELS[row.status])}
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
};
