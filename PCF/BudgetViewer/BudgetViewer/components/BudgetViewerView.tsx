import * as React from "react";
import {
    Button, Card, FluentProvider, MessageBar, MessageBarBody, Select, Spinner, Theme, ToggleButton,
} from "@fluentui/react-components";
import {
    GroupMode, Light, buildChart, consumptionLight, contingencyLight, cutoffOf, defaultVersion, groupLines, hasWarning, lineState,
    linesModifiedOn, overConsumed, totalsOf, versionWarning,
} from "../model/budget";
import { BudgetHeader, GetString, LineLoad } from "../model/types";
import { messageOf } from "../services/dataverse";
import { BudgetService } from "../services/BudgetService";
import { exportExcel } from "../export/exportExcel";
import { BudgetChart } from "./BudgetChart";
import { BudgetTable } from "./BudgetTable";
import { HelpDialog, KpiHelpIcon, helpTooltip } from "./HelpDialog";
import { SidePanel } from "./SidePanel";
import { EMPTY, createFormatters, template } from "./format";
import { costTypeName, lineLabel, statusText, statusTone, versionOption } from "./status";
import { LIGHT_COLOR, PILL_COLORS, useStyles } from "./styles";

export interface BudgetViewerViewProps {
    projectId: string;
    service: BudgetService;
    getString: GetString;
    locale: string;
    theme: Theme;
    width: number;
}

interface LoadState<T> {
    key: string;
    status: "loading" | "loaded" | "error";
    data?: T;
    error?: string;
}

interface Kpi {
    labelKey: string;
    helpKey: string;
    value: string;
    hint: string;
    light?: Light;
}

/** Lines over 100 % listed one by one; the rest are counted. */
const MAX_LINE_WARNINGS = 5;
/** Below this width the chart and the side cards are stacked. */
const STACK_WIDTH = 900;

