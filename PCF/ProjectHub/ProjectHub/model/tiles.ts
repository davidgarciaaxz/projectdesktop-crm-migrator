import { TileKey } from "./types";

export type GroupKey = "planning" | "tracking" | "finance" | "resources" | "quality";

export interface TileDef {
    key: TileKey;
    group: GroupKey;
    icon: string;
    /** Tab name of the OESIA project form (used when tabMap does not name a tab for the tile). */
    tab: string;
    /** Tab labels tried (EN and ES) when neither the tabMap name nor the default name is found. */
    labels: readonly string[];
}

export const GROUPS: readonly GroupKey[] = ["planning", "tracking", "finance", "resources", "quality"];

/** Tiles in display order (the order of the groups and, inside each group, of the tiles). */
export const TILES: readonly TileDef[] = [
    { key: "tasks", group: "planning", icon: "🗂️", tab: "PexWebTab", labels: ["Tasks", "Tareas"] },
    { key: "execution", group: "planning", icon: "📋", tab: "tab_executionplan", labels: ["Execution Plan", "Plan de ejecución"] },
    { key: "baseline", group: "planning", icon: "📐", tab: "tab_baselineviewer", labels: ["BaseLine", "Baseline", "Líneas base"] },
    { key: "progress", group: "tracking", icon: "✍️", tab: "tab_progress", labels: ["Progress", "Avance del mes"] },
    { key: "evm", group: "tracking", icon: "📈", tab: "tab_evm", labels: ["EVM"] },
    /** No schedule tab in the form: SV(t) is in the EVM tab. */
    { key: "schedule", group: "tracking", icon: "⏱️", tab: "tab_evm", labels: ["Plazos", "Schedule", "EVM"] },
    /** BudgetViewer tab (not the standard Project_Budget_Tab, whose label is also «Budget»). */
    { key: "budget", group: "finance", icon: "💶", tab: "tab_budgetviewer", labels: ["Budget Viewer", "Budget", "Presupuesto"] },
    { key: "forecast", group: "finance", icon: "📊", tab: "tab_forecast", labels: ["Financial Forecast", "Previsión económica"] },
    { key: "billing", group: "finance", icon: "🧾", tab: "tab_billing", labels: ["Billing", "Facturación"] },
    { key: "team", group: "resources", icon: "👥", tab: "Team", labels: ["Team", "Equipo"] },
    { key: "assignments", group: "resources", icon: "📅", tab: "tab_assigments", labels: ["Assigments", "Assignments", "Asignaciones"] },
    { key: "calendar", group: "resources", icon: "🗓️", tab: "tab_calendarviewer", labels: ["Calendar Viewer", "Calendar", "Calendario"] },
    { key: "risks", group: "quality", icon: "⚠️", tab: "RisksTab", labels: ["Risks", "Riesgos"] },
    { key: "log", group: "quality", icon: "🧹", tab: "tab_projectlog", labels: ["Log", "Registro"] },
];

export const TILE_KEYS: readonly TileKey[] = TILES.map((tile) => tile.key);

/** Default name of the Summary tab, then the labels tried; then the second tab of the form. */
export const SUMMARY_TAB = "Summary";
export const SUMMARY_LABELS: readonly string[] = ["Summary", "Resumen", "General"];
/** Tab of the hub itself: never a navigation target. */
export const HOME_TAB = "tab_home";

export function isTileKey(value: string): value is TileKey {
    return (TILE_KEYS as readonly string[]).includes(value);
}
