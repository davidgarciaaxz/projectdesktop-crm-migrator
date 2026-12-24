import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Tooltip, makeStyles, tokens,
} from "@fluentui/react-components";
import { GetString } from "../models";
import { HELP_LINE_BREAK, HelpText } from "./HelpText";

/** Help rows: each resx value is "name|what it shows|how it is calculated", grouped in sections. */
const SECTIONS: { title: string; rows: string[] }[] = [
    { title: "help_secGeneral", rows: ["help_matrix", "help_generic", "help_window", "help_view", "help_filter", "help_export"] },
    { title: "help_secCells", rows: ["help_capacity", "help_load", "help_cellColour", "help_cellBar", "help_rowTotal"] },
    { title: "help_secFlags", rows: ["help_flagUnbooked", "help_flagOther"] },
    { title: "help_secKpis", rows: ["help_kpiAssigned", "help_kpiBooked", "help_kpiUnbooked", "help_kpiOver", "help_kpiOther"] },
    { title: "help_secDetail", rows: ["help_detailTasks", "help_detailBookings", "help_detailOther"] },
    { title: "help_secOther", rows: ["help_permissions", "help_calendar"] },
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

/** Small ⓘ with the help of a KPI card. */
export const KpiHelpIcon: React.FC<{ text: string; label: string }> = ({ text, label }) => {
    const styles = useStyles();
    if (!text) return null;
    return (
        <Tooltip content={<HelpText text={text} />} relationship="description">
            <Button className={styles.icon} appearance="transparent" size="small" aria-label={label}>ⓘ</Button>
        </Tooltip>
    );
};

export const HelpDialog: React.FC<{ getString: GetString }> = ({ getString }) => {
    const styles = useStyles();
    const [open, setOpen] = React.useState(false);
    return (
        <>
            <Button appearance="secondary" icon={<InfoIcon />} onClick={() => setOpen(true)}>
                {getString("help_button")}
            </Button>
            <Dialog modalType="modal" open={open} onOpenChange={(_event, data) => setOpen(data.open)}>
                <DialogSurface className={styles.surface}>
                    <DialogBody>
                        <DialogTitle>{getString("help_title")}</DialogTitle>
                        <DialogContent className={styles.content}>
                            {SECTIONS.map((section) => (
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
