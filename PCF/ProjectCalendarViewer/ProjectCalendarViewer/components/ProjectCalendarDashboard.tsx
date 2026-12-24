import * as React from "react";
import { Button, FluentProvider, Spinner, Theme, Tooltip } from "@fluentui/react-components";
import { GetString, ProjectCalendarYear, TeamComparison } from "../models";
import { ProjectCalendarService } from "../services/ProjectCalendarService";
import { detectDifferentShift, heatmapColors } from "../services/heatmapPalette";
import { fillTemplate, formatDayMonth, formatDayRange, formatHours, formatNumber } from "../services/formatting";
import { exportCalendarYear } from "../services/excelExport";
import { useCalendarStyles } from "./calendarStyles";
import { TeamCalendarService } from "../services/TeamCalendarService";
import { TeamComparisonPanel } from "./TeamComparisonPanel";
import { YearHeatmap } from "./YearHeatmap";
import { HelpDialog, helpTooltip } from "./HelpDialog";
import { HelpText } from "./HelpText";

export interface ProjectCalendarDashboardProps {
    projectId: string;
    entityTypeName: string;
    nativeCalendarTabName: string;
    service: ProjectCalendarService;
    getString: GetString;
    locale: string;
    theme: Theme;
    width: number;
}

type LoadState =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; data: ProjectCalendarYear };

const NARROW_WIDTH = 900;

function errorMessageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error !== null) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === "string") return message;
        try {
            const json = JSON.stringify(error);
            if (json !== undefined) return json;
        } catch {
            // Not serializable: fall through to String().
        }
    }
    return String(error);
}

function focusNativeTab(tabName: string): void {
    const host = window as unknown as { Xrm?: { Page?: { ui?: { tabs?: { get(name: string): { setFocus(): void } | null | undefined } } } } };
    try {
        host.Xrm?.Page?.ui?.tabs?.get(tabName)?.setFocus();
    } catch {
        // Tab not found: nothing to do.
    }
}

