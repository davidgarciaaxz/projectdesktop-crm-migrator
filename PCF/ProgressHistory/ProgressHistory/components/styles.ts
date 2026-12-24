import { makeStyles, tokens } from "@fluentui/react-components";

export const ACCENT_COLOR = "#0B6E6B";
const BORDER = `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`;

/** Same palette as the other Axazure controls and the shared help text (red #C4314B, amber #946F00, green #107C10). */
export const PILL_COLORS = {
    error: { backgroundColor: "#FDE7E9", color: "#C4314B" },
    warning: { backgroundColor: "#FFF4CE", color: "#946F00" },
    ok: { backgroundColor: "#DFF6DD", color: "#107C10" },
};

export const BAR_COLORS = { previous: "#0F6CBD", increment: "#6CCB5F" };

export const useStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalS, boxSizing: "border-box",
        minWidth: 0, fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1,
    },
    header: { display: "flex", flexDirection: "column", rowGap: "2px" },
    subtitle: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS },
    group: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", columnGap: "2px", rowGap: "2px" },
    groupLabel: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, marginRight: tokens.spacingHorizontalXS },
    spacer: { flexGrow: 1 },
    kpis: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: tokens.spacingHorizontalS },
    kpi: { borderLeft: `4px solid ${ACCENT_COLOR}`, rowGap: "2px", padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}` },
    kpiLabelRow: { display: "flex", alignItems: "center", columnGap: tokens.spacingHorizontalXS },
    kpiLabel: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground2, textTransform: "uppercase", letterSpacing: "0.04em" },
    kpiValue: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums" },
    kpiHint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    scroller: { overflowX: "auto", overflowY: "auto", maxHeight: "70vh", border: BORDER, borderRadius: tokens.borderRadiusLarge },
    table: { borderCollapse: "separate", borderSpacing: "0", width: "100%", fontSize: tokens.fontSizeBase200 },
    th: {
        position: "sticky", top: 0, zIndex: 2, backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground2,
        fontWeight: tokens.fontWeightSemibold, padding: "6px", textAlign: "right", whiteSpace: "nowrap", borderBottom: BORDER,
    },
    left: { textAlign: "left" },
    td: { padding: "3px 6px", textAlign: "right", whiteSpace: "nowrap", verticalAlign: "middle", borderBottom: BORDER, fontVariantNumeric: "tabular-nums" },
    groupRow: { backgroundColor: tokens.colorNeutralBackground2, color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
    dirtyRow: { backgroundColor: "#FFFBE6" },
    outline: { color: tokens.colorNeutralForeground3 },
    task: { display: "block", minWidth: "220px", maxWidth: "380px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    milestone: { color: ACCENT_COLOR, marginRight: "4px" },
    sub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100, marginLeft: "4px" },
    muted: { color: tokens.colorNeutralForeground3 },
    percentCell: { display: "inline-flex", alignItems: "center", columnGap: "4px" },
    input: {
        width: "48px", textAlign: "right", fontFamily: tokens.fontFamilyBase, fontSize: tokens.fontSizeBase200, padding: "2px 4px",
        border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium,
        backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1,
        ":focus": { outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`, outlineOffset: "0" },
        ":disabled": { backgroundColor: tokens.colorNeutralBackgroundDisabled, color: tokens.colorNeutralForegroundDisabled },
    },
    inputBad: { border: "1px solid #C4314B", backgroundColor: "#FDE7E9" },
    inputRequired: { border: "1px solid #946F00", backgroundColor: "#FFF8E6" },
    comment: { width: "200px", textAlign: "left" },
    lastComment: { cursor: "help", marginRight: "4px", color: tokens.colorNeutralForeground3 },
    bar: {
        display: "inline-block", position: "relative", overflow: "hidden", width: "60px", height: "6px", borderRadius: "3px",
        backgroundColor: tokens.colorNeutralBackground5, verticalAlign: "middle",
    },
    barPart: { position: "absolute", top: 0, bottom: 0 },
    pill: { display: "inline-block", borderRadius: "10px", padding: "1px 7px", fontSize: tokens.fontSizeBase100, fontWeight: tokens.fontWeightSemibold, whiteSpace: "nowrap" },
    footer: {
        display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS,
        paddingTop: tokens.spacingVerticalS, borderTop: BORDER,
    },
    note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});
