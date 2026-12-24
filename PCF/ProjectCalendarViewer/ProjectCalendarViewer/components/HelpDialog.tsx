import * as React from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, makeStyles, tokens } from "@fluentui/react-components";
import { GetString } from "../models";
import { HelpText } from "./HelpText";

/** Help rows: each resx value is "name|what it shows|how it is calculated". */
export const HELP_ROWS = ["helpCal1", "helpCal2", "helpCal3", "helpCal4", "helpCal5", "helpCal6", "helpCal7", "helpCal8", "helpCal9", "helpCal10"];

/** Tooltip text of a KPI card from its help row: what it shows, then how it is calculated. */
export function helpTooltip(getString: GetString, key: string): string {
    const [, shows, how] = getString(key).split("|");
    return shows && how ? `${shows}.\u00B6${how}` : "";
}

const useStyles = makeStyles({
    surface: { maxWidth: "960px", width: "95vw" },
    content: { maxHeight: "70vh", overflowY: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: tokens.fontSizeBase200 },
    th: {
        textAlign: "left", padding: "6px 8px", backgroundColor: "#F3F2F1", color: "#1F4E79",
        fontWeight: tokens.fontWeightSemibold, borderBottom: "1px solid #E1DFDD", position: "sticky", top: 0,
    },
    td: { padding: "6px 8px", verticalAlign: "top", borderBottom: "1px solid #E1DFDD" },
    name: { fontWeight: tokens.fontWeightSemibold, whiteSpace: "nowrap" },
});

const InfoIcon: React.FC = () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 7.2v4" strokeLinecap="round" />
        <circle cx="8" cy="4.8" r="0.4" fill="currentColor" />
    </svg>
);

export const HelpDialog: React.FC<{ getString: GetString }> = ({ getString }) => {
    const styles = useStyles();
    const [open, setOpen] = React.useState(false);
    return (
        <>
            <Button appearance="secondary" icon={<InfoIcon />} onClick={() => setOpen(true)}>
                {getString("helpButton")}
            </Button>
            <Dialog modalType="modal" open={open} onOpenChange={(_event, data) => setOpen(data.open)}>
                <DialogSurface className={styles.surface}>
                    <DialogBody>
                        <DialogTitle>{getString("helpTitle")}</DialogTitle>
                        <DialogContent className={styles.content}>
                            <table className={styles.table}>
                                <thead>
                                    <tr>
                                        <th className={styles.th}>{getString("helpColElement")}</th>
                                        <th className={styles.th}>{getString("helpColShows")}</th>
                                        <th className={styles.th}>{getString("helpColHow")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {HELP_ROWS.map((key) => {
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
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="primary" onClick={() => setOpen(false)}>{getString("helpClose")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>
        </>
    );
};
