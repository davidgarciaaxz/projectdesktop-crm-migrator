import { allRecords } from "./api";
import { Rag, num, text } from "./util";

export type MetricKey = "cpi" | "spi" | "ev" | "eac" | "hours" | "tcpi" | "cpiHours" | "spiHours" | "vac";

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

export type ThresholdRules = Partial<Record<MetricKey, ThresholdRule>>;

const FORMATTED = "@OData.Community.Display.V1.FormattedValue";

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
    if (value.includes("vac")) return "vac";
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

export function indexThresholds(rows: ThresholdInput[]): ThresholdRules {
    const rules: ThresholdRules = {};
    for (const row of rows) {
        const key = metricKey(`${row.name} ${row.metricLabel}`);
        if (!key || row.amber === null || row.red === null) continue;
        rules[key] = { amber: row.amber, red: row.red, higherIsBetter: higherIsBetter(key, row.directionLabel) };
    }
    return rules;
}

export function ruleFor(rules: ThresholdRules, key: MetricKey): ThresholdRule | undefined {
    if (key === "cpiHours") return rules.cpiHours ?? rules.cpi;
    if (key === "spiHours") return rules.spiHours ?? rules.spi;
    return rules[key];
}

/** Active EVM thresholds. A failed query is logged and leaves the list without colours. */
export async function loadThresholds(webAPI: ComponentFramework.WebApi): Promise<ThresholdRules> {
    try {
        const rows = await allRecords(
            webAPI,
            "axz_evmthreshold",
            "?$select=axz_name,axz_metric,axz_direction,axz_amberlimit,axz_redlimit&$filter=statecode eq 0",
        );
        const inputs: ThresholdInput[] = rows.map((row) => ({
            name: text(row.axz_name),
            metricLabel: text(row[`axz_metric${FORMATTED}`]) || text(row.axz_name),
            directionLabel: text(row[`axz_direction${FORMATTED}`]),
            amber: num(row.axz_amberlimit),
            red: num(row.axz_redlimit),
        }));
        return indexThresholds(inputs);
    } catch (error) {
        console.warn(`ScheduleDashboard: thresholds query failed: ${error instanceof Error ? error.message : String(error)}`);
        return {};
    }
}
