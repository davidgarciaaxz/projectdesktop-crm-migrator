import * as React from "react";
import { Button, makeStyles } from "@fluentui/react-components";
import { RiskRow, RiskSeverity, SEVERITY_COLORS, UNRATED_COLOR } from "../programRisks";
import { fill } from "../metrics";
import { palette } from "./palette";

export interface RisksTableProps {
    risks: RiskRow[];
    getString: (key: string) => string;
    /** Print mode: every risk, no show-all button. */
    print?: boolean;
    /** Portfolio mode: program name by project id; adds the Program column. Undefined in program mode. */
    programNames?: ReadonlyMap<string, string>;
}

const TOP_COUNT = 10;
const SEVERITY_KEYS: Record<RiskSeverity, string> = {
    Low: "SeverityLow", Medium: "SeverityMedium", High: "SeverityHigh", Critical: "SeverityCritical",
};

const useStyles = makeStyles({
    table: { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: "13px" },
    head: {
        textAlign: "left", padding: "6px 8px", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`,
        color: palette.textMuted, fontSize: "12px", fontWeight: 600,
    },
    cell: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "middle", overflowWrap: "anywhere" },
    single: {
        padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "middle", overflow: "hidden", textOverflow: "ellipsis",
        whiteSpace: "nowrap",
    },
    pill: {
        display: "inline-block", padding: "1px 10px", borderRadius: "10px", color: "#FFFFFF", fontSize: "12px", fontWeight: 600,
        whiteSpace: "nowrap",
    },
    empty: { margin: "8px 0", color: palette.textMuted, fontSize: "13px" },
    toggle: { marginTop: "6px" },
});

export const RisksTable: React.FC<RisksTableProps> = ({ risks, getString, print = false, programNames }) => {
    const styles = useStyles();
    const [showAll, setShowAll] = React.useState(false);
    const dash = getString("Dash");

    if (risks.length === 0) return <p className={styles.empty}>{getString("RisksEmpty")}</p>;

    const visible = showAll || print ? risks : risks.slice(0, TOP_COUNT);
    const scoreText = (row: RiskRow): string => (
        row.score === null || row.severity === null ? getString("RiskNotRated") : `${row.score} · ${getString(SEVERITY_KEYS[row.severity])}`
    );
    return (
        <>
            <table className={styles.table}>
                <colgroup>
                    <col />
                    <col style={{ width: "28%" }} />
                    {programNames ? <col style={{ width: "16%" }} /> : null}
                    <col style={{ width: "18%" }} />
                    <col style={{ width: "120px" }} />
                </colgroup>
                <thead>
                    <tr>
                        <th className={styles.head}>{getString("RiskColRisk")}</th>
                        <th className={styles.head}>{getString("ColProject")}</th>
                        {programNames ? <th className={styles.head}>{getString("ColProgram")}</th> : null}
                        <th className={styles.head}>{getString("RiskColOwner")}</th>
                        <th className={styles.head}>{getString("RiskColScore")}</th>
                    </tr>
                </thead>
                <tbody>
                    {visible.map((row) => (
                        <tr key={row.id}>
                            <td className={styles.cell}>{row.subject || dash}</td>
                            <td className={styles.single} title={row.projectName}>{row.projectName || dash}</td>
                            {programNames ? (
                                <td className={styles.single} title={programNames.get(row.projectId)}>
                                    {programNames.get(row.projectId) ?? dash}
                                </td>
                            ) : null}
                            <td className={styles.single} title={row.owner}>{row.owner || dash}</td>
                            <td className={styles.cell}>
                                <span className={styles.pill} style={{ backgroundColor: row.severity ? SEVERITY_COLORS[row.severity] : UNRATED_COLOR }}>
                                    {scoreText(row)}
                                </span>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {risks.length > TOP_COUNT && !print ? (
                <Button className={styles.toggle} appearance="transparent" size="small" onClick={() => setShowAll((current) => !current)}>
                    {showAll ? fill(getString("RiskShowTop"), String(TOP_COUNT)) : fill(getString("RiskShowAll"), String(risks.length))}
                </Button>
            ) : null}
        </>
    );
};
