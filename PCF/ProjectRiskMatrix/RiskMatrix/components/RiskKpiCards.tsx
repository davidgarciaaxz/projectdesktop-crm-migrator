import * as React from "react";
import { Severity } from "../models/Risk";
import { getSeverity } from "../utils/RiskCalculator";
import { HelpText } from "./HelpText";

interface RiskKpiCardsProps {
    counts: Record<Severity, number>;
    getString: (key: string) => string;
}

const cards: Exclude<Severity, "Unclassified">[] = ["Critical", "High", "Medium", "Low"];
const MAX_SCORE = 25;

/** Score range of each severity, read from RiskCalculator so the help never drifts from the calculation. */
function severityRange(severity: Exclude<Severity, "Unclassified">): string {
    const scores = Array.from({ length: MAX_SCORE }, (_, index) => index + 1).filter((score) => getSeverity(score) === severity);
    return scores.length === 0 ? "" : `${scores[0]}–${scores[scores.length - 1]}`;
}

const fill = (text: string, ...values: string[]): string => values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);

export const RiskKpiCards: React.FC<RiskKpiCardsProps> = ({ counts, getString }) => (
    <section className="risk-kpis" aria-label={getString("Severity_Summary")}>
        {cards.map((severity) => {
            const help = fill(getString("Kpi_Help"), getString(`Severity_${severity}`), severityRange(severity));
            return (
                <div className={`risk-kpi ${`severity-${severity.toLocaleLowerCase()}`}`} key={severity}>
                    <span className="risk-kpi__indicator" aria-hidden="true" />
                    <div>
                        <strong className="risk-kpi__count">{counts[severity]}</strong>
                        <span className="risk-kpi__label">{getString(`Kpi_${severity}`)}</span>
                    </div>
                    <span className="risk-kpi__help" tabIndex={0} aria-label={getString(`Kpi_${severity}`)} data-noprint="true">
                        ⓘ
                        <span className="risk-kpi__tip" role="tooltip"><HelpText text={help} /></span>
                    </span>
                </div>
            );
        })}
    </section>
);
