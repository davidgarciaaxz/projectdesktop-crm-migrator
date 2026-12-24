import * as React from "react";
import {
    Button, Card, FluentProvider, MessageBar, MessageBarBody, Spinner, Theme, ToggleButton, mergeClasses,
} from "@fluentui/react-components";
import { GetString } from "../models";
import { DAY_MS, EPSILON } from "../workload/compute";
import {
    PeriodCell, ResourceRow, ViewMode, WEEK_OPTIONS, buildGridWindow, buildKpis, buildResourceRow,
} from "../matrix/matrix";
import { AssignmentLoadService, ProjectAssignment, ResourceLoad, TeamLoad } from "../services/AssignmentLoadService";
import { exportExcel } from "../export/exportExcel";
import { DetailDialog, DetailSelection } from "./DetailDialog";
import { HelpDialog, KpiHelpIcon, helpTooltip } from "./HelpDialog";
import { LoadMatrix, Unit } from "./LoadMatrix";
import { formatHours, formatRange, template } from "./format";
import { LEVEL_COLORS, FLAG_COLORS, OTHER_PROJECTS_COLOR, THIS_PROJECT_COLOR, useStyles } from "./styles";

export interface AssignmentLoadViewProps {
    projectId: string;
    service: AssignmentLoadService;
    getString: GetString;
    locale: string;
    theme: Theme;
    width: number;
    initialWeeks: number;
}

interface TeamState {
    key: string;
    status: "loading" | "loaded" | "error";
    team?: TeamLoad;
    error?: string;
}

interface LoadState {
    key: string;
    status: "loading" | "loaded";
    done: number;
    total: number;
    loads: ResourceLoad[];
    assignments?: ProjectAssignment[];
    assignmentsFailed: boolean;
    error?: string;
}

interface Kpi {
    labelKey: string;
    helpKey: string;
    value: string;
    tone?: "amber" | "red";
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error !== null && "message" in error) return String((error as { message: unknown }).message);
    return String(error);
}

