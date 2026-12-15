export const palette = {
    navy: "#0E2347",
    teal: "#149A96",
    purple: "#6B2D78",
    green: "#1F8A4C",
    amber: "#C47D12",
    red: "#C0392B",
    neutral: "#8A93A3",
    ink: "#122033",
    muted: "#5E6A7D",
    line: "#E4E9F0",
    paper: "#F5F7FB",
    card: "#FFFFFF",
    soft: "#E7F6F6",
};

export function toneColor(tone: "green" | "amber" | "red" | "neutral"): string {
    return palette[tone];
}
