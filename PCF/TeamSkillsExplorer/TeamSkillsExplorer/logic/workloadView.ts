import { Person, PersonWorkload } from "../data/model";

export type WorkloadTone = "ok" | "watch" | "risk";

/** Occupancy % of a person; null while it is calculating, when it failed or when the person has no capacity. */
export function workloadPercent(person: Person): number | null {
    return person.workload.status === "ready" ? person.workload.percent : null;
}

/** Below the threshold: ok (green); from the threshold up to 100 %: watch (amber); above 100 %: risk (red). */
export function workloadTone(percent: number, threshold: number): WorkloadTone {
    if (percent > 100) return "risk";
    return percent >= threshold ? "watch" : "ok";
}

function formatNumber(value: number, locale: string): string {
    try {
        return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
    } catch {
        return String(Math.round(value * 10) / 10);
    }
}

function formatDay(date: Date): string {
    return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Values of the tooltip "Load X h / Capacity Y h (dd/mm–dd/mm)"; null unless the data is ready. */
export function workloadTooltipValues(workload: PersonWorkload, locale: string): string[] | null {
    if (workload.status !== "ready") return null;
    return [
        formatNumber(workload.loadHours, locale),
        formatNumber(workload.capacityHours, locale),
        formatDay(workload.periodStart),
        formatDay(workload.periodEnd),
    ];
}
