export type Severity = "Low" | "Medium" | "High" | "Critical" | "Unclassified";

export interface RiskItem {
    id: string;
    displayId: string;
    subject: string;
    probability: number | null;
    probabilityBand: number | null;
    probabilityLabel: string;
    impactLevel: number | null;
    impactLabel: string;
    score: number | null;
    severity: Severity;
    description?: string;
    mitigationPlan?: string;
    contingencyPlan?: string;
    projectName?: string;
    validationMessage?: string;
    isShowstopper: boolean | null;
    ownerName: string | null;
}
