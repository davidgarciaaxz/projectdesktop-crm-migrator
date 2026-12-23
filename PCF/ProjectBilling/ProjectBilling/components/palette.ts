const good = "#107C10";
const warning = "#946F00";
const bad = "#C50F1F";
const text = "#242424";
const border = "#E0E0E0";

/** Colours of the control: same values and names as the EvmDashboard and BaselineViewer palettes. Hex on purpose: the help dialog is rendered outside the Fluent provider. */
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
    track: "#EDEBE9",
    brand: "#0F6CBD",
    // Aliases of the EvmDashboard palette
    green: good,
    amber: warning,
    red: bad,
    ink: text,
    muted: "#616161",
    line: border,
};

/** Colour of each milestone state. */
export const stateColors = {
    invoiced: palette.good,
    ready: palette.brand,
    future: palette.neutral,
};

/** Colour of each warning severity. */
export const severityColors = {
    red: palette.bad,
    amber: palette.warning,
    info: palette.neutral,
};

/** Colours of the bars of the "Invoiced vs progress" block. */
export const progressColors = {
    invoiced: palette.teal,
    pm: palette.navy,
    ev: palette.purple,
};
