import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { MetricKey, ThresholdRule, fill, rag } from "../metrics";
import { ProgramGroup, ProgramSummary } from "../programMetrics";
import { formatMoney, formatNumber, formatPercent } from "./format";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { palette } from "./palette";
import { ProjectsTable } from "./ProjectsTable";

export interface SummaryTabProps {
    summary: ProgramSummary;
    rules: Partial<Record<MetricKey, ThresholdRule>>;
    currency: string;
    locale: string;
    getString: (key: string) => string;
    onOpenProject: (projectId: string) => void;
    /** Portfolio mode: projects grouped by program. Null in program mode. */
    groups: ProgramGroup[] | null;
    onOpenProgram: (programId: string) => void;
}

const useStyles = makeStyles({
    root: { display: "flex", flexDirection: "column", gap: "12px" },
    title: { margin: 0, fontSize: "15px", fontWeight: 600, color: palette.text },
    legend: {
        display: "flex",
        flexWrap: "wrap",
        gap: "16px",
        color: palette.textMuted,
        fontSize: "12px",
    },
    swatch: {
        display: "inline-block",
        width: "10px",
        height: "10px",
        borderRadius: "50%",
        marginRight: "4px",
    },
});

export const SummaryTab: React.FC<SummaryTabProps> = ({
    summary, rules, currency, locale, getString, onOpenProject, groups, onOpenProgram,
}) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const totals = summary.totals;
    const money = (value: number | null): string => formatMoney(locale, currency, value, dash, 0);

    const items: KpiItem[] = [
        { label: getString("KpiBac"), value: money(totals?.bac ?? null), tone: "neutral" },
        {
            label: getString("KpiEv"),
            value: money(totals?.ev ?? null),
            hint: totals?.percentEv == null ? undefined : fill(getString("KpiEvHint"), formatPercent(locale, totals.percentEv, dash)),
            tone: "neutral",
        },
        { label: getString("KpiAc"), value: money(totals?.ac ?? null), tone: "neutral" },
        { label: getString("KpiCpi"), value: formatNumber(locale, totals?.cpi ?? null, 2, dash), tone: rag(totals?.cpi ?? null, rules.cpi) },
        { label: getString("KpiSpi"), value: formatNumber(locale, totals?.spi ?? null, 2, dash), tone: rag(totals?.spi ?? null, rules.spi) },
    ];

    const rule = rules.cpi ?? rules.spi;
    const legend: React.ReactNode[] = [];
    if (rule?.higherIsBetter) {
        const high = formatNumber(locale, Math.max(rule.amber, rule.red), 2, dash);
        const low = formatNumber(locale, Math.min(rule.amber, rule.red), 2, dash);
        const entries: [string, string, string][] = [
            [palette.good, `≥ ${high}`, getString("LegendOnTarget")],
            [palette.warning, `${low}–${high}`, getString("LegendWatch")],
            [palette.bad, `< ${low}`, getString("LegendOut")],
        ];
        for (const [color, range, label] of entries) {
            legend.push(
                <span key={label}><span className={styles.swatch} style={{ backgroundColor: color }} />{`${range} ${label}`}</span>,
            );
        }
    }

    const coverage: string[] = [];
    if (totals && totals.cpiCount < totals.snapshotCount) {
        coverage.push(fill(getString("CoverageCpi"), String(totals.cpiCount), String(totals.snapshotCount)));
    }
    if (totals && totals.eacCount < totals.snapshotCount) {
        coverage.push(fill(getString("CoverageEac"), String(totals.eacCount), String(totals.snapshotCount)));
    }
    const totalsNote = coverage.length > 0 ? `${getString("TotalsNote")} · ${coverage.join(" · ")}` : getString("TotalsNote");

    return (
        <div className={styles.root}>
            <KpiGrid items={items} />
            <h2 className={styles.title}>{getString(groups ? "ProjectsTitlePortfolio" : "ProjectsTitle")}</h2>
            <ProjectsTable
                summary={summary}
                rules={rules}
                currency={currency}
                locale={locale}
                getString={getString}
                onOpenProject={onOpenProject}
                groups={groups}
                onOpenProgram={onOpenProgram}
            />
            <div className={styles.legend}>
                {legend}
                <span>{totalsNote}</span>
            </div>
        </div>
    );
};
