import * as React from "react";
import { Card } from "@fluentui/react-components";
import { BaselineInfo, BudgetVersion, GetString, ProjectInfo } from "../model/types";
import { EMPTY, Formatters, template } from "./format";
import { statusText, statusTone } from "./status";
import { PILL_COLORS, useStyles } from "./styles";

export interface SidePanelProps {
    versions: readonly BudgetVersion[];
    selectedId: string;
    inForceId?: string;
    /** Σ budget with contingency of the selected version, from its loaded lines (exact even if the aggregate failed). */
    selectedTotal?: number;
    project: ProjectInfo;
    baseline?: BaselineInfo;
    baselineError?: string;
    /** Σ budget without contingency of the selected version. */
    amount: number;
    fmt: Formatters;
    getString: GetString;
}

/** Cent tolerance: the budget and the BAC match. */
const SAME = 0.5;

export const SidePanel: React.FC<SidePanelProps> = (props) => {
    const { versions, selectedId, inForceId, selectedTotal, project, baseline, baselineError, amount, fmt, getString } = props;
    const styles = useStyles();
    const difference = baseline ? amount - baseline.bacTotal : undefined;
    const differenceTone = difference === undefined || Math.abs(difference) < SAME ? PILL_COLORS.ok : PILL_COLORS.warning;
    return (
        <Card className={styles.card}>
            <h3 className={styles.cardTitle}>{getString("versionsTitle")}</h3>
            <div className={styles.list}>
                {versions.map((version) => {
                    const total = version.id === selectedId && selectedTotal !== undefined ? selectedTotal : version.total;
                    const when = version.approvedOn !== undefined
                        ? template(getString("versionApprovedOn"), fmt.day(version.approvedOn))
                        : version.createdOn ? template(getString("versionCreatedOn"), fmt.dateTime(version.createdOn)) : "";
                    const details = [when, version.approvedBy, fmt.money(total)].filter((part) => part !== "" && part !== EMPTY);
                    return (
                        <div key={version.id} className={styles.listItem} title={getString("versionsTotalTip")}>
                            <span className={styles.pill} style={PILL_COLORS[statusTone(version)]}>{statusText(version, getString)}</span>
                            <span className={version.id === selectedId ? styles.current : undefined}>{version.name || EMPTY}</span>
                            {version.id === inForceId && <span className={styles.pill} style={PILL_COLORS.neutral}>{getString("versionInForce")}</span>}
                            <span className={styles.muted}>{details.length > 0 ? details.join(" · ") : EMPTY}</span>
                        </div>
                    );
                })}
                {project.approvedBudget !== undefined && (
                    <div className={styles.listItem}>
                        <span>
                            {project.approvedBudgetDate !== undefined
                                ? template(getString("projectApproved"), fmt.money(project.approvedBudget), fmt.day(project.approvedBudgetDate))
                                : template(getString("projectApprovedNoDate"), fmt.money(project.approvedBudget))}
                        </span>
                    </div>
                )}
            </div>
            <h3 className={styles.cardTitle} style={{ marginTop: "8px" }}>{getString("evmTitle")}</h3>
            <div className={styles.list}>
                {baselineError !== undefined && <div className={styles.listItem}>{template(getString("baselineError"), baselineError)}</div>}
                {baselineError === undefined && !baseline && <div className={styles.listItem}>{getString("evmNoBaseline")}</div>}
                <div className={styles.listItem}>
                    <span>{getString("evmBac")}</span>
                    <b>{baseline ? fmt.money(baseline.bacTotal) : EMPTY}</b>
                    {baseline && baseline.name !== "" && <span className={styles.muted}>{`(${baseline.name})`}</span>}
                </div>
                <div className={styles.listItem}>
                    <span>{getString("evmBudget")}</span>
                    <b>{fmt.money(amount)}</b>
                </div>
                <div className={styles.listItem}>
                    <span>{getString("evmDifference")}</span>
                    {difference === undefined
                        ? <b>{EMPTY}</b>
                        : <span className={styles.pill} style={differenceTone} title={getString("evmDifferenceTip")}>{fmt.signedMoney(difference)}</span>}
                </div>
            </div>
        </Card>
    );
};
