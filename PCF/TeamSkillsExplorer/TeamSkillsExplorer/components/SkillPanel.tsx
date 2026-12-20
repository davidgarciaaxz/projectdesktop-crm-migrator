import { Button } from "@fluentui/react-components";
import * as React from "react";
import { SkillStat } from "../logic/teamMap";
import { palette } from "./palette";
import { GetString, fill, toneColors } from "./util";

export interface SkillPanelProps {
    stat: SkillStat;
    expertLevel: number;
    /** False when nobody in the loaded data has the skill: it cannot be used as a filter condition. */
    canFilter: boolean;
    getString: GetString;
    onClose: () => void;
    onShowInDirectory: () => void;
    onShowExperts: () => void;
    onOpenPerson: (id: string) => void;
}

const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";
const TITLE_ID = "team-skills-explorer-skill-title";

const styles: Record<string, React.CSSProperties> = {
    backdrop: {
        position: "fixed", top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000,
        backgroundColor: "rgba(0, 0, 0, 0.3)", display: "flex", justifyContent: "flex-end",
    },
    dialog: {
        width: "420px", maxWidth: "100%", height: "100%", boxSizing: "border-box", overflowY: "auto", outline: "none",
        backgroundColor: palette.card, color: palette.text, borderLeft: `1px solid ${palette.border}`,
        boxShadow: "-4px 0 16px rgba(0, 0, 0, 0.18)", padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px",
    },
    header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" },
    title: { margin: 0, fontSize: "18px", fontWeight: 600, color: palette.navy },
    close: {
        flex: "0 0 auto", width: "28px", height: "28px", lineHeight: "24px", padding: 0, fontSize: "18px", cursor: "pointer",
        color: palette.text, backgroundColor: "transparent", border: `1px solid ${palette.border}`, borderRadius: "4px",
    },
    summary: { margin: 0, fontSize: "13px", color: palette.textMuted },
    actions: { display: "flex", flexWrap: "wrap", gap: "8px" },
    list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "4px" },
    person: {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", width: "100%", padding: "6px 8px", cursor: "pointer",
        textAlign: "left", fontSize: "13px", color: palette.navy, backgroundColor: palette.card, border: `1px solid ${palette.border}`,
        borderRadius: "6px",
    },
    personName: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    level: { flex: "0 0 auto", padding: "1px 8px", fontSize: "12px", fontWeight: 600, borderRadius: "10px" },
    empty: { fontSize: "13px", color: palette.textMuted },
};

export const SkillPanel: React.FC<SkillPanelProps> = ({
    stat, expertLevel, canFilter, getString, onClose, onShowInDirectory, onShowExperts, onOpenPerson,
}) => {
    const dialogRef = React.useRef<HTMLDivElement>(null);
    const onCloseRef = React.useRef(onClose);
    onCloseRef.current = onClose;

    // Focus moves into the panel when it opens and back to the element that opened it when it closes.
    React.useEffect(() => {
        const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialogRef.current?.focus();
        return () => {
            trigger?.focus();
        };
    }, []);

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        if (event.key === "Escape") {
            event.stopPropagation();
            onCloseRef.current();
            return;
        }
        if (event.key !== "Tab" || !dialogRef.current) return;
        const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === dialogRef.current)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    };

    const separator = getString("MetaSeparator");
    const title = `${stat.skill.isCertification ? "★ " : ""}${stat.skill.name}`;
    const summary = fill(getString("TeamMapPanelSummary"), String(stat.holders.length), String(expertLevel), String(stat.expertCount));

    return (
        <div
            style={styles.backdrop}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={TITLE_ID}
                tabIndex={-1}
                style={styles.dialog}
                onKeyDown={onKeyDown}
            >
                <div style={styles.header}>
                    <h2 id={TITLE_ID} style={styles.title}>{title}</h2>
                    <button type="button" style={styles.close} aria-label={getString("HelpClose")} title={getString("HelpClose")} onClick={onClose}>
                        ×
                    </button>
                </div>
                <p style={styles.summary}>{summary}</p>
                <div style={styles.actions}>
                    <Button appearance="primary" disabled={!canFilter} onClick={onShowInDirectory}>{getString("TeamMapShowDirectory")}</Button>
                    <Button disabled={!canFilter || stat.expertCount === 0} onClick={onShowExperts}>{getString("TeamMapShowExperts")}</Button>
                </div>
                {stat.holders.length === 0 ? <span style={styles.empty}>{getString("TeamMapPanelEmpty")}</span> : (
                    <ul style={styles.list}>
                        {stat.holders.map((holder) => {
                            const tone = toneColors(holder.level);
                            const levelText = holder.level ? `${holder.level.value}${separator}${holder.level.name}` : getString("TeamMapPanelNoLevel");
                            return (
                                <li key={holder.person.id}>
                                    <button type="button" style={styles.person} onClick={() => onOpenPerson(holder.person.id)}>
                                        <span style={styles.personName}>{holder.person.name}</span>
                                        <span style={{ ...styles.level, backgroundColor: tone.background, color: tone.color }}>{levelText}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
};
