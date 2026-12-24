import { makeStyles, tokens } from "@fluentui/react-components";
import { Light } from "../model/budget";

export const ACCENT_COLOR = "#0B6E6B";
const BORDER = `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`;

/** Same palette as the other Axazure controls and the shared help text (red #C4314B, amber #946F00, green #107C10). */
export const PILL_COLORS = {
    error: { backgroundColor: "#FDE7E9", color: "#C4314B" },
    warning: { backgroundColor: "#FFF4CE", color: "#946F00" },
    ok: { backgroundColor: "#DFF6DD", color: "#107C10" },
    neutral: { backgroundColor: "#F0F0F0", color: "#616161" },
};

export type PillTone = keyof typeof PILL_COLORS;

export const LIGHT_TONE: Record<Light, PillTone> = { red: "error", amber: "warning", green: "ok" };
export const LIGHT_COLOR: Record<Light, string> = { red: "#C4314B", amber: "#946F00", green: "#107C10" };

/** Colours of the chart (same as the approved mock-up). */
export const CHART_COLORS = {
    budget: "#1F2A5C",
    actual: "#107C10",
    forecast: "#946F00",
    ceiling: "#C4314B",
    bac: "#8764B8",
    grid: "#EEEEEE",
    text: "#616161",
    today: "#999999",
};

export const useStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalS, boxSizing: "border-box",
        minWidth: 0, fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1,
    },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS },
    group: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", columnGap: "4px", rowGap: "2px" },
    groupLabel: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, marginRight: tokens.spacingHorizontalXS },
    select: { minWidth: "260px" },
    spacer: { flexGrow: 1 },
    notices: { display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalXS },
    kpis: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: tokens.spacingHorizontalS },
    kpi: { borderLeft: `4px solid ${ACCENT_COLOR}`, rowGap: "2px", padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}` },
    kpiLabelRow: { display: "flex", alignItems: "center", columnGap: tokens.spacingHorizontalXS },
    kpiLabel: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground2, textTransform: "uppercase", letterSpacing: "0.04em" },
    kpiValue: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums" },
    kpiHint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    panels: { display: "grid", gap: tokens.spacingHorizontalM, alignItems: "start" },
    card: { padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`, rowGap: tokens.spacingVerticalXS },
    cardTitle: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
    legend: { display: "flex", flexWrap: "wrap", columnGap: tokens.spacingHorizontalL, rowGap: "2px", fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
    legendItem: { display: "inline-flex", alignItems: "center", columnGap: "4px" },
    list: { display: "flex", flexDirection: "column", fontSize: tokens.fontSizeBase200 },
    listItem: { padding: "5px 0", borderBottom: `1px dashed ${tokens.colorNeutralStroke2}`, display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: "6px" },
    current: { fontWeight: tokens.fontWeightSemibold },
    scroller: { overflowX: "auto", overflowY: "auto", maxHeight: "70vh", border: BORDER, borderRadius: tokens.borderRadiusLarge },
    table: { borderCollapse: "separate", borderSpacing: "0", width: "100%", fontSize: tokens.fontSizeBase200 },
    th: {
        position: "sticky", top: 0, zIndex: 2, backgroundColor: "#1F2A5C", color: "#FFFFFF",
        fontWeight: tokens.fontWeightSemibold, padding: "6px", textAlign: "right", whiteSpace: "nowrap",
    },
    left: { textAlign: "left" },
    td: { padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap", verticalAlign: "middle", borderBottom: BORDER, fontVariantNumeric: "tabular-nums" },
    groupRow: { backgroundColor: "#F5F7FB", fontWeight: tokens.fontWeightSemibold },
    lineRow: { cursor: "pointer", ":hover": { backgroundColor: "#F5FAFF" } },
    totalRow: { fontWeight: tokens.fontWeightBold, "& td": { borderTop: "2px solid #1F2A5C" } },
    monthRow: { backgroundColor: tokens.colorNeutralBackground2 },
    monthTable: { borderCollapse: "collapse", fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground2 },
    monthCell: { padding: "2px 8px", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" },
    toggle: {
        border: "none", background: "transparent", cursor: "pointer", padding: "0 4px 0 0", color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200, fontFamily: tokens.fontFamilyBase,
    },
    lineLabel: { display: "inline-block", maxWidth: "360px", overflow: "hidden", textOverflow: "ellipsis", verticalAlign: "bottom" },
    sub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100, marginLeft: "4px" },
    muted: { color: tokens.colorNeutralForeground3 },
    bar: {
        display: "inline-block", position: "relative", overflow: "hidden", width: "60px", height: "6px", borderRadius: "3px",
        backgroundColor: tokens.colorNeutralBackground5, verticalAlign: "middle", marginLeft: "6px",
    },
    barPart: { position: "absolute", top: 0, bottom: 0, left: 0 },
    pill: { display: "inline-block", borderRadius: "10px", padding: "1px 7px", fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightSemibold, whiteSpace: "nowrap" },
    note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    footnote: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: "6px", rowGap: "2px", fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});
