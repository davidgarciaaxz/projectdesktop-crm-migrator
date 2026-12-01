import * as React from "react";
import { RiskItem } from "../models/Risk";
import { RiskDetails } from "./RiskDetails";

interface RiskRegisterProps {
    risks: RiskItem[];
    selectedRisk: RiskItem | null;
    selectedRiskId: string | null;
    onSelectRisk: (riskId: string) => void;
    onOpenRisk: (riskId: string) => Promise<void>;
    getString: (key: string) => string;
}

export const RiskRegister: React.FC<RiskRegisterProps> = ({
    risks,
    selectedRisk,
    selectedRiskId,
    onSelectRisk,
    onOpenRisk,
    getString,
}) => (
    <aside className="risk-register" aria-labelledby="risk-register-title">
        <div className="risk-dashboard__section-heading">
            <div>
                <h2 id="risk-register-title">{getString("Register_Title")}</h2>
                <p>{risks.length} {getString(risks.length === 1 ? "Risk_Singular" : "Risk_Plural")}</p>
            </div>
        </div>
        <div className="risk-register__list" role="list" aria-label={getString("Register_Label")}>
            {risks.map((risk) => (
                <div role="listitem" key={risk.id}>
                    <button
                        className={`risk-register__card severity-${risk.severity.toLocaleLowerCase()}${risk.id === selectedRiskId ? " is-selected" : ""}`}
                        type="button"
                        aria-pressed={risk.id === selectedRiskId}
                        onClick={() => onSelectRisk(risk.id)}
                    >
                        <span className="risk-register__card-id">{risk.displayId}</span>
                        <span className="risk-register__card-main">
                            <strong className="risk-register__subject">{risk.subject}</strong>
                            <span className="risk-register__meta">
                                <span>{getString(`Severity_${risk.severity}`)}</span>
                                <span>{risk.score === null ? "—" : `${getString("Score")} ${risk.score}`}</span>
                                <span>{risk.probability === null ? "—" : `${risk.probability}%`}</span>
                                <span>{risk.impactLabel}</span>
                            </span>
                            {risk.validationMessage && (
                                <span className="risk-register__validation">{risk.validationMessage}</span>
                            )}
                        </span>
                    </button>
                </div>
            ))}
        </div>
        {selectedRisk && (
            <RiskDetails risk={selectedRisk} onOpenRisk={onOpenRisk} getString={getString} />
        )}
    </aside>
);
