import * as React from "react";
import { Button, FluentProvider, MessageBar, MessageBarBody, Theme, mergeClasses } from "@fluentui/react-components";
import { FormTab, parseConfig, resolveSummary, resolveTab, resolveTabs } from "../model/config";
import { DayKey, todayKey } from "../model/period";
import { pillsOf, plural } from "../model/rules";
import { GROUPS, TILES, TILE_KEYS, TileDef } from "../model/tiles";
import { GetString, TileDataMap, TileKey, TileState, TileStates } from "../model/types";
import { allSettled, messageOf } from "../services/dataverse";
import { HubService } from "../services/HubService";
import { FocusResult, FormNavigator } from "../services/navigation";
import { HelpDialog, helpTooltip } from "./HelpDialog";
import { createFormatters, template } from "./format";
import { TILE_HELP, TILE_NAME, tileView } from "./present";
import { PILL_COLORS, useStyles } from "./styles";
import { Tile, TileMode } from "./Tile";

export interface ProjectHubViewProps {
    projectId: string;
    service: HubService;
    getString: GetString;
    locale: string;
    theme: Theme;
    width: number;
    /** Manifest properties (raw text). */
    tabMap: string;
    summaryTab: string;
    hiddenTiles: string;
    /** Finds the client API of the form; called again on each click (injected so that it can be replaced in tests). */
    navigator: () => FormNavigator | undefined;
    /** Today (tests); the local date when omitted. */
    today?: DayKey;
}

const GROUP_TITLE: Record<string, string> = {
    planning: "group_planning", tracking: "group_tracking", finance: "group_finance", resources: "group_resources", quality: "group_quality",
};
/** Create mode: attempts to find the form tabs before giving up the jump to the Summary tab. */
const SUMMARY_ATTEMPTS = 6;
const SUMMARY_RETRY_MS = 400;
/** The form may add tabs after the control is shown: they are read again once after this delay. */
const TABS_RETRY_MS = 1500;

function setTile<K extends TileKey>(states: TileStates, key: K, state: TileState<TileDataMap[K]>): TileStates {
    const change: Partial<Record<K, TileState<TileDataMap[K]>>> = {};
    change[key] = state;
    return { ...states, ...change } as TileStates;
}

/** The same loading or error state for every tile of the list. */
function sameState(keys: readonly TileKey[], state: { status: "loading" } | { status: "error"; error: string }): TileStates {
    const result: Partial<Record<TileKey, typeof state>> = {};
    for (const key of keys) result[key] = state;
    return result as TileStates;
}

function readTabs(navigator: () => FormNavigator | undefined): FormTab[] | undefined {
    try {
        return navigator()?.tabs();
    } catch {
        return undefined;
    }
}

