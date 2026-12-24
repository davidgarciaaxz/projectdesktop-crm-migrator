import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Tooltip, makeStyles, tokens,
} from "@fluentui/react-components";
import { GetString } from "../model/types";
import { HELP_LINE_BREAK, HelpText } from "./HelpText";

interface HelpSection {
    title: string;
    rows: string[];
}

/** Help rows: each resx value is "name|what it shows|how it is calculated", grouped in sections. */
export const HELP_SECTIONS: HelpSection[] = [
    { title: "help_secGeneral", rows: ["help_purpose", "help_version", "help_warnings", "help_calculatedOn", "help_export", "help_readOnly"] },
    { title: "help_secKpis", rows: ["help_kpiBudget", "help_kpiActual", "help_kpiConsumption", "help_kpiForecast", "help_kpiVariance", "help_kpiContingency"] },
    { title: "help_secChart", rows: ["help_chart", "help_chartBudget", "help_chartActual", "help_chartForecast", "help_chartCeiling", "help_chartBac"] },
    { title: "help_secSide", rows: ["help_versions", "help_projectApproved", "help_evm"] },
    {
        title: "help_secTable",
        rows: [
            "help_group", "help_onlyWarnings", "help_colBudget", "help_colBudgetToDate", "help_colConsumption", "help_colVariance", "help_trafficLight",
            "help_consumptionStd", "help_monthly",
        ],
    },
    { title: "help_secData", rows: ["help_sources", "help_recalculate", "help_varianceStd"] },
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

export interface HelpDialogProps {
    getString: GetString;
}

export const HelpDialog: React.FC<HelpDialogProps> = ({ getString }) => {
    const styles = useStyles();
    const [open, setOpen] = React.useState(false);
    return (
        <>
            <Button size="small" appearance="secondary" icon={<InfoIcon />} onClick={() => setOpen(true)}>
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
