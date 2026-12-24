import * as React from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, makeStyles } from "@fluentui/react-components";
import { palette } from "./palette";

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
    how: { display: "flex", flexDirection: "column", rowGap: "4px" },
    line: { margin: 0 },
    formula: { display: "grid", gridTemplateColumns: "max-content max-content 1fr", columnGap: "6px", alignItems: "baseline" },
    term: {
        fontWeight: 700,
        color: palette.tealText,
        backgroundColor: palette.soft,
        borderRadius: "4px",
        padding: "0 5px",
        whiteSpace: "nowrap",
    },
    eq: { color: palette.textMuted, fontWeight: 600 },
    colour: { display: "flex", columnGap: "6px", alignItems: "baseline", color: palette.textMuted },
    dots: { display: "inline-flex", columnGap: "2px", flexShrink: 0, transform: "translateY(1px)" },
    dot: { width: "7px", height: "7px", borderRadius: "50%", display: "inline-block" },
    warn: {
        margin: 0,
        padding: "4px 8px",
        borderLeft: `3px solid ${palette.amber}`,
        backgroundColor: "#FFF8E6",
        borderRadius: "2px",
    },
    note: { margin: "0 0 8px", fontSize: "12px", lineHeight: "1.5" },
});

function splitRow(text: string): string[] {
    const parts = text.split(SEPARATOR).map((part) => part.trim());
    while (parts.length < COLUMN_COUNT) parts.push("");
    return parts.slice(0, COLUMN_COUNT);
}

/** Lines inside the "how" column: "¶" starts a new line. */
const LINE_BREAK = "¶";
/** "» " = colour rule (traffic light); "⚠" = warning box; "TERM = expression" = formula row. */
const COLOUR_PREFIX = "»";
const WARN_PREFIX = "⚠";
const FORMULA = /^(Σ?[A-Z][A-Za-z_]*(?: %)?)\s=\s(.+)$/;

const HowCell: React.FC<{ text: string; styles: ReturnType<typeof useStyles> }> = ({ text, styles }) => {
    if (!text.includes(LINE_BREAK)) return <>{text}</>;
    const lines = text.split(LINE_BREAK).map((line) => line.trim()).filter((line) => line.length > 0);
    return (
        <div className={styles.how}>
            {lines.map((line, index) => {
                if (line.startsWith(COLOUR_PREFIX)) {
                    return (
                        <p key={index} className={`${styles.line} ${styles.colour}`}>
                            <span className={styles.dots} aria-hidden="true">
                                <span className={styles.dot} style={{ backgroundColor: palette.red }} />
                                <span className={styles.dot} style={{ backgroundColor: palette.amber }} />
                                <span className={styles.dot} style={{ backgroundColor: palette.green }} />
                            </span>
                            <span>{line.slice(COLOUR_PREFIX.length).trim()}</span>
                        </p>
                    );
                }
                if (line.startsWith(WARN_PREFIX)) {
                    return <p key={index} className={styles.warn}>{line}</p>;
                }
                const match = FORMULA.exec(line);
                if (match) {
                    return (
                        <div key={index} className={styles.formula}>
                            <span className={styles.term}>{match[1]}</span>
                            <span className={styles.eq}>=</span>
                            <span>{match[2]}</span>
                        </div>
                    );
                }
                return <p key={index} className={styles.line}>{line}</p>;
            })}
        </div>
    );
};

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
            <Button appearance="subtle" size="small" icon={<InfoIcon />} data-noprint="true" onClick={() => setOpen(true)}>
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
                                                        <td className={styles.td}><HowCell text={how} styles={styles} /></td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </section>
                            ))}
                            <section className={styles.section}>
                                <h3 className={styles.label}>{getString(NOTES_TITLE)}</h3>
                                {NOTES.map((key) => <p key={key} className={styles.note}>{getString(key)}</p>)}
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
