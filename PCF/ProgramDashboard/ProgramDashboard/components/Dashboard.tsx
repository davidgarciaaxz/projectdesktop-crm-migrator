import * as React from "react";
import {
    FluentProvider, MessageBar, MessageBarBody, Spinner, Tab, TabList, Theme, makeStyles,
} from "@fluentui/react-components";
import { loadProgramBundle, loadProgramSchedule, loadProgramTrend } from "../api";
import { ProjectForecast, loadFinancialForecasts } from "../financialForecast";
import { fill, indexThresholds } from "../metrics";
import { DashboardMode, ForecastSource, ProgramBundle, ScheduleData, TrendData } from "../models";
import { buildBudget, buildFinancialBudget } from "../programBudget";
import { buildSummary, groupByProgram } from "../programMetrics";
import { buildRisks } from "../programRisks";
import { buildTrend } from "../programTrend";
import { BudgetTab, ForecastLoadView } from "./BudgetTab";
import { formatDay } from "./format";
import { HelpPanel, HelpSection } from "./HelpPanel";
import { palette } from "./palette";
import { PrintPart, PrintReport, PrintTrendView } from "./PrintReport";
import { formatGenerated, openPrintReport } from "./print";
import { ScheduleTab } from "./ScheduleTab";
import { SummaryTab } from "./SummaryTab";
import { TrendTab } from "./TrendTab";

export interface DashboardProps {
    /** Table of the form: program, portfolio, or null for any other table (the dashboard asks to save the record). */
    mode: DashboardMode | null;
    /** Id of the saved program or portfolio; empty for a new unsaved record. */
    recordId: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    onOpenProject: (projectId: string) => void;
    onOpenProgram: (programId: string) => void;
}

type TabKey = "summary" | "schedule" | "budget" | "trend";

const TABS: { key: TabKey; label: string }[] = [
    { key: "summary", label: "TabSummary" },
    { key: "schedule", label: "TabSchedule" },
    { key: "budget", label: "TabBudget" },
    { key: "trend", label: "TabTrend" },
];

// Help content per tab: number of bullets of each section (texts live in the resx files).
const HELP_STRUCTURE: Record<TabKey, { prefix: string; bullets: number[] }> = {
    summary: { prefix: "HelpSummary", bullets: [2, 4, 4] },
    schedule: { prefix: "HelpSchedule", bullets: [1, 3] },
    budget: { prefix: "HelpBudget", bullets: [3, 1] },
    trend: { prefix: "HelpTrend", bullets: [3, 1] },
};

type LoadState =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; bundle: ProgramBundle };

type ScheduleState =
    | { status: "idle" }
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; data: ScheduleData };

type TrendState =
    | { status: "idle" }
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; data: TrendData };

type ForecastState =
    | { status: "idle" }
    | { status: "loading"; done: number; total: number }
    | { status: "error"; message: string }
    | { status: "ready"; data: Map<string, ProjectForecast> };

const FORECAST_SOURCE_KEY = "axz_pd_forecastsource";

function readForecastSource(): ForecastSource {
    try {
        return window.localStorage.getItem(FORECAST_SOURCE_KEY) === "financial" ? "financial" : "eac";
    } catch {
        return "eac";
    }
}

function saveForecastSource(source: ForecastSource): void {
    try {
        window.localStorage.setItem(FORECAST_SOURCE_KEY, source);
    } catch {
        // Storage can be blocked by the browser; the choice is simply not remembered.
    }
}

const useStyles = makeStyles({
    root: {
        display: "flex", flexDirection: "column", gap: "12px", padding: "12px", width: "100%", boxSizing: "border-box", minWidth: 0,
        color: palette.text, backgroundColor: palette.paper,
    },
    crumb: { margin: 0, color: palette.textMuted, fontSize: "12px" },
    title: { margin: "2px 0 0", fontSize: "22px", fontWeight: 600 },
    meta: { margin: "4px 0 0", color: palette.textMuted, fontSize: "13px" },
    panel: {
        backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "12px",
        width: "100%", boxSizing: "border-box", minWidth: 0,
    },
    center: { display: "flex", justifyContent: "center", padding: "32px" },
    actions: { display: "flex", alignItems: "center", gap: "8px" },
    printHost: { position: "fixed", top: 0, left: "-10000px", width: "1000px", pointerEvents: "none" },
    tabBar: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" },
    helpButton: {
        display: "inline-flex", alignItems: "center", gap: "6px", padding: "4px 10px", cursor: "pointer", fontSize: "13px",
        ":disabled": { cursor: "default", opacity: 0.6 },
        color: palette.tealText, backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "4px",
    },
    helpMark: {
        display: "inline-flex", alignItems: "center", justifyContent: "center", width: "18px", height: "18px", borderRadius: "50%",
        backgroundColor: palette.tealText, color: palette.card, fontSize: "12px", fontWeight: 600,
    },
});

