import { ProgramProject, RiskInput } from "./models";

// Scoring copied from PCF/ScheduleDashboard/ScheduleDashboard/risk.ts and components/RiskPortfolioView.tsx
// (itself a copy of ProjectRiskMatrix): score = probability band (1-5) x impact level (1-5).

export type RiskSeverity = "Low" | "Medium" | "High" | "Critical";

export const SEVERITY_COLORS: Record<RiskSeverity, string> = { Low: "#107C10", Medium: "#986F0B", High: "#CA5010", Critical: "#C50F1F" };
export const UNRATED_COLOR = "#8A8886";

export interface RiskRow {
    id: string;
    projectId: string;
    projectName: string;
    subject: string;
    owner: string;
    /** Null when the risk has no probability or no impact. */
    score: number | null;
    severity: RiskSeverity | null;
}

export function getProbabilityBand(probability: number | null): number | null {
    if (probability === null || probability < 0 || probability > 100) return null;
    if (probability <= 20) return 1;
    if (probability <= 40) return 2;
    if (probability <= 60) return 3;
    if (probability <= 80) return 4;
    return 5;
}

export function getSeverity(score: number): RiskSeverity {
    if (score <= 4) return "Low";
    if (score <= 9) return "Medium";
    if (score <= 16) return "High";
    return "Critical";
}

/** Open risks of the program projects, highest score first (unrated last), then project name. */
export function buildRisks(projects: ProgramProject[], risks: RiskInput[]): RiskRow[] {
    const names = new Map(projects.map((project) => [project.id, project.name]));
    const rows: RiskRow[] = [];
    for (const risk of risks) {
        const projectName = names.get(risk.projectId);
        if (projectName === undefined) continue;
        const band = getProbabilityBand(risk.probability);
        const score = band === null || risk.impactLevel === null ? null : band * risk.impactLevel;
        rows.push({
            id: risk.id, projectId: risk.projectId, projectName, subject: risk.subject, owner: risk.owner,
            score, severity: score === null ? null : getSeverity(score),
        });
    }
    return rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.projectName.localeCompare(b.projectName) || a.subject.localeCompare(b.subject));
}
