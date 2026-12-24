import * as React from "react";
import { Button, Spinner, makeStyles } from "@fluentui/react-components";
import { PortfolioRisk } from "../api";
import { downloadXlsx, exportFileName } from "../excel";
import { RiskSeverity, getProbabilityBand, getSeverity, riskScore } from "../risk";
import { Rag, fill } from "../util";
import { DownloadIcon } from "./DownloadIcon";
import { formatNumber } from "./format";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { palette } from "./palette";
import { ProjectItem } from "./ProjectList";
import { Column, SortableGrid, SortableRow } from "./Tables";

export type RiskLoadStatus = "idle" | "loading" | "ready" | "error";

interface RiskRow {
    risk: PortfolioRisk;
    projectName: string;
    band: number | null;
    level: number | null;
    severity: RiskSeverity | null;
    /** 0 when the risk cannot be rated, otherwise 1 (Low) to 4 (Critical). */
    rank: number;
}

type RiskFilter = { kind: "cell"; band: number; level: number } | { kind: "project"; id: string; name: string };

interface ProjectBar {
    id: string;
    name: string;
    total: number;
    counts: Record<RiskSeverity, number>;
    unrated: number;
}

interface RiskPortfolioViewProps {
    projects: ProjectItem[];
    /** Open risks of every readable project. Null until loaded or when the query failed. */
    risks: PortfolioRisk[] | null;
    status: RiskLoadStatus;
    locale: string;
    getString: (key: string) => string;
    onOpenRisk: (id: string) => void;
    onOpenProject: (id: string) => void;
}

const SEVERITIES: RiskSeverity[] = ["Low", "Medium", "High", "Critical"];
const EXPOSURE_ORDER: RiskSeverity[] = ["Critical", "High", "Medium", "Low"];
const SEVERITY_KEYS: Record<RiskSeverity, string> = {
    Low: "SeverityLow",
    Medium: "SeverityMedium",
    High: "SeverityHigh",
    Critical: "SeverityCritical",
};
const SEVERITY_COLORS: Record<RiskSeverity, string> = { Low: "#107C10", Medium: "#986F0B", High: "#CA5010", Critical: "#C50F1F" };
const UNRATED_COLOR = "#8A8886";
// Canonical impact names understood by riskScore, indexed by impact level - 1.
const IMPACT_NAMES = ["Very low", "Low", "Medium", "High", "Very high"];
const LEVELS = [1, 2, 3, 4, 5];
const BANDS_DESCENDING = [5, 4, 3, 2, 1];
const MAX_PROBABILITY = 100;
const FILE_SHEET_KEY = "RiskTable";
const OPEN_RISK = "risk";
const OPEN_PROJECT = "project";
const COLUMN_COUNT = 8;
const MITIGATION_COLUMN = 7;
const SEVERITY_COLUMN = 4;
const PROJECT_COLUMN = 0;
const RISK_COLUMN = 1;

/** Probability range of each band, read from getProbabilityBand so the bands always match risk.ts. */
function bandRange(band: number): string {
    let min = -1;
    let max = -1;
    for (let value = 0; value <= MAX_PROBABILITY; value++) {
        if (getProbabilityBand(value) !== band) continue;
        if (min < 0) min = value;
        max = value;
    }
    return `${min}–${max}%`;
}

const BAND_RANGES: Record<number, string> = {};
for (const band of BANDS_DESCENDING) BAND_RANGES[band] = bandRange(band);

