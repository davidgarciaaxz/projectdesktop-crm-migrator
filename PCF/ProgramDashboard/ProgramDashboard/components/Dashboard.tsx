import * as React from "react";
import {
    FluentProvider, MessageBar, MessageBarBody, Spinner, Tab, TabList, Theme, makeStyles,
} from "@fluentui/react-components";
import { loadProgramBundle, loadProgramSchedule, loadProgramTrend } from "../api";
import { fill, indexThresholds } from "../metrics";
import { ProgramBundle, ScheduleData, TrendData } from "../models";
import { buildBudget } from "../programBudget";
import { buildSummary } from "../programMetrics";
import { buildRisks } from "../programRisks";
import { buildTrend } from "../programTrend";
import { BudgetTab } from "./BudgetTab";
import { formatDay } from "./format";
import { palette } from "./palette";
import { ScheduleTab } from "./ScheduleTab";
import { SummaryTab } from "./SummaryTab";
import { TrendTab } from "./TrendTab";

export interface DashboardProps {
    programId: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    onOpenProject: (projectId: string) => void;
}

type TabKey = "summary" | "schedule" | "budget" | "trend";

const TABS: { key: TabKey; label: string }[] = [
    { key: "summary", label: "TabSummary" },
    { key: "schedule", label: "TabSchedule" },
    { key: "budget", label: "TabBudget" },
    { key: "trend", label: "TabTrend" },
];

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
});

function isTabKey(value: unknown): value is TabKey {
    return TABS.some((tab) => tab.key === value);
}

export const Dashboard: React.FC<DashboardProps> = ({ programId, webAPI, getString, locale, theme, onOpenProject }) => {
    const styles = useStyles();
    const [state, setState] = React.useState<LoadState>({ status: "loading" });
    const [tab, setTab] = React.useState<TabKey>("summary");
    const [schedule, setSchedule] = React.useState<ScheduleState>({ status: "idle" });
    const scheduleRun = React.useRef(0);
    const [trend, setTrend] = React.useState<TrendState>({ status: "idle" });
    const trendRun = React.useRef(0);

    React.useEffect(() => {
        if (!programId) return undefined;
        let cancelled = false;
        setState({ status: "loading" });
        scheduleRun.current += 1;
        setSchedule({ status: "idle" });
        trendRun.current += 1;
        setTrend({ status: "idle" });
        loadProgramBundle(webAPI, programId)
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
    }, [programId, webAPI]);

    // The schedule data is loaded the first time the tab is opened and kept for the session (reset when the program changes).
    React.useEffect(() => {
        if (tab !== "schedule" || schedule.status !== "idle" || state.status !== "ready") return;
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
    }, [tab, schedule.status, state, webAPI]);

    React.useEffect(() => () => {
        scheduleRun.current += 1;
        trendRun.current += 1;
    }, []);

    const summary = React.useMemo(
        () => (state.status === "ready" ? buildSummary(state.bundle.projects, state.bundle.snapshots) : null),
        [state],
    );
    const budget = React.useMemo(() => (summary ? buildBudget(summary) : null), [summary]);
    const cutoffMonth = summary?.cutoffMonth ?? null;

    // The trend and risks are loaded the first time the tab is opened and kept for the session (reset when the program changes).
    React.useEffect(() => {
        if (tab !== "trend" || trend.status !== "idle" || state.status !== "ready") return;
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
    }, [tab, trend.status, state, cutoffMonth, webAPI]);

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

    const selectTab = (value: unknown): void => {
        if (!isTabKey(value)) return;
        setTab(value);
        // Opening the tab again after a failure retries the load.
        if (value === "schedule") setSchedule((current) => (current.status === "error" ? { status: "idle" } : current));
        if (value === "trend") setTrend((current) => (current.status === "error" ? { status: "idle" } : current));
    };

    const renderScheduleTab = (projects: ProgramBundle["projects"]): React.ReactNode => {
        if (schedule.status === "error") {
            return <MessageBar intent="error"><MessageBarBody>{fill(getString("ScheduleLoadError"), schedule.message)}</MessageBarBody></MessageBar>;
        }
        if (schedule.status !== "ready") {
            return <div className={styles.center}><Spinner label={getString("LoadingSchedule")} /></div>;
        }
        return <ScheduleTab projects={projects} data={schedule.data} locale={locale} getString={getString} />;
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
            />
        );
    };

    const renderBody = (): React.ReactNode => {
        if (!programId) {
            return <MessageBar intent="info"><MessageBarBody>{getString("SaveProgram")}</MessageBarBody></MessageBar>;
        }
        if (state.status === "loading") {
            return <div className={styles.center}><Spinner label={getString("Loading")} /></div>;
        }
        if (state.status === "error") {
            return <MessageBar intent="error"><MessageBarBody>{fill(getString("LoadError"), state.message)}</MessageBarBody></MessageBar>;
        }
        const { bundle } = state;
        const dash = getString("Dash");
        const meta: string[] = [fill(getString("ProjectCount"), String(bundle.projects.length))];
        if (bundle.program.code) meta.push(fill(getString("MetaCode"), bundle.program.code));
        if (bundle.program.company) meta.push(fill(getString("MetaCompany"), bundle.program.company));
        if (bundle.program.owner) meta.push(fill(getString("MetaOwner"), bundle.program.owner));
        if (summary?.cutoffDate) meta.push(fill(getString("MetaCutoff"), formatDay(locale, summary.cutoffDate, dash)));
        const crumb = bundle.program.portfolio ? `${bundle.program.portfolio} › ${getString("CrumbProgram")}` : getString("CrumbProgram");
        return (
            <>
                <header>
                    <p className={styles.crumb}>{crumb}</p>
                    <h1 className={styles.title}>{bundle.program.name || getString("Unnamed")}</h1>
                    <p className={styles.meta}>{meta.join(" · ")}</p>
                </header>
                {bundle.projects.length === 0 || !summary || !budget ? (
                    <MessageBar intent="info"><MessageBarBody>{getString("NoProjects")}</MessageBarBody></MessageBar>
                ) : (
                    <>
                        <TabList selectedValue={tab} onTabSelect={(_, data) => selectTab(data.value)}>
                            {TABS.map((item) => <Tab key={item.key} value={item.key}>{getString(item.label)}</Tab>)}
                        </TabList>
                        <div className={styles.panel}>
                            {tab === "summary" ? (
                                <SummaryTab
                                    summary={summary}
                                    rules={rules}
                                    currency={bundle.currency}
                                    locale={locale}
                                    getString={getString}
                                    onOpenProject={onOpenProject}
                                />
                            ) : tab === "schedule" ? renderScheduleTab(bundle.projects) : tab === "budget" ? (
                                <BudgetTab budget={budget} currency={bundle.currency} locale={locale} getString={getString} />
                            ) : renderTrendTab(bundle.projects.length)}
                        </div>
                    </>
                )}
            </>
        );
    };

    return (
        <FluentProvider theme={theme}>
            <div className={styles.root}>{renderBody()}</div>
        </FluentProvider>
    );
};
