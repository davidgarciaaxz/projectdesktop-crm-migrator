import * as React from "react";
import {
    FluentProvider, MessageBar, MessageBarBody, Spinner, Tab, TabList, Theme, makeStyles,
} from "@fluentui/react-components";
import { loadProgramBundle } from "../api";
import { fill, indexThresholds } from "../metrics";
import { ProgramBundle } from "../models";
import { buildSummary } from "../programMetrics";
import { formatDay } from "./format";
import { palette } from "./palette";
import { SummaryTab } from "./SummaryTab";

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

const useStyles = makeStyles({
    root: { display: "flex", flexDirection: "column", gap: "12px", padding: "12px", color: palette.text, backgroundColor: palette.paper },
    crumb: { margin: 0, color: palette.textMuted, fontSize: "12px" },
    title: { margin: "2px 0 0", fontSize: "22px", fontWeight: 600 },
    meta: { margin: "4px 0 0", color: palette.textMuted, fontSize: "13px" },
    panel: { backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", padding: "12px" },
    center: { display: "flex", justifyContent: "center", padding: "32px" },
});

function isTabKey(value: unknown): value is TabKey {
    return TABS.some((tab) => tab.key === value);
}

export const Dashboard: React.FC<DashboardProps> = ({ programId, webAPI, getString, locale, theme, onOpenProject }) => {
    const styles = useStyles();
    const [state, setState] = React.useState<LoadState>({ status: "loading" });
    const [tab, setTab] = React.useState<TabKey>("summary");

    React.useEffect(() => {
        if (!programId) return undefined;
        let cancelled = false;
        setState({ status: "loading" });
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

    const summary = React.useMemo(
        () => (state.status === "ready" ? buildSummary(state.bundle.projects, state.bundle.snapshots) : null),
        [state],
    );
    const rules = React.useMemo(
        () => (state.status === "ready" ? indexThresholds(state.bundle.thresholds) : {}),
        [state],
    );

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
                {bundle.projects.length === 0 || !summary ? (
                    <MessageBar intent="info"><MessageBarBody>{getString("NoProjects")}</MessageBarBody></MessageBar>
                ) : (
                    <>
                        <TabList selectedValue={tab} onTabSelect={(_, data) => { if (isTabKey(data.value)) setTab(data.value); }}>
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
                            ) : <p>{getString("ComingSoon")}</p>}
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