const useStyles = makeStyles({
    section: { marginTop: "14px", minWidth: 0 },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    pair: { display: "flex", gap: "14px", flexWrap: "wrap", alignItems: "stretch" },
    pairItem: { flex: "1 1 360px", minWidth: 0, display: "flex", flexDirection: "column", marginTop: "14px" },
    pairBox: { flex: "1 1 auto" },
    matrix: { display: "grid", gridTemplateColumns: "auto repeat(5, minmax(48px, 1fr))", gap: "3px", maxWidth: "520px" },
    axis: { color: palette.textMuted, fontSize: "11px", fontWeight: 600, textAlign: "center", alignSelf: "center", padding: "0 4px" },
    axisCaption: { margin: "6px 0 0", color: palette.textMuted, fontSize: "11px", textAlign: "center" },
    cell: {
        height: "44px",
        padding: 0,
        font: "inherit",
        fontSize: "14px",
        fontWeight: 700,
        color: "#FFFFFF",
        border: "none",
        borderRadius: "4px",
        cursor: "pointer",
        ":hover": { filter: "brightness(0.9)" },
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.navy, outlineOffset: "1px" },
    },
    cellEmpty: { opacity: 0.25, cursor: "default", ":hover": { filter: "none" } },
    cellOn: { boxShadow: `inset 0 0 0 3px ${palette.navy}` },
    projects: { maxHeight: "300px", overflowY: "auto" },
    projectRow: {
        display: "flex",
        alignItems: "center",
        gap: "10px",
        width: "100%",
        boxSizing: "border-box",
        padding: "3px 4px",
        font: "inherit",
        color: "inherit",
        textAlign: "left",
        backgroundColor: "transparent",
        border: "none",
        borderRadius: "4px",
        cursor: "pointer",
        ":hover": { backgroundColor: palette.soft },
        ":focus-visible": { outlineWidth: "2px", outlineStyle: "solid", outlineColor: palette.navy },
    },
    projectOn: { backgroundColor: palette.soft, boxShadow: `inset 0 0 0 2px ${palette.navy}` },
    projectName: { flex: "0 0 180px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "12px", fontWeight: 600 },
    track: { flex: "1 1 auto", minWidth: 0 },
    stack: { display: "flex", height: "22px", borderRadius: "4px", overflow: "hidden" },
    segment: { flexBasis: 0, minWidth: "20px", color: "#FFFFFF", fontSize: "11px", fontWeight: 700, lineHeight: "22px", textAlign: "center" },
    legend: { display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "8px", color: palette.textMuted, fontSize: "11px" },
    swatch: { display: "inline-block", width: "10px", height: "10px", marginRight: "4px", borderRadius: "2px" },
    toolbar: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "8px", minHeight: "28px" },
    toolActions: { display: "flex", alignItems: "center", gap: "8px" },
    filter: { fontSize: "12px", fontWeight: 600, cursor: "pointer" },
    pill: {
        display: "inline-block",
        padding: "1px 8px",
        borderRadius: "10px",
        color: "#FFFFFF",
        fontSize: "11px",
        fontWeight: 600,
        whiteSpace: "nowrap",
    },
    mitigation: {
        display: "-webkit-box",
        maxWidth: "360px",
        overflow: "hidden",
        WebkitLineClamp: 2,
        WebkitBoxOrient: "vertical",
    },
    center: { display: "flex", justifyContent: "center", padding: "24px 0" },
    message: { color: palette.textMuted, fontSize: "13px", margin: "14px 0" },
});

function countTone(count: number, positive: Rag): Rag {
    return count > 0 ? positive : "green";
}

function emptyCounts(): Record<RiskSeverity, number> {
    return { Low: 0, Medium: 0, High: 0, Critical: 0 };
}

function compareRows(a: RiskRow, b: RiskRow): number {
    if (a.rank !== b.rank) return b.rank - a.rank;
    const left = a.risk.probability;
    const right = b.risk.probability;
    if (left !== right) {
        if (left === null) return 1;
        if (right === null) return -1;
        return right - left;
    }
    return a.projectName.localeCompare(b.projectName) || a.risk.subject.localeCompare(b.risk.subject);
}

function compareBars(a: ProjectBar, b: ProjectBar): number {
    for (const severity of EXPOSURE_ORDER) {
        if (a.counts[severity] !== b.counts[severity]) return b.counts[severity] - a.counts[severity];
    }
    return b.total - a.total || a.name.localeCompare(b.name);
}

function buildRows(risks: PortfolioRisk[], projects: ProjectItem[]): RiskRow[] {
    const names = new Map(projects.map((project) => [project.id, project.name]));
    const rows: RiskRow[] = [];
    for (const risk of risks) {
        const projectName = names.get(risk.projectId);
        if (projectName === undefined) continue;
        const level = risk.impactLevel;
        const impact = level !== null ? IMPACT_NAMES[level - 1] : risk.impactLabel;
        const { severity } = riskScore(risk.probability, impact);
        rows.push({
            risk,
            projectName,
            band: getProbabilityBand(risk.probability),
            level,
            severity,
            rank: severity ? SEVERITIES.indexOf(severity) + 1 : 0,
        });
    }
    return rows.sort(compareRows);
}

