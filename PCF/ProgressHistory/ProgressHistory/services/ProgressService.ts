/**
 * Data access of the ProgressHistory control: project tasks, monthly progress history (axz_progressupdate), current EVM
 * baseline, latest EVM snapshot (AC) and the save of the new progress.
 */
import { ClosingPeriod, localDayKey, shiftPeriod } from "../model/period";
import { HistoryRecord, LastSaved, ProgressData, SnapshotInfo, TaskLoad, TaskRecord } from "../model/types";
import { loadBaseline } from "./BaselineService";
import { FORMATTED, Row, checkedId, guid, instant, mapLimited, messageOf, num, retrieveAll, text } from "./dataverse";

/** At most four tasks are saved at the same time. */
export const MAX_PARALLEL_SAVES = 4;

const TASK_COLUMNS = [
    "msdyn_projecttaskid", "msdyn_subject", "msdyn_outlinelevel", "msdyn_displaysequence", "msdyn_summary", "msdyn_scheduledstart",
    "msdyn_scheduledend", "msdyn_effort", "axz_pmpercentcomplete", "_msdyn_parenttask_value",
];
const MILESTONE_COLUMN = "msdyn_ismilestone";
const HISTORY_ENTITY = "axz_progressupdate";
const HISTORY_SELECT = [
    "axz_progressupdateid", "_axz_taskid_value", "axz_periodend", "axz_previouspercent", "axz_newpercent", "axz_comment", "modifiedon",
    "_modifiedby_value",
].join(",");
const NAME_LENGTH = 100;

/** One task to save: its new progress and the values of its history row. */
export interface SaveItem {
    taskId: string;
    outline: string;
    subject: string;
    newPercent: number;
    /** Progress at the start of the closing month (axz_previouspercent of a new history row). */
    previous: number;
    plan?: number;
    bac?: number;
    comment: string;
    /** The task percent changes: the task is written before its history row. */
    percentChanged: boolean;
    historyId?: string;
}

/** saved: task and history; historyFailed: the task was saved but its history row was not; failed: nothing was saved. */
export interface SaveOutcome {
    item: SaveItem;
    status: "saved" | "historyFailed" | "failed";
    message?: string;
}

export type SaveProgress = (done: number, total: number) => void;

/**
 * Writes the PM progress of one task. Isolated on purpose: the direct PATCH from the client is still being verified and may
 * be replaced (for example by a custom API) without touching the rest of the control.
 */
export async function updateTaskProgress(webApi: ComponentFramework.WebApi, taskId: string, percent: number): Promise<void> {
    await webApi.updateRecord("msdyn_projecttask", checkedId(taskId), { axz_pmpercentcomplete: percent });
}

function taskOf(row: Row): TaskRecord {
    return {
        id: guid(row.msdyn_projecttaskid),
        subject: text(row.msdyn_subject),
        parentId: guid(row._msdyn_parenttask_value),
        outlineLevel: num(row.msdyn_outlinelevel),
        displaySequence: num(row.msdyn_displaysequence),
        summary: row.msdyn_summary === true,
        milestone: row.msdyn_ismilestone === true,
        start: localDayKey(row.msdyn_scheduledstart),
        finish: localDayKey(row.msdyn_scheduledend),
        effort: num(row.msdyn_effort),
        percent: num(row.axz_pmpercentcomplete),
    };
}

function historyOf(row: Row): HistoryRecord {
    return {
        id: guid(row.axz_progressupdateid),
        taskId: guid(row._axz_taskid_value),
        periodEnd: text(row.axz_periodend).slice(0, 10),
        previous: num(row.axz_previouspercent),
        newPercent: num(row.axz_newpercent),
        comment: text(row.axz_comment),
        modifiedOn: instant(row.modifiedon),
        modifiedBy: text(row[`_modifiedby_value${FORMATTED}`]),
    };
}

function lastSavedOf(rows: readonly HistoryRecord[], current: boolean): LastSaved | undefined {
    let latest: HistoryRecord | undefined;
    for (const row of rows) {
        if (row.modifiedOn && (latest?.modifiedOn === undefined || row.modifiedOn.getTime() > latest.modifiedOn.getTime())) latest = row;
    }
    return latest?.modifiedOn ? { when: latest.modifiedOn, by: latest.modifiedBy, count: rows.length, current } : undefined;
}

