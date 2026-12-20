import * as React from "react";
import {
    Link, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, makeStyles,
} from "@fluentui/react-components";
import { MetricKey, Rag, ThresholdRule, fill, rag } from "../metrics";
import { ProgramSummary, ProgramTotals, ProjectRow } from "../programMetrics";
import { formatMoney, formatMonth, formatNumber } from "./format";
import { palette, toneBackground, toneColor } from "./palette";

export interface ProjectsTableProps {
    summary: ProgramSummary;
    rules: Partial<Record<MetricKey, ThresholdRule>>;
    currency: string;
    locale: string;
    getString: (key: string) => string;
    onOpenProject: (projectId: string) => void;
}

const useStyles = makeStyles({
    number: { textAlign: "end", whiteSpace: "nowrap", justifyContent: "flex-end" },
    total: { fontWeight: 700, borderTop: `2px solid ${palette.border}` },
    pill: {
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: "10px",
        fontWeight: 600,
        fontSize: "12px",
    },
    tag: {
        display: "inline-block",
        marginTop: "2px",
        padding: "0 6px",
        borderRadius: "8px",
        fontSize: "11px",
        fontWeight: 600,
    },
    dash: { color: palette.textMuted },
});

const Pill: React.FC<{ value: string; tone: Rag }> = ({ value, tone }) => {
    const styles = useStyles();
    if (tone === "neutral") return <span>{value}</span>;
    return <span className={styles.pill} style={{ color: toneColor(tone), backgroundColor: toneBackground(tone) }}>{value}</span>;
};

export const ProjectsTable: React.FC<ProjectsTableProps> = ({ summary, rules, currency, locale, getString, onOpenProject }) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const money = (value: number | null): string => formatMoney(locale, currency, value, dash, 0);
    const index = (value: number | null): string => formatNumber(locale, value, 2, dash);
    const signedMoney = (value: number | null): string => money(value);
    const deviationStyle = (value: number | null): React.CSSProperties | undefined => {
        if (value === null || value === 0) return undefined;
        return { color: value < 0 ? palette.bad : palette.good };
    };

    const renderTag = (row: ProjectRow): React.ReactNode => {
        if (row.status === "none") {
            return <span className={styles.tag} style={{ color: palette.textMuted, backgroundColor: palette.headerBg }}>{getString("NoSnapshot")}</span>;
        }
        if (row.status === "older" && row.snapshotMonth) {
            const label = fill(getString("SnapshotOf"), formatMonth(row.snapshotMonth, locale));
            return <span className={styles.tag} style={{ color: palette.warning, backgroundColor: palette.warningBg }}>{label}</span>;
        }
        return null;
    };

    const renderRow = (row: ProjectRow): React.ReactNode => (
        <TableRow key={row.projectId}>
            <TableCell>
                <div>
                    <Link onClick={() => onOpenProject(row.projectId)}>{row.name || getString("Unnamed")}</Link>
                </div>
                {renderTag(row)}
            </TableCell>
            <TableCell className={styles.number}>{money(row.bac)}</TableCell>
            <TableCell className={styles.number}>{money(row.ev)}</TableCell>
            <TableCell className={styles.number}>{money(row.ac)}</TableCell>
            <TableCell className={styles.number}><Pill value={index(row.cpi)} tone={rag(row.cpi, rules.cpi)} /></TableCell>
            <TableCell className={styles.number}><Pill value={index(row.spi)} tone={rag(row.spi, rules.spi)} /></TableCell>
            <TableCell className={styles.number}>{money(row.eac)}</TableCell>
            <TableCell className={styles.number} style={deviationStyle(row.deviation)}>{signedMoney(row.deviation)}</TableCell>
        </TableRow>
    );

    const renderTotal = (totals: ProgramTotals | null): React.ReactNode => (
        <TableRow>
            <TableCell className={styles.total}>{getString("TotalRow")}</TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>{money(totals?.bac ?? null)}</TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>{money(totals?.ev ?? null)}</TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>{money(totals?.ac ?? null)}</TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>
                <Pill value={index(totals?.cpi ?? null)} tone={rag(totals?.cpi ?? null, rules.cpi)} />
            </TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>
                <Pill value={index(totals?.spi ?? null)} tone={rag(totals?.spi ?? null, rules.spi)} />
            </TableCell>
            <TableCell className={`${styles.number} ${styles.total}`}>{money(totals?.eac ?? null)}</TableCell>
            <TableCell className={`${styles.number} ${styles.total}`} style={deviationStyle(totals?.deviation ?? null)}>
                {signedMoney(totals?.deviation ?? null)}
            </TableCell>
        </TableRow>
    );

    const headers = ["ColProject", "ColBac", "ColEv", "ColAc", "ColCpi", "ColSpi", "ColEac", "ColDeviation"];
    return (
        <Table size="small" aria-label={getString("ProjectsTitle")}>
            <TableHeader>
                <TableRow>
                    {headers.map((key, position) => (
                        <TableHeaderCell key={key} className={position === 0 ? undefined : styles.number}>{getString(key)}</TableHeaderCell>
                    ))}
                </TableRow>
            </TableHeader>
            <TableBody>
                {summary.rows.map(renderRow)}
                {renderTotal(summary.totals)}
            </TableBody>
        </Table>
    );
};