export const BudgetViewerView: React.FC<BudgetViewerViewProps> = (props) => {
    const { projectId, service, getString, locale, theme, width } = props;
    const styles = useStyles();
    const fmt = React.useMemo(() => createFormatters(locale), [locale]);
    const cutoff = React.useMemo(() => cutoffOf(), []);
    const [reload, setReload] = React.useState(0);
    const [headerState, setHeaderState] = React.useState<LoadState<BudgetHeader>>({ key: "", status: "loading" });
    const [linesState, setLinesState] = React.useState<LoadState<LineLoad>>({ key: "", status: "loading" });
    const [chosenId, setChosenId] = React.useState<string>();
    const [group, setGroup] = React.useState<GroupMode>("type");
    const [onlyWarnings, setOnlyWarnings] = React.useState(false);
    const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set<string>());
    const [exporting, setExporting] = React.useState(false);
    const [exportError, setExportError] = React.useState<string>();

    const headerKey = `${projectId}|${reload}`;
    React.useEffect(() => {
        if (!projectId) return undefined;
        let active = true;
        setHeaderState({ key: headerKey, status: "loading" });
        void (async () => {
            try {
                const loaded = await service.loadHeader(projectId);
                if (active) setHeaderState({ key: headerKey, status: "loaded", data: loaded });
            } catch (error: unknown) {
                if (active) setHeaderState({ key: headerKey, status: "error", error: messageOf(error) });
            }
        })();
        return () => { active = false; };
    }, [headerKey, projectId, service]);

    const header = headerState.key === headerKey && headerState.status === "loaded" ? headerState.data : undefined;
    const versions = React.useMemo(() => header?.versions ?? [], [header]);
    const inForce = React.useMemo(() => defaultVersion(versions, header?.project.currentBudgetId ?? ""), [versions, header]);
    const selected = versions.find((version) => version.id === chosenId) ?? inForce;
    const budgetId = selected?.id ?? "";

    const linesKey = `${budgetId}|${reload}`;
    React.useEffect(() => {
        if (!budgetId) return undefined;
        let active = true;
        setLinesState({ key: linesKey, status: "loading" });
        void (async () => {
            try {
                const loaded = await service.loadLines(budgetId);
                if (active) setLinesState({ key: linesKey, status: "loaded", data: loaded });
            } catch (error: unknown) {
                if (active) setLinesState({ key: linesKey, status: "error", error: messageOf(error) });
            }
        })();
        return () => { active = false; };
    }, [linesKey, budgetId, service]);

    const load = linesState.key === linesKey && linesState.status === "loaded" ? linesState.data : undefined;
    const lines = React.useMemo(() => load?.lines ?? [], [load]);
    const states = React.useMemo(() => lines.map((line) => lineState(line, cutoff)), [lines, cutoff]);
    const totals = React.useMemo(() => totalsOf(lines, cutoff), [lines, cutoff]);
    const groups = React.useMemo(
        () => groupLines(states, group, cutoff, { typeOf: (line) => costTypeName(line, getString), noTask: getString("noTask") }),
        [states, group, cutoff, getString],
    );
    const points = React.useMemo(() => buildChart(lines, cutoff), [lines, cutoff]);
    const warningCount = React.useMemo(() => states.filter(hasWarning).length, [states]);
    const onToggle = React.useCallback((lineId: string) => {
        setExpanded((current) => {
            const next = new Set(current);
            if (next.has(lineId)) next.delete(lineId);
            else next.add(lineId);
            return next;
        });
    }, []);

    const wrap = (content: React.ReactNode): React.ReactElement => (
        <FluentProvider theme={theme} style={{ width: "100%" }}>
            <div className={styles.root} style={width > 0 ? { maxWidth: `${width}px` } : undefined}>{content}</div>
        </FluentProvider>
    );
    const message = (intent: "info" | "warning" | "error" | "success", text: string, key?: string): React.ReactElement => (
        <MessageBar key={key} intent={intent}><MessageBarBody>{text}</MessageBarBody></MessageBar>
    );

    if (!projectId) return wrap(message("info", getString("saveProject")));
    const refresh = (): void => setReload((value) => value + 1);
    if (headerState.key === headerKey && headerState.status === "error") {
        return wrap(<>
            {message("error", template(getString("loadError"), headerState.error ?? ""))}
            <div className={styles.toolbar}><Button size="small" onClick={refresh}>{getString("refresh")}</Button></div>
        </>);
    }
    if (!header) return wrap(<Spinner label={getString("loading")} />);
    if (!selected) return wrap(message("info", getString("noBudget")));

    const chooseVersion = (id: string): void => {
        if (id === budgetId) return;
        setExpanded(new Set<string>());
        setExportError(undefined);
        setChosenId(id);
    };
    const toExcel = (): void => {
        setExporting(true);
        setExportError(undefined);
        const input = { projectName: header.project.name, version: selected, states, totals, baseline: header.baseline, cutoff, getString };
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

    const modifiedOn = linesModifiedOn(lines);
    const toolbar = (
        <div className={styles.toolbar}>
            <div className={styles.group}>
                <span className={styles.groupLabel}>{getString("versionLabel")}</span>
                <Select className={styles.select} size="small" value={budgetId} aria-label={getString("versionLabel")}
                    onChange={(_event, data) => chooseVersion(data.value)}>
                    {versions.map((version) => <option key={version.id} value={version.id}>{versionOption(version, getString, fmt)}</option>)}
                </Select>
                <span className={styles.pill} style={PILL_COLORS[statusTone(selected)]}>{statusText(selected, getString)}</span>
                {modifiedOn && (
                    <span className={styles.note} title={getString("calculatedOnTip")}>{template(getString("calculatedOn"), fmt.dateTime(modifiedOn))}</span>
                )}
            </div>
            <span className={styles.spacer} />
            <div className={styles.group} role="group" aria-label={getString("groupLabel")}>
                <span className={styles.groupLabel}>{getString("groupLabel")}</span>
                <ToggleButton size="small" checked={group === "type"} onClick={() => setGroup("type")}>{getString("groupType")}</ToggleButton>
                <ToggleButton size="small" checked={group === "task"} onClick={() => setGroup("task")}>{getString("groupTask")}</ToggleButton>
            </div>
            <ToggleButton size="small" checked={onlyWarnings} onClick={() => setOnlyWarnings((value) => !value)} disabled={!load}>
                {template(getString("filterCount"), getString("onlyWarnings"), String(warningCount))}
            </ToggleButton>
            <Button size="small" onClick={toExcel} disabled={!load || lines.length === 0 || exporting} title={getString("exportTip")}>
                {exporting ? getString("exporting") : getString("exportButton")}
            </Button>
            <Button size="small" onClick={refresh}>{getString("refresh")}</Button>
            <HelpDialog getString={getString} />
        </div>
    );

    const notices: React.ReactElement[] = [];
    const versionNotice = versionWarning(selected, inForce);
    if (versionNotice === "draft") notices.push(message("warning", getString("warnDraft"), "version"));
    else if (versionNotice === "notCurrent") {
        notices.push(message("warning", template(getString("warnNotCurrent"), statusText(selected, getString), inForce?.name ?? EMPTY), "version"));
    }
    if (header.totalsError !== undefined) notices.push(message("warning", template(getString("totalsError"), header.totalsError), "totals"));
    if (exportError !== undefined) notices.push(message("error", template(getString("exportError"), exportError), "export"));

    if (linesState.key === linesKey && linesState.status === "error") {
        return wrap(<>
            {toolbar}
            {notices}
            {message("error", template(getString("linesError"), linesState.error ?? ""))}
        </>);
    }
    if (!load) return wrap(<>{toolbar}{notices}<Spinner label={getString("loadingLines")} /></>);
    if (lines.length === 0) return wrap(<>{toolbar}{notices}{message("info", getString("noLines"))}</>);

    if (load.detailsError !== undefined) notices.push(message("warning", template(getString("detailsError"), load.detailsError), "details"));
    if (totals.variance < -0.005) {
        notices.push(message("error", template(getString("warnOverCeiling"), fmt.money(totals.forecast), fmt.money(-totals.variance)), "ceiling"));
    }
    const over = overConsumed(states);
    for (const state of over.slice(0, MAX_LINE_WARNINGS)) {
        notices.push(message("warning", template(getString("warnLineOver"), lineLabel(state.line, false, getString), fmt.percent(state.consumptionToDate),
            fmt.money(state.line.actual), fmt.money(state.budgetToDate)), `over${state.line.id}`));
    }
    if (over.length > MAX_LINE_WARNINGS) notices.push(message("warning", template(getString("warnMoreLines"), String(over.length - MAX_LINE_WARNINGS)), "overMore"));

    const kpis: Kpi[] = [
        {
            labelKey: "kpiBudget", helpKey: "help_kpiBudget", value: fmt.money(totals.budget),
            hint: template(getString("kpiBudgetHint"), fmt.money(totals.contingency)),
        },
        {
            labelKey: "kpiActual", helpKey: "help_kpiActual", value: fmt.money(totals.actual),
            hint: template(getString("kpiActualHint"), fmt.percent(totals.actualShare)),
        },
        {
            labelKey: "kpiConsumption", helpKey: "help_kpiConsumption", value: fmt.percent(totals.consumptionToDate),
            hint: totals.consumptionToDate === undefined
                ? template(getString("kpiConsumptionNone"), fmt.day(cutoff.closedEnd))
                : template(getString("kpiConsumptionHint"), fmt.money(totals.budgetToDate), fmt.day(cutoff.closedEnd)),
            light: consumptionLight(totals.consumptionToDate),
        },
        {
            labelKey: "kpiForecast", helpKey: "help_kpiForecast", value: fmt.money(totals.forecast),
            hint: getString("kpiForecastHint"),
        },
        {
            labelKey: "kpiVariance", helpKey: "help_kpiVariance", value: fmt.money(totals.variance),
            hint: getString(totals.variance < -0.005 ? "kpiVarianceOver" : "kpiVarianceOk"),
            light: totals.variance < -0.005 ? "red" : "green",
        },
        {
            labelKey: "kpiContingency", helpKey: "help_kpiContingency", value: fmt.percent(totals.contingencyConsumed),
            hint: totals.contingencyConsumed === undefined
                ? getString("kpiNoContingency")
                : template(getString("kpiContingencyHint"), fmt.money(totals.overrun), fmt.money(totals.contingency)),
            light: contingencyLight(totals.contingencyConsumed),
        },
    ];

    const stacked = width > 0 && width < STACK_WIDTH;
    return wrap(<>
        {toolbar}
        {notices.length > 0 && <div className={styles.notices}>{notices}</div>}
        <div className={styles.kpis}>
            {kpis.map((kpi) => (
                <Card key={kpi.labelKey} className={styles.kpi} style={kpi.light ? { borderLeftColor: LIGHT_COLOR[kpi.light] } : undefined}>
                    <div className={styles.kpiLabelRow}>
                        <span className={styles.kpiLabel}>{getString(kpi.labelKey)}</span>
                        <KpiHelpIcon text={helpTooltip(getString, kpi.helpKey)} label={getString(kpi.labelKey)} />
                    </div>
                    <span className={styles.kpiValue}>{kpi.value}</span>
                    <span className={styles.kpiHint}>{kpi.hint}</span>
                </Card>
            ))}
        </div>
        <div className={styles.panels} style={{ gridTemplateColumns: stacked ? "1fr" : "2.2fr 1fr" }}>
            <Card className={styles.card}>
                <div className={styles.kpiLabelRow}>
                    <h3 className={styles.cardTitle}>{getString("chartTitle")}</h3>
                    <KpiHelpIcon text={helpTooltip(getString, "help_chart")} label={getString("chartTitle")} />
                </div>
                <BudgetChart points={points} ceiling={totals.budget} bac={header.baseline?.bacTotal} cutoff={cutoff} fmt={fmt} getString={getString} />
            </Card>
            <SidePanel versions={versions} selectedId={budgetId} inForceId={inForce?.id} selectedTotal={totals.budget} project={header.project}
                baseline={header.baseline} baselineError={header.baselineError} amount={totals.amount} fmt={fmt} getString={getString} />
        </div>
        <BudgetTable groups={groups} totals={totals} mode={group} onlyWarnings={onlyWarnings} expanded={expanded} onToggle={onToggle}
            cutoff={cutoff} fmt={fmt} getString={getString} />
        <div className={styles.footnote}>
            <span>{getString("footLabel")}</span>
            <span className={styles.pill} style={PILL_COLORS.ok}>{getString("lightGreen")}</span>
            <span>{getString("footGreen")}</span>
            <span className={styles.pill} style={PILL_COLORS.warning}>{getString("lightAmber")}</span>
            <span>{getString("footAmber")}</span>
            <span className={styles.pill} style={PILL_COLORS.error}>{getString("lightRed")}</span>
            <span>{getString("footRed")}</span>
            <span>{getString("footProvisional")}</span>
        </div>
    </>);
};
