import { makeStyles, tokens } from "@fluentui/react-components";
import { Dot } from "../model/types";
import { PillTone } from "../model/rules";

export const ACCENT_COLOR = "#0F6CBD";

/** Same palette as the other Axazure controls and the shared help text (red #C4314B, amber #946F00, green #107C10). */
export const PILL_COLORS: Record<PillTone, { backgroundColor: string; color: string }> = {
    error: { backgroundColor: "#FDE7E9", color: "#C4314B" },
    warning: { backgroundColor: "#FFF4CE", color: "#946F00" },
    ok: { backgroundColor: "#DFF6DD", color: "#107C10" },
};

export const DOT_COLOR: Record<Dot, string> = { red: "#C4314B", amber: "#E0A800", green: "#107C10", grey: "#C8C8C8", none: "transparent" };

export const useStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalS, boxSizing: "border-box",
        minWidth: 0, fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1,
    },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS },
    heading: { margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
    dataDate: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    spacer: { flexGrow: 1 },
    notices: { display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalXS },
    pills: { display: "flex", flexWrap: "wrap", columnGap: tokens.spacingHorizontalS, rowGap: tokens.spacingVerticalXS },
    pill: {
        border: "none", borderRadius: "14px", padding: "4px 12px", fontSize: tokens.fontSizeBase200, fontFamily: tokens.fontFamilyBase,
        cursor: "pointer", fontWeight: tokens.fontWeightSemibold,
    },
    groups: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: tokens.spacingHorizontalM, alignItems: "start" },
    group: { display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalS, minWidth: 0 },
    groupTitle: {
        margin: 0, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, textTransform: "uppercase", letterSpacing: "0.04em",
        color: tokens.colorNeutralForeground3,
    },
    tile: {
        position: "relative", boxSizing: "border-box", minHeight: "92px", padding: "10px 26px 22px 12px", borderRadius: "8px",
        border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1, outlineStyle: "none",
    },
    tileActive: {
        cursor: "pointer",
        ":hover": { boxShadow: tokens.shadow8, border: `1px solid ${ACCENT_COLOR}` },
        ":focus-visible": { boxShadow: tokens.shadow8, border: `1px solid ${ACCENT_COLOR}` },
    },
    tileMuted: { opacity: 0.55, cursor: "not-allowed", backgroundColor: tokens.colorNeutralBackground3 },
    tileName: { display: "flex", alignItems: "center", columnGap: "6px", fontWeight: tokens.fontWeightSemibold, minWidth: 0 },
    tileIcon: { fontSize: "16px", lineHeight: "16px" },
    tileLabel: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    tileValue: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, marginTop: "4px", fontVariantNumeric: "tabular-nums" },
    tileDetail: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, marginTop: "2px" },
    dot: { position: "absolute", top: "12px", right: "10px", width: "10px", height: "10px", borderRadius: "50%" },
    open: { position: "absolute", bottom: "6px", right: "10px", fontSize: tokens.fontSizeBase200, color: ACCENT_COLOR },
    note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});
