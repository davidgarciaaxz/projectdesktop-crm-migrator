import * as React from "react";
import { Spinner } from "@fluentui/react-components";
import { RiskItem, Severity } from "./models/Risk";
import { RiskKpiCards } from "./components/RiskKpiCards";
import { RiskHeatmap } from "./components/RiskHeatmap";
import { RiskRegister } from "./components/RiskRegister";
import { RiskHelpDialog } from "./components/RiskHelpDialog";
import { printRiskReport } from "./report/RiskReport";
import { sortRisksForRegister } from "./utils/RiskCalculator";

export interface IRiskDashboardProps {
    risks: RiskItem[];
    loading: boolean;
    loadError: boolean;
    allocatedWidth: number;
    allocatedHeight: number;
    onOpenRisk: (riskId: string) => Promise<void>;
    getString: (key: string) => string;
    recordName?: string;
}

export const RiskDashboard: React.FC<IRiskDashboardProps> = ({
    risks,
    loading,
    loadError,
    allocatedWidth,
    allocatedHeight,
    onOpenRisk,
    getString,
    recordName,
}) => {
    const [selectedRiskId, setSelectedRiskId] = React.useState<string | null>(null);
    const [helpOpen, setHelpOpen] = React.useState(false);
    const closeHelp = React.useCallback(() => setHelpOpen(false), []);

    const classifiedRisks = React.useMemo(
        () => risks.filter((risk) => risk.severity !== "Unclassified"),
        [risks],
    );
    const unclassifiedCount = risks.length - classifiedRisks.length;
    const sortedRisks = React.useMemo(
        () => sortRisksForRegister(risks),
        [risks],
    );
    const selectedRisk = React.useMemo(
        () => risks.find((risk) => risk.id === selectedRiskId) ?? null,
        [risks, selectedRiskId],
    );
    const counts = React.useMemo(() => {
        const result: Record<Severity, number> = {
            Low: 0,
            Medium: 0,
            High: 0,
            Critical: 0,
            Unclassified: unclassifiedCount,
        };
        classifiedRisks.forEach((risk) => {
            result[risk.severity] += 1;
        });
        return result;
    }, [classifiedRisks, unclassifiedCount]);

    React.useEffect(() => {
        if (!risks.some((risk) => risk.id === selectedRiskId)) {
            setSelectedRiskId(risks[0]?.id ?? null);
        }
    }, [risks, selectedRiskId]);

    const widthClass = allocatedWidth > 0 && allocatedWidth < 960
        ? " risk-dashboard--stacked"
        : "";
    const narrowClass = allocatedWidth > 0 && allocatedWidth < 620
        ? " risk-dashboard--narrow"
        : "";
    const dashboardStyle: React.CSSProperties = {
        width: allocatedWidth > 0 ? `${allocatedWidth}px` : "100%",
        minHeight: allocatedHeight > 0 ? `${Math.min(allocatedHeight, 900)}px` : undefined,
    };

    if (loading && risks.length === 0) {
        return (
            <div className="risk-dashboard risk-dashboard__loading" style={dashboardStyle} role="status">
                <Spinner label={getString("Loading_Risks")} />
            </div>
        );
    }

    if (!loading && loadError && risks.length === 0) {
        return (
            <main className="risk-dashboard risk-dashboard__empty" style={dashboardStyle} role="alert">
                <h1>{getString("Dashboard_Title")}</h1>
                <p>{getString("Load_Error")}</p>
            </main>
        );
    }

    if (!loading && risks.length === 0) {
        return (
            <main className="risk-dashboard risk-dashboard__empty" style={dashboardStyle}>
                <h1>{getString("Dashboard_Title")}</h1>
                <p>{getString("No_Risks")}</p>
            </main>
        );
    }

    return (
        <main className={`risk-dashboard${widthClass}${narrowClass}`} style={dashboardStyle}>
            <header className="risk-dashboard__header">
                <div>
                    <h1>{getString("Dashboard_Title")}</h1>
                    <p>{getString("Dashboard_Subtitle")}</p>
                </div>
                <div className="risk-dashboard__header-side">
                    <div className="risk-dashboard__totals" aria-label={getString("Classification_Totals")}>
                        <span><strong>{classifiedRisks.length}</strong> {getString("Classified_Risks")}</span>
                        <span><strong>{unclassifiedCount}</strong> {getString("Unclassified_Risks")}</span>
                    </div>
                    <div className="risk-dashboard__actions" data-noprint="true">
                        <button type="button" className="risk-action" onClick={() => setHelpOpen(true)}>
                            <span aria-hidden="true">ⓘ</span> {getString("Help_Button")}
                        </button>
                        <button type="button" className="risk-action" onClick={() => printRiskReport(risks, getString, recordName)}>
                            {getString("Report_Button")}
                        </button>
                    </div>
                </div>
            </header>

            <RiskKpiCards counts={counts} getString={getString} />

            {loadError && (
                <div className="risk-dashboard__load-error" role="alert">
                    {getString("Partial_Load_Error")}
                </div>
            )}

            <div className="risk-dashboard__content">
                <section className="risk-dashboard__matrix-panel" aria-labelledby="risk-matrix-title">
                    <div className="risk-dashboard__section-heading">
                        <div>
                            <h2 id="risk-matrix-title">{getString("Matrix_Title")}</h2>
                            <p>{getString("Matrix_Subtitle")}</p>
                        </div>
                    </div>
                    {classifiedRisks.length > 0 ? (
                        <RiskHeatmap
                            risks={classifiedRisks}
                            selectedRiskId={selectedRiskId}
                            onSelectRisk={setSelectedRiskId}
                            getString={getString}
                        />
                    ) : (
                        <div className="risk-dashboard__no-classified" role="status">
                            {getString("No_Classified_Risks")}
                        </div>
                    )}
                </section>

                <RiskRegister
                    risks={sortedRisks}
                    selectedRisk={selectedRisk}
                    selectedRiskId={selectedRiskId}
                    onSelectRisk={setSelectedRiskId}
                    onOpenRisk={onOpenRisk}
                    getString={getString}
                />
            </div>
            {helpOpen && <RiskHelpDialog onClose={closeHelp} getString={getString} />}
        </main>
    );
};
