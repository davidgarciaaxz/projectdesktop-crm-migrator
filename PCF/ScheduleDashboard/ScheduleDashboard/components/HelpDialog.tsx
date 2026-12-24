import * as React from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, makeStyles } from "@fluentui/react-components";
import { palette } from "./palette";
import { HelpText } from "./HelpText";

interface HelpDialogProps {
    getString: (key: string) => string;
}

interface HelpSection {
    title: string;
    rows: string[];
}

const SEPARATOR = "|";
const COLUMN_COUNT = 3;

const SECTIONS: HelpSection[] = [
    { title: "HelpSecGeneral", rows: ["HelpGen1", "HelpGen2", "HelpGen3", "HelpGen4"] },
    { title: "HelpSecCards", rows: ["HelpCard1", "HelpCard2", "HelpCard3", "HelpCard4", "HelpCard5", "HelpCard6"] },
    { title: "HelpSecMilestones", rows: ["HelpMs1", "HelpMs2", "HelpMs3", "HelpMs4"] },
    { title: "HelpSecTables", rows: ["HelpTab1", "HelpTab2", "HelpTab3"] },
    { title: "HelpSecDeps", rows: ["HelpDep1", "HelpDep2", "HelpDep3"] },
    { title: "HelpSecPortfolio", rows: ["HelpPf1", "HelpPf2", "HelpPf3", "HelpPf4", "HelpPf5", "HelpPf6", "HelpPf7", "HelpPf8"] },
    { title: "HelpSecEv", rows: ["HelpEv1", "HelpEv2", "HelpEv3", "HelpEv4", "HelpEv5", "HelpEv6", "HelpEv7", "HelpEv8", "HelpEv9", "HelpEv10"] },
    { title: "HelpSecRisks", rows: ["HelpRisk1", "HelpRisk2", "HelpRisk3", "HelpRisk4"] },
];
const NOTES_TITLE = "HelpSecNotes";
const NOTES = ["HelpNote1", "HelpNote2", "HelpNote3", "HelpNote4", "HelpNote5"];

const useStyles = makeStyles({
    surface: { maxWidth: "900px", width: "calc(100vw - 32px)", maxHeight: "80vh", display: "flex", flexDirection: "column" },
    body: { maxHeight: "calc(80vh - 32px)", overflow: "hidden" },
    content: { overflowY: "auto", minHeight: 0, paddingRight: "4px" },
    section: { marginTop: "14px" },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    th: {
        padding: "7px 8px",
        backgroundColor: palette.headerBg,
        borderBottom: `1px solid ${palette.border}`,
        color: palette.text,
        fontWeight: 600,
        textAlign: "left",
    },
    td: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top", lineHeight: "1.4" },
    name: { fontWeight: 600, width: "17%" },
    shows: { width: "23%" },
    note: { margin: "0 0 8px", fontSize: "12px", lineHeight: "1.5" },
});

function splitRow(text: string): string[] {
    const parts = text.split(SEPARATOR).map((part) => part.trim());
    while (parts.length < COLUMN_COUNT) parts.push("");
    return parts.slice(0, COLUMN_COUNT);
}

const InfoIcon: React.FC = () => (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden="true" focusable="false">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 7.2v4" strokeLinecap="round" />
        <circle cx="8" cy="4.8" r="0.4" fill="currentColor" />
    </svg>
);

export const HelpDialog: React.FC<HelpDialogProps> = ({ getString }) => {
    const styles = useStyles();
    const [open, setOpen] = React.useState(false);
    const headers = [getString("HelpColElement"), getString("HelpColShows"), getString("HelpColHow")];
    return (
        <>
            <Button appearance="secondary" size="small" icon={<InfoIcon />} data-noprint="true" onClick={() => setOpen(true)}>
                {getString("HelpButton")}
            </Button>
            <Dialog modalType="modal" open={open} onOpenChange={(_event, data) => setOpen(data.open)}>
                <DialogSurface className={styles.surface}>
                    <DialogBody className={styles.body}>
                        <DialogTitle>{getString("HelpTitle")}</DialogTitle>
                        <DialogContent className={styles.content}>
                            {SECTIONS.map((section) => (
                                <section key={section.title} className={styles.section}>
                                    <h3 className={styles.label}>{getString(section.title)}</h3>
                                    <table className={styles.table}>
                                        <thead>
                                            <tr>
                                                {headers.map((header) => <th key={header} className={styles.th}>{header}</th>)}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {section.rows.map((key) => {
                                                const [element, shows, how] = splitRow(getString(key));
                                                return (
                                                    <tr key={key}>
                                                        <td className={`${styles.td} ${styles.name}`}>{element}</td>
                                                        <td className={`${styles.td} ${styles.shows}`}>{shows}</td>
                                                        <td className={styles.td}><HelpText text={how} /></td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </section>
                            ))}
                            <section className={styles.section}>
                                <h3 className={styles.label}>{getString(NOTES_TITLE)}</h3>
                                {NOTES.map((key) => <div key={key} className={styles.note}><HelpText text={getString(key)} /></div>)}
                            </section>
                        </DialogContent>
                        <DialogActions>
                            <Button appearance="primary" onClick={() => setOpen(false)}>{getString("HelpClose")}</Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>
        </>
    );
};
