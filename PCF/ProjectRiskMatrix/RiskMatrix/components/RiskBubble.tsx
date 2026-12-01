import * as React from "react";
import { RiskItem } from "../models/Risk";

interface RiskBubbleProps {
    risk: RiskItem;
    selected: boolean;
    onSelect: (riskId: string) => void;
    getString: (key: string) => string;
}

export const RiskBubble: React.FC<RiskBubbleProps> = ({ risk, selected, onSelect, getString }) => {
    const tooltip = `${risk.subject} · ${getString("Probability")} ${risk.probability}% (${risk.probabilityLabel}) · ${getString("Impact")} ${risk.impactLabel} · ${getString("Score")} ${risk.score} · ${getString(`Severity_${risk.severity}`)}`;

    return (
        <button
            className={`risk-bubble severity-${risk.severity.toLocaleLowerCase()}${selected ? " is-selected" : ""}`}
            type="button"
            title={tooltip}
            aria-label={`${risk.displayId}, ${tooltip}`}
            aria-pressed={selected}
            onClick={() => onSelect(risk.id)}
        >
            {risk.displayId}
        </button>
    );
};