function buildBars(rows: RiskRow[]): ProjectBar[] {
    const byProject = new Map<string, ProjectBar>();
    for (const row of rows) {
        let bar = byProject.get(row.risk.projectId);
        if (!bar) {
            bar = { id: row.risk.projectId, name: row.projectName, total: 0, counts: emptyCounts(), unrated: 0 };
            byProject.set(row.risk.projectId, bar);
        }
        bar.total++;
        if (row.severity) bar.counts[row.severity]++;
        else bar.unrated++;
    }
    return [...byProject.values()].sort(compareBars);
}

export const RiskPortfolioView: React.FC<RiskPortfolioViewProps> = ({
    projects, risks, status, locale, getString, onOpenRisk, onOpenProject,
}) => {
    const styles = useStyles();
    const [filter, setFilter] = React.useState<RiskFilter | null>(null);
    const dash = getString("Dash");
    const whole = (value: number): string => formatNumber(locale, value, 0, dash);

    React.useEffect(() => { setFilter(null); }, [risks]);

    const rows = React.useMemo(() => (risks ? buildRows(risks, projects) : []), [risks, projects]);
    const bars = React.useMemo(() => buildBars(rows), [rows]);
    const matrix = React.useMemo(() => {
        const counts = new Map<string, number>();
        const labels = new Map<number, string>();
        for (const row of rows) {
            if (row.level !== null && row.risk.impactLabel !== "" && !labels.has(row.level)) labels.set(row.level, row.risk.impactLabel);
            if (row.band === null || row.level === null) continue;
            const key = `${row.band}-${row.level}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return { counts, labels };
    }, [rows]);
    const visible = React.useMemo(() => {
        if (!filter) return rows;
        if (filter.kind === "project") return rows.filter((row) => row.risk.projectId === filter.id);
        return rows.filter((row) => row.band === filter.band && row.level === filter.level);
    }, [rows, filter]);

    const ready = status === "ready" && risks !== null;
    const impactName = (level: number): string => matrix.labels.get(level) ?? String(level);
    const severityName = (severity: RiskSeverity | null): string => (severity ? getString(SEVERITY_KEYS[severity]) : dash);
    const criticalRows = rows.filter((row) => row.severity === "Critical");
    const criticalProjects = new Set(criticalRows.map((row) => row.risk.projectId)).size;
    const showstoppers = rows.filter((row) => row.risk.showstopper).length;
    const withoutMitigation = rows.filter((row) => row.risk.mitigation.trim() === "").length;
    const cards: KpiItem[] = ready ? [
        { label: getString("RiskOpen"), value: whole(rows.length), hint: fill(getString("RiskOpenSub"), whole(bars.length)), tone: "neutral", help: getString("CardHelpRiskOpen") },
        { label: getString("RiskCritical"), value: whole(criticalRows.length), tone: countTone(criticalRows.length, "red"), help: getString("CardHelpRiskCritical") },
        { label: getString("RiskShowstoppers"), value: whole(showstoppers), tone: countTone(showstoppers, "red"), help: getString("CardHelpRiskShowstoppers") },
        { label: getString("RiskProjectsCritical"), value: whole(criticalProjects), tone: countTone(criticalProjects, "amber"), help: getString("CardHelpRiskProjectsCritical") },
        { label: getString("RiskNoMitigation"), value: whole(withoutMitigation), tone: countTone(withoutMitigation, "amber"), help: getString("CardHelpRiskNoMitigation") },
    ] : [
        { label: getString("RiskOpen"), value: dash, tone: "neutral", help: getString("CardHelpRiskOpen") },
        { label: getString("RiskCritical"), value: dash, tone: "neutral", help: getString("CardHelpRiskCritical") },
        { label: getString("RiskShowstoppers"), value: dash, tone: "neutral", help: getString("CardHelpRiskShowstoppers") },
        { label: getString("RiskProjectsCritical"), value: dash, tone: "neutral", help: getString("CardHelpRiskProjectsCritical") },
        { label: getString("RiskNoMitigation"), value: dash, tone: "neutral", help: getString("CardHelpRiskNoMitigation") },
    ];

    const toggleCell = (band: number, level: number): void => {
        setFilter((current) => (current?.kind === "cell" && current.band === band && current.level === level ? null : { kind: "cell", band, level }));
    };
    const toggleProject = (bar: ProjectBar): void => {
        setFilter((current) => (current?.kind === "project" && current.id === bar.id ? null : { kind: "project", id: bar.id, name: bar.name }));
    };
    const filterText = (): string => {
        if (!filter) return "";
        return filter.kind === "project" ? filter.name : `${BAND_RANGES[filter.band]} × ${impactName(filter.level)}`;
    };

    const columns: Column[] = [
        { key: "project", label: getString("RiskProject") },
        { key: "risk", label: getString("RiskName") },
        { key: "probability", label: getString("RiskProbability"), numeric: true },
        { key: "impact", label: getString("RiskImpact"), fit: true },
        { key: "severity", label: getString("RiskSeverity"), fit: true },
        { key: "showstopper", label: getString("RiskShowstopper"), fit: true },
        { key: "owner", label: getString("RiskOwner") },
        { key: "mitigation", label: getString("RiskMitigation") },
    ];
    const impactText = (row: RiskRow): string => row.risk.impactLabel || (row.level !== null ? String(row.level) : dash);
    const tableRows: SortableRow[] = visible.map((row) => {
        const { risk } = row;
        const pill = row.severity ? (
            <span className={styles.pill} style={{ backgroundColor: SEVERITY_COLORS[row.severity] }}>{severityName(row.severity)}</span>
        ) : null;
        const mitigation = risk.mitigation === "" ? null : <span className={styles.mitigation} title={risk.mitigation}>{risk.mitigation}</span>;
        const nodes: (React.ReactNode | null)[] = Array.from({ length: COLUMN_COUNT }, () => null);
        nodes[SEVERITY_COLUMN] = pill;
        nodes[MITIGATION_COLUMN] = mitigation;
        const openIds: (string | null)[] = Array.from({ length: COLUMN_COUNT }, () => null);
        openIds[PROJECT_COLUMN] = `${OPEN_PROJECT}:${risk.projectId}`;
        openIds[RISK_COLUMN] = `${OPEN_RISK}:${risk.id}`;
        return {
            cells: [
                row.projectName || dash, risk.subject || dash, risk.probability === null ? dash : whole(risk.probability), impactText(row),
                severityName(row.severity), risk.showstopper ? getString("Yes") : dash, risk.owner || dash, risk.mitigation || dash,
            ],
            sortKeys: [
                row.projectName, risk.subject, risk.probability, row.level, row.rank === 0 ? null : row.rank, risk.showstopper ? 1 : 0,
                risk.owner || null, risk.mitigation || null,
            ],
            openIds,
            nodes,
        };
    });

    const openRecord = (key: string): void => {
        const split = key.indexOf(":");
        const kind = key.slice(0, split);
        const id = key.slice(split + 1);
        if (kind === OPEN_RISK) onOpenRisk(id);
        else onOpenProject(id);
    };

    const exportTable = (): void => {
        const lines = visible.map((row) => [
            row.projectName, row.risk.subject, row.risk.probability, impactText(row), severityName(row.severity),
            row.risk.showstopper ? getString("Yes") : "", row.risk.owner, row.risk.mitigation,
        ]);
        const kind = getString(FILE_SHEET_KEY);
        downloadXlsx(exportFileName(getString("FilePortfolio"), kind), kind, columns.map((column) => column.label), lines);
    };

    const maxTotal = bars.reduce((max, bar) => Math.max(max, bar.total), 1);
    const hasUnrated = bars.some((bar) => bar.unrated > 0);

    const matrixSection = (): JSX.Element => (
        <div className={styles.pairItem}>
            <h3 className={styles.label}>{getString("RiskMatrix")}</h3>
            <div className={`${styles.box} ${styles.pairBox}`}>
                <div className={styles.matrix}>
                    <span className={styles.axis}>{getString("RiskProbability")}</span>
                    {LEVELS.map((level) => <span key={level} className={styles.axis}>{impactName(level)}</span>)}
                    {BANDS_DESCENDING.map((band) => (
                        <React.Fragment key={band}>
                            <span className={styles.axis}>{BAND_RANGES[band]}</span>
                            {LEVELS.map((level) => {
                                const count = matrix.counts.get(`${band}-${level}`) ?? 0;
                                const active = filter?.kind === "cell" && filter.band === band && filter.level === level;
                                const title = `${BAND_RANGES[band]} × ${impactName(level)}: ${count}`;
                                const classes = [styles.cell, count === 0 ? styles.cellEmpty : "", active ? styles.cellOn : ""].join(" ").trim();
                                return (
                                    <button
                                        key={level}
                                        type="button"
                                        className={classes}
                                        style={{ backgroundColor: SEVERITY_COLORS[getSeverity(band * level)] }}
                                        title={count === 0 ? title : `${title} · ${getString("ClickToFilter")}`}
                                        aria-label={title}
                                        aria-pressed={active}
                                        disabled={count === 0}
                                        onClick={() => toggleCell(band, level)}
                                    >
                                        {count}
                                    </button>
                                );
                            })}
                        </React.Fragment>
                    ))}
                </div>
                <p className={styles.axisCaption}>{getString("RiskImpact")}</p>
            </div>
        </div>
    );

    const barsSection = (): JSX.Element => (
        <div className={styles.pairItem}>
            <h3 className={styles.label}>{getString("RiskByProject")}</h3>
            <div className={`${styles.box} ${styles.pairBox}`}>
                <div className={styles.projects}>
                    {bars.map((bar) => {
                        const active = filter?.kind === "project" && filter.id === bar.id;
                        const title = `${bar.name || dash}: ${bar.total}`;
                        return (
                            <button
                                key={bar.id}
                                type="button"
                                className={active ? `${styles.projectRow} ${styles.projectOn}` : styles.projectRow}
                                title={`${title} · ${getString("ClickToFilter")}`}
                                aria-label={title}
                                aria-pressed={active}
                                onClick={() => toggleProject(bar)}
                            >
                                <span className={styles.projectName}>{bar.name || dash}</span>
                                <span className={styles.track}>
                                    <span className={styles.stack} style={{ width: `${Math.max(8, (bar.total / maxTotal) * 100)}%` }}>
                                        {EXPOSURE_ORDER.filter((severity) => bar.counts[severity] > 0).map((severity) => (
                                            <span
                                                key={severity}
                                                className={styles.segment}
                                                style={{ flexGrow: bar.counts[severity], backgroundColor: SEVERITY_COLORS[severity] }}
                                            >
                                                {bar.counts[severity]}
                                            </span>
                                        ))}
                                        {bar.unrated > 0 ? (
                                            <span className={styles.segment} style={{ flexGrow: bar.unrated, backgroundColor: UNRATED_COLOR }}>{bar.unrated}</span>
                                        ) : null}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
                <div className={styles.legend}>
                    {EXPOSURE_ORDER.map((severity) => (
                        <span key={severity}>
                            <span className={styles.swatch} style={{ backgroundColor: SEVERITY_COLORS[severity] }} />{severityName(severity)}
                        </span>
                    ))}
                    {hasUnrated ? <span><span className={styles.swatch} style={{ backgroundColor: UNRATED_COLOR }} />{getString("NotAvailable")}</span> : null}
                </div>
            </div>
        </div>
    );

    const tableSection = (): JSX.Element => (
        <section className={styles.section}>
            <h3 className={styles.label}>{getString("RiskTable")}</h3>
            <div className={styles.box}>
                <div className={styles.toolbar}>
                    {filter ? (
                        <Button size="small" appearance="subtle" className={styles.filter} onClick={() => setFilter(null)}>
                            {`${fill(getString("RiskFiltered"), filterText())} ✕`}
                        </Button>
                    ) : <span />}
                    <div className={styles.toolActions}>
                        <Button size="small" icon={<DownloadIcon />} title={getString("ExportHint")} disabled={visible.length === 0} onClick={exportTable}>
                            {getString("Export")}
                        </Button>
                    </div>
                </div>
                <SortableGrid columns={columns} rows={tableRows} empty={getString("NoRisks")} onOpen={openRecord} />
            </div>
        </section>
    );

    return (
        <div>
            <KpiGrid items={cards} />
            {status === "loading" || status === "idle" ? <div className={styles.center}><Spinner /></div> : null}
            {status === "error" ? <p className={styles.message}>{getString("RiskLoadError")}</p> : null}
            {ready && rows.length === 0 ? <p className={styles.message}>{getString("NoRisks")}</p> : null}
            {ready && rows.length > 0 ? (
                <>
                    <div className={styles.pair}>
                        {matrixSection()}
                        {barsSection()}
                    </div>
                    {tableSection()}
                </>
            ) : null}
        </div>
    );
};
