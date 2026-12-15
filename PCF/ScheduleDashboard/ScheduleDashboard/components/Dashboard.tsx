import * as React from "react";
import { Button, FluentProvider, MessageBar, MessageBarBody, Spinner, Theme, makeStyles } from "@fluentui/react-components";
import { ScheduleBundle, loadSchedule } from "../api";
import {
    ContractualItem,
    FinishSlip,
    LONG_OVERDUE_DAYS,
    OverdueItem,
    SlippedItem,
    contractualAtRisk,
    latestEnd,
    overdueMilestones,
    overdueTasks,
    projectFinishSlip,
    slippedTasks,
    wbsMap,
    wbsOf,
} from "../schedule";
import { Rag, fill, todayKey } from "../util";
import { formatDay, formatNumber, formatPercent, formatSigned } from "./format";
import { KpiGrid, KpiItem } from "./KpiGrid";
import { palette } from "./palette";
import { ProjectItem, ProjectList } from "./ProjectList";
import { Column, Grid } from "./Tables";

export interface DashboardProps {
    projects: ProjectItem[];
    loadingProjects: boolean;
    webAPI: ComponentFramework.WebApi;
    navigation: ComponentFramework.Navigation;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    width: number;
    height: number;
}

type TaskTab = "overdue" | "slipped";

interface Analysis {
    overdue: OverdueItem[];
    milestones: OverdueItem[];
    contractual: ContractualItem[] | null;
    contractualCount: number;
    slipped: SlippedItem[];
    finishSlip: FinishSlip | null;
    currentFinish: string | null;
    wbs: Map<string, string>;
}

const MAX_ROWS = 15;
const MIN_HEIGHT_PX = 640;

const useStyles = makeStyles({
    page: {
        boxSizing: "border-box",
        display: "flex",
        width: "100%",
        overflow: "hidden",
        backgroundColor: palette.paper,
        color: palette.text,
    },
    panel: { boxSizing: "border-box", flex: "1 1 auto", minWidth: 0, height: "100%", overflowY: "auto", padding: "16px" },
    bar: {
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        alignItems: "center",
        flexWrap: "wrap",
        margin: "0 0 12px",
        padding: "10px 12px",
        backgroundColor: palette.card,
        borderRadius: "8px",
        border: `1px solid ${palette.border}`,
    },
    name: { margin: 0, fontSize: "18px", fontWeight: 600 },
    meta: { margin: "4px 0 0", color: palette.textMuted, fontSize: "12px" },
    section: { marginTop: "14px" },
    label: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    box: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "10px 12px", minWidth: 0 },
    soon: { margin: 0, color: palette.textMuted, fontSize: "13px" },
    switch: { display: "flex", gap: "4px", marginBottom: "8px" },
    center: { display: "flex", justifyContent: "center", padding: "32px 0" },
});

function analyze(bundle: ScheduleBundle, today: string): Analysis {
    const contractual = contractualAtRisk(bundle.tasks, today);
    return {
        overdue: overdueTasks(bundle.tasks, today),
        milestones: overdueMilestones(bundle.tasks, today),
        contractual,
        contractualCount: bundle.tasks.filter((task) => task.isMilestone && task.contractualDate !== null).length,
        slipped: slippedTasks(bundle.tasks, bundle.baselineTasks),
        finishSlip: projectFinishSlip(bundle.tasks, bundle.baselineTasks),
        currentFinish: latestEnd(bundle.tasks),
        wbs: wbsMap(bundle.baselineTasks),
    };
}

function countTone(count: number, positive: Rag): Rag {
    return count > 0 ? positive : "green";
}

