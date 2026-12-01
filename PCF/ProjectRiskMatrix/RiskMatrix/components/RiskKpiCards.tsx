import * as React from "react";
import { Severity } from "../models/Risk";

interface RiskKpiCardsProps {
    counts: Record<Severity, number>;
    getString: (key: string) => string;
}

const cards: Exclude<Severity, "Unclassified">[] = ["Critical", "High", "Medium", "Low"];

export const RiskKpiCards: React.FC<RiskKpiCardsProps> = ({ counts, getString }) => (
    <section className="risk-kpis" aria-label={getString("Severity_Summary")}>
        {cards.map((severity) => (
            <div className={`risk-kpi ${`severity-${severity.toLocaleLowerCase()}`}`} key={severity}>
                <span className="risk-kpi__indicator" aria-hidden="true" />
                <div>
                    <strong className="risk-kpi__count">{counts[severity]}</strong>
                    <span className="risk-kpi__label">{getString(`Kpi_${severity}`)}</span>
                </div>
            </div>
        ))}
    </section>
);
