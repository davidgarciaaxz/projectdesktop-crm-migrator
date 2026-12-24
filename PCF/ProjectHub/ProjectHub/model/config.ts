import { HOME_TAB, SUMMARY_LABELS, SUMMARY_TAB, TILES, isTileKey } from "./tiles";
import { TileKey } from "./types";

/** A tab of the hosting form: internal name and label in the user's language. */
export interface FormTab {
    name: string;
    label: string;
    /** False for tabs hidden in the form XML (Project Operations shows some of them at runtime). */
    visible: boolean;
}

/** Parsed control configuration (manifest properties tabMap and hiddenTiles). */
export interface HubConfig {
    /** Tab name per tile key. */
    tabMap: Partial<Record<TileKey, string>>;
    hidden: ReadonlySet<TileKey>;
    /** Keys of tabMap or hiddenTiles that are not tile keys (shown as a warning). */
    unknown: string[];
}

/** How the tab of a tile was found: by the name in tabMap, by the default name, by its label, or not at all. */
export interface TabMatch {
    tab?: FormTab;
    by: "tabMap" | "default" | "label" | "none";
}

/** Lower case, trimmed, without accents: "Líneas base " → "lineas base". */
export function fold(value: string): string {
    return value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** "tasks=tab_tasks; evm=tab_evm" (separators ";" or new line; spaces ignored; keys in any case). */
export function parseConfig(tabMapText: string | null | undefined, hiddenText: string | null | undefined): HubConfig {
    const tabMap: Partial<Record<TileKey, string>> = {};
    const unknown: string[] = [];
    for (const part of (tabMapText ?? "").split(/[;\r\n]+/)) {
        const index = part.indexOf("=");
        if (index < 0) {
            if (part.trim() !== "") unknown.push(part.trim());
            continue;
        }
        const key = part.slice(0, index).trim().toLowerCase();
        const value = part.slice(index + 1).trim();
        if (isTileKey(key)) {
            if (value !== "") tabMap[key] = value;
        } else if (key !== "") {
            unknown.push(key);
        }
    }
    const hidden = new Set<TileKey>();
    for (const part of (hiddenText ?? "").split(/[,;\s]+/)) {
        const key = part.trim().toLowerCase();
        if (key === "") continue;
        if (isTileKey(key)) hidden.add(key);
        else unknown.push(key);
    }
    return { tabMap, hidden, unknown };
}

/** Tabs that can be navigated to: every tab except the hub's own tab. */
function targets(tabs: readonly FormTab[]): FormTab[] {
    return tabs.filter((tab) => tab.name.toLowerCase() !== HOME_TAB);
}

function byName(tabs: readonly FormTab[], name: string): FormTab | undefined {
    const wanted = name.trim().toLowerCase();
    return tabs.find((tab) => tab.name.toLowerCase() === wanted);
}

function byLabel(tabs: readonly FormTab[], labels: readonly string[]): FormTab | undefined {
    for (const label of labels) {
        const wanted = fold(label);
        const tab = tabs.find((item) => fold(item.label) === wanted);
        if (tab) return tab;
    }
    return undefined;
}

/** Tab of one tile: tabMap name, tabMap value read as a label, default tab name of the OESIA form, default labels (EN and ES). */
export function resolveTab(allTabs: readonly FormTab[], config: HubConfig, key: TileKey): TabMatch {
    const tabs = targets(allTabs);
    const tile = TILES.find((item) => item.key === key);
    const mapped = config.tabMap[key];
    const fromMap = mapped ? byName(tabs, mapped) ?? byLabel(tabs, [mapped]) : undefined;
    if (fromMap) return { tab: fromMap, by: "tabMap" };
    if (!tile) return { by: "none" };
    const fromDefault = byName(tabs, tile.tab);
    if (fromDefault) return { tab: fromDefault, by: "default" };
    const fromLabel = byLabel(tabs, tile.labels);
    return fromLabel ? { tab: fromLabel, by: "label" } : { by: "none" };
}

export function resolveTabs(tabs: readonly FormTab[], config: HubConfig): Record<TileKey, TabMatch> {
    const result = {} as Record<TileKey, TabMatch>;
    for (const tile of TILES) result[tile.key] = resolveTab(tabs, config, tile.key);
    return result;
}

/** Summary tab: summaryTab by name (or label), then the tab named Summary, the labels Summary / Resumen / General, then the second tab (never the hub's tab). */
export function resolveSummary(allTabs: readonly FormTab[], summaryTab: string | null | undefined): FormTab | undefined {
    const tabs = targets(allTabs);
    const wanted = (summaryTab ?? "").trim();
    if (wanted !== "") {
        const tab = byName(tabs, wanted) ?? byLabel(tabs, [wanted]);
        if (tab) return tab;
    }
    return byName(tabs, SUMMARY_TAB) ?? byLabel(tabs, SUMMARY_LABELS) ?? (targets(allTabs.slice(1))[0] as FormTab | undefined);
}

/** tabMap text that reproduces the current resolution with tab names (shown in the help to copy into the form). */
export function suggestedTabMap(matches: Record<TileKey, TabMatch>): string {
    return TILES.flatMap((tile) => {
        const tab = matches[tile.key].tab;
        return tab ? [`${tile.key}=${tab.name}`] : [];
    }).join("; ");
}
