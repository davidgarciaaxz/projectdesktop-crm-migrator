export const palette = {
    navy: "#0E2347",
    teal: "#149A96",
    tealText: "#0B6E6B",
    text: "#242424",
    textMuted: "#616161",
    border: "#E0E0E0",
    headerBg: "#F3F2F1",
    paper: "#F5F7FB",
    card: "#FFFFFF",
    soft: "#E7F6F6",
};

/** Five tones from low to high level (index 0 = lowest). Text colours keep a contrast of 4.5:1 or better. */
export const LEVEL_TONES: { background: string; color: string }[] = [
    { background: "#E3F2F2", color: "#0E2347" },
    { background: "#B9E3E1", color: "#0E2347" },
    { background: "#7FCFCB", color: "#0E2347" },
    { background: "#0D7C78", color: "#FFFFFF" },
    { background: "#0A5C5A", color: "#FFFFFF" },
];

export const NO_LEVEL_TONE = { background: "#EDEBE9", color: "#3B3A39" };

/** Experts row: 0-1 people (risk), 2 (watch), 3 or more (ok). */
export const EXPERT_TONES = {
    risk: { background: "#FDE7E9", color: "#A4262C" },
    watch: { background: "#FFF4CE", color: "#6B4F00" },
    ok: { background: "#DFF6DD", color: "#0B5A0B" },
};
