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
    goodBg: "#DFF6DD",
    warningBg: "#FFF4CE",
    badBg: "#FDE7E9",
    // Surfaces
    paper: "#F5F7FB",
    card: "#FFFFFF",
    soft: "#E7F6F6",
    green: good,
    amber: warning,
    red: bad,
};

export type Tone = "green" | "amber" | "red" | "neutral";

export function toneColor(tone: Tone): string {
    return palette[tone];
}

export function toneBackground(tone: Tone): string {
    if (tone === "green") return palette.goodBg;
    if (tone === "amber") return palette.warningBg;
    if (tone === "red") return palette.badBg;
    return "transparent";
}
