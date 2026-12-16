export type Rag = "green" | "amber" | "red" | "neutral";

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

export function guid(value: unknown): string {
    return text(value).replace(/[{}]/g, "").toLowerCase();
}

export function fill(template: string, ...args: string[]): string {
    return template.replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)] ?? "");
}

/** Opens a record in a new browser tab; falls back to the platform new window if the pop-up is blocked. */
export async function openRecordInNewTab(navigation: ComponentFramework.Navigation, entityName: string, id: string): Promise<void> {
    const recordId = id.replace(/[{}]/g, "");
    const appId = new URLSearchParams(window.location.search).get("appid");
    const url = `${window.location.origin}/main.aspx?${appId ? `appid=${appId}&` : ""}pagetype=entityrecord&etn=${entityName}&id=${recordId}`;
    const opened = window.open(url, "_blank");
    if (opened) {
        opened.opener = null;
        return;
    }
    // Invoked on the navigation object: extracting the method breaks the platform client API executor.
    await navigation.openForm({ entityName, entityId: recordId, openInNewWindow: true });
}

/** Local calendar day as YYYY-MM-DD. */
export function todayKey(now = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Day (YYYY-MM-DD) of a Dataverse date. Date-only values are kept as they come; date-time values
 * (UTC) are converted to the local calendar day so the day never shifts by the time zone.
 */
export function dayKey(value: unknown): string | null {
    if (typeof value !== "string" || value === "") return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : todayKey(parsed);
}

/** Whole days since the epoch for a YYYY-MM-DD key (no time, no DST effects). */
export function dayNumber(key: string): number {
    const [year, month, day] = key.split("-").map(Number);
    return Math.round(Date.UTC(year, (month ?? 1) - 1, day ?? 1) / 86400000);
}
