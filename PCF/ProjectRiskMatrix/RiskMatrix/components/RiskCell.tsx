import * as React from "react";
import { RiskItem } from "../models/Risk";
import { getSeverity } from "../utils/RiskCalculator";
import { RiskBubble } from "./RiskBubble";

interface RiskCellProps {
    probability: number;
    impact: number;
    risks: RiskItem[];
    selectedRiskId: string | null;
    onSelectRisk: (riskId: string) => void;
    getString: (key: string) => string;
}

const visibleRiskLimit = 4;

export const RiskCell: React.FC<RiskCellProps> = ({
    probability,
    impact,
    risks,
    selectedRiskId,
    onSelectRisk,
    getString,
}) => {
    const [expanded, setExpanded] = React.useState(false);
    const severity = getSeverity(probability * impact);
    const visibleRisks = expanded ? risks : risks.slice(0, visibleRiskLimit);
    const hiddenCount = risks.length - visibleRisks.length;
    const accessibleLabel = `${getString("Probability")} ${probability}, ${getString(`Band_${probability}`)}; ${getString("Impact")} ${impact}, ${getString(`Band_${impact}`)}; ${risks.length} ${getString(risks.length === 1 ? "Risk_Singular" : "Risk_Plural")}`;

    return (
        <div
            className={`risk-matrix-cell severity-${severity.toLocaleLowerCase()}${risks.length > 0 ? " risk-cell--has-risks" : ""}`}
            role="group"
            aria-label={accessibleLabel}
        >
            <div className="risk-matrix-cell__coordinates" aria-hidden="true">
                <span>{getString("Probability_Short")}{probability}</span>
                <span>{getString("Impact_Short")}{impact}</span>
            </div>
            <div className="risk-matrix-cell__bubbles">
                {visibleRisks.map((risk) => (
                    <RiskBubble
                        key={risk.id}
                        risk={risk}
                        selected={risk.id === selectedRiskId}
                        onSelect={onSelectRisk}
                        getString={getString}
                    />
                ))}
                {hiddenCount > 0 && (
                    <button
                        className="risk-matrix-cell__more"
                        type="button"
                        onClick={() => setExpanded(true)}
                        aria-label={getString("Show_More_Label").replace("{0}", String(hiddenCount)).replace("{1}", String(probability)).replace("{2}", String(impact))}
                    >
                        +{hiddenCount} {getString("More")}
                    </button>
                )}
                {expanded && risks.length > visibleRiskLimit && (
                    <button
                        className="risk-matrix-cell__more"
                        type="button"
                        onClick={() => setExpanded(false)}
                        aria-label={getString("Show_Less_Label").replace("{0}", String(probability)).replace("{1}", String(impact))}
                    >
                        {getString("Show_Less")}
                    </button>
                )}
            </div>
        </div>
    );
};
