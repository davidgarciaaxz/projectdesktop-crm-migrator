import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { Rag } from "../metrics";
import { palette, toneColor } from "./palette";

export interface Phase2Props {
    /** Hidden until the status report exists. Schedule and financial lights are ready from SPI and CPI. */
    visible: boolean;
    text: (key: string) => string;
    schedule: Rag;
    financial: Rag;
    signed: string;
}

const lights = ["Phase2Technical", "Phase2Schedule", "Phase2Contractual", "Phase2Financial", "Phase2Client"] as const;
const facts = ["Phase2ClientName", "Phase2Signed", "Phase2Object", "Phase2Scope", "Phase2Exclusions", "Phase2Milestones", "Phase2Assumptions", "Phase2Team"] as const;

const useStyles = makeStyles({
    block: { display: "grid", gridTemplateColumns: "220px 1fr", gap: "12px", marginTop: "12px" },
    card: { backgroundColor: palette.card, border: `1px solid ${palette.line}`, borderRadius: "8px", padding: "12px" },
    title: { margin: "0 0 8px", color: palette.teal, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    lights: { display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "8px" },
    light: { backgroundColor: palette.paper, borderRadius: "8px", padding: "8px", textAlign: "center", color: palette.navy, fontSize: "12px" },
    dot: { width: "14px", height: "14px", borderRadius: "50%", backgroundColor: palette.neutral, margin: "0 auto 6px" },
    fact: { display: "flex", justifyContent: "space-between", gap: "8px", padding: "4px 0", borderBottom: `1px solid ${palette.line}`, fontSize: "12px" },
    banner: { marginTop: "12px", backgroundColor: palette.navy, color: "#fff", borderRadius: "8px", padding: "10px 12px", fontSize: "13px" },
});

export const Phase2Blocks: React.FC<Phase2Props> = ({ visible, text, schedule, financial, signed }) => {
    const styles = useStyles();
    if (!visible) return null;
    const dash = text("NotAvailable");
    const toneFor = (key: typeof lights[number]): Rag => key === "Phase2Schedule" ? schedule : key === "Phase2Financial" ? financial : "neutral";
    return (
        <section>
            <div className={styles.block}>
                <div className={styles.card}>
                    <h2 className={styles.title}>{text("Phase2Card")}</h2>
                    {facts.map((key) => (
                        <div key={key} className={styles.fact}><span>{text(key)}</span><span>{key === "Phase2Signed" ? signed : dash}</span></div>
                    ))}
                </div>
                <div>
                    <h2 className={styles.title}>{text("Phase2Status")}</h2>
                    <div className={styles.lights}>
                        {lights.map((key) => (
                            <div key={key} className={styles.light}>
                                <div className={styles.dot} style={{ backgroundColor: toneColor(toneFor(key)) }} />
                                <div>{text(key)}</div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
            <div className={styles.banner}><strong>{text("Phase2Decisions")}</strong> {text("Phase2DecisionHint")}</div>
        </section>
    );
};