const clampInt = (value: number): number => Math.max(-100, Math.min(100, Math.round(value)));
const money = (value: number): number => Math.round(value * 100) / 100;

/** "mmm-yyyy" of the closing month in the user's language (dic-2026, Dec-2026). */
export function monthLabel(period: ClosingPeriod, locale: string): string {
    const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(period.start)).replace(/\.$/, "");
    return `${month}-${period.year}`;
}

/** axz_name: "<outline> <task subject> · <mmm-yyyy>", cut to the length of a primary name column. */
export function historyName(item: SaveItem, period: ClosingPeriod, locale: string): string {
    const suffix = ` · ${monthLabel(period, locale)}`;
    const head = `${item.outline} ${item.subject}`.trim();
    const room = NAME_LENGTH - suffix.length;
    return `${head.length > room ? `${head.slice(0, Math.max(0, room - 1))}…` : head}${suffix}`;
}

export class ProgressService {
    private readonly webApi: ComponentFramework.WebApi;

    constructor(webApi: ComponentFramework.WebApi) {
        this.webApi = webApi;
    }

    /** Tasks of the project in display order; msdyn_ismilestone is optional (the query is repeated without it). */
    public async loadTasks(projectId: string): Promise<TaskLoad> {
        const query = (columns: string[]): string =>
            `?$select=${columns.join(",")}&$filter=_msdyn_project_value eq ${checkedId(projectId)}&$orderby=msdyn_displaysequence asc`;
        try {
            const rows = await retrieveAll(this.webApi, "msdyn_projecttask", query([...TASK_COLUMNS, MILESTONE_COLUMN]));
            return { tasks: rows.map(taskOf).filter((task) => task.id !== ""), milestoneMissing: false };
        } catch {
            const rows = await retrieveAll(this.webApi, "msdyn_projecttask", query(TASK_COLUMNS));
            return { tasks: rows.map(taskOf).filter((task) => task.id !== ""), milestoneMissing: true };
        }
    }

    /** History rows of the project for the given closing months. */
    public async loadHistory(projectId: string, periods: readonly ClosingPeriod[]): Promise<HistoryRecord[]> {
        const dates = periods.map((period) => `axz_periodend eq ${period.endIso}`).join(" or ");
        const rows = await retrieveAll(this.webApi, HISTORY_ENTITY,
            `?$select=${HISTORY_SELECT}&$filter=_axz_projectid_value eq ${checkedId(projectId)} and (${dates})`);
        return rows.map(historyOf).filter((row) => row.id !== "" && row.taskId !== "");
    }

    /** AC of the latest active EVM snapshot of the project; undefined when there is none. */
    public async loadSnapshot(projectId: string): Promise<SnapshotInfo | undefined> {
        const result = await this.webApi.retrieveMultipleRecords("axz_evmsnapshot",
            `?$select=axz_evmsnapshotid,axz_cutoffdate,axz_ac&$filter=_axz_projectid_value eq ${checkedId(projectId)} and statecode eq 0`
            + "&$orderby=axz_cutoffdate desc&$top=1");
        const row = result.entities.find(() => true);
        if (!row) return undefined;
        const ac = num(row.axz_ac);
        return ac === undefined ? undefined : { ac, cutoff: localDayKey(row.axz_cutoffdate) };
    }

    /** Everything the grid needs. Only the tasks are required: the other reads add a warning when they fail. */
    public async load(projectId: string, period: ClosingPeriod): Promise<ProgressData> {
        const previousPeriod = shiftPeriod(period, -1);
        const [taskLoad, baseline, history, snapshot] = await Promise.all([
            this.loadTasks(projectId),
            this.guarded(() => loadBaseline(this.webApi, projectId)),
            this.guarded(() => this.loadHistory(projectId, [period, previousPeriod])),
            this.guarded(() => this.loadSnapshot(projectId)),
        ]);
        const current = new Map<string, HistoryRecord>();
        const previousComments = new Map<string, string>();
        const currentRows: HistoryRecord[] = [];
        const previousRows: HistoryRecord[] = [];
        for (const row of history.value ?? []) {
            if (row.periodEnd === period.endIso) {
                current.set(row.taskId, row);
                currentRows.push(row);
            } else if (row.periodEnd === previousPeriod.endIso) {
                previousRows.push(row);
                if (row.comment.trim() !== "") previousComments.set(row.taskId, row.comment);
            }
        }
        return {
            tasks: taskLoad.tasks,
            milestoneMissing: taskLoad.milestoneMissing,
            baseline: baseline.value,
            baselineError: baseline.error,
            current,
            previousComments,
            historyError: history.error,
            lastSaved: lastSavedOf(currentRows, true) ?? lastSavedOf(previousRows, false),
            snapshot: snapshot.value,
            snapshotError: snapshot.error,
        };
    }

