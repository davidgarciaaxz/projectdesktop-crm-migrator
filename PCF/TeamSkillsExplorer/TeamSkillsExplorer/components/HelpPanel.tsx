import * as React from "react";
import { palette } from "./palette";
import { HelpText } from "./HelpText";

export interface HelpSection {
    title: string;
    bullets: string[];
}

export interface HelpPanelProps {
    title: string;
    sections: HelpSection[];
    footer: string;
    closeLabel: string;
    onClose: () => void;
    returnFocusRef: React.RefObject<HTMLElement>;
}

const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";
const TITLE_ID = "team-skills-explorer-help-title";

const styles: Record<string, React.CSSProperties> = {
    backdrop: {
        position: "fixed", top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000,
        backgroundColor: "rgba(0, 0, 0, 0.3)", display: "flex", justifyContent: "flex-end",
    },
    dialog: {
        width: "440px", maxWidth: "100%", height: "100%", boxSizing: "border-box", overflowY: "auto", outline: "none",
        backgroundColor: palette.card, color: palette.text, borderLeft: `1px solid ${palette.border}`,
        boxShadow: "-4px 0 16px rgba(0, 0, 0, 0.18)", padding: "16px 20px",
    },
    header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", marginBottom: "8px" },
    title: { margin: 0, fontSize: "18px", fontWeight: 600, color: palette.navy },
    close: {
        flex: "0 0 auto", width: "28px", height: "28px", lineHeight: "24px", padding: 0, fontSize: "18px", cursor: "pointer",
        color: palette.text, backgroundColor: "transparent", border: `1px solid ${palette.border}`, borderRadius: "4px",
    },
    sectionTitle: { margin: "16px 0 6px", fontSize: "14px", fontWeight: 600, color: palette.tealText },
    list: { margin: 0, paddingLeft: "18px", fontSize: "13px", lineHeight: 1.45 },
    bullet: { marginBottom: "6px" },
    footer: {
        margin: "20px 0 0", paddingTop: "10px", borderTop: `1px solid ${palette.border}`,
        fontSize: "12px", color: palette.textMuted,
    },
};

export const HelpPanel: React.FC<HelpPanelProps> = ({ title, sections, footer, closeLabel, onClose, returnFocusRef }) => {
    const dialogRef = React.useRef<HTMLDivElement>(null);
    const onCloseRef = React.useRef(onClose);
    onCloseRef.current = onClose;

    // Focus moves into the panel when it opens and back to the trigger button when it closes.
    React.useEffect(() => {
        const trigger = returnFocusRef.current;
        dialogRef.current?.focus();
        return () => {
            trigger?.focus();
        };
    }, [returnFocusRef]);

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        if (event.key === "Escape") {
            event.stopPropagation();
            onCloseRef.current();
            return;
        }
        if (event.key !== "Tab" || !dialogRef.current) return;
        // Keep the focus inside the modal panel.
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
                    <button type="button" style={styles.close} aria-label={closeLabel} title={closeLabel} onClick={onClose}>
                        ×
                    </button>
                </div>
                {sections.map((section) => (
                    <section key={section.title}>
                        <h3 style={styles.sectionTitle}>{section.title}</h3>
                        <ul style={styles.list}>
                            {section.bullets.map((bullet) => <li key={bullet} style={styles.bullet}><HelpText text={bullet} /></li>)}
                        </ul>
                    </section>
                ))}
                <p style={styles.footer}>{footer}</p>
            </div>
        </div>
    );
};
