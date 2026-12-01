import * as React from "react";
import { RiskItem } from "../models/Risk";

interface RiskDetailsProps {
    risk: RiskItem;
    onOpenRisk: (riskId: string) => Promise<void>;
    getString: (key: string) => string;
}

export const RiskDetails: React.FC<RiskDetailsProps> = ({ risk, onOpenRisk, getString }) => {
    const [openError, setOpenError] = React.useState(false);

    const openRisk = (): void => {
        setOpenError(false);
        void onOpenRisk(risk.id).catch(() => setOpenError(true));
    };

    return (
        <section className={`risk-details severity-${risk.severity.toLocaleLowerCase()}`} aria-labelledby="risk-details-title">
            <div className="risk-details__heading">
                <div>
                    <span className="risk-details__eyebrow">{getString("Selected_Risk")} · {risk.displayId}</span>
                    <h3 id="risk-details-title">{risk.subject}</h3>
                </div>
                <span className="risk-details__severity">{getString(`Severity_${risk.severity}`)}</span>
            </div>
            <dl className="risk-details__metrics">
                <div><dt>{getString("Probability")}</dt><dd>{risk.probability === null ? getString("Severity_Unclassified") : `${risk.probability}%`}</dd></div>
                <div><dt>{getString("Probability_Band")}</dt><dd>{risk.probabilityBand === null ? getString("Severity_Unclassified") : `${risk.probabilityBand} · ${risk.probabilityLabel}`}</dd></div>
                <div><dt>{getString("Impact")}</dt><dd>{risk.impactLabel || getString("Severity_Unclassified")}</dd></div>
                <div><dt>{getString("Score")}</dt><dd>{risk.score ?? "—"}</dd></div>
            </dl>
            {risk.projectName && <p className="risk-details__project"><strong>{getString("Project")}:</strong> {risk.projectName}</p>}
            {risk.validationMessage && <p className="risk-details__validation">{risk.validationMessage}</p>}
            <div className="risk-details__copy">
                <h4>{getString("Description")}</h4>
                <p>{risk.description ?? getString("No_Description")}</p>
                <h4>{getString("Mitigation_Plan")}</h4>
                <p>{risk.mitigationPlan ?? getString("No_Mitigation_Plan")}</p>
                <h4>{getString("Contingency_Plan")}</h4>
                <p>{risk.contingencyPlan ?? getString("No_Contingency_Plan")}</p>
            </div>
            {openError && (
                <p className="risk-details__error" role="alert">{getString("Open_Error")}</p>
            )}
            <button className="risk-details__open" type="button" onClick={openRisk}>
                {getString("Open_Risk")}
            </button>
        </section>
    );
};
