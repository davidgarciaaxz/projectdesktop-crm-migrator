import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { MetricKey, ThresholdRule } from "../metrics";
import { ProgramTrend } from "../programTrend";
import { RiskRow } from "../programRisks";
import { palette } from "./palette";
import { RisksTable } from "./RisksTable";
import { TrendChart } from "./TrendChart";

export interface TrendTabProps {
    trend: ProgramTrend;
    risks: RiskRow[];
    rules: Partial<Record<MetricKey, ThresholdRule>>;
    projectTotal: number;
    locale: string;
    getString: (key: string) => string;
    /** Print mode: fixed chart width in px, every risk, no controls. */
    printWidth?: number;
    /** Portfolio mode: program name by project id (adds the Program column to the risks). */
    programNames?: ReadonlyMap<string, string>;
}

const MIN_MONTHS = 2;

const useStyles = makeStyles({
    root: { display: "flex", flexDirection: "column", gap: "16px", width: "100%", minWidth: 0 },
    title: { margin: "0 0 6px", fontSize: "15px", fontWeight: 600 },
    note: { margin: "4px 0 0", color: palette.textMuted, fontSize: "12px" },
    footer: { margin: 0, color: palette.textMuted, fontSize: "12px" },
});

export const TrendTab: React.FC<TrendTabProps> = ({ trend, risks, rules, projectTotal, locale, getString, printWidth, programNames }) => {
    const styles = useStyles();
    return (
        <div className={styles.root}>
            <section>
                <h2 className={styles.title}>{getString("TrendTitle")}</h2>
                <TrendChart
                    trend={trend}
                    cpiRule={rules.cpi}
                    spiRule={rules.spi}
                    projectTotal={projectTotal}
                    locale={locale}
                    getString={getString}
                    fixedWidth={printWidth}
                />
                {trend.monthsWithData < MIN_MONTHS ? <p className={styles.note}>{getString("TrendNotEnough")}</p> : null}
            </section>
            <section>
                <h2 className={styles.title}>{getString("RisksTitle")}</h2>
                <RisksTable risks={risks} getString={getString} print={printWidth !== undefined} programNames={programNames} />
            </section>
            <p className={styles.footer}>{getString("TrendFooter")}</p>
        </div>
    );
};
