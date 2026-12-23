import * as React from "react";
import {
    Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody,
    Radio, RadioGroup, Spinner, makeStyles,
} from "@fluentui/react-components";
import { baselineStatus, createBaseline, loadBaselineOptionBase, loadBaselineTasks } from "../api";
import { BaselineTaskRecord, PlanTask } from "../baseline";
import { PlanRow, checkState, filterPlanRows, planRows, scopeJson, toggleSelection } from "../setBaseline";
import { fill, formatDay, formatNumber } from "../util";
import { palette } from "./palette";

export interface SetBaselineDialogProps {
    open: boolean;
    projectId: string;
    webAPI: ComponentFramework.WebApi;
    plan: PlanTask[];
    /** Current baseline (number, rows) to compare the plan with; null when the project has none. */
    currentId: string | null;
    currentName: string;
    nextNumber: number;
    getString: (key: string) => string;
    locale: string;
    onClose: () => void;
    /** Called when the new baseline is completed (or failed): the viewer reloads the list. */
    onCreated: (id: string) => void;
}

type Phase = "edit" | "saving" | "waiting" | "done" | "failed";

const POLL_MS = 3000;
const POLL_LIMIT = 60;
const INDENT_PX = 14;

const useStyles = makeStyles({
    surface: { maxWidth: "1100px", width: "95vw" },
    content: { display: "flex", flexDirection: "column", gap: "10px" },
    row: { display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "center" },
    field: { display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", minWidth: "220px", flex: "1 1 220px" },
    input: { padding: "5px 8px", border: `1px solid ${palette.border}`, borderRadius: "4px", font: "inherit" },
    group: { border: `1px solid ${palette.border}`, borderRadius: "6px", padding: "6px 10px" },
    legend: { fontSize: "12px", fontWeight: 600, color: palette.tealText },
    list: { maxHeight: "360px", overflowY: "auto", border: `1px solid ${palette.border}`, borderRadius: "6px" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "12px" },
    th: { position: "sticky", top: 0, backgroundColor: palette.paper, textAlign: "left", padding: "4px 6px", borderBottom: `1px solid ${palette.border}` },
    td: { padding: "2px 6px", borderBottom: `1px solid ${palette.border}`, whiteSpace: "nowrap" },
    num: { textAlign: "right" },
    impact: { fontSize: "13px", color: palette.text, margin: 0 },
    hint: { fontSize: "12px", color: palette.textMuted, margin: 0 },
    help: {
        maxHeight: "300px", overflowY: "auto", padding: "8px 12px", backgroundColor: palette.paper,
        border: `1px solid ${palette.border}`, borderRadius: "6px", fontSize: "12px", color: palette.text,
    },
    helpTitle: { margin: "6px 0 2px", fontWeight: 700, color: palette.tealText },
    helpList: { margin: "0 0 4px", paddingLeft: "18px" },
});

/** Help of the dialog: section key and number of points (strings SbH_<key> and SbH_<key>1..n). */
const HELP_SECTIONS: [string, number][] = [["What", 3], ["For", 2], ["Scope", 3], ["Rollup", 2], ["List", 4], ["After", 4]];

const STATE_COLOR: Record<PlanRow["state"], string> = { new: palette.teal, changed: palette.warning, same: palette.textMuted };

export const SetBaselineDialog: React.FC<SetBaselineDialogProps> = ({
    open, projectId, webAPI, plan, currentId, currentName, nextNumber, getString, locale, onClose, onCreated,
}) => {
    const styles = useStyles();
    const dash = getString("Dash");
    const [whole, setWhole] = React.useState(false);
    const [scope, setScope] = React.useState(0);
    const [rollupAll, setRollupAll] = React.useState(true);
    const [rollupSelected, setRollupSelected] = React.useState(true);
    const [name, setName] = React.useState("");
    const [reference, setReference] = React.useState("");
    const [description, setDescription] = React.useState("");
    const [query, setQuery] = React.useState("");
    const [onlyChanged, setOnlyChanged] = React.useState(true);
    const [selected, setSelected] = React.useState<Set<string>>(new Set());
    const [current, setCurrent] = React.useState<BaselineTaskRecord[] | null>(null);
    const [loadError, setLoadError] = React.useState<string | null>(null);
    const [phase, setPhase] = React.useState<Phase>("edit");
    const [message, setMessage] = React.useState<string | null>(null);
    const [helpOpen, setHelpOpen] = React.useState(false);
    /** Intro values taken when the dialog opens: after a new baseline the list reloads, the text must not change. */
    const [intro, setIntro] = React.useState({ name: "", number: 0 });

    // Every time the dialog opens: defaults, and the rows of the current baseline to tell new and changed tasks.
    React.useEffect(() => {
        if (!open) return undefined;
        let cancel = false;
        setWhole(currentId === null);
        setScope(0);
        setRollupAll(true);
        setRollupSelected(true);
        setName(fill(getString("SbDefaultName"), String(nextNumber)));
        setReference("");
        setDescription("");
        setQuery("");
        setOnlyChanged(true);
        setPhase("edit");
        setMessage(null);
        setHelpOpen(false);
        setIntro({ name: currentName, number: nextNumber });
        setLoadError(null);
        setCurrent(currentId === null ? [] : null);
        if (currentId === null) { setSelected(new Set()); return undefined; }
        const load = async (): Promise<void> => {
            try {
                const rows = await loadBaselineTasks(webAPI, currentId);
                if (cancel) return;
                setCurrent(rows);
                // New tasks are selected by default: the usual case is a scope extension.
                setSelected(new Set(planRows(plan, rows).filter((row) => !row.isSummary && row.state === "new").map((row) => row.id)));
            } catch (reason: unknown) {
                if (!cancel) setLoadError(reason instanceof Error ? reason.message : getString("LoadError"));
            }
        };
        void load();
        return () => { cancel = true; };
    }, [open]);

    const rows = React.useMemo(() => (current ? planRows(plan, current) : []), [plan, current]);
    const shown = React.useMemo(() => filterPlanRows(rows, onlyChanged, query), [rows, onlyChanged, query]);
    const leafRows = rows.filter((row) => !row.isSummary);
    const chosen = leafRows.filter((row) => selected.has(row.id));
    const counts = {
        selected: chosen.length,
        newOnes: chosen.filter((row) => row.state === "new").length,
        effort: chosen.reduce((total, row) => total + (row.effort ?? 0), 0),
    };
    const busy = phase === "saving" || phase === "waiting";
    const canSave = phase === "edit" && name.trim() !== "" && (whole || (current !== null && counts.selected > 0));

    const save = async (): Promise<void> => {
        setPhase("saving");
        setMessage(null);
        try {
            const partial = whole ? null : {
                optionBase: await loadBaselineOptionBase(),
                scope,
                scopeJson: scopeJson(selected, rollupAll, rollupSelected),
            };
            const id = await createBaseline(webAPI, {
                projectId, name: name.trim(), description: description.trim(), changeReference: reference.trim(), partial,
            });
            setPhase("waiting");
            for (let attempt = 0; attempt < POLL_LIMIT; attempt++) {
                await new Promise((resolve) => window.setTimeout(resolve, POLL_MS));
                const state = await baselineStatus(webAPI, id);
                if (state.status === 2) { setPhase("done"); onCreated(id); return; }
                if (state.status === 3) { setPhase("failed"); setMessage(state.message || getString("SbFailed")); onCreated(id); return; }
            }
            setPhase("done");
            setMessage(getString("SbStillCreating"));
            onCreated(id);
        } catch (reason: unknown) {
            setPhase("failed");
            setMessage(reason instanceof Error ? reason.message : getString("SbFailed"));
        }
    };

    return (
        <Dialog open={open} modalType="modal" onOpenChange={(_, data) => { if (!data.open && !busy) onClose(); }}>
            <DialogSurface className={styles.surface}>
                <DialogBody>
                    <DialogTitle
                        action={(
                            <Button appearance="secondary" size="small" onClick={() => setHelpOpen((value) => !value)} aria-expanded={helpOpen}>
                                {getString(helpOpen ? "SbHelpHide" : "SbHelp")}
                            </Button>
                        )}
                    >
                        {getString("SbTitle")}
                    </DialogTitle>
                    <DialogContent className={styles.content}>
                        <p className={styles.hint}>{fill(getString("SbIntro"), intro.name || dash, String(intro.number))}</p>
                        {helpOpen ? (
                            <div className={styles.help}>
                                {HELP_SECTIONS.map(([title, count]) => (
                                    <div key={title}>
                                        <p className={styles.helpTitle}>{getString(`SbH_${title}`)}</p>
                                        <ul className={styles.helpList}>
                                            {Array.from({ length: count }, (_, index) => <li key={index}>{getString(`SbH_${title}${index + 1}`)}</li>)}
                                        </ul>
                                    </div>
                                ))}
                            </div>
                        ) : null}
                        <div className={styles.row}>
                            <label className={styles.field}>
                                {getString("SbName")}
                                <input className={styles.input} value={name} maxLength={100} disabled={busy} onChange={(event) => setName(event.target.value)} />
                            </label>
                            <label className={styles.field}>
                                {getString("SbReference")}
                                <input className={styles.input} value={reference} maxLength={200} disabled={busy} placeholder={getString("SbReferenceHint")}
                                    onChange={(event) => setReference(event.target.value)} />
                            </label>
                        </div>
                        <label className={styles.field} style={{ flex: "0 0 auto" }}>
                            {getString("SbDescription")}
                            <textarea className={styles.input} rows={2} value={description} maxLength={2000} disabled={busy}
                                placeholder={getString("SbDescriptionHint")} onChange={(event) => setDescription(event.target.value)} />
                        </label>
                        <div className={styles.row}>
                            <div className={styles.group}>
                                <span className={styles.legend}>{getString("SbFor")}</span>
                                <RadioGroup layout="horizontal" value={whole ? "whole" : "selected"} disabled={busy}
                                    onChange={(_, data) => setWhole(data.value === "whole")}>
                                    <Radio value="whole" label={getString("SbWhole")} />
                                    <Radio value="selected" label={getString("SbSelected")} disabled={currentId === null} />
                                </RadioGroup>
                            </div>
                            {!whole ? (
                                <>
                                    <div className={styles.group}>
                                        <span className={styles.legend}>{getString("SbScope")}</span>
                                        <RadioGroup layout="horizontal" value={String(scope)} disabled={busy} onChange={(_, data) => setScope(Number(data.value))}>
                                            <Radio value="0" label={getString("SbScope0")} />
                                            <Radio value="1" label={getString("SbScope1")} />
                                            <Radio value="2" label={getString("SbScope2")} />
                                        </RadioGroup>
                                    </div>
                                    <div className={styles.group}>
                                        <span className={styles.legend}>{getString("SbRollup")}</span>
                                        <Checkbox checked={rollupAll} disabled={busy} label={getString("SbRollupAll")} onChange={(_, data) => setRollupAll(data.checked === true)} />
                                        <Checkbox checked={rollupSelected} disabled={busy} label={getString("SbRollupSelected")} onChange={(_, data) => setRollupSelected(data.checked === true)} />
                                    </div>
                                </>
                            ) : null}
                        </div>

                        {whole ? <p className={styles.hint}>{getString("SbWholeHint")}</p> : (
                            <>
                                <div className={styles.row}>
                                    <input type="search" className={styles.input} style={{ minWidth: "240px" }} value={query} placeholder={getString("Search")}
                                        aria-label={getString("Search")} onChange={(event) => setQuery(event.target.value)} />
                                    <Checkbox checked={onlyChanged} label={getString("SbOnlyChanged")} onChange={(_, data) => setOnlyChanged(data.checked === true)} />
                                    <Button size="small" appearance="secondary" disabled={busy}
                                        onClick={() => setSelected(new Set(leafRows.filter((row) => row.state === "new").map((row) => row.id)))}>
                                        {getString("SbMarkNew")}
                                    </Button>
                                    <Button size="small" appearance="secondary" disabled={busy} onClick={() => setSelected(new Set())}>{getString("SbClear")}</Button>
                                </div>
                                {loadError ? <MessageBar intent="error"><MessageBarBody>{loadError}</MessageBarBody></MessageBar> : null}
                                {current === null && !loadError ? <Spinner size="small" label={getString("Loading")} /> : null}
                                {current !== null ? (
                                    <div className={styles.list}>
                                        <table className={styles.table}>
                                            <thead>
                                                <tr>
                                                    <th className={styles.th} />
                                                    <th className={styles.th}>{getString("ColWbs")}</th>
                                                    <th className={styles.th}>{getString("ColTask")}</th>
                                                    <th className={styles.th}>{getString("SbColState")}</th>
                                                    <th className={styles.th}>{getString("ColStart")}</th>
                                                    <th className={styles.th}>{getString("ColFinish")}</th>
                                                    <th className={`${styles.th} ${styles.num}`}>{getString("ColEffort")}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {shown.length === 0 ? (
                                                    <tr><td className={styles.td} colSpan={7}>{getString("SbNoRows")}</td></tr>
                                                ) : shown.map((row) => (
                                                    <tr key={row.id}>
                                                        <td className={styles.td}>
                                                            <Checkbox checked={checkState(selected, row)} disabled={busy || row.leaves.length === 0}
                                                                aria-label={row.name} onChange={() => setSelected((value) => toggleSelection(value, row))} />
                                                        </td>
                                                        <td className={styles.td}>{row.wbs}</td>
                                                        <td className={styles.td} style={{ paddingLeft: 6 + row.level * INDENT_PX, fontWeight: row.isSummary ? 700 : 400 }}>{row.name}</td>
                                                        <td className={styles.td} style={{ color: STATE_COLOR[row.state], fontWeight: 600 }}>{getString(`SbState_${row.state}`)}</td>
                                                        <td className={styles.td}>{formatDay(row.start, dash)}</td>
                                                        <td className={styles.td}>{formatDay(row.finish, dash)}</td>
                                                        <td className={`${styles.td} ${styles.num}`}>{formatNumber(locale, row.effort, 2, dash)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                ) : null}
                                <p className={styles.impact}>
                                    {fill(getString("SbImpact"), String(counts.selected), String(counts.newOnes), formatNumber(locale, counts.effort, 2, "0"))}
                                </p>
                                <p className={styles.hint}>{getString("SbSelectedHint")}</p>
                            </>
                        )}

                        {phase === "saving" || phase === "waiting" ? <Spinner size="small" label={getString(phase === "saving" ? "SbSaving" : "SbWaiting")} /> : null}
                        {phase === "done" ? <MessageBar intent="success"><MessageBarBody>{message ?? getString("SbDone")}</MessageBarBody></MessageBar> : null}
                        {phase === "failed" ? <MessageBar intent="error"><MessageBarBody>{message ?? getString("SbFailed")}</MessageBarBody></MessageBar> : null}
                    </DialogContent>
                    <DialogActions>
                        {phase === "done" || phase === "failed" ? (
                            <Button appearance="primary" onClick={onClose}>{getString("Close")}</Button>
                        ) : (
                            <>
                                <Button appearance="secondary" disabled={busy} onClick={onClose}>{getString("SbCancel")}</Button>
                                <Button appearance="primary" disabled={!canSave} onClick={() => { void save(); }}>{getString("SbAccept")}</Button>
                            </>
                        )}
                    </DialogActions>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};
