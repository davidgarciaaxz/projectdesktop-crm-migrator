import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Tooltip, makeStyles, tokens,
} from "@fluentui/react-components";
import { FormTab, HubConfig, resolveTabs, suggestedTabMap } from "../model/config";
import { HOME_TAB, TILES } from "../model/tiles";
import { GetString } from "../model/types";
import { TILE_NAME } from "./present";
import { HELP_LINE_BREAK, HelpText } from "./HelpText";

interface HelpSection {
    title: string;
    rows: string[];
}

/** Help rows: each resx value is "name|what it shows|how it is calculated", grouped in sections. */
export const HELP_SECTIONS: HelpSection[] = [
    { title: "help_secGeneral", rows: ["help_purpose", "help_dataDate", "help_pills", "help_dots", "help_thresholds", "help_loading", "help_readOnly"] },
    { title: "group_planning", rows: ["help_tileTasks", "help_tileExecution", "help_tileBaseline"] },
    { title: "group_tracking", rows: ["help_tileProgress", "help_tileEvm", "help_tileSchedule"] },
    { title: "group_finance", rows: ["help_tileBudget", "help_tileForecast", "help_tileBilling"] },
    { title: "group_resources", rows: ["help_tileTeam", "help_tileAssignments", "help_tileCalendar"] },
    { title: "group_quality", rows: ["help_tileRisks", "help_tileLog"] },
    {
        title: "help_secConfig",
        rows: ["help_navigation", "help_hiddenTabs", "help_tabMap", "help_tabDefaults", "help_summaryTab", "help_hiddenTiles", "help_createMode", "help_noNavigation"],
    },
];

/** Tooltip text of a KPI card from its help row: what it shows, then how it is calculated. */
export function helpTooltip(getString: GetString, key: string): string {
    const [, shows, how] = getString(key).split("|");
    return shows && how ? `${shows}.${HELP_LINE_BREAK}${how}` : "";
}

