// Copia de PCF/ProjectRiskMatrix/RiskMatrix/utils/RiskCalculator.ts: si cambia allí, cambiar aquí

export type RiskSeverity = "Low" | "Medium" | "High" | "Critical";

export interface RiskScore {
    score: number | null;
    severity: RiskSeverity | null;
}

const impactLevels: Record<string, number> = {
    "very low": 1,
    low: 2,
    medium: 3,
    high: 4,
    "very high": 5,
    "muy bajo": 1,
    bajo: 2,
    medio: 3,
    alto: 4,
    "muy alto": 5,
    "muy baja": 1,
    baja: 2,
    media: 3,
    alta: 4,
    "muy alta": 5,
};

function toProbability(value: unknown): number | null {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export function getProbabilityBand(probability: number | null): number | null {
    if (probability === null || probability < 0 || probability > 100) {
        return null;
    }
    if (probability <= 20) {
        return 1;
    }
    if (probability <= 40) {
        return 2;
    }
    if (probability <= 60) {
        return 3;
    }
    if (probability <= 80) {
        return 4;
    }
    return 5;
}

export function getSeverity(score: number): RiskSeverity {
    if (score <= 4) {
        return "Low";
    }
    if (score <= 9) {
        return "Medium";
    }
    if (score <= 16) {
        return "High";
    }
    return "Critical";
}

export function riskScore(probability: number | null, impactLabel: string): RiskScore {
    const probabilityBand = getProbabilityBand(toProbability(probability));
    const impactLevel = impactLevels[impactLabel.trim().toLocaleLowerCase()] ?? null;
    if (probabilityBand === null || impactLevel === null) {
        return { score: null, severity: null };
    }
    const score = probabilityBand * impactLevel;
    return { score, severity: getSeverity(score) };
}
