import * as React from "react";
import { Button, Select, Spinner, makeStyles } from "@fluentui/react-components";
import { downloadXlsx, exportFileName, roundedNumber } from "../excel";
import { TrendMonth, TrendSnapshot, TrendTotals, aggregateTrend } from "../schedule";
import { Rag, fill } from "../util";
import { DownloadIcon } from "./DownloadIcon";
import { formatNumber } from "./format";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { LineChart } from "./LineChart";
import { palette } from "./palette";
import { ProjectItem } from "./ProjectList";
import { Column, SortableGrid, SortableRow } from "./Tables";

export type TrendLoadStatus = "idle" | "loading" | "ready" | "error";

type Mode = "cost" | "hours";

interface TrendPortfolioViewProps {
    projects: ProjectItem[];
    /** Monthly EVM snapshots of every readable project. Null until loaded or when the query failed. */
    snapshots: TrendSnapshot[] | null;
    status: TrendLoadStatus;
    locale: string;
    getString: (key: string) => string;
}

const ALL_PROJECTS = "";
const INDEX_GOOD = 1;
const INDEX_WARNING = 0.95;
const INDEX_AXIS_MIN = 0.8;
const INDEX_AXIS_MAX = 1.2;
const INDEX_REFERENCE = 1;
const CPI_COLOR = palette.teal;
const SPI_COLOR = palette.navy;
const PV_COLOR = palette.today;
const EV_COLOR = palette.good;
const AC_COLOR = palette.bad;
const MONTH_WIDTH = 90;
const COUNT_WIDTH = 110;
const FILE_KIND_KEY = "FileTrend";

const useStyles = makeStyles({
    section: { marginTop: "14px", minWidth: 0 },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    controls: { display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "center", marginBottom: "12px" },
    field: { display: "flex", gap: "8px", alignItems: "center", fontSize: "12px", fontWeight: 600 },
    select: { minWidth: "260px" },
    modes: { display: "flex", gap: "4px", alignItems: "center" },
    pair: { display: "flex", gap: "14px", flexWrap: "wrap", alignItems: "stretch" },
    pairItem: { flex: "1 1 360px", minWidth: 0, display: "flex", flexDirection: "column", marginTop: "14px" },
    pairBox: { flex: "1 1 auto" },
    toolbar: { display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "8px", marginBottom: "8px", minHeight: "28px" },
    center: { display: "flex", justifyContent: "center", padding: "24px 0" },
    message: { color: palette.textMuted, fontSize: "13px", margin: "14px 0" },
});

function indexTone(value: number | null): Rag {
    if (value === null) return "neutral";
    if (value >= INDEX_GOOD) return "green";
    return value >= INDEX_WARNING ? "amber" : "red";
}

/** MM/yyyy of a yyyy-MM month. */
function monthText(month: string): string {
    return `${month.slice(5, 7)}/${month.slice(0, 4)}`;
}

function lastValue(values: (number | null)[]): number | null {
    for (let index = values.length - 1; index >= 0; index--) {
        const value = values[index];
        if (value !== null) return value;
    }
    return null;
}

