// Subset of the EvmDashboard metrics: value helpers and the CPI/SPI threshold rules (same axz_evmthreshold semantics).

export type Rag = "green" | "amber" | "red" | "neutral";
export type MetricKey = "cpi" | "spi" | "ev" | "eac" | "hours" | "tcpi" | "cpiHours" | "spiHours";

export interface ThresholdRule {
    amber: number;
    red: number;
    higherIsBetter: boolean;
}

export interface ThresholdInput {
    name: string;
    metricLabel: string;
    directionLabel: string;
    amber: number | null;
    red: number | null;
}

export function num(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

export function text(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

export function monthKey(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const match = /^(\d{4})-(\d{2})/.exec(value);
    return match ? `${match[1]}-${match[2]}` : null;
}

export function dayKey(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return match ? match[1] : null;
}

export function fill(template: string, ...args: string[]): string {
    return template.replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)] ?? "");
}

export function rag(value: number | null, rule: ThresholdRule | undefined): Rag {
    if (value === null || !rule || !Number.isFinite(rule.amber) || !Number.isFinite(rule.red)) return "neutral";
    const hi = Math.max(rule.amber, rule.red);
    const lo = Math.min(rule.amber, rule.red);
    if (rule.higherIsBetter) {
        if (value >= hi) return "green";
        if (value >= lo) return "amber";
        return "red";
    }
    if (value <= lo) return "green";
    if (value <= hi) return "amber";
    return "red";
}

function fold(value: string): string {
    return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function metricKey(label: string): MetricKey | null {
    const value = fold(label);
    if (value.includes("tcpi")) return "tcpi";
    if (value.includes("cpi") && (value.includes("hora") || value.includes("hour"))) return "cpiHours";
    if (value.includes("spi") && (value.includes("hora") || value.includes("hour"))) return "spiHours";
    if (value.includes("cpi")) return "cpi";
    if (value.includes("spi")) return "spi";
    if (value.includes("eac") || value.includes("desvi")) return "eac";
    if (value.includes("hora") || value.includes("hour")) return "hours";
    if (value.includes("ev") || value.includes("avance") || value.includes("percent")) return "ev";
    return null;
}

export function higherIsBetter(metric: MetricKey, directionLabel: string): boolean {
    const value = fold(directionLabel);
    if (value.includes("lower is worse") || value.includes("menor es peor")) return true;
    if (value.includes("higher is worse") || value.includes("mayor es peor")) return false;
    return metric !== "tcpi" && metric !== "eac" && metric !== "hours";
}

export function indexThresholds(rows: ThresholdInput[]): Partial<Record<MetricKey, ThresholdRule>> {
    const rules: Partial<Record<MetricKey, ThresholdRule>> = {};
    for (const row of rows) {
        const key = metricKey(`${row.name} ${row.metricLabel}`);
        if (!key || row.amber === null || row.red === null) continue;
        rules[key] = { amber: row.amber, red: row.red, higherIsBetter: higherIsBetter(key, row.directionLabel) };
    }
    return rules;
}
