import * as React from "react";
import * as ReactDOM from "react-dom";
import { Accordion, AccordionHeader, AccordionItem, AccordionPanel, FluentProvider, Tab, TabList, webLightTheme } from "@fluentui/react-components";
import { palette } from "./palette";
import { HELP_LINE_BREAK, HelpText } from "./HelpText";

/** Shape of a legend swatch: the same shapes and colours as the Gantt. */
export type LegendShape = "task" | "summary" | "milestone" | "today" | "removed";

export interface HelpLegendItem {
    shape: LegendShape;
    color: string;
    label: string;
}

export interface HelpTab {
    value: string;
    label: string;
    lead: string;
    legend: HelpLegendItem[];
    points: string[];
    details: string[];
}

export interface HelpLabels {
    legend: string;
    keyPoints: string;
    details: string;
}

interface HelpDialogProps {
    open: boolean;
    title: string;
    closeLabel: string;
    labels: HelpLabels;
    tabs: HelpTab[];
    activeTab: string;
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
    width: "min(640px, 92vw)",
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
const bodyStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "14px", overflowY: "auto", minHeight: 0, paddingTop: "4px" };
const leadStyle: React.CSSProperties = { margin: 0, fontSize: "14px", lineHeight: 1.45, color: palette.text };
const sectionTitleStyle: React.CSSProperties = { margin: "0 0 6px", fontSize: "13px", fontWeight: 700, color: palette.tealText };
const legendRowStyle: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: "8px 16px" };
const legendItemStyle: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: "6px", color: palette.text };
const listStyle: React.CSSProperties = { margin: 0, paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "4px", lineHeight: 1.45 };
const paragraphStyle: React.CSSProperties = { margin: "0 0 6px", lineHeight: 1.45, color: palette.text };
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

/** Mini 28x12 drawing of a Gantt element. */
const Swatch: React.FC<{ shape: LegendShape; color: string }> = ({ shape, color }) => {
    let drawing: React.ReactNode;
    switch (shape) {
        case "summary":
            drawing = (
                <g fill={color}>
                    <rect x="1" y="3" width="26" height="4" />
                    <polygon points="1,7 1,11 5,7" />
                    <polygon points="27,7 27,11 23,7" />
                </g>
            );
            break;
        case "milestone":
            drawing = <polygon points="14,1 20,6 14,11 8,6" fill={color} />;
            break;
        case "today":
            drawing = <line x1="14" y1="0" x2="14" y2="12" stroke={color} strokeWidth="2" strokeDasharray="3 2" />;
            break;
        case "removed":
            drawing = <rect x="1" y="2" width="26" height="8" rx="3" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="4 2" />;
            break;
        default:
            drawing = <rect x="1" y="2" width="26" height="8" rx="3" fill={color} />;
    }
    return <svg width="28" height="12" viewBox="0 0 28 12" aria-hidden="true" focusable="false">{drawing}</svg>;
};

/** Text up to the first ": " in bold. */
const renderPoint = (text: string): React.ReactNode => {
    if (text.includes(HELP_LINE_BREAK)) return <HelpText text={text} />;
    const cut = text.indexOf(": ");
    if (cut < 0) return text;
    return <><strong>{text.slice(0, cut)}</strong>{text.slice(cut)}</>;
};

/** Modal dialog drawn in document.body: it brings its own FluentProvider because the theme variables do not reach a portal. */
export const HelpDialog: React.FC<HelpDialogProps> = ({ open, title, closeLabel, labels, tabs, activeTab, onClose }) => {
    const closeRef = React.useRef<HTMLButtonElement>(null);
    const [selected, setSelected] = React.useState(activeTab);

    React.useEffect(() => {
        if (open) setSelected(activeTab);
    }, [open, activeTab]);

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
    const current = tabs.find((tab) => tab.value === selected) ?? tabs[0];
    return ReactDOM.createPortal(
        <FluentProvider theme={webLightTheme} applyStylesToPortals={false} style={{ background: "transparent" }}>
            <div
                style={overlayStyle}
                onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
            >
                <div role="dialog" aria-modal="true" aria-label={title} style={surfaceStyle}>
                    <h2 style={titleStyle}>{title}</h2>
                    <TabList size="small" selectedValue={current.value} onTabSelect={(_, data) => setSelected(String(data.value))}>
                        {tabs.map((tab) => <Tab key={tab.value} value={tab.value}>{tab.label}</Tab>)}
                    </TabList>
                    <div style={bodyStyle}>
                        <p style={leadStyle}>{current.lead}</p>
                        {current.legend.length > 0 ? (
                            <div>
                                <p style={sectionTitleStyle}>{labels.legend}</p>
                                <div style={legendRowStyle}>
                                    {current.legend.map((item) => (
                                        <span key={item.label} style={legendItemStyle}>
                                            <Swatch shape={item.shape} color={item.color} />
                                            {item.label}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                        {current.points.length > 0 ? (
                            <div>
                                <p style={sectionTitleStyle}>{labels.keyPoints}</p>
                                <ul style={listStyle}>
                                    {current.points.map((point) => <li key={point}>{renderPoint(point)}</li>)}
                                </ul>
                            </div>
                        ) : null}
                        {current.details.length > 0 ? (
                            <Accordion collapsible>
                                <AccordionItem value="details">
                                    <AccordionHeader size="small">{labels.details}</AccordionHeader>
                                    <AccordionPanel>
                                        {current.details.map((text) => <p key={text} style={paragraphStyle}>{text}</p>)}
                                    </AccordionPanel>
                                </AccordionItem>
                            </Accordion>
                        ) : null}
                    </div>
                    <div style={actionsStyle}>
                        <button ref={closeRef} type="button" style={buttonStyle} onClick={onClose}>{closeLabel}</button>
                    </div>
                </div>
            </div>
        </FluentProvider>,
        document.body,
    );
};
