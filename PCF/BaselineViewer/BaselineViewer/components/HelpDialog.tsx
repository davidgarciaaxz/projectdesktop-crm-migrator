import * as React from "react";
import * as ReactDOM from "react-dom";
import { palette } from "./palette";

export interface HelpSection {
    title: string;
    body: string;
}

interface HelpDialogProps {
    open: boolean;
    title: string;
    closeLabel: string;
    sections: HelpSection[];
    onClose: () => void;
}

const overlayStyle: React.CSSProperties = {
    position: "fixed",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000000,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.4)",
};

const surfaceStyle: React.CSSProperties = {
    boxSizing: "border-box",
    width: "min(720px, 92vw)",
    maxHeight: "86vh",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    padding: "20px 24px",
    backgroundColor: palette.card,
    color: palette.text,
    border: `1px solid ${palette.border}`,
    borderRadius: "8px",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.25)",
    fontFamily: "'Segoe UI', 'Noto Sans', Arial, sans-serif",
    fontSize: "13px",
};

const titleStyle: React.CSSProperties = { margin: 0, fontSize: "18px", fontWeight: 600, color: palette.text };
const bodyStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "10px", overflowY: "auto" };
const sectionTitleStyle: React.CSSProperties = { margin: "0 0 2px", fontSize: "13px", fontWeight: 700, color: palette.tealText };
const paragraphStyle: React.CSSProperties = { margin: 0, lineHeight: 1.45, color: palette.text };
const actionsStyle: React.CSSProperties = { display: "flex", justifyContent: "flex-end" };
const buttonStyle: React.CSSProperties = {
    padding: "6px 16px",
    border: `1px solid ${palette.border}`,
    borderRadius: "4px",
    backgroundColor: palette.card,
    color: palette.text,
    font: "inherit",
    fontWeight: 600,
    cursor: "pointer",
};

/** Modal dialog drawn in document.body with inline styles: it does not depend on the Fluent theme variables, which do not reach a portal. */
export const HelpDialog: React.FC<HelpDialogProps> = ({ open, title, closeLabel, sections, onClose }) => {
    const closeRef = React.useRef<HTMLButtonElement>(null);

    React.useEffect(() => {
        if (!open) return undefined;
        closeRef.current?.focus();
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    if (!open) return null;
    return ReactDOM.createPortal(
        <div
            style={overlayStyle}
            onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
        >
            <div role="dialog" aria-modal="true" aria-label={title} style={surfaceStyle}>
                <h2 style={titleStyle}>{title}</h2>
                <div style={bodyStyle}>
                    {sections.map((section) => (
                        <div key={section.title}>
                            <p style={sectionTitleStyle}>{section.title}</p>
                            <p style={paragraphStyle}>{section.body}</p>
                        </div>
                    ))}
                </div>
                <div style={actionsStyle}>
                    <button ref={closeRef} type="button" style={buttonStyle} onClick={onClose}>{closeLabel}</button>
                </div>
            </div>
        </div>,
        document.body,
    );
};
