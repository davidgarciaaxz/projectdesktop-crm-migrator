import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Tooltip, makeStyles, tokens,
} from "@fluentui/react-components";
import { InfoRegular } from "@fluentui/react-icons";
import { GetString } from "../models";
import { HELP_LINE_BREAK, HelpText } from "./HelpText";

/** Help rows: each resx value is "name|what it shows|how it is calculated". KPI rows are named help_<kpi label key>. */
const SECTIONS: { title: string; rows: string[] }[] = [
    {
        title: "help_secCalendar",
        rows: ["help_workingHours", "help_workingDays", "help_vacationDays", "help_cal_holidays", "help_absenceHours", "help_exceptions",
            "help_breakHours", "help_nonWorkingHours", "help_availability", "help_views", "help_overlay"],
    },
    {
        title: "help_secWorkload",
        rows: ["help_wl_capacity", "help_wl_confirmed", "help_wl_proposed", "help_wl_assigned", "help_wl_unbooked", "help_wl_occupancy",
            "help_wl_overDays", "help_wl_notices", "help_wl_range"],
    },
];

/** Tooltip text of a KPI card from its help row: what it shows, then how it is calculated ("" if the row does not exist). */
export function kpiHelp(getString: GetString, kpiKey: string): string {
    const [, shows, how] = getString(`help_${kpiKey}`).split("|");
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
            <Button appearance="secondary" size="small" icon={<InfoRegular />} onClick={() => setOpen(true)}>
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
