import * as React from "react";
import {
    Button, Card, FluentProvider, MessageBar, MessageBarBody, Spinner, Theme, ToggleButton,
} from "@fluentui/react-components";
import { buildOutline } from "../model/outline";
import { ClosingPeriod, currentPeriod, shiftPeriod } from "../model/period";
import {
    BaseRow, FILTERS, FilterKey, RowEdit, RowState, buildBaseRows, buildKpis, evaluate, matchesFilter, plannedValue, suggestion, visibleRows,
} from "../model/rules";
import { GetString, ProgressData } from "../model/types";
import { messageOf } from "../services/dataverse";
import { ProgressService, SaveItem, SaveOutcome } from "../services/ProgressService";
import { exportExcel } from "../export/exportExcel";
import { HelpDialog, KpiHelpIcon, helpTooltip } from "./HelpDialog";
import { ProgressGrid } from "./ProgressGrid";
import { EMPTY, createFormatters, dayBefore, template } from "./format";
import { useStyles } from "./styles";

export interface ProgressHistoryViewProps {
    projectId: string;
    service: ProgressService;
    getString: GetString;
    locale: string;
    theme: Theme;
    width: number;
    readOnly: boolean;
}

interface LoadState {
    key: string;
    status: "loading" | "loaded" | "error";
    data?: ProgressData;
    error?: string;
}

interface SaveProgressState {
    done: number;
    total: number;
}

interface SaveSummary {
    saved: number;
    failed: SaveOutcome[];
    historyFailed: SaveOutcome[];
    error?: string;
}

interface CacheEntry {
    base: BaseRow;
    edit?: RowEdit;
    row: RowState;
}

interface Kpi {
    labelKey: string;
    helpKey: string;
    value: string;
    hint: string;
}

const FILTER_KEYS: Record<FilterKey, string> = {
    inProgress: "filterInProgress",
    shouldStart: "filterShouldStart",
    overdue: "filterOverdue",
    all: "filterAll",
};
const MAX_ERRORS_SHOWN = 3;

function emptyCounts(): Record<FilterKey, number> {
    return { inProgress: 0, shouldStart: 0, overdue: 0, all: 0 };
}

