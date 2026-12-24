import { makeStyles, tokens } from "@fluentui/react-components";
import { Level } from "../workload/compute";

export const THIS_PROJECT_COLOR = "#0B6E6B";
export const OTHER_PROJECTS_COLOR = "#8764B8";
export const NAME_WIDTH = 230;

/** Same palette as the design mock-up and the shared help text (red #C4314B, amber #946F00, green #107C10). */
export const LEVEL_COLORS: Record<Level, { background: string; color: string }> = {
    none: { background: "transparent", color: tokens.colorNeutralForeground3 },
    green: { background: "#DFF6DD", color: "#107C10" },
    amber: { background: "#FFF4CE", color: "#946F00" },
    red: { background: "#FDE7E9", color: "#C4314B" },
};

export const FLAG_COLORS = {
    unbooked: { background: "#FFF4CE", color: "#946F00" },
    other: { background: "#EFE6FB", color: "#6B3FA0" },
};

export const useStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalS, boxSizing: "border-box",
        minWidth: 0, fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1,
    },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS },
    group: { display: "inline-flex", alignItems: "center", columnGap: "2px" },
    rangeLabel: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, whiteSpace: "nowrap" },
    spacer: { flexGrow: 1 },
    kpis: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: tokens.spacingHorizontalS },
    kpi: { borderLeft: `4px solid ${THIS_PROJECT_COLOR}`, rowGap: "2px", padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}` },
    kpiAmber: { borderLeft: "4px solid #946F00" },
    kpiRed: { borderLeft: "4px solid #C4314B" },
    kpiLabelRow: { display: "flex", alignItems: "center", columnGap: tokens.spacingHorizontalXS },
    kpiLabel: { fontSize: tokens.fontSizeBase100, color: tokens.colorNeutralForeground2, textTransform: "uppercase", letterSpacing: "0.04em" },
    kpiValue: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums" },
    helpIcon: { minWidth: "20px", height: "20px", padding: 0, color: tokens.colorNeutralForeground3 },
    scroller: {
        overflowX: "auto", overflowY: "auto", maxHeight: "70vh", border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
        borderRadius: tokens.borderRadiusLarge,
    },
    table: { borderCollapse: "separate", borderSpacing: "0", width: "100%", fontSize: tokens.fontSizeBase200 },
    th: {
        position: "sticky", top: 0, zIndex: 2, backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground2,
        fontWeight: tokens.fontWeightSemibold, padding: "4px 6px", textAlign: "center", whiteSpace: "nowrap",
        borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    },
    thName: { left: 0, zIndex: 3, textAlign: "left", minWidth: `${NAME_WIDTH}px` },
    thToday: { color: THIS_PROJECT_COLOR, borderBottom: `3px solid ${THIS_PROJECT_COLOR}` },
    thSub: { display: "block", fontWeight: tokens.fontWeightRegular, fontSize: tokens.fontSizeBase100 },
    nameCell: {
        position: "sticky", left: 0, zIndex: 1, backgroundColor: tokens.colorNeutralBackground1, padding: "4px 8px", minWidth: `${NAME_WIDTH}px`,
        maxWidth: "300px", borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    },
    name: { display: "block", fontWeight: tokens.fontWeightSemibold, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    generic: { fontWeight: tokens.fontWeightRegular, fontStyle: "italic", color: tokens.colorNeutralForeground3 },
    sub: { display: "block", color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100 },
    alert: { color: "#C4314B" },
    td: { padding: "3px", verticalAlign: "middle", borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}` },
    totalCell: {
        padding: "3px 8px", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums",
        borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    },
    cell: {
        display: "flex", flexDirection: "column", rowGap: "3px", width: "100%", minWidth: "62px", boxSizing: "border-box", cursor: "pointer",
        padding: "3px 4px", border: "1px solid transparent", borderRadius: tokens.borderRadiusMedium, backgroundColor: "transparent",
        fontFamily: tokens.fontFamilyBase, fontSize: tokens.fontSizeBase200,
        ":hover": { border: `1px solid ${tokens.colorNeutralStroke1}` },
        ":focus-visible": { outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`, outlineOffset: "1px" },
    },
    value: {
        display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: "3px", rowGap: "1px", borderRadius: "4px",
        padding: "3px 2px", fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
    },
    flag: { fontSize: "10px", fontWeight: tokens.fontWeightBold, padding: "0 4px", borderRadius: "8px", lineHeight: "14px" },
    stack: { display: "flex", height: "6px", borderRadius: "3px", overflow: "hidden", backgroundColor: tokens.colorNeutralBackground5 },
    note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    legend: {
        display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalL, rowGap: tokens.spacingVerticalXS,
        fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2,
    },
    legendItem: { display: "inline-flex", alignItems: "center", columnGap: tokens.spacingHorizontalXS },
    swatch: { display: "inline-block", width: "12px", height: "10px", borderRadius: "2px" },
    detailSurface: { maxWidth: "640px", width: "95vw" },
    detailContent: { display: "flex", flexDirection: "column", rowGap: tokens.spacingVerticalM, maxHeight: "70vh", overflowY: "auto" },
    detailSummary: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: tokens.spacingHorizontalM, rowGap: tokens.spacingVerticalXS },
    chip: { padding: "1px 8px", borderRadius: "10px", fontWeight: tokens.fontWeightSemibold, whiteSpace: "nowrap" },
    sectionTitle: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
    detailTable: { width: "100%", borderCollapse: "collapse", fontSize: tokens.fontSizeBase200, fontVariantNumeric: "tabular-nums" },
    detailHead: {
        textAlign: "left", padding: "4px 6px", color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold,
        borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    },
    detailCell: { padding: "4px 6px", borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}` },
    number: { textAlign: "right", whiteSpace: "nowrap" },
    muted: { color: tokens.colorNeutralForeground3 },
});
