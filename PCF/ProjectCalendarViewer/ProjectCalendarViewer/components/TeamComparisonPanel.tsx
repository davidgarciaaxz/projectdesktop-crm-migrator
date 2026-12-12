import * as React from "react";
import { GetString, TeamComparison, TeamDifferenceType } from "../models";
import { fillTemplate, formatHours, formatNumber } from "../services/formatting";
import { useCalendarStyles } from "./calendarStyles";

export interface TeamComparisonPanelProps {
    comparison: TeamComparison;
    selectedResourceId: string | undefined;
    onSelect: (resourceId: string | undefined) => void;
    getString: GetString;
    locale: string;
}

const TYPE_KEYS: Record<TeamDifferenceType, string> = {
    notWorking: "diffNotWorking",
    fewerHours: "diffFewerHours",
    moreHours: "diffMoreHours",
    workingOnProjectNonWorkingDay: "diffWorksOnNonWorkingDay",
};

function formatSigned(value: number, locale: string, unit: string): string {
    return `${value > 0 ? "+" : ""}${formatHours(value, locale, unit)}`;
}

export const TeamComparisonPanel: React.FC<TeamComparisonPanelProps> = ({ comparison, selectedResourceId, onSelect, getString, locale }) => {
    const styles = useCalendarStyles();
    const unit = getString("hoursUnit");
    const rows = React.useMemo(
        () => [...comparison.members].sort((left, right) => right.differenceDays - left.differenceDays || left.name.localeCompare(right.name)),
        [comparison.members],
    );
    const selected = rows.find((member) => member.bookableResourceId === selectedResourceId);
    const hasDifferences = rows.some((member) => member.differenceDays > 0 || member.error !== undefined);

    const header = (
        <h3 className={styles.cardTitle}>{`${getString("teamTitle")} · ${comparison.year}`}</h3>
    );
    if (rows.length === 0) {
        return <div className={styles.card}>{header}<div className={styles.teamNote}>{getString("teamNoNominative")}</div></div>;
    }
    return (
        <div className={styles.card}>
            {header}
            {comparison.truncated && (
                <div className={styles.teamNote}>
                    {getString("teamTruncated").replace("{0}", String(rows.length)).replace("{1}", String(comparison.totalResources))}
                </div>
            )}
            {!hasDifferences && <div className={styles.teamNote}>{getString("teamAllMatch")}</div>}
            {hasDifferences && (
                <table className={styles.teamTable}>
                    <thead>
                        <tr>
                            <th className={styles.teamHead}>{getString("colResource")}</th>
                            <th className={`${styles.teamHead} ${styles.teamNumber}`}>{getString("colDifferenceDays")}</th>
                            <th className={`${styles.teamHead} ${styles.teamNumber}`}>{getString("colDifferenceHours")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((member) => {
                            const isSelected = member.bookableResourceId === selectedResourceId;
                            return (
                                <tr
                                    key={member.bookableResourceId}
                                    className={isSelected ? `${styles.teamRow} ${styles.teamRowSelected}` : styles.teamRow}
                                    aria-selected={isSelected}
                                    onClick={() => onSelect(isSelected ? undefined : member.bookableResourceId)}
                                >
                                    <td className={styles.teamCell}>{member.name}</td>
                                    {member.error === undefined ? (
                                        <>
                                            <td className={`${styles.teamCell} ${styles.teamNumber}`}>{formatNumber(member.differenceDays, locale)}</td>
                                            <td className={`${styles.teamCell} ${styles.teamNumber}`}>{formatHours(member.differenceHours, locale, unit)}</td>
                                        </>
                                    ) : (
                                        <td className={`${styles.teamCell} ${styles.teamNumber}`} colSpan={2} title={member.error}>
                                            {fillTemplate(getString("teamResourceError"), member.error)}
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {selected && selected.error === undefined && (
                <>
                    <h3 className={styles.cardTitle}>{fillTemplate(getString("teamDaysTitle"), selected.name)}</h3>
                    {selected.differences.length === 0 && <div className={styles.teamNote}>{getString("teamResourceMatches")}</div>}
                    {selected.differences.length > 0 && (
                        <table className={styles.teamTable}>
                            <thead>
                                <tr>
                                    <th className={styles.teamHead}>{getString("colDate")}</th>
                                    <th className={styles.teamHead}>{getString("colType")}</th>
                                    <th className={`${styles.teamHead} ${styles.teamNumber}`}>{getString("colProjectHours")}</th>
                                    <th className={`${styles.teamHead} ${styles.teamNumber}`}>{getString("colResourceHours")}</th>
                                    <th className={`${styles.teamHead} ${styles.teamNumber}`}>{getString("colDifference")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {selected.differences.map((item) => (
                                    <tr key={item.dateKey}>
                                        <td className={styles.teamCell}>
                                            {item.date.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" })}
                                        </td>
                                        <td className={styles.teamCell}>{getString(TYPE_KEYS[item.type])}</td>
                                        <td className={`${styles.teamCell} ${styles.teamNumber}`}>{formatHours(item.projectHours, locale, unit)}</td>
                                        <td className={`${styles.teamCell} ${styles.teamNumber}`}>{formatHours(item.resourceHours, locale, unit)}</td>
                                        <td className={`${styles.teamCell} ${styles.teamNumber}`}>{formatSigned(item.difference, locale, unit)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </>
            )}
        </div>
    );
};
