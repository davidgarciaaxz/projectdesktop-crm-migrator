import * as React from "react";
import { RiskItem } from "../models/Risk";
import { RiskCell } from "./RiskCell";

interface RiskHeatmapProps {
    risks: RiskItem[];
    selectedRiskId: string | null;
    onSelectRisk: (riskId: string) => void;
    getString: (key: string) => string;
}

const bands = [1, 2, 3, 4, 5].map((level) => ({ level }));

export const RiskHeatmap: React.FC<RiskHeatmapProps> = ({
    risks,
    selectedRiskId,
    onSelectRisk,
    getString,
}) => (
    <div className="risk-heatmap-scroll" role="region" aria-label={getString("Matrix_Scroll_Label")}>
        <div className="risk-heatmap">
            <div className="risk-heatmap__impact-axis">
                <span className="risk-heatmap__axis-title">{getString("Impact")}</span>
                {bands.map((band) => (
                    <span className="risk-heatmap__band" key={band.level}>
                        <strong>{band.level}</strong>
                        <span>{getString(`Band_${band.level}`)}</span>
                    </span>
                ))}
            </div>
            <div className="risk-heatmap__body">
                <div className="risk-heatmap__probability-axis">
                    <span className="risk-heatmap__axis-title">{getString("Probability")}</span>
                    {[...bands].reverse().map((band) => (
                        <span className="risk-heatmap__band" key={band.level}>
                            <strong>{band.level}</strong>
                            <span>{getString(`Band_${band.level}`)}</span>
                        </span>
                    ))}
                </div>
                <div className="risk-heatmap__cells" role="group" aria-label={getString("Matrix_Cells_Label")}>
                    {[...bands].reverse().map((probability) => (
                        <div className="risk-heatmap__row" key={probability.level}>
                            {bands.map((impact) => {
                                const cellRisks = risks.filter(
                                    (risk) => risk.probabilityBand === probability.level
                                        && risk.impactLevel === impact.level,
                                );
                                return (
                                    <RiskCell
                                        key={`${probability.level}-${impact.level}`}
                                        probability={probability.level}
                                        impact={impact.level}
                                        risks={cellRisks}
                                        selectedRiskId={selectedRiskId}
                                        onSelectRisk={onSelectRisk}
                                        getString={getString}
                                    />
                                );
                            })}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    </div>
);