export const Dashboard: React.FC<DashboardProps> = ({
    projects, loadingProjects, webAPI, navigation, getString, locale, theme, width, height,
}) => {
    const styles = useStyles();
    const [selectedId, setSelectedId] = React.useState<string | null>(null);
    const [bundle, setBundle] = React.useState<ScheduleBundle | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [tab, setTab] = React.useState<TaskTab>("overdue");
    const webApiRef = React.useRef(webAPI);
    webApiRef.current = webAPI;
    const dash = getString("Dash");
    const notAvailable = getString("NotAvailable");

    React.useEffect(() => {
        if (!selectedId) return;
        let cancel = false;
        setLoading(true);
        setError(null);
        setBundle(null);
        const load = async (): Promise<void> => {
            try {
                const data = await loadSchedule(webApiRef.current, selectedId);
                if (cancel) return;
                setBundle(data);
                setLoading(false);
            } catch (reason: unknown) {
                if (cancel) return;
                setError(reason instanceof Error && reason.message ? reason.message : getString("LoadError"));
                setLoading(false);
            }
        };
        void load();
        return () => { cancel = true; };
    }, [selectedId]);

    const analysis = React.useMemo(() => (bundle ? analyze(bundle, todayKey()) : null), [bundle]);
    const selected = projects.find((project) => project.id === selectedId) ?? null;
    const day = (value: string | null): string => formatDay(locale, value, dash);
    const whole = (value: number): string => formatNumber(locale, value, 0, dash);

    const openProject = (): void => {
        if (!selected) return;
        const run = async (): Promise<void> => {
            try {
                // Invoked on the navigation object: extracting the method breaks the platform client API executor.
                await navigation.openForm({ entityName: "msdyn_project", entityId: selected.id });
            } catch {
                // The platform already reports a form that cannot be opened.
            }
        };
        void run();
    };

    const kpis = (data: Analysis): KpiItem[] => {
        const longOverdue = data.overdue.filter((item) => item.days >= LONG_OVERDUE_DAYS).length;
        const slip = data.finishSlip;
        const contractual = data.contractual;
        return [
            {
                label: getString("KpiOverdueTasks"),
                value: whole(data.overdue.length),
                hint: fill(getString("KpiOverdueTasksHint"), whole(longOverdue)),
                tone: countTone(data.overdue.length, "red"),
            },
            {
                label: getString("KpiOverdueMilestones"),
                value: whole(data.milestones.length),
                hint: data.milestones[0]?.task.name || undefined,
                tone: countTone(data.milestones.length, "red"),
            },
            {
                label: getString("KpiContractual"),
                value: contractual === null ? notAvailable : whole(contractual.length),
                hint: contractual === null
                    ? getString("KpiContractualNone")
                    : fill(getString("KpiContractualHint"), whole(contractual.length), whole(data.contractualCount)),
                tone: contractual === null ? "neutral" : countTone(contractual.length, "amber"),
            },
            {
                label: getString("KpiSlipped"),
                value: bundle?.baselineTasks ? whole(data.slipped.length) : notAvailable,
                hint: getString("KpiSlippedHint"),
                tone: bundle?.baselineTasks ? countTone(data.slipped.length, "amber") : "neutral",
            },
            {
                label: getString("KpiFinishSlip"),
                value: slip === null ? notAvailable : fill(getString("DaysShort"), formatSigned(locale, slip.days, 0, dash)),
                hint: slip === null
                    ? getString("KpiFinishSlipNoBaseline")
                    : fill(getString("FinishSlipHint"), day(slip.baselineFinish), day(slip.currentFinish)),
                tone: slip === null ? "neutral" : slip.days > 0 ? "red" : "green",
            },
        ];
    };

    const tasksSection = (data: Analysis): JSX.Element => {
        const overdueColumns: Column[] = [
            { key: "wbs", label: getString("ColWbs"), fit: true },
            { key: "task", label: getString("ColTask") },
            { key: "end", label: getString("ColEnd"), fit: true },
            { key: "days", label: getString("ColDaysLate"), numeric: true },
            { key: "percent", label: getString("ColPercent"), numeric: true },
        ];
        const slippedColumns: Column[] = [
            { key: "wbs", label: getString("ColWbs"), fit: true },
            { key: "task", label: getString("ColTask") },
            { key: "baseline", label: getString("ColBaselineFinish"), fit: true },
            { key: "end", label: getString("ColCurrentFinish"), fit: true },
            { key: "days", label: getString("ColDays"), numeric: true },
        ];
        const items = tab === "overdue" ? data.overdue : data.slipped;
        const shownItems = items.slice(0, MAX_ROWS);
        const rows = tab === "overdue"
            ? data.overdue.slice(0, MAX_ROWS).map((item) => [
                wbsOf(data.wbs, item.task.id), item.task.name || dash, day(item.task.end), whole(item.days),
                formatPercent(locale, item.task.percent ?? 0, dash),
            ])
            : data.slipped.slice(0, MAX_ROWS).map((item) => [
                wbsOf(data.wbs, item.task.id), item.task.name || dash, day(item.baselineFinish), day(item.task.end), whole(item.days),
            ]);
        const daysColumn = tab === "overdue" ? 3 : 4;
        const negative = shownItems.map(() => Array.from({ length: rows[0]?.length ?? 0 }, (_, index) => index === daysColumn));
        const more = items.length > MAX_ROWS ? fill(getString("MoreRows"), whole(items.length - MAX_ROWS)) : undefined;
        return (
            <section className={styles.section}>
                <h3 className={styles.label}>{getString("TasksTitle")}</h3>
                <div className={styles.box}>
                    <div className={styles.switch}>
                        <Button
                            size="small"
                            appearance={tab === "overdue" ? "primary" : "secondary"}
                            aria-pressed={tab === "overdue"}
                            onClick={() => setTab("overdue")}
                        >
                            {fill(getString("TabOverdue"), whole(data.overdue.length))}
                        </Button>
                        <Button
                            size="small"
                            appearance={tab === "slipped" ? "primary" : "secondary"}
                            aria-pressed={tab === "slipped"}
                            onClick={() => setTab("slipped")}
                        >
                            {fill(getString("TabSlipped"), whole(data.slipped.length))}
                        </Button>
                    </div>
                    <Grid
                        columns={tab === "overdue" ? overdueColumns : slippedColumns}
                        rows={rows}
                        negative={negative}
                        empty={getString(tab === "overdue" ? "NoOverdueTasks" : "NoSlippedTasks")}
                        more={more}
                    />
                </div>
            </section>
        );
    };

    const namedBaseline = bundle?.baseline?.name ?? "";
    const baselineName = bundle ? (namedBaseline !== "" ? namedBaseline : getString("NoBaseline")) : dash;
    const pageHeight = height > 0 ? `${height}px` : `${MIN_HEIGHT_PX}px`;
    const pageWidth = width > 0 ? `${width}px` : "100%";

    return (
        <FluentProvider theme={theme} applyStylesToPortals={false} style={{ width: "100%", height: "100%", minWidth: 0, flex: "1 1 auto" }}>
            <div className={styles.page} style={{ height: pageHeight, width: pageWidth }}>
                <ProjectList
                    projects={projects}
                    selectedId={selectedId}
                    loadingMore={loadingProjects}
                    onSelect={setSelectedId}
                    labels={{
                        title: fill(getString("ProjectsTitle"), whole(projects.length)),
                        search: getString("SearchPlaceholder"),
                        empty: getString("NoProjects"),
                        noMatches: getString("NoMatches"),
                        loadingMore: getString("LoadingMore"),
                        endOf: (finish) => fill(getString("EndLabel"), finish),
                        dash,
                    }}
                />
                <div className={styles.panel}>
                    {selected ? (
                        <>
                            <div className={styles.bar}>
                                <div>
                                    <h2 className={styles.name}>{selected.name || dash}</h2>
                                    <p className={styles.meta}>
                                        {getString("BaselineLabel")}: {baselineName}
                                        {" · "}{getString("BaselineFinish")}: {day(analysis?.finishSlip?.baselineFinish ?? null)}
                                        {" · "}{getString("CurrentFinish")}: {day(analysis?.currentFinish ?? null)}
                                    </p>
                                </div>
                                <Button appearance="primary" onClick={openProject}>{getString("OpenProject")}</Button>
                            </div>
                            {loading ? <div className={styles.center}><Spinner label={getString("LoadingProject")} /></div> : null}
                            {error ? (
                                <MessageBar intent="error"><MessageBarBody>{getString("LoadError")}: {error}</MessageBarBody></MessageBar>
                            ) : null}
                            {analysis ? (
                                <>
                                    <KpiGrid items={kpis(analysis)} />
                                    <section className={styles.section}>
                                        <h3 className={styles.label}>{getString("MilestonesTitle")}</h3>
                                        <div className={styles.box}><p className={styles.soon}>{getString("ComingSoon")}</p></div>
                                    </section>
                                    {tasksSection(analysis)}
                                </>
                            ) : null}
                        </>
                    ) : null}
                </div>
            </div>
        </FluentProvider>
    );
};