const useStyles = makeStyles({
    surface: { maxWidth: "1000px", width: "95vw" },
    content: { maxHeight: "70vh", overflowY: "auto" },
    section: { margin: `${tokens.spacingVerticalM} 0 ${tokens.spacingVerticalXS}`, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
    table: { width: "100%", borderCollapse: "collapse", fontSize: tokens.fontSizeBase200 },
    th: {
        textAlign: "left", padding: "6px 8px", backgroundColor: tokens.colorNeutralBackground3, fontWeight: tokens.fontWeightSemibold,
        borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    },
    td: { padding: "6px 8px", verticalAlign: "top", borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
    name: { fontWeight: tokens.fontWeightSemibold },
    icon: { minWidth: "20px", height: "20px", padding: 0, color: tokens.colorNeutralForeground3 },
    intro: { margin: `0 0 ${tokens.spacingVerticalXS}`, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
    code: {
        display: "block", whiteSpace: "pre-wrap", wordBreak: "break-all", margin: `${tokens.spacingVerticalXS} 0`, padding: "6px 8px",
        fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, backgroundColor: tokens.colorNeutralBackground3, borderRadius: "4px",
    },
    muted: { color: tokens.colorNeutralForeground3 },
});

const InfoIcon: React.FC = () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 7.2v4" strokeLinecap="round" />
        <circle cx="8" cy="4.8" r="0.4" fill="currentColor" />
    </svg>
);

export interface KpiHelpIconProps {
    text: string;
    label: string;
}

/** Small ⓘ with the help of a KPI card. */
export const KpiHelpIcon: React.FC<KpiHelpIconProps> = ({ text, label }) => {
    const styles = useStyles();
    if (!text) return null;
    return (
        <Tooltip content={<HelpText text={text} />} relationship="description">
            <Button className={styles.icon} appearance="transparent" size="small" aria-label={label}>ⓘ</Button>
        </Tooltip>
    );
};

interface FormTabsProps {
    getString: GetString;
    tabs: FormTab[] | undefined;
    config: HubConfig;
}

/** «Form tabs» section: name and label of every tab from the client API, the tiles that open it and the tabMap that reproduces it. */
const FormTabs: React.FC<FormTabsProps> = ({ getString, tabs, config }) => {
    const styles = useStyles();
    if (!tabs || tabs.length === 0) return <p className={styles.intro}>{getString("tabs_unavailable")}</p>;
    const matches = resolveTabs(tabs, config);
    const tilesOf = (name: string): string => TILES
        .filter((tile) => matches[tile.key].tab?.name === name)
        .map((tile) => `${getString(TILE_NAME[tile.key])} (${tile.key})`)
        .join(", ");
    const missing = TILES.filter((tile) => !matches[tile.key].tab).map((tile) => tile.key);
    return (
        <>
            <p className={styles.intro}>{getString("tabs_intro")}</p>
            <table className={styles.table}>
                <thead>
                    <tr>
                        <th className={styles.th} style={{ width: "26%" }}>{getString("tabs_colName")}</th>
                        <th className={styles.th} style={{ width: "26%" }}>{getString("tabs_colLabel")}</th>
                        <th className={styles.th} style={{ width: "10%" }}>{getString("tabs_colVisible")}</th>
                        <th className={styles.th}>{getString("tabs_colTiles")}</th>
                    </tr>
                </thead>
                <tbody>
                    {tabs.map((tab, index) => (
                        <tr key={`${tab.name}|${index}`}>
                            <td className={`${styles.td} ${styles.name}`}>{tab.name}</td>
                            <td className={styles.td}>{tab.label}</td>
                            <td className={styles.td}>{getString(tab.visible ? "tabs_yes" : "tabs_no")}</td>
                            <td className={styles.td}>
                                {tab.name.toLowerCase() === HOME_TAB ? <span className={styles.muted}>{getString("tabs_home")}</span> : tilesOf(tab.name)}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className={styles.intro}>{getString("tabs_suggested")}</p>
            <code className={styles.code}>{suggestedTabMap(matches)}</code>
            {missing.length > 0 && <p className={styles.intro}>{getString("tabs_missing")} {missing.join(", ")}</p>}
        </>
    );
};

export interface HelpDialogProps {
    getString: GetString;
    /** Reads the form tabs when the dialog opens (undefined: the client API is not available). */
    getTabs: () => FormTab[] | undefined;
    config: HubConfig;
}

export const HelpDialog: React.FC<HelpDialogProps> = ({ getString, getTabs, config }) => {
    const styles = useStyles();
    const [open, setOpen] = React.useState(false);
    const [tabs, setTabs] = React.useState<FormTab[]>();
    const show = (): void => {
        setTabs(getTabs());
        setOpen(true);
    };
    return (
        <>
            <Button size="small" appearance="secondary" icon={<InfoIcon />} onClick={show}>
                {getString("help_button")}
            </Button>
            <Dialog modalType="modal" open={open} onOpenChange={(_event, data) => setOpen(data.open)}>
                <DialogSurface className={styles.surface}>
                    <DialogBody>
                        <DialogTitle>{getString("help_title")}</DialogTitle>
                        <DialogContent className={styles.content}>
                            {HELP_SECTIONS.map((section) => (
                                <React.Fragment key={section.title}>
                                    <h3 className={styles.section}>{getString(section.title)}</h3>
                                    <table className={styles.table}>
                                        <thead>
                                            <tr>
                                                <th className={styles.th} style={{ width: "18%" }}>{getString("help_colElement")}</th>
                                                <th className={styles.th} style={{ width: "27%" }}>{getString("help_colShows")}</th>
                                                <th className={styles.th}>{getString("help_colHow")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {section.rows.map((key) => {
                                                const [name, shows, how] = getString(key).split("|");
                                                return (
                                                    <tr key={key}>
                                                        <td className={`${styles.td} ${styles.name}`}>{name}</td>
                                                        <td className={styles.td}>{shows}</td>
                                                        <td className={styles.td}><HelpText text={how ?? ""} /></td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </React.Fragment>
                            ))}
                            <h3 className={styles.section}>{getString("tabs_title")}</h3>
                            <FormTabs getString={getString} tabs={tabs} config={config} />
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="primary" onClick={() => setOpen(false)}>{getString("help_close")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>
        </>
    );
};
