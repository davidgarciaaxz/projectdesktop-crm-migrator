const good = "#107C10";
const warning = "#946F00";
const bad = "#C50F1F";
const text = "#242424";
const border = "#E0E0E0";

/** Colours of the control: same values and names as the EvmDashboard palette. Hex on purpose: the help dialog is rendered outside the Fluent provider. */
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
    // Surfaces
    paper: "#F5F7FB",
    card: "#FFFFFF",
    soft: "#E7F6F6",
    // Comparison tab
    success: good,
    danger: bad,
    brand: "#0F6CBD",
    baselineBar: "#C8C6C4",
    // Critical path tab
    critical: "#C50F1F",
    // Aliases of the EvmDashboard palette
    green: good,
    amber: warning,
    red: bad,
    ink: text,
    muted: "#616161",
    line: border,
};

/** Colour of each comparison status. A removed row has no target bar: its colour is the one of its text. */
export const statusColors = {
    early: palette.success,
    same: palette.neutral,
    slight: palette.warning,
    late: palette.danger,
    new: palette.brand,
    removed: palette.brand,
};