    /** Saves the items (at most four at the same time). Never throws: each item reports its own outcome. */
    public save(items: readonly SaveItem[], projectId: string, period: ClosingPeriod, locale: string, onProgress: SaveProgress): Promise<SaveOutcome[]> {
        let done = 0;
        return mapLimited(items, MAX_PARALLEL_SAVES, async (item): Promise<SaveOutcome> => {
            const outcome = await this.saveItem(item, projectId, period, locale);
            done += 1;
            onProgress(done, items.length);
            return outcome;
        });
    }

    private async saveItem(item: SaveItem, projectId: string, period: ClosingPeriod, locale: string): Promise<SaveOutcome> {
        if (item.percentChanged) {
            try {
                await updateTaskProgress(this.webApi, item.taskId, item.newPercent);
            } catch (error: unknown) {
                return { item, status: "failed", message: messageOf(error) };
            }
        }
        try {
            await this.upsertHistory(item, projectId, period, locale);
            return { item, status: "saved" };
        } catch (error: unknown) {
            return { item, status: item.percentChanged ? "historyFailed" : "failed", message: messageOf(error) };
        }
    }

    /**
     * Upsert of the history row of (task, closing month): update when it exists (axz_previouspercent is never changed),
     * otherwise create. If the create fails because the row was created meanwhile (alternate key), it is read and updated.
     */
    private async upsertHistory(item: SaveItem, projectId: string, period: ClosingPeriod, locale: string): Promise<void> {
        const delta = item.newPercent - item.previous;
        const values: ComponentFramework.WebApi.Entity = {
            axz_name: historyName(item, period, locale),
            axz_newpercent: item.newPercent,
            axz_planpercent: item.plan ?? null,
            axz_delta: clampInt(delta),
            axz_vsplan: item.plan === undefined ? null : clampInt(item.newPercent - item.plan),
            axz_evmonth: item.bac === undefined ? null : money((item.bac * delta) / 100),
            axz_comment: item.comment.trim() === "" ? null : item.comment.trim(),
        };
        if (item.historyId) {
            await this.webApi.updateRecord(HISTORY_ENTITY, checkedId(item.historyId), values);
            return;
        }
        try {
            await this.webApi.createRecord(HISTORY_ENTITY, {
                ...values,
                axz_previouspercent: clampInt(item.previous),
                axz_periodend: period.endIso,
                "axz_taskid@odata.bind": `/msdyn_projecttasks(${checkedId(item.taskId)})`,
                "axz_projectid@odata.bind": `/msdyn_projects(${checkedId(projectId)})`,
            });
        } catch (error: unknown) {
            const existing = await this.findHistory(item.taskId, period).catch(() => undefined);
            if (!existing) throw error;
            // Recompute against the previous progress stored in the existing row.
            const previous = existing.previous ?? item.previous;
            await this.webApi.updateRecord(HISTORY_ENTITY, existing.id, {
                ...values,
                axz_delta: clampInt(item.newPercent - previous),
                axz_evmonth: item.bac === undefined ? null : money((item.bac * (item.newPercent - previous)) / 100),
            });
        }
    }

    private async findHistory(taskId: string, period: ClosingPeriod): Promise<HistoryRecord | undefined> {
        const result = await this.webApi.retrieveMultipleRecords(HISTORY_ENTITY,
            `?$select=${HISTORY_SELECT}&$filter=_axz_taskid_value eq ${checkedId(taskId)} and axz_periodend eq ${period.endIso}&$top=1`);
        const row = result.entities.find(() => true);
        return row ? historyOf(row) : undefined;
    }

    private async guarded<T>(task: () => Promise<T>): Promise<{ value?: T; error?: string }> {
        try {
            return { value: await task() };
        } catch (error: unknown) {
            return { error: messageOf(error) };
        }
    }
}