function isTabKey(value: unknown): value is TabKey {
    return TABS.some((tab) => tab.key === value);
}

export const Dashboard: React.FC<DashboardProps> = ({
    mode, recordId, webAPI, getString, locale, theme, onOpenProject, onOpenProgram,
}) => {
    const styles = useStyles();
    const [state, setState] = React.useState<LoadState>({ status: "loading" });
    const [tab, setTab] = React.useState<TabKey>("summary");
    const [helpOpen, setHelpOpen] = React.useState(false);
    const helpButtonRef = React.useRef<HTMLButtonElement>(null);
    const [schedule, setSchedule] = React.useState<ScheduleState>({ status: "idle" });
    const scheduleRun = React.useRef(0);
    const [trend, setTrend] = React.useState<TrendState>({ status: "idle" });
    const trendRun = React.useRef(0);
    const [forecastSource, setForecastSource] = React.useState<ForecastSource>(readForecastSource);
    const [forecast, setForecast] = React.useState<ForecastState>({ status: "idle" });
    const forecastRun = React.useRef(0);
    const [printing, setPrinting] = React.useState(false);
    const [printBlocked, setPrintBlocked] = React.useState(false);
    const reportRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        if (!recordId || mode === null) return undefined;
        let cancelled = false;
        setState({ status: "loading" });
        setPrinting(false);
        scheduleRun.current += 1;
        setSchedule({ status: "idle" });
        trendRun.current += 1;
        setTrend({ status: "idle" });
        forecastRun.current += 1;
        setForecast({ status: "idle" });
        loadProgramBundle(webAPI, mode, recordId)
            .then((bundle): LoadState => (cancelled ? { status: "loading" } : { status: "ready", bundle }))
            .then((next) => {
                if (!cancelled) setState(next);
                return next;
            })
            .catch((error: unknown) => {
                if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : String(error) });
            });
        return () => {
            cancelled = true;
        };
    }, [mode, recordId, webAPI]);

    // The schedule data is loaded the first time the tab is opened and kept for the session (reset when the program changes).
    React.useEffect(() => {
        if ((tab !== "schedule" && !printing) || schedule.status !== "idle" || state.status !== "ready") return;
        const run = ++scheduleRun.current;
        setSchedule({ status: "loading" });
        loadProgramSchedule(webAPI, state.bundle.projects.map((project) => project.id))
            .then((data) => {
                if (run === scheduleRun.current) setSchedule({ status: "ready", data });
                return data;
            })
            .catch((error: unknown) => {
                if (run === scheduleRun.current) setSchedule({ status: "error", message: error instanceof Error ? error.message : String(error) });
            });
    }, [tab, printing, schedule.status, state, webAPI]);

    // The financial forecast is loaded the first time it is needed (Budget tab or print with that source) and kept for the session.
    React.useEffect(() => {
        const needed = forecastSource === "financial" && (tab === "budget" || printing);
        if (!needed || forecast.status !== "idle" || state.status !== "ready") return;
        const run = ++forecastRun.current;
        const projectIds = state.bundle.projects.map((project) => project.id);
        setForecast({ status: "loading", done: 0, total: projectIds.length });
        loadFinancialForecasts(
            webAPI,
            projectIds,
            (done, total) => {
                if (run === forecastRun.current) setForecast({ status: "loading", done, total });
            },
            () => run !== forecastRun.current,
        )
            .then((data) => {
                if (run === forecastRun.current) setForecast({ status: "ready", data });
                return data;
            })
            .catch((error: unknown) => {
                if (run === forecastRun.current) setForecast({ status: "error", message: error instanceof Error ? error.message : String(error) });
            });
    }, [tab, printing, forecastSource, forecast.status, state, webAPI]);

    React.useEffect(() => () => {
        scheduleRun.current += 1;
        trendRun.current += 1;
        forecastRun.current += 1;
    }, []);

    const summary = React.useMemo(
        () => (state.status === "ready" ? buildSummary(state.bundle.projects, state.bundle.snapshots) : null),
        [state],
    );
    const budget = React.useMemo(
        () => {
            if (!summary) return null;
            return forecastSource === "financial" && forecast.status === "ready"
                ? buildFinancialBudget(summary, forecast.data)
                : buildBudget(summary);
        },
        [summary, forecastSource, forecast],
    );
    // Portfolio mode only: projects grouped by program with subtotals, and the program name of each project for the Program columns.
    const groups = React.useMemo(
        () => (state.status === "ready" && summary && state.bundle.mode === "portfolio"
            ? groupByProgram(state.bundle.projects, state.bundle.snapshots, summary.rows)
            : null),
        [state, summary],
    );
    const programNames = React.useMemo(
        () => {
            if (!groups || state.status !== "ready") return undefined;
            const noProgram = getString("NoProgram");
            return new Map(state.bundle.projects.map((project) => [
                project.id, project.programId === "" ? noProgram : project.programName,
            ]));
        },
        [groups, state, getString],
    );
    const cutoffMonth = summary?.cutoffMonth ?? null;

    // The trend and risks are loaded the first time the tab is opened and kept for the session (reset when the program changes).
    React.useEffect(() => {
        if ((tab !== "trend" && !printing) || trend.status !== "idle" || state.status !== "ready") return;
        const run = ++trendRun.current;
        setTrend({ status: "loading" });
        loadProgramTrend(webAPI, state.bundle.projects.map((project) => project.id), cutoffMonth)
            .then((data) => {
                if (run === trendRun.current) setTrend({ status: "ready", data });
                return data;
            })
            .catch((error: unknown) => {
                if (run === trendRun.current) setTrend({ status: "error", message: error instanceof Error ? error.message : String(error) });
            });
    }, [tab, printing, trend.status, state, cutoffMonth, webAPI]);

    const trendView = React.useMemo(() => {
        if (state.status !== "ready" || trend.status !== "ready") return null;
        const { projects } = state.bundle;
        return {
            trend: buildTrend(trend.data.snapshots, projects.map((project) => project.id), cutoffMonth),
            risks: buildRisks(projects, trend.data.risks),
        };
    }, [state, trend, cutoffMonth]);
    const rules = React.useMemo(
        () => (state.status === "ready" ? indexThresholds(state.bundle.thresholds) : {}),
        [state],
    );

    // The report is rendered (off-screen) once the four tabs have their data or their error.
    const schedulePart: PrintPart<ScheduleData> | null = schedule.status === "ready" ? { data: schedule.data }
        : schedule.status === "error" ? { error: schedule.message } : null;
    const trendPart: PrintPart<PrintTrendView> | null = trendView ? { data: trendView }
        : trend.status === "error" ? { error: trend.message } : null;
    const forecastSettled = forecastSource === "eac" || forecast.status === "ready" || forecast.status === "error";
    const reportReady = printing && summary !== null && budget !== null && schedulePart !== null && trendPart !== null && forecastSettled;

    React.useEffect(() => {
        if (!reportReady) return undefined;
        const frame = window.requestAnimationFrame(() => {
            const root = reportRef.current;
            if (root) {
                const generatedAt = new Date();
                const opened = openPrintReport(root, {
                    windowTitle: `${getString("Control_Display")} - ${state.status === "ready" ? state.bundle.program.name : ""}`,
                    generatedAt,
                });
                setPrintBlocked(!opened);
            }
            setPrinting(false);
        });
        return () => window.cancelAnimationFrame(frame);
    }, [reportReady]);

    const startPrint = (): void => {
        setPrintBlocked(false);
        // Like opening the tab again, printing retries a load that failed before.
        setSchedule((current) => (current.status === "error" ? { status: "idle" } : current));
        setTrend((current) => (current.status === "error" ? { status: "idle" } : current));
        setForecast((current) => (current.status === "error" ? { status: "idle" } : current));
        setPrinting(true);
    };

    const selectTab = (value: unknown): void => {
        if (!isTabKey(value)) return;
        setTab(value);
        // Opening the tab again after a failure retries the load.
        if (value === "schedule") setSchedule((current) => (current.status === "error" ? { status: "idle" } : current));
        if (value === "trend") setTrend((current) => (current.status === "error" ? { status: "idle" } : current));
    };

    const selectForecastSource = (value: ForecastSource): void => {
        setForecastSource(value);
        saveForecastSource(value);
        // Selecting the financial forecast again after a failure retries the load.
        if (value === "financial") setForecast((current) => (current.status === "error" ? { status: "idle" } : current));
    };

    const forecastLoadView = (projectTotal: number): ForecastLoadView | undefined => {
        if (forecastSource !== "financial" || forecast.status === "ready") return undefined;
        if (forecast.status === "error") return { status: "error", message: forecast.message };
        return { status: "loading", done: forecast.status === "loading" ? forecast.done : 0, total: projectTotal };
    };

    const buildHelpSections = (): HelpSection[] => {
        const { prefix, bullets } = HELP_STRUCTURE[tab];
        return bullets.map((count, sectionIndex) => ({
            title: getString(`${prefix}_S${sectionIndex + 1}_Title`),
            bullets: Array.from({ length: count }, (_, bulletIndex) => getString(`${prefix}_S${sectionIndex + 1}_B${bulletIndex + 1}`)),
        }));
    };

    const renderScheduleTab = (projects: ProgramBundle["projects"]): React.ReactNode => {
        if (schedule.status === "error") {
            return <MessageBar intent="error"><MessageBarBody>{fill(getString("ScheduleLoadError"), schedule.message)}</MessageBarBody></MessageBar>;
        }
        if (schedule.status !== "ready") {
            return <div className={styles.center}><Spinner label={getString("LoadingSchedule")} /></div>;
        }
        return <ScheduleTab projects={projects} data={schedule.data} locale={locale} getString={getString} programNames={programNames} />;
    };

    const renderTrendTab = (projectTotal: number): React.ReactNode => {
        if (trend.status === "error") {
            return <MessageBar intent="error"><MessageBarBody>{fill(getString("TrendLoadError"), trend.message)}</MessageBarBody></MessageBar>;
        }
        if (!trendView) return <div className={styles.center}><Spinner label={getString("LoadingTrend")} /></div>;
        return (
            <TrendTab
                trend={trendView.trend}
                risks={trendView.risks}
                rules={rules}
                projectTotal={projectTotal}
                locale={locale}
                getString={getString}
                programNames={programNames}
            />
        );
    };

    const renderBody = (): React.ReactNode => {
        if (!recordId || mode === null) {
            return <MessageBar intent="info"><MessageBarBody>{getString("SaveRecord")}</MessageBarBody></MessageBar>;
        }
        const portfolio = mode === "portfolio";
        if (state.status === "loading") {
            return <div className={styles.center}><Spinner label={getString(portfolio ? "LoadingPortfolio" : "Loading")} /></div>;
        }
        if (state.status === "error") {
            const loadError = getString(portfolio ? "LoadErrorPortfolio" : "LoadError");
            return <MessageBar intent="error"><MessageBarBody>{fill(loadError, state.message)}</MessageBarBody></MessageBar>;
        }
        const { bundle } = state;
        const dash = getString("Dash");
        const projectCount = bundle.projects.length;
        const meta: string[] = [fill(getString(projectCount === 1 ? "ProjectCountOne" : "ProjectCountMany"), String(projectCount))];
        if (portfolio) {
            const programCount = new Set(bundle.projects.map((project) => project.programId).filter((id) => id !== "")).size;
            meta.push(fill(getString(programCount === 1 ? "ProgramCountOne" : "ProgramCountMany"), String(programCount)));
        } else if (bundle.program.code) {
            meta.push(fill(getString("MetaCode"), bundle.program.code));
        }
        if (bundle.program.company) meta.push(fill(getString("MetaCompany"), bundle.program.company));
        if (bundle.program.owner) meta.push(fill(getString("MetaOwner"), bundle.program.owner));
        if (summary?.cutoffDate) meta.push(fill(getString("MetaCutoff"), formatDay(locale, summary.cutoffDate, dash)));
        const programCrumb = bundle.program.portfolio ? `${bundle.program.portfolio} › ${getString("CrumbProgram")}` : getString("CrumbProgram");
        const crumb = portfolio ? getString("CrumbPortfolio") : programCrumb;
        return (
            <>
                <header>
                    <p className={styles.crumb}>{crumb}</p>
                    <h1 className={styles.title}>{bundle.program.name || getString("Unnamed")}</h1>
                    <p className={styles.meta}>{meta.join(" · ")}</p>
                </header>
                {bundle.projects.length === 0 || !summary || !budget ? (
                    <MessageBar intent="info"><MessageBarBody>{getString(portfolio ? "NoProjectsPortfolio" : "NoProjects")}</MessageBarBody></MessageBar>
                ) : (
                    <>
                        <div className={styles.tabBar}>
                            <TabList selectedValue={tab} onTabSelect={(_, data) => selectTab(data.value)}>
                                {TABS.map((item) => <Tab key={item.key} value={item.key}>{getString(item.label)}</Tab>)}
                            </TabList>
                            <div className={styles.actions}>
                                <button type="button" className={styles.helpButton} disabled={printing} onClick={startPrint}>
                                    {getString(printing ? "PrintPreparing" : "PrintButton")}
                                </button>
                                <button
                                    type="button"
                                    ref={helpButtonRef}
                                    className={styles.helpButton}
                                    aria-haspopup="dialog"
                                    onClick={() => setHelpOpen(true)}
                                >
                                    <span className={styles.helpMark} aria-hidden="true">?</span>
                                    {getString("HelpButton")}
                                </button>
                            </div>
                        </div>
                        {printBlocked ? (
                            <MessageBar intent="warning"><MessageBarBody>{getString("PrintBlocked")}</MessageBarBody></MessageBar>
                        ) : null}
                        {helpOpen ? (
                            <HelpPanel
                                title={getString("HelpTitle")}
                                sections={buildHelpSections()}
                                footer={`${getString("HelpFooter")} ${getString("HelpPrintTip")}`}
                                closeLabel={getString("HelpClose")}
                                onClose={() => setHelpOpen(false)}
                                returnFocusRef={helpButtonRef}
                            />
                        ) : null}
                        <div className={styles.panel}>
                            {tab === "summary" ? (
                                <SummaryTab
                                    summary={summary}
                                    rules={rules}
                                    currency={bundle.currency}
                                    locale={locale}
                                    getString={getString}
                                    onOpenProject={onOpenProject}
                                    groups={groups}
                                    onOpenProgram={onOpenProgram}
                                />
                            ) : tab === "schedule" ? renderScheduleTab(bundle.projects) : tab === "budget" ? (
                                <BudgetTab
                                    budget={budget}
                                    currency={bundle.currency}
                                    locale={locale}
                                    getString={getString}
                                    source={forecastSource}
                                    onSourceChange={selectForecastSource}
                                    forecastLoad={forecastLoadView(bundle.projects.length)}
                                />
                            ) : renderTrendTab(bundle.projects.length)}
                        </div>
                    </>
                )}
                {reportReady && schedulePart && trendPart ? (
                    <div className={styles.printHost} aria-hidden="true">
                        <PrintReport
                            groups={groups}
                            programNames={programNames}
                            program={bundle.program}
                            projects={bundle.projects}
                            currency={bundle.currency}
                            summary={summary}
                            budget={budget}
                            forecastSource={forecastSource}
                            forecastLoad={forecastLoadView(bundle.projects.length)}
                            rules={rules}
                            schedule={schedulePart}
                            trend={trendPart}
                            printedOn={formatGenerated(locale, new Date())}
                            theme={theme}
                            locale={locale}
                            getString={getString}
                            rootRef={reportRef}
                        />
                    </div>
                ) : null}
            </>
        );
    };

    return (
        <FluentProvider theme={theme}>
            <div className={styles.root}>{renderBody()}</div>
        </FluentProvider>
    );
};
