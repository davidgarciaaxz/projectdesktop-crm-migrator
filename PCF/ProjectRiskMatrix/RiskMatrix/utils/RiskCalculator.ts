import { RiskItem, Severity } from "../models/Risk";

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

export interface RiskClassification {
    probability: number | null;
    probabilityBand: number | null;
    probabilityLabel: string;
    impactLevel: number | null;
    impactLabel: string;
    score: number | null;
    severity: Severity;
    validationMessage?: string;
}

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

export function getSeverity(score: number): Exclude<Severity, "Unclassified"> {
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

export function classifyRisk(probabilityValue: unknown, formattedImpact: string, getString: (key: string) => string): RiskClassification {
    const probability = toProbability(probabilityValue);
    const probabilityIsMissing = probabilityValue === null
        || probabilityValue === undefined
        || (typeof probabilityValue === "string" && probabilityValue.trim() === "");
    const probabilityBand = getProbabilityBand(probability);
    const normalizedImpact = formattedImpact.trim().toLocaleLowerCase();
    const impactLevel = impactLevels[normalizedImpact] ?? null;
    const impactLabel = impactLevel === null
        ? formattedImpact.trim()
        : getString(`Band_${impactLevel}`);
    const issues: string[] = [];

    if (probabilityIsMissing) {
        issues.push(getString("Missing_Probability"));
    } else if (probabilityBand === null) {
        issues.push(getString("Invalid_Probability"));
    }
    if (normalizedImpact === "") {
        issues.push(getString("Missing_Impact"));
    } else if (impactLevel === null) {
        issues.push(getString("Unrecognised_Impact"));
    }

    const isClassified = probabilityBand !== null && impactLevel !== null;
    const score = isClassified ? probabilityBand * impactLevel : null;

    return {
        probability,
        probabilityBand,
        probabilityLabel: probabilityBand === null
            ? getString("Severity_Unclassified")
            : getString(`Band_${probabilityBand}`),
        impactLevel,
        impactLabel: impactLabel || getString("Severity_Unclassified"),
        score,
        severity: score === null ? "Unclassified" : getSeverity(score),
        validationMessage: issues.length > 0 ? issues.join(" · ") : undefined,
    };
}

export function sortRisksForRegister(risks: RiskItem[]): RiskItem[] {
    return [...risks].sort((left, right) => {
        if (left.score === null && right.score === null) {
            return left.subject.localeCompare(right.subject);
        }
        if (left.score !== null && right.score !== null && left.score !== right.score) {
            return right.score - left.score;
        }
        if (left.score !== null && right.score === null) {
            return -1;
        }
        if (left.score === null && right.score !== null) {
            return 1;
        }
        if (
            left.probability !== null
            && right.probability !== null
            && left.probability !== right.probability
        ) {
            return right.probability - left.probability;
        }
        return left.subject.localeCompare(right.subject);
    });
}