export const ProgressHistoryView: React.FC<ProgressHistoryViewProps> = (props) => {
    const { projectId, service, getString, locale, theme, width, readOnly } = props;
    const styles = useStyles();
    const fmt = React.useMemo(() => createFormatters(locale), [locale]);
    const thisMonth = React.useMemo(() => currentPeriod(), []);
    const lastMonth = React.useMemo(() => shiftPeriod(thisMonth, -1), [thisMonth]);
    const [period, setPeriod] = React.useState<ClosingPeriod>(thisMonth);
    const [reload, setReload] = React.useState(0);
    const [loadState, setLoadState] = React.useState<LoadState>({ key: "", status: "loading" });
    const [edits, setEdits] = React.useState<Record<string, RowEdit>>({});
    const [pendingHistory, setPendingHistory] = React.useState<Record<string, number>>({});
    const [filter, setFilter] = React.useState<FilterKey>("inProgress");
    const [onlyChanged, setOnlyChanged] = React.useState(false);
    const [saving, setSaving] = React.useState<SaveProgressState>();
    const [saveSummary, setSaveSummary] = React.useState<SaveSummary>();
    const [exporting, setExporting] = React.useState(false);
    const [exportError, setExportError] = React.useState<string>();
    const cache = React.useRef(new Map<string, CacheEntry>());
    const baseById = React.useRef(new Map<string, BaseRow>());

    const loadKey = `${projectId}|${period.key}|${reload}`;
    React.useEffect(() => {
        if (!projectId) return undefined;
        let active = true;
        setLoadState({ key: loadKey, status: "loading" });
        void (async () => {
            try {
                const loaded = await service.load(projectId, period);
                if (active) setLoadState({ key: loadKey, status: "loaded", data: loaded });
            } catch (error: unknown) {
                if (active) setLoadState({ key: loadKey, status: "error", error: messageOf(error) });
            }
        })();
        return () => { active = false; };
    }, [loadKey, projectId, period, service]);

    const data = loadState.key === loadKey && loadState.status === "loaded" ? loadState.data : undefined;
    const nodes = React.useMemo(() => data ? buildOutline(data.tasks) : [], [data]);
    const pv = React.useMemo(() => plannedValue(data?.baseline, period), [data, period]);
    const baseRows = React.useMemo(() => {
        const list = data ? buildBaseRows(nodes, data, pv, pendingHistory) : [];
        baseById.current = new Map(list.map((row): [string, BaseRow] => [row.id, row]));
        return list;
    }, [nodes, data, pv, pendingHistory]);
    // Rows whose base and edit did not change keep the same object, so only the edited row is rendered again.
    const rows = React.useMemo(() => baseRows.map((base): RowState => {
        const edit = edits[base.id] as RowEdit | undefined;
        const hit = cache.current.get(base.id);
        if (hit?.base === base && hit.edit === edit) return hit.row;
        const row = evaluate(base, edit);
        cache.current.set(base.id, { base, edit, row });
        return row;
    }), [baseRows, edits]);

    const hasBaseline = data?.baseline !== undefined;
    const ac = data?.snapshot?.ac;
    const kpis = React.useMemo(() => buildKpis(rows, pv, ac, hasBaseline), [rows, pv, ac, hasBaseline]);
    const counts = React.useMemo(() => {
        const result = emptyCounts();
        let changed = 0;
        for (const row of rows) {
            if (!row.leaf) continue;
            if (row.dirty) changed += 1;
            for (const key of FILTERS) if (matchesFilter(row, key, period)) result[key] += 1;
        }
        return { byFilter: result, changed };
    }, [rows, period]);
    const shown = React.useMemo(() => {
        const leaves = new Set<string>();
        for (const row of rows) {
            if (matchesFilter(row, filter, period, true) && (!onlyChanged || row.dirty)) leaves.add(row.id);
        }
        return visibleRows(rows, leaves);
    }, [rows, filter, onlyChanged, period]);

    const disabled = readOnly || saving !== undefined;
    const onPercent = React.useCallback((id: string, value: string) => {
        setEdits((current) => ({ ...current, [id]: { text: value, comment: current[id]?.comment ?? baseById.current.get(id)?.initialComment ?? "" } }));
    }, []);
    const onComment = React.useCallback((id: string, value: string) => {
        setEdits((current) => {
            const base = baseById.current.get(id);
            return { ...current, [id]: { text: current[id]?.text ?? String(base?.current ?? ""), comment: value } };
        });
    }, []);

    const refresh = (): void => setReload((value) => value + 1);
    const choosePeriod = (next: ClosingPeriod): void => {
        if (next.key === period.key) return;
        setEdits({});
        setPendingHistory({});
        setSaveSummary(undefined);
        setPeriod(next);
    };
    const undo = (): void => {
        setEdits({});
        setSaveSummary(undefined);
    };
    const suggest = (): void => {
        setEdits((current) => {
            const next = { ...current };
            for (const row of shown) {
                const value = suggestion(row);
                if (value !== undefined) next[row.id] = { text: value, comment: row.comment };
            }
            return next;
        });
    };

    const periodLabel = fmt.month(period);
    const filterLabel = getString(FILTER_KEYS[filter]) + (onlyChanged ? ` · ${getString("onlyChanged")}` : "");
    const toExcel = (): void => {
        setExporting(true);
        setExportError(undefined);
        const input = { rows: shown, period, periodLabel, filterLabel, getString };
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

    const save = (): void => {
        if (!data || disabled) return;
        const items = rows.flatMap((row): SaveItem[] => row.dirty && !row.blocking && row.value !== undefined
            ? [{
                taskId: row.id, outline: row.outline, subject: row.subject, newPercent: row.value, previous: row.previous, plan: row.plan,
                bac: row.bac, comment: row.comment, percentChanged: row.percentChanged, historyId: row.historyId,
            }]
            : []);
        if (items.length === 0) return;
        const savedPeriod = period;
        setSaveSummary(undefined);
        setSaving({ done: 0, total: items.length });
        void (async () => {
            try {
                const outcomes = await service.save(items, projectId, savedPeriod, locale, (done, total) => setSaving({ done, total }));
                const saved = outcomes.filter((outcome) => outcome.status === "saved");
                const failed = outcomes.filter((outcome) => outcome.status === "failed");
                const historyFailed = outcomes.filter((outcome) => outcome.status === "historyFailed");
                // Saved rows take the reloaded values; failed rows keep what the user typed (they stay pending).
                setEdits((current) => {
                    const next = { ...current };
                    for (const outcome of saved) delete next[outcome.item.taskId];
                    return next;
                });
                setPendingHistory((current) => {
                    const next = { ...current };
                    for (const outcome of saved) delete next[outcome.item.taskId];
                    for (const outcome of historyFailed) next[outcome.item.taskId] = outcome.item.previous;
                    return next;
                });
                setSaveSummary({ saved: saved.length, failed, historyFailed });
                if (saved.length + historyFailed.length > 0) setReload((value) => value + 1);
            } catch (error: unknown) {
                setSaveSummary({ saved: 0, failed: [], historyFailed: [], error: messageOf(error) });
            } finally {
                setSaving(undefined);
            }
        })();
    };

    const wrap = (content: React.ReactNode): React.ReactElement => (
        <FluentProvider theme={theme} style={{ width: "100%" }}>
            <div className={styles.root} style={width > 0 ? { maxWidth: `${width}px` } : undefined}>{content}</div>
        </FluentProvider>
    );
    const message = (intent: "info" | "warning" | "error" | "success", text: string, key?: string): React.ReactElement => (
        <MessageBar key={key} intent={intent}><MessageBarBody>{text}</MessageBarBody></MessageBar>
    );

    if (!projectId) return wrap(message("info", getString("saveProject")));

    const lastSaved = data?.lastSaved;
    const header = (
        <div className={styles.header}>
            <span className={styles.subtitle}>
                {lastSaved
                    ? template(getString(lastSaved.current ? "lastSaved" : "lastSavedPrevious"), fmt.dateTime(lastSaved.when),
                        lastSaved.by || EMPTY, String(lastSaved.count))
                    : data && !data.historyError ? getString("noLastSaved") : ""}
            </span>
        </div>
    );

    const periodButton = (option: ClosingPeriod): React.ReactElement => (
        <ToggleButton key={option.key} size="small" checked={period.key === option.key} disabled={saving !== undefined || (counts.changed > 0 && period.key !== option.key)}
            title={counts.changed > 0 ? getString("periodLocked") : undefined} onClick={() => choosePeriod(option)}>
            {fmt.month(option)}
        </ToggleButton>
    );
    const toolbar = (
        <div className={styles.toolbar}>
            <div className={styles.group} role="group" aria-label={getString("periodLabel")}>
                <span className={styles.groupLabel}>{getString("periodLabel")}</span>
                {periodButton(thisMonth)}
                {periodButton(lastMonth)}
            </div>
            <div className={styles.group} role="group" aria-label={getString("filterLabel")}>
                <span className={styles.groupLabel}>{getString("filterLabel")}</span>
                {FILTERS.map((key) => (
                    <ToggleButton key={key} size="small" checked={filter === key} onClick={() => setFilter(key)} title={helpTooltip(getString, `help_${FILTER_KEYS[key]}`).replace(/¶/g, " ")}>
                        {template(getString("filterCount"), getString(FILTER_KEYS[key]), String(counts.byFilter[key]))}
                    </ToggleButton>
                ))}
                <ToggleButton size="small" checked={onlyChanged} onClick={() => setOnlyChanged((value) => !value)}>
                    {template(getString("filterCount"), getString("onlyChanged"), String(counts.changed))}
                </ToggleButton>
            </div>
            <span className={styles.spacer} />
            {!readOnly && (
                <Button size="small" onClick={suggest} disabled={!data || disabled || !hasBaseline} title={getString("suggestTip")}>
                    {getString("suggestButton")}
                </Button>
            )}
            <Button size="small" onClick={toExcel} disabled={!data || shown.length === 0 || exporting} title={getString("exportTip")}>
                {exporting ? getString("exporting") : getString("exportButton")}
            </Button>
            <Button size="small" onClick={refresh} disabled={saving !== undefined}>{getString("refresh")}</Button>
            <HelpDialog getString={getString} />
        </div>
    );

    if (loadState.key === loadKey && loadState.status === "error") {
        return wrap(<>
            {toolbar}
            {message("error", template(getString("loadError"), loadState.error ?? ""))}
        </>);
    }
    if (!data) return wrap(<>{header}{toolbar}<Spinner label={getString("loading")} /></>);

    const notices: React.ReactElement[] = [];
    notices.push(message("info", template(getString("closingInfo"), periodLabel), "closing"));
    if (readOnly) notices.push(message("info", getString("readOnly"), "readOnly"));
    if (data.baselineError !== undefined) notices.push(message("warning", template(getString("baselineError"), data.baselineError), "baselineError"));
    else if (!data.baseline) notices.push(message("info", getString("noBaseline"), "noBaseline"));
    if (data.historyError !== undefined) notices.push(message("warning", template(getString("historyError"), data.historyError), "historyError"));
    if (data.snapshotError !== undefined) notices.push(message("warning", template(getString("snapshotError"), data.snapshotError), "snapshotError"));
    if (exportError !== undefined) notices.push(message("error", template(getString("exportError"), exportError), "exportError"));
    if (saveSummary) {
        const problems = [...saveSummary.failed, ...saveSummary.historyFailed];
        const details = problems.slice(0, MAX_ERRORS_SHOWN)
            .map((outcome) => `${outcome.item.outline} ${outcome.item.subject}: ${outcome.message ?? ""}`).join(" · ");
        if (saveSummary.error !== undefined) {
            notices.push(message("error", template(getString("saveError"), saveSummary.error), "saveResult"));
        } else if (problems.length === 0) {
            notices.push(message("success", template(getString("saveDone"), String(saveSummary.saved)), "saveResult"));
        } else {
            notices.push(message(saveSummary.saved > 0 ? "warning" : "error",
                template(getString("savePartial"), String(saveSummary.saved), String(problems.length), details), "saveResult"));
            if (saveSummary.historyFailed.length > 0) {
                notices.push(message("warning", template(getString("historyPending"), String(saveSummary.historyFailed.length)), "historyPending"));
            }
        }
    }

    const snapshot = data.snapshot;
    const deltaEv = kpis.evNew - kpis.evSaved;
    const kpiCards: Kpi[] = [
        {
            labelKey: "kpiEvSaved", helpKey: "help_kpiEvSaved", value: hasBaseline ? fmt.money(kpis.evSaved) : EMPTY,
            hint: template(getString("kpiEvSavedHint"), fmt.day(dayBefore(period))),
        },
        {
            labelKey: "kpiEvNew", helpKey: "help_kpiEvNew", value: hasBaseline ? fmt.money(kpis.evNew) : EMPTY,
            hint: hasBaseline ? template(getString("kpiEvNewHint"), `${deltaEv < 0 ? "−" : "+"}${fmt.money(Math.abs(deltaEv))}`) : getString("kpiNoBaseline"),
        },
        {
            labelKey: "kpiCpi", helpKey: "help_kpiCpi", value: fmt.ratio(kpis.cpi),
            hint: snapshot ? template(getString("kpiCpiHint"), fmt.money(snapshot.ac), fmt.day(snapshot.cutoff)) : getString("kpiNoSnapshot"),
        },
        {
            labelKey: "kpiSpi", helpKey: "help_kpiSpi", value: fmt.ratio(kpis.spi),
            hint: hasBaseline ? template(getString("kpiSpiHint"), fmt.money(kpis.pv), fmt.day(period.end)) : getString("kpiNoBaseline"),
        },
    ];

    const leafCount = rows.reduce((total, row) => total + (row.leaf ? 1 : 0), 0);
    let footerText = counts.changed === 0 ? getString("noChanges") : template(getString("changedCount"), String(counts.changed));
    if (kpis.blocking > 0) footerText += ` · ${template(getString("blockingCount"), String(kpis.blocking))}`;

    return wrap(<>
        {header}
        {toolbar}
        {notices}
        <div className={styles.kpis}>
            {kpiCards.map((kpi) => (
                <Card key={kpi.labelKey} className={styles.kpi}>
                    <div className={styles.kpiLabelRow}>
                        <span className={styles.kpiLabel}>{getString(kpi.labelKey)}</span>
                        <KpiHelpIcon text={helpTooltip(getString, kpi.helpKey)} label={getString(kpi.labelKey)} />
                    </div>
                    <span className={styles.kpiValue}>{kpi.value}</span>
                    <span className={styles.kpiHint}>{kpi.hint}</span>
                </Card>
            ))}
        </div>
        {data.tasks.length === 0 && message("info", getString("noTasks"))}
        {data.tasks.length > 0 && leafCount > 0 && shown.length === 0 && message("info", getString("noRows"))}
        {shown.length > 0 && (
            <ProgressGrid rows={shown} fmt={fmt} getString={getString} disabled={disabled}
                previousTitle={template(getString("colPrevious"), fmt.day(dayBefore(period)))}
                planTitle={template(getString("colPlan"), fmt.day(period.end))}
                onPercent={onPercent} onComment={onComment} />
        )}
        <span className={styles.note}>{getString("summaryNote")}</span>
        {!readOnly && (
            <div className={styles.footer}>
                <span className={styles.note}>{footerText}</span>
                <span className={styles.spacer} />
                <Button size="small" onClick={undo} disabled={disabled || Object.keys(edits).length === 0}>{getString("undoButton")}</Button>
                <Button size="small" appearance="primary" onClick={save} disabled={disabled || counts.changed === 0 || kpis.blocking > 0}
                    title={kpis.blocking > 0 ? getString("saveBlockedTip") : getString("saveTip")}>
                    {saving ? template(getString("savingProgress"), String(saving.done), String(saving.total)) : getString("saveButton")}
                </Button>
            </div>
        )}
    </>);
};
