const good = "#107C10";
const warning = "#946F00";
const bad = "#C50F1F";
const text = "#242424";
const border = "#E0E0E0";

export const palette = {
    // OESIA accents (accent use only)
    navy: "#0E2347",
    teal: "#149A96",
    tealText: "#0B6E6B",
    purple: "#6B2D78",
    // Semantic colours
    text,
    textMuted: "#616161",
    border,
    headerBg: "#F3F2F1",
    good,
    warning,
    bad,
    neutral: "#8A8886",
    today: "#0F6CBD",
    // Surfaces
    paper: "#F5F7FB",
    card: "#FFFFFF",
    soft: "#E7F6F6",
    // Aliases kept for components outside this change (Phase2, LineChart)
    green: good,
    amber: warning,
    red: bad,
    ink: text,
    muted: "#616161",
    line: border,
};

export function toneColor(tone: "green" | "amber" | "red" | "neutral"): string {
    return palette[tone];
}