export const TrendPortfolioView: React.FC<TrendPortfolioViewProps> = ({ projects, snapshots, status, locale, getString }) => {
    const styles = useStyles();
    const [projectId, setProjectId] = React.useState(ALL_PROJECTS);
    const [mode, setMode] = React.useState<Mode>("cost");
    const dash = getString("Dash");
    const whole = (value: number | null): string => formatNumber(locale, value, 0, dash);
    const index = (value: number | null): string => formatNumber(locale, value, 2, dash);

    const sortedProjects = React.useMemo(() => [...projects].sort((a, b) => a.name.localeCompare(b.name)), [projects]);
    const months = React.useMemo<TrendMonth[]>(() => {
        if (!snapshots) return [];
        const ids = new Set(projects.map((project) => project.id));
        const scoped = snapshots.filter((snapshot) => ids.has(snapshot.projectId) && (projectId === ALL_PROJECTS || snapshot.projectId === projectId));
        return aggregateTrend(scoped);
    }, [snapshots, projects, projectId]);

    const cost = mode === "cost";
    const ready = status === "ready" && snapshots !== null;
    const hasData = ready && months.length > 0;
    const pick = (month: TrendMonth): TrendTotals => (cost ? month.cost : month.hours);
    const latest = hasData ? months[months.length - 1] : null;
    const latestTotals = latest ? pick(latest) : null;

    const cards: KpiItem[] = [
        { label: getString("TrendLastMonth"), value: latest ? monthText(latest.month) : dash, tone: "neutral", help: getString("CardHelpTrendMonth") },
        { label: getString("TrendProjectsCard"), value: latest ? whole(latest.projects) : dash, tone: "neutral", help: getString("CardHelpTrendProjects") },
        {
            label: "CPI",
            value: index(latestTotals?.cpi ?? null),
            hint: latest && latestTotals ? fill(getString("TrendCostedHint"), whole(latestTotals.costed), whole(latest.projects)) : undefined,
            tone: indexTone(latestTotals?.cpi ?? null),
            help: getString("CardHelpTrendCpi"),
        },
        { label: "SPI", value: index(latestTotals?.spi ?? null), tone: indexTone(latestTotals?.spi ?? null), help: getString("CardHelpTrendSpi") },
        { label: "AC", value: whole(latestTotals?.ac ?? null), tone: "neutral", help: getString(cost ? "CardHelpTrendAc" : "CardHelpTrendAcHours") },
    ];
    if (cost) cards.push({ label: "EAC", value: whole(latest?.cost.eac ?? null), tone: "neutral", help: getString("CardHelpTrendEac") });

    const categories = months.map((month) => monthText(month.month));
    const cpiValues = months.map((month) => pick(month).cpi);
    const spiValues = months.map((month) => pick(month).spi);
    const formatIndex = (value: number): string => index(value);
    const formatAmount = (value: number): string => whole(value);
    const legend = (value: number | null, formatter: (value: number) => string): string | undefined => (value === null ? undefined : formatter(value));

    const columns: Column[] = [
        { key: "month", label: getString("TrendMonth"), width: MONTH_WIDTH },
        { key: "projects", label: getString("PortfolioProjects"), numeric: true, width: COUNT_WIDTH },
        { key: "costed", label: getString("TrendWithCost"), numeric: true, width: COUNT_WIDTH },
        { key: "bac", label: "BAC", numeric: true },
        { key: "pv", label: "PV", numeric: true },
        { key: "ev", label: "EV", numeric: true },
        { key: "ac", label: "AC", numeric: true },
        { key: "sv", label: "SV", numeric: true },
        { key: "cv", label: "CV", numeric: true },
        { key: "spi", label: "SPI", numeric: true },
        { key: "cpi", label: "CPI", numeric: true },
    ];
    if (cost) columns.push({ key: "eac", label: "EAC", numeric: true });

    const valuesOf = (month: TrendMonth): (number | null)[] => {
        const totals = pick(month);
        const values: (number | null)[] = [
            month.projects, totals.costed, totals.bac, totals.pv, totals.ev, totals.ac, totals.sv, totals.cv, totals.spi, totals.cpi,
        ];
        if (cost) values.push(month.cost.eac);
        return values;
    };
    const indexColumns = [9, 10];
    const tableRows: SortableRow[] = months.map((month) => {
        const values = valuesOf(month);
        return {
            cells: [
                monthText(month.month),
                ...values.map((value, position) => (indexColumns.includes(position + 1) ? index(value) : whole(value))),
            ],
            sortKeys: [month.month, ...values],
            openIds: Array.from({ length: columns.length }, () => null),
        };
    });

    const selectedName = projects.find((project) => project.id === projectId)?.name ?? "";
    const exportTable = (): void => {
        const lines = months.map((month) => [monthText(month.month), ...valuesOf(month).map(roundedNumber)]);
        const owner = projectId === ALL_PROJECTS ? getString("FilePortfolio") : selectedName;
        const kind = getString(FILE_KIND_KEY);
        downloadXlsx(exportFileName(owner, kind), kind, columns.map((column) => column.label), lines);
    };

    return (
        <div>
            <div className={styles.controls}>
                <label className={styles.field}>
                    {getString("ColProject")}
                    <Select
                        className={styles.select}
                        size="small"
                        value={projectId}
                        aria-label={getString("ColProject")}
                        onChange={(_event, data) => setProjectId(data.value)}
                    >
                        <option value={ALL_PROJECTS}>{fill(getString("AllProjects"), whole(projects.length))}</option>
                        {sortedProjects.map((project) => <option key={project.id} value={project.id}>{project.name || dash}</option>)}
                    </Select>
                </label>
                <div className={styles.modes}>
                    <Button size="small" appearance={cost ? "primary" : "secondary"} aria-pressed={cost} onClick={() => setMode("cost")}>
                        {getString("TrendCost")}
                    </Button>
                    <Button size="small" appearance={!cost ? "primary" : "secondary"} aria-pressed={!cost} onClick={() => setMode("hours")}>
                        {getString("TrendHours")}
                    </Button>
                </div>
            </div>
            <KpiGrid items={cards} />
            {status === "loading" || status === "idle" ? <div className={styles.center}><Spinner /></div> : null}
            {status === "error" ? <p className={styles.message}>{getString("TrendLoadError")}</p> : null}
            {ready && !hasData ? <p className={styles.message}>{getString("TrendNoData")}</p> : null}
            {hasData ? (
                <>
                    <div className={styles.pair}>
                        <div className={styles.pairItem}>
                            <h3 className={styles.label}>{getString("TrendChartIndexes")}</h3>
                            <div className={`${styles.box} ${styles.pairBox}`}>
                                <LineChart
                                    categories={categories}
                                    series={[
                                        { label: "CPI", color: CPI_COLOR, legendValue: legend(lastValue(cpiValues), formatIndex), values: cpiValues },
                                        { label: "SPI", color: SPI_COLOR, legendValue: legend(lastValue(spiValues), formatIndex), values: spiValues },
                                    ]}
                                    formatY={formatIndex}
                                    yMin={INDEX_AXIS_MIN}
                                    yMax={INDEX_AXIS_MAX}
                                    refLine={{ value: INDEX_REFERENCE }}
                                    hoverTooltip
                                    empty={getString("TrendNoData")}
                                    label={getString("TrendChartIndexes")}
                                />
                            </div>
                        </div>
                        <div className={styles.pairItem}>
                            <h3 className={styles.label}>{getString("TrendChartCumulative")}</h3>
                            <div className={`${styles.box} ${styles.pairBox}`}>
                                <LineChart
                                    categories={categories}
                                    series={[
                                        { label: "PV", color: PV_COLOR, marker: "circle", markerLastOnly: true, values: months.map((month) => pick(month).pv) },
                                        { label: "EV", color: EV_COLOR, marker: "circle", markerLastOnly: true, values: months.map((month) => pick(month).ev) },
                                        { label: "AC", color: AC_COLOR, marker: "circle", markerLastOnly: true, values: months.map((month) => pick(month).ac) },
                                    ]}
                                    formatY={formatAmount}
                                    minZero
                                    hoverTooltip
                                    empty={getString("TrendNoData")}
                                    label={getString("TrendChartCumulative")}
                                />
                            </div>
                        </div>
                    </div>
                    <section className={styles.section}>
                        <h3 className={styles.label}>{getString("TrendTable")}</h3>
                        <div className={styles.box}>
                            <div className={styles.toolbar}>
                                <Button size="small" icon={<DownloadIcon />} title={getString("ExportHint")} onClick={exportTable}>
                                    {getString("Export")}
                                </Button>
                            </div>
                            <SortableGrid columns={columns} rows={tableRows} empty={getString("TrendNoData")} onOpen={() => undefined} />
                        </div>
                    </section>
                </>
            ) : null}
        </div>
    );
};