export const ProjectCalendarDashboard: React.FC<ProjectCalendarDashboardProps> = (props) => {
    const { projectId, entityTypeName, nativeCalendarTabName, service, getString, locale, theme, width } = props;
    const styles = useCalendarStyles();
    const [year, setYear] = React.useState(new Date().getFullYear());
    const [state, setState] = React.useState<LoadState>({ status: "loading" });
    const [projectName, setProjectName] = React.useState("");
    const [exporting, setExporting] = React.useState(false);
    const [exportError, setExportError] = React.useState("");
    const [comparison, setComparison] = React.useState<TeamComparison | undefined>(undefined);
    const [comparing, setComparing] = React.useState<{ done: number; total: number } | undefined>(undefined);
    const [compareError, setCompareError] = React.useState("");
    const [selectedResourceId, setSelectedResourceId] = React.useState<string | undefined>(undefined);
    const compareRun = React.useRef(0);
    const teamService = React.useMemo(() => new TeamCalendarService(service.webAPI, service.expansion), [service]);
    const canLoad = projectId !== "" && entityTypeName === "msdyn_project";

    // A comparison belongs to the year it was made for: changing the year (or project) discards it.
    React.useEffect(() => {
        compareRun.current += 1;
        setComparison(undefined);
        setComparing(undefined);
        setCompareError("");
        setSelectedResourceId(undefined);
    }, [projectId, year]);

    React.useEffect(() => {
        if (!canLoad) return undefined;
        let cancelled = false;
        setState({ status: "loading" });
        service.load(projectId, year).then((data) => {
            if (cancelled) return;
            setProjectName(data.projectName);
            setState({ status: "ready", data });
        }).catch((error: unknown) => {
            if (!cancelled) setState({ status: "error", message: errorMessageOf(error) });
        });
        return () => {
            cancelled = true;
        };
    }, [canLoad, projectId, service, year]);

    const shift = React.useMemo(() => (state.status === "ready" ? detectDifferentShift(state.data.days) : undefined), [state]);
    const handleCompare = (): void => {
        if (state.status !== "ready") return;
        const run = compareRun.current + 1;
        compareRun.current = run;
        setComparison(undefined);
        setCompareError("");
        setSelectedResourceId(undefined);
        setComparing({ done: 0, total: 0 });
        teamService.compare(projectId, state.data, (done, total) => {
            if (compareRun.current === run) setComparing({ done, total });
        }).then((result) => {
            if (compareRun.current === run) setComparison(result);
        }).catch((error: unknown) => {
            if (compareRun.current === run) setCompareError(errorMessageOf(error));
        }).then(() => {
            if (compareRun.current === run) setComparing(undefined);
        }, () => undefined);
    };
    const highlightedDates = React.useMemo(() => {
        const member = comparison?.members.find((item) => item.bookableResourceId === selectedResourceId);
        return member ? new Set(member.differences.map((item) => item.dateKey)) : undefined;
    }, [comparison, selectedResourceId]);
    const handleExport = (): void => {
        if (state.status !== "ready") return;
        const data = state.data;
        setExporting(true);
        setExportError("");
        exportCalendarYear(data, data.projectName || getString("unnamedProject"), data.calendarName || getString("unnamedCalendar"), comparison)
            .catch((error: unknown) => setExportError(errorMessageOf(error)))
            .then(() => setExporting(false), () => setExporting(false));
    };
    const isNarrow = width > 0 && width < NARROW_WIDTH;
    const unit = getString("hoursUnit");

    if (!canLoad) {
        return (
            <FluentProvider theme={theme} style={{ width: "100%" }}>
                <div className={styles.message}>{getString("saveProject")}</div>
            </FluentProvider>
        );
    }

    const renderContent = (): React.ReactElement => {
        if (state.status === "loading") return <div className={styles.message}><Spinner label={getString("loading")} /></div>;
        if (state.status === "error") return <div className={styles.error}>{fillTemplate(getString("errorMessage"), state.message)}</div>;
        const data = state.data;
        if (data.days.length === 0) return <div className={styles.message}>{getString("emptyCalendar")}</div>;
        const monthNames = getString("monthsShort").split(",");
        const kpis: { label: string; value: string; sub?: string; alert?: boolean; small?: boolean; help?: string }[] = [
            { label: getString("kpiCalendar"), value: data.calendarName || getString("unnamedCalendar"), sub: getString("workHourTemplate"), small: true, help: helpTooltip(getString, "helpCal1") },
            { label: fillTemplate(getString("kpiHours"), String(data.year)), value: formatHours(data.totalHours, locale, unit), help: helpTooltip(getString, "helpCal2") },
            { label: getString("kpiWorkingDays"), value: formatNumber(data.workingDays, locale), help: helpTooltip(getString, "helpCal3") },
            { label: getString("kpiHolidays"), value: formatNumber(data.nonWorkingDays, locale), help: helpTooltip(getString, "helpCal4") },
            comparison
                ? {
                    label: getString("kpiTeamDifferences"),
                    value: fillTemplate(getString("kpiTeamDifferencesValue"), String(comparison.members.filter((item) => item.differenceDays > 0).length))
                        .replace("{1}", String(comparison.members.length)),
                    help: helpTooltip(getString, "helpCal5"),
                }
                : { label: getString("kpiResources"), value: "—", help: helpTooltip(getString, "helpCal5") },
        ];
        return (
            <>
                <div className={styles.kpis}>
                    {kpis.map((kpi) => (
                        <div key={kpi.label} className={`${styles.card} ${styles.kpiCard}`}>
                            <div className={styles.kpiLabelRow}>
                                <span className={styles.kpiLabel}>{kpi.label}</span>
                                {kpi.help ? (
                                    <Tooltip content={<HelpText text={kpi.help} />} relationship="description">
                                        <Button className={styles.helpIcon} appearance="transparent" size="small" aria-label={kpi.label}>ⓘ</Button>
                                    </Tooltip>
                                ) : null}
                            </div>
                            <div
                                className={[styles.kpiValue, kpi.alert ? styles.kpiAlert : "", kpi.small ? styles.kpiValueSmall : ""].join(" ").trim()}
                                title={kpi.small ? kpi.value : undefined}
                            >
                                {kpi.value}
                            </div>
                            {kpi.sub && <div className={styles.kpiSub}>{kpi.sub}</div>}
                        </div>
                    ))}
                </div>
                <div className={isNarrow ? `${styles.body} ${styles.bodyNarrow}` : styles.body}>
                    <div className={`${styles.card} ${styles.heatmapCard}`}>
                        <YearHeatmap data={data} shift={shift} getString={getString} locale={locale} highlightedDates={highlightedDates} />
                    </div>
                    <div className={isNarrow ? `${styles.card} ${styles.sideCardNarrow}` : `${styles.card} ${styles.sideCard}`}>
                        <h3 className={styles.cardTitle}>{getString("holidaysTitle")}</h3>
                        <ul className={styles.holidayList}>
                            {data.exceptions.map((exception) => (
                                <li key={exception.start.getTime()} className={styles.holidayItem}>
                                    <span className={styles.holidayBar} style={{ backgroundColor: heatmapColors.holiday }} />
                                    <span className={styles.holidayDate}>{formatDayRange(exception.start, exception.end, monthNames)}</span>
                                    <span className={styles.holidayName}>{exception.label}</span>
                                    <span className={styles.holidayDetail}>
                                        {exception.workingDays === 0
                                            ? getString("weekendOnly")
                                            : fillTemplate(getString(exception.workingDays === 1 ? "workingDayOne" : "workingDaysMany"), String(exception.workingDays))}
                                    </span>
                                </li>
                            ))}
                            {data.exceptions.length === 0 && !shift && <li className={styles.kpiLabel}>{getString("noHolidays")}</li>}
                            {shift && (
                                <li className={styles.holidayItem}>
                                    <span className={styles.holidayBar} style={{ backgroundColor: heatmapColors.differentShift }} />
                                    <span className={styles.holidayDate}>{`${formatDayMonth(shift.start)}–${formatDayMonth(shift.end)}`}</span>
                                    <span className={styles.holidayName}>
                                        {fillTemplate(getString("differentShift"), formatNumber(shift.hours, locale))}
                                    </span>
                                </li>
                            )}
                        </ul>
                    </div>
                </div>
                <div className={styles.team} data-section="team-vs-project-calendar">
                    {compareError !== "" && <div className={styles.error}>{fillTemplate(getString("teamErrorMessage"), compareError)}</div>}
                    {comparison && (
                        <TeamComparisonPanel
                            comparison={comparison} selectedResourceId={selectedResourceId} onSelect={setSelectedResourceId}
                            getString={getString} locale={locale}
                        />
                    )}
                </div>
            </>
        );
    };

    return (
        <FluentProvider theme={theme} style={{ width: "100%" }}>
            <div className={styles.root}>
                <div className={styles.header}>
                    <div className={styles.headerSide}>
                        <span className={styles.title}>{`${projectName || getString("unnamedProject")} · ${getString("calendarTitle")}`}</span>
                    </div>
                    <div className={styles.yearNav}>
                        <Button appearance="subtle" aria-label={getString("previousYear")} onClick={() => setYear(year - 1)}>◀</Button>
                        <span className={styles.year}>{year}</span>
                        <Button appearance="subtle" aria-label={getString("nextYear")} onClick={() => setYear(year + 1)}>▶</Button>
                    </div>
                    <div className={`${styles.headerSide} ${styles.headerRight}`}>
                        <div className={styles.headerButtons}>
                            <HelpDialog getString={getString} />
                            {comparing ? (
                                <Spinner
                                    size="tiny"
                                    label={getString("comparingTeam").replace("{0}", String(comparing.done)).replace("{1}", String(comparing.total))}
                                />
                            ) : (
                                <Button appearance="secondary" disabled={state.status !== "ready"} onClick={handleCompare}>
                                    {getString("compareTeam")}
                                </Button>
                            )}
                            <Button appearance="secondary" disabled={state.status !== "ready" || exporting} onClick={handleExport}>
                                {getString("exportExcel")}
                            </Button>
                            {nativeCalendarTabName !== "" && (
                                <Button appearance="secondary" onClick={() => focusNativeTab(nativeCalendarTabName)}>{getString("editNative")}</Button>
                            )}
                        </div>
                    </div>
                </div>
                {exportError !== "" && <div className={styles.error}>{fillTemplate(getString("exportErrorMessage"), exportError)}</div>}
                {renderContent()}
            </div>
        </FluentProvider>
    );
};