export const ProjectHubView: React.FC<ProjectHubViewProps> = (props) => {
    const { projectId, service, getString, locale, theme, width, navigator } = props;
    const styles = useStyles();
    const fmt = React.useMemo(() => createFormatters(locale), [locale]);
    const today = React.useMemo(() => props.today ?? todayKey(), [props.today]);
    const config = React.useMemo(() => parseConfig(props.tabMap, props.hiddenTiles), [props.tabMap, props.hiddenTiles]);
    const visible = React.useMemo(() => TILE_KEYS.filter((key) => !config.hidden.has(key)), [config]);
    const [reload, setReload] = React.useState(0);
    const [states, setStates] = React.useState<TileStates>({});
    const [tabs, setTabs] = React.useState<FormTab[] | undefined>(() => readTabs(navigator));
    /** Tiles whose tab is hidden and could not be shown, and tiles whose tab disappeared, found when clicking. */
    const [blocked, setBlocked] = React.useState<Partial<Record<TileKey, "hidden" | "notFound">>>({});
    const [navError, setNavError] = React.useState<string>();
    const summaryDone = React.useRef(false);
    const projectRef = React.useRef(projectId);
    projectRef.current = projectId;

    // Form tabs: read on mount and once more later (the form may still be adding tabs).
    React.useEffect(() => {
        const timer = window.setTimeout(() => setTabs(readTabs(navigator)), TABS_RETRY_MS);
        return () => window.clearTimeout(timer);
    }, [navigator]);

    // Create mode: open the Summary tab once (the hub tab is the first one). Never after the record has been saved.
    React.useEffect(() => {
        if (projectId || summaryDone.current) return undefined;
        let attempts = 0;
        let timer: number | undefined;
        const tryFocus = (): void => {
            if (summaryDone.current || projectRef.current) return;
            attempts += 1;
            const nav = navigator();
            const summary = nav ? resolveSummary(nav.tabs(), props.summaryTab) : undefined;
            if (nav && summary) {
                summaryDone.current = true;
                nav.focus(summary.name);
                return;
            }
            if (attempts >= SUMMARY_ATTEMPTS) {
                summaryDone.current = true;
                return;
            }
            timer = window.setTimeout(tryFocus, SUMMARY_RETRY_MS);
        };
        tryFocus();
        return () => {
            if (timer !== undefined) window.clearTimeout(timer);
        };
    }, [projectId, navigator, props.summaryTab]);

    // Data: one loader per visible tile; each tile shows its result (or its error) as soon as it arrives.
    const loadKey = `${projectId}|${reload}|${visible.join(",")}`;
    React.useEffect(() => {
        if (!projectId) return undefined;
        let active = true;
        setStates(sameState(visible, { status: "loading" }));
        let loaders: ReturnType<HubService["loaders"]>;
        try {
            loaders = service.loaders(projectId, today);
        } catch (error: unknown) {
            setStates(sameState(visible, { status: "error", error: messageOf(error) }));
            return undefined;
        }
        const run = async <K extends TileKey>(key: K): Promise<void> => {
            try {
                const data = await loaders[key]();
                if (active) setStates((current) => setTile(current, key, { status: "loaded", data }));
            } catch (error: unknown) {
                if (active) setStates((current) => setTile(current, key, { status: "error", error: messageOf(error) }));
            }
        };
        void allSettled(visible.map((key) => run(key)));
        return () => { active = false; };
    }, [loadKey, service, today]);

    const matches = React.useMemo(() => resolveTabs(tabs ?? [], config), [tabs, config]);
    const pills = React.useMemo(() => pillsOf(states), [states]);
    const getTabs = React.useCallback(() => readTabs(navigator), [navigator]);

    const wrap = (content: React.ReactNode): React.ReactElement => (
        <FluentProvider theme={theme} style={{ width: "100%" }}>
            <div className={styles.root} style={width > 0 ? { maxWidth: `${width}px` } : undefined}>{content}</div>
        </FluentProvider>
    );
    const message = (intent: "info" | "warning" | "error" | "success", text: string, key?: string): React.ReactElement => (
        <MessageBar key={key} intent={intent}><MessageBarBody>{text}</MessageBarBody></MessageBar>
    );

    if (!projectId) return wrap(message("info", getString("saveProject")));

    const navAvailable = tabs !== undefined && tabs.length > 0;
    const tileName = (key: TileKey): string => getString(TILE_NAME[key]);

    /** Click on a tile or a pill: the tabs are read again, the tab is shown if it is hidden, then focused. */
    const openTile = (key: TileKey): void => {
        setNavError(undefined);
        const nav = navigator();
        const current = nav?.tabs();
        if (!nav || !current || current.length === 0) {
            setTabs(undefined);
            return;
        }
        setTabs(current);
        const match = resolveTab(current, config, key);
        if (!match.tab) {
            setBlocked((value) => ({ ...value, [key]: "notFound" }));
            return;
        }
        const result: FocusResult = nav.focus(match.tab.name);
        if (result === "ok") {
            setBlocked((value) => ({ ...value, [key]: undefined }));
        } else if (result === "hidden" || result === "notFound") {
            setBlocked((value) => ({ ...value, [key]: result }));
        } else {
            setNavError(template(getString("navError"), match.tab.label || match.tab.name));
        }
    };
    const onOpen = (tile: TileDef): void => openTile(tile.key);

    const modeOf = (key: TileKey): { mode: TileMode; reason: string } => {
        if (!navAvailable) return { mode: "static", reason: "" };
        const block = blocked[key];
        if (block === "hidden") return { mode: "muted", reason: getString("tabHidden") };
        if (block === "notFound" || !matches[key].tab) return { mode: "muted", reason: getString("tabNotFound") };
        return { mode: "ok", reason: "" };
    };

    const evmState = states.evm;
    const forecastState = states.forecast;
    const cutoff = evmState?.status === "loaded" ? evmState.data.snapshot?.cutoff
        : forecastState?.status === "loaded" ? forecastState.data.cutoff : undefined;
    const dataDate = cutoff === undefined
        ? template(getString("dataDate"), fmt.day(today))
        : template(getString("dataDateCutoff"), fmt.day(today), fmt.day(cutoff));

    const notices: React.ReactElement[] = [];
    if (!navAvailable) notices.push(message("warning", getString("navUnavailable"), "nav"));
    if (navError) notices.push(message("error", navError, "navError"));
    if (config.unknown.length > 0) {
        notices.push(message("warning", template(getString("configUnknown"), config.unknown.join(", "), TILE_KEYS.join(", ")), "config"));
    }

    const groups = GROUPS.map((group) => ({ group, tiles: TILES.filter((tile) => tile.group === group && !config.hidden.has(tile.key)) }))
        .filter((item) => item.tiles.length > 0);

    return wrap(<>
        <div className={styles.toolbar}>
            <h2 className={styles.heading}>{getString("heading")}</h2>
            <span className={mergeClasses(styles.dataDate, "dataDate")}>{dataDate}</span>
            <span className={styles.spacer} />
            <Button size="small" onClick={() => setReload((value) => value + 1)}>{getString("refresh")}</Button>
            <HelpDialog getString={getString} getTabs={getTabs} config={config} />
        </div>
        {notices.length > 0 && <div className={styles.notices}>{notices}</div>}
        {pills.length > 0 && (
            <div className={mergeClasses(styles.pills, "pills")}>
                {pills.map((pill) => {
                    const text = pill.ratio !== undefined
                        ? template(getString(pill.key), fmt.ratio(pill.ratio))
                        : template(plural(getString(pill.key), pill.count ?? 0), fmt.integer(pill.count ?? 0));
                    return (
                        <button
                            key={`${pill.tile}|${pill.key}`}
                            type="button"
                            className={mergeClasses(styles.pill, "pill")}
                            data-tone={pill.tone}
                            style={PILL_COLORS[pill.tone]}
                            title={navAvailable ? template(getString("pillOpen"), tileName(pill.tile)) : undefined}
                            onClick={() => openTile(pill.tile)}
                        >
                            {text}
                        </button>
                    );
                })}
            </div>
        )}
        <div className={styles.groups}>
            {groups.map(({ group, tiles }) => (
                <section key={group} className={styles.group}>
                    <h3 className={styles.groupTitle}>{getString(GROUP_TITLE[group])}</h3>
                    {tiles.map((tile) => {
                        const view = tileView(tile.key, states[tile.key], fmt, getString);
                        const { mode, reason } = modeOf(tile.key);
                        const tooltip = [reason, view.error ? template(getString("tileError"), view.error) : ""].filter((item) => item !== "").join(" · ");
                        return (
                            <Tile
                                key={tile.key}
                                def={tile}
                                name={tileName(tile.key)}
                                view={view}
                                mode={mode}
                                tooltip={tooltip}
                                helpText={helpTooltip(getString, TILE_HELP[tile.key])}
                                helpLabel={template(getString("helpOf"), tileName(tile.key))}
                                openLabel={getString("open")}
                                onOpen={onOpen}
                            />
                        );
                    })}
                </section>
            ))}
        </div>
    </>);
};