export const AssignmentLoadView: React.FC<AssignmentLoadViewProps> = (props) => {
    const { projectId, service, getString, locale, theme, width, initialWeeks } = props;
    const styles = useStyles();
    const [weeks, setWeeks] = React.useState(initialWeeks);
    const [offset, setOffset] = React.useState(0);
    const [mode, setMode] = React.useState<ViewMode>("week");
    const [unit, setUnit] = React.useState<Unit>("percent");
    const [onlyWarnings, setOnlyWarnings] = React.useState(false);
    const [reload, setReload] = React.useState(0);
    const [teamState, setTeamState] = React.useState<TeamState>({ key: "", status: "loading" });
    const [loadState, setLoadState] = React.useState<LoadState>({ key: "", status: "loading", done: 0, total: 0, loads: [], assignmentsFailed: false });
    const [selection, setSelection] = React.useState<DetailSelection>();
    const [exporting, setExporting] = React.useState(false);
    const [exportError, setExportError] = React.useState<string>();

    const grid = React.useMemo(() => buildGridWindow(mode, weeks, offset), [mode, weeks, offset]);
    const teamKey = `${projectId}|${reload}`;
    const team = teamState.key === teamKey && teamState.status === "loaded" ? teamState.team : undefined;
    const loadKey = team ? `${teamKey}|${grid.key}` : "";

    React.useEffect(() => {
        if (!projectId) return undefined;
        let active = true;
        setTeamState({ key: teamKey, status: "loading" });
        void (async () => {
            try {
                const loaded = await service.loadTeam(projectId);
                if (active) setTeamState({ key: teamKey, status: "loaded", team: loaded });
            } catch (error: unknown) {
                if (active) setTeamState({ key: teamKey, status: "error", error: messageOf(error) });
            }
        })();
        return () => { active = false; };
    }, [projectId, teamKey, service]);

    React.useEffect(() => {
        if (!team || team.members.length === 0) return undefined;
        let active = true;
        setLoadState({ key: loadKey, status: "loading", done: 0, total: 0, loads: [], assignmentsFailed: false });
        void (async () => {
            try {
                const { loads, assignments } = await service.loadMembers(projectId, team.members, grid, (done, total) => {
                    if (active) setLoadState((current) => current.key === loadKey ? { ...current, done, total } : current);
                });
                if (active) {
                    setLoadState({
                        key: loadKey, status: "loaded", done: loads.length, total: loads.length, loads, assignments,
                        assignmentsFailed: assignments === undefined,
                    });
                }
            } catch (error: unknown) {
                if (active) {
                    setLoadState({ key: loadKey, status: "loaded", done: 0, total: 0, loads: [], assignmentsFailed: true, error: messageOf(error) });
                }
            }
        })();
        return () => { active = false; };
    }, [loadKey, team, grid, projectId, service]);

    const noProjectName = getString("noProject");
    const normalizedProjectId = projectId.toLowerCase();
    const loaded = loadState.key === loadKey && loadState.status === "loaded" ? loadState : undefined;
    const rows = React.useMemo<ResourceRow[]>(
        () => loaded ? loaded.loads.map((load) => buildResourceRow(load, grid, normalizedProjectId, noProjectName)) : [],
        [loaded, grid, normalizedProjectId, noProjectName]);
    const kpis = React.useMemo(() => buildKpis(rows), [rows]);
    const visibleRows = onlyWarnings ? rows.filter((row) => row.hasWarnings) : rows;

    const hours = (value: number): string => formatHours(value, locale, getString);
    const refresh = (): void => {
        service.clear();
        setSelection(undefined);
        setReload((value) => value + 1);
    };
    const select = (row: ResourceRow, cell: PeriodCell): void => setSelection({ row, cell });
    const toExcel = (): void => {
        if (!loaded) return;
        setExporting(true);
        setExportError(undefined);
        const input = { rows: visibleRows, grid, assignments: loaded.assignments, onlyWarnings, getString, locale };
        void (async () => {
            try {
                await exportExcel(input);
            } catch (error: unknown) {
                setExportError(messageOf(error));
            } finally {
                setExporting(false);
            }
        })();
    };

    const wrap = (content: React.ReactNode): React.ReactElement => (
        <FluentProvider theme={theme} style={{ width: "100%" }}>
            <div className={styles.root} style={width > 0 ? { maxWidth: `${width}px` } : undefined}>{content}</div>
        </FluentProvider>
    );
    const message = (intent: "info" | "warning" | "error", text: string, key?: string): React.ReactElement => (
        <MessageBar key={key} intent={intent}><MessageBarBody>{text}</MessageBarBody></MessageBar>
    );

    if (!projectId) return wrap(message("info", getString("saveProject")));
    if (teamState.key === teamKey && teamState.status === "error") {
        return wrap(<>
            {message("error", template(getString("teamError"), teamState.error ?? ""))}
            <div><Button onClick={refresh}>{getString("refresh")}</Button></div>
        </>);
    }
    if (team?.members.length === 0) return wrap(message("info", getString("noTeam")));

    const lastDay = grid.to - DAY_MS;
    const toolbar = (
        <div className={styles.toolbar}>
            <div className={styles.group}>
                <Button size="small" aria-label={getString("prevWindow")} title={getString("prevWindow")} onClick={() => setOffset((value) => value - 1)}>◀</Button>
                <Button size="small" onClick={() => setOffset(0)} disabled={offset === 0}>{getString("today")}</Button>
                <Button size="small" aria-label={getString("nextWindow")} title={getString("nextWindow")} onClick={() => setOffset((value) => value + 1)}>▶</Button>
            </div>
            <span className={styles.rangeLabel}>{formatRange(grid.from, lastDay, locale)}</span>
            <div className={styles.group} role="group" aria-label={getString("windowLabel")}>
                {WEEK_OPTIONS.map((option) => (
                    <ToggleButton key={option} size="small" checked={weeks === option} onClick={() => { setWeeks(option); setOffset(0); }}>
                        {template(getString("weeksOption"), String(option))}
                    </ToggleButton>
                ))}
            </div>
            <div className={styles.group} role="group" aria-label={getString("viewLabel")}>
                <ToggleButton size="small" checked={mode === "week"} onClick={() => setMode("week")}>{getString("viewWeek")}</ToggleButton>
                <ToggleButton size="small" checked={mode === "month"} onClick={() => setMode("month")}>{getString("viewMonth")}</ToggleButton>
            </div>
            <div className={styles.group} role="group" aria-label={getString("unitLabel")}>
                <ToggleButton size="small" checked={unit === "percent"} onClick={() => setUnit("percent")}>{getString("unitPercent")}</ToggleButton>
                <ToggleButton size="small" checked={unit === "hours"} onClick={() => setUnit("hours")}>{getString("unitHours")}</ToggleButton>
            </div>
            <ToggleButton size="small" checked={onlyWarnings} onClick={() => setOnlyWarnings((value) => !value)}>{getString("onlyWarnings")}</ToggleButton>
            <span className={styles.spacer} />
            <Button size="small" onClick={toExcel} disabled={!loaded || loaded.error !== undefined || visibleRows.length === 0 || exporting}
                title={getString("exportTip")}>{exporting ? getString("exporting") : getString("exportButton")}</Button>
            <Button size="small" onClick={refresh}>{getString("refresh")}</Button>
            <HelpDialog getString={getString} />
        </div>
    );

    if (!team || !loaded) {
        const progress = team && loadState.key === loadKey && loadState.total > 0
            ? template(getString("loadingResources"), String(loadState.done), String(loadState.total))
            : getString("loadingTeam");
        return wrap(<>{toolbar}<Spinner label={progress} /></>);
    }

    if (loaded.error !== undefined) {
        return wrap(<>{toolbar}{message("error", template(getString("loadError"), loaded.error))}</>);
    }

    const warnings: string[] = [];
    const allWarnings = [...team.warnings, ...loaded.loads.flatMap((load) => load.inputs.warnings)];
    if (allWarnings.some((warning) => warning.kind === "forbidden")) warnings.push(getString("otherForbidden"));
    const errors = [...new Set(allWarnings.filter((warning) => warning.kind === "error").map((warning) => warning.message))];
    if (errors.length > 0) warnings.push(template(getString("partialError"), errors.join(" · ")));
    const missing = rows.filter((row) => row.capacityMissing).map((row) => row.member.name);
    if (missing.length > 0) warnings.push(template(getString("calendarMissing"), missing.join(", ")));
    if (loaded.assignmentsFailed) warnings.push(getString("tasksError"));

    const kpiCards: Kpi[] = [
        { labelKey: "kpiAssigned", helpKey: "help_kpiAssigned", value: hours(kpis.assigned) },
        { labelKey: "kpiBooked", helpKey: "help_kpiBooked", value: hours(kpis.booked) },
        { labelKey: "kpiUnbooked", helpKey: "help_kpiUnbooked", value: hours(kpis.unbooked), tone: kpis.unbooked > EPSILON ? "amber" : undefined },
        {
            labelKey: "kpiOverallocated", helpKey: "help_kpiOver", value: template(getString("ofTotal"), String(kpis.overallocated), String(kpis.resources)),
            tone: kpis.overallocated > 0 ? "red" : undefined,
        },
        { labelKey: "kpiOther", helpKey: "help_kpiOther", value: hours(kpis.otherHours) },
    ];
    const thisProjectInWindow = rows.some((row) => row.thisTotal > EPSILON || row.assigned > EPSILON);
    const genericCount = team.members.filter((member) => member.generic).length;

    return wrap(<>
        {toolbar}
        {warnings.map((text) => message("warning", text, text))}
        {exportError !== undefined && message("error", template(getString("exportError"), exportError))}
        {!team.hasAssignments && message("info", getString("noAssignments"))}
        {team.hasAssignments && !thisProjectInWindow && message("info", getString("noAssignmentsWindow"))}
        <div className={styles.kpis}>
            {kpiCards.map((kpi) => (
                <Card key={kpi.labelKey} className={mergeClasses(styles.kpi, kpi.tone === "amber" && styles.kpiAmber, kpi.tone === "red" && styles.kpiRed)}>
                    <div className={styles.kpiLabelRow}>
                        <span className={styles.kpiLabel}>{getString(kpi.labelKey)}</span>
                        <KpiHelpIcon text={helpTooltip(getString, kpi.helpKey)} label={getString(kpi.labelKey)} />
                    </div>
                    <span className={styles.kpiValue}>{kpi.value}</span>
                </Card>
            ))}
        </div>
        {visibleRows.length === 0
            ? message("info", getString("noWarningRows"))
            : <LoadMatrix rows={visibleRows} grid={grid} unit={unit} getString={getString} locale={locale} onSelect={select} />}
        {genericCount > 0 && <span className={styles.note}>{template(getString("genericNote"), String(genericCount))}</span>}
        <div className={styles.legend}>
            <span className={styles.legendItem}><span className={styles.swatch} style={{ backgroundColor: LEVEL_COLORS.green.background, border: `1px solid ${LEVEL_COLORS.green.color}` }} />{getString("legendGreen")}</span>
            <span className={styles.legendItem}><span className={styles.swatch} style={{ backgroundColor: LEVEL_COLORS.amber.background, border: `1px solid ${LEVEL_COLORS.amber.color}` }} />{getString("legendAmber")}</span>
            <span className={styles.legendItem}><span className={styles.swatch} style={{ backgroundColor: LEVEL_COLORS.red.background, border: `1px solid ${LEVEL_COLORS.red.color}` }} />{getString("legendRed")}</span>
            <span className={styles.legendItem}><span className={styles.swatch} style={{ backgroundColor: THIS_PROJECT_COLOR }} />{getString("legendThis")}</span>
            <span className={styles.legendItem}><span className={styles.swatch} style={{ backgroundColor: OTHER_PROJECTS_COLOR }} />{getString("legendOther")}</span>
            <span className={styles.legendItem}><span className={styles.flag} style={FLAG_COLORS.unbooked}>{getString("flagUnbooked")}</span>{getString("legendUnbooked")}</span>
            <span className={styles.legendItem}><span className={styles.flag} style={FLAG_COLORS.other}>{template(getString("flagOther"), "N")}</span>{getString("legendOtherHours")}</span>
        </div>
        <DetailDialog selection={selection} grid={grid} assignments={loaded.assignments} assignmentsFailed={loaded.assignmentsFailed}
            getString={getString} locale={locale} onClose={() => setSelection(undefined)} />
    </>);
};
