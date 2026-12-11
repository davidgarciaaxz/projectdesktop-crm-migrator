import { makeStyles, tokens } from "@fluentui/react-components";

const BORDER = "#E1DFDD";
const TITLE = "#1F4E79";

export const useCalendarStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, padding: tokens.spacingHorizontalL,
        width: "100%", boxSizing: "border-box", minWidth: 0, backgroundColor: "#F3F2F1", fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground1,
    },
    message: { width: "100%", boxSizing: "border-box", padding: tokens.spacingHorizontalL, color: tokens.colorNeutralForeground2 },
    error: { width: "100%", boxSizing: "border-box", padding: tokens.spacingHorizontalL, color: "#A4262C" },
    header: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: tokens.spacingHorizontalL },
    headerSide: { flex: "1 1 0", minWidth: "fit-content", display: "flex" },
    headerRight: { justifyContent: "flex-end" },
    title: { color: TITLE, fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, overflowWrap: "anywhere" },
    yearNav: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS },
    year: { color: TITLE, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, minWidth: "48px", textAlign: "center" },
    kpis: { display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalM },
    card: {
        backgroundColor: "#FFFFFF", border: `1px solid ${BORDER}`, borderRadius: tokens.borderRadiusMedium,
        padding: tokens.spacingHorizontalM, minWidth: 0,
    },
    kpiCard: { flex: "1 1 180px" },
    kpiLabel: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
    kpiValue: { color: TITLE, fontSize: tokens.fontSizeBase600, lineHeight: tokens.lineHeightBase600, fontWeight: tokens.fontWeightSemibold, overflowWrap: "anywhere" },
    kpiValueSmall: {
        fontSize: "16px", lineHeight: "22px", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
        overflow: "hidden", textOverflow: "ellipsis",
    },
    headerButtons: { display: "flex", gap: tokens.spacingHorizontalS },
    kpiSub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100 },
    kpiAlert: { color: "#A4262C" },
    body: { display: "flex", flexDirection: "row", gap: tokens.spacingHorizontalM, alignItems: "flex-start" },
    bodyNarrow: { flexDirection: "column", alignItems: "stretch" },
    heatmapCard: { flex: "1 1 auto", minWidth: 0 },
    sideCard: { flex: "0 0 320px", width: "320px", boxSizing: "border-box" },
    sideCardNarrow: { flex: "0 0 auto", width: "100%" },
    cardTitle: { color: TITLE, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, margin: 0, marginBottom: tokens.spacingVerticalM },
    scroll: { overflowX: "auto", minWidth: 0 },
    grid: {
        display: "grid", gridTemplateColumns: "auto repeat(31, minmax(14px, 40px)) auto", gap: "2px", alignItems: "center",
        fontSize: tokens.fontSizeBase100,
    },
    gridHead: { textAlign: "center", color: tokens.colorNeutralForeground2 },
    monthLabel: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
    monthTotal: { textAlign: "right", fontSize: tokens.fontSizeBase200, paddingLeft: tokens.spacingHorizontalS },
    cell: { aspectRatio: "1 / 1", borderRadius: "2px" },
    legend: { display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalM, marginTop: tokens.spacingVerticalM, fontSize: tokens.fontSizeBase200 },
    legendItem: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalXS },
    swatch: { width: "14px", height: "14px", borderRadius: "2px", border: `1px solid ${BORDER}` },
    holidayList: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, margin: 0, padding: 0, listStyleType: "none" },
    holidayItem: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, fontSize: tokens.fontSizeBase200 },
    holidayBar: { width: "4px", alignSelf: "stretch", minHeight: "18px", borderRadius: "2px", flexShrink: 0 },
    holidayDate: { fontWeight: tokens.fontWeightSemibold, whiteSpace: "nowrap" },
    holidayName: { overflowWrap: "anywhere", flex: "1 1 auto" },
    holidayDetail: { color: tokens.colorNeutralForeground2, whiteSpace: "nowrap" },
    team: { minHeight: 0 },
});
