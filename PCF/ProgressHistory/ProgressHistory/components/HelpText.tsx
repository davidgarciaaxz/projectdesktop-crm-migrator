import * as React from "react";

/**
 * Help text with the shared help layout (same rules as ScheduleDashboard's and AssignmentLoad's help):
 * - "¶" starts a new line;
 * - "TERM = expression" is a formula: the term goes in a teal tag;
 * - a line starting with "»" is a colour rule (red/amber/green dots, grey text);
 * - a line starting with "⚠" goes in an amber box.
 * Text without "¶" is shown as it is, so old strings keep working.
 */
export const HELP_LINE_BREAK = "¶";
const COLOUR_PREFIX = "»";
const WARN_PREFIX = "⚠";
/** Term: up to four words (no digits or punctuation), starting with a capital letter or with Σ, Δ or %. */
const FORMULA = /^((?:[ΣΔ%] ?(?:[A-Za-zÁÉÍÓÚÜÑáéíóúüñ_%]+)?(?: [A-Za-zÁÉÍÓÚÜÑáéíóúüñ_%]+){0,3})|(?:[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ_%]*(?: [A-Za-zÁÉÍÓÚÜÑáéíóúüñ_%]+){0,3}))\s=\s(.+)$/;
const MAX_TERM = 30;

const COLORS = {
    term: "#0B6E6B",
    termBg: "#E7F6F6",
    muted: "#616161",
    red: "#C4314B",
    amber: "#946F00",
    green: "#107C10",
    warnBg: "#FFF8E6",
};

const css: Record<string, React.CSSProperties> = {
    block: { display: "flex", flexDirection: "column", rowGap: "4px" },
    line: { margin: 0 },
    formula: { display: "grid", gridTemplateColumns: "max-content max-content 1fr", columnGap: "6px", alignItems: "baseline" },
    term: { fontWeight: 700, color: COLORS.term, backgroundColor: COLORS.termBg, borderRadius: "4px", padding: "0 5px", whiteSpace: "nowrap" },
    eq: { color: COLORS.muted, fontWeight: 600 },
    colour: { margin: 0, display: "flex", columnGap: "6px", alignItems: "baseline", color: COLORS.muted },
    dots: { display: "inline-flex", columnGap: "2px", flexShrink: 0, transform: "translateY(1px)" },
    dot: { width: "7px", height: "7px", borderRadius: "50%", display: "inline-block" },
    warn: { margin: 0, padding: "4px 8px", borderLeft: `3px solid ${COLORS.amber}`, backgroundColor: COLORS.warnBg, borderRadius: "2px" },
};

/** Plain version (for title attributes, Excel or anything that is not React): lines joined with spaces. */
export function helpPlain(text: string): string {
    return text.split(HELP_LINE_BREAK).map((line) => line.trim()).filter((line) => line.length > 0).join(" ");
}

export interface HelpTextProps {
    text: string;
}

export const HelpText: React.FC<HelpTextProps> = ({ text }) => {
    if (!text.includes(HELP_LINE_BREAK)) return <>{text}</>;
    const lines = text.split(HELP_LINE_BREAK).map((line) => line.trim()).filter((line) => line.length > 0);
    return (
        <div style={css.block}>
            {lines.map((line, index) => {
                if (line.startsWith(COLOUR_PREFIX)) {
                    return (
                        <p key={index} style={css.colour}>
                            <span style={css.dots} aria-hidden="true">
                                <span style={{ ...css.dot, backgroundColor: COLORS.red }} />
                                <span style={{ ...css.dot, backgroundColor: COLORS.amber }} />
                                <span style={{ ...css.dot, backgroundColor: COLORS.green }} />
                            </span>
                            <span>{line.slice(COLOUR_PREFIX.length).trim()}</span>
                        </p>
                    );
                }
                if (line.startsWith(WARN_PREFIX)) return <p key={index} style={css.warn}>{line}</p>;
                const match = FORMULA.exec(line);
                if (match && match[1].length > 0 && match[1].length <= MAX_TERM) {
                    return (
                        <div key={index} style={css.formula}>
                            <span style={css.term}>{match[1]}</span>
                            <span style={css.eq}>=</span>
                            <span>{match[2]}</span>
                        </div>
                    );
                }
                return <p key={index} style={css.line}>{line}</p>;
            })}
        </div>
    );
};
