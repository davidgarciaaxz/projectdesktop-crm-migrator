import { IEffort, IExecutionTask, IKanbanColumn } from "../models/KanbanModels";
import { FIELDS } from "../config/constants";
import { normalizeId } from "../utils/ids";
import { computeAlertLevel } from "./TaskAlertService";

type DataSetRecord = ComponentFramework.PropertyHelper.DataSetApi.EntityRecord;

function parseDate(raw: unknown): Date | null {
    if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
    if (typeof raw === "string" && raw.trim()) {
        const parsed = new Date(raw);
        return isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
}

function parseResource(record: DataSetRecord): { id?: string; name?: string } {
    const ref = record.getValue(FIELDS.bookableResource) as ComponentFramework.EntityReference | null | undefined;
    if (!ref || typeof ref !== "object") return {};

    const rawId = ref.id as unknown;
    let id = "";
    if (typeof rawId === "string") {
        id = normalizeId(rawId);
    } else if (rawId && typeof rawId === "object" && "guid" in rawId) {
        id = normalizeId((rawId as { guid: string }).guid);
    }
    if (!id) return {};
    return { id, name: ref.name || undefined };
}

export function mapRecordToTask(
    record: DataSetRecord,
    columns: IKanbanColumn[],
    unnamedLabel: string,
    now: Date,
    effort?: IEffort
): IExecutionTask {
    const name =
        // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- empty string must fall back too
        (record.getValue(FIELDS.name) as string | null) ||
        record.getFormattedValue(FIELDS.name) ||
        unnamedLabel;

    const resource = parseResource(record);
    const targetDate = parseDate(record.getValue(FIELDS.targetDate));

    const rawState = record.getValue(FIELDS.stateCode);
    const isActive = rawState === null || rawState === undefined || Number(rawState) === 0;
    
    const taskId = normalizeId(record.getRecordId());
    if (!taskId) console.warn("[TaskMapper] Record has no ID");

    // Status now comes from stateItemId (lookup), not a choice field
    // Get the state item reference and use its formatted value
    const stateItemRef = record.getValue(FIELDS.stateItem) as ComponentFramework.EntityReference | null | undefined;
    let statusValue = 0;
    let statusLabel = "Open";
    let stateItemId: string | undefined;

    if (stateItemRef && typeof stateItemRef === "object" && stateItemRef.id && stateItemRef.name) {
        const rawId = stateItemRef.id as unknown;
        let id = "";
        if (typeof rawId === "string") {
            id = normalizeId(rawId);
        } else if (rawId && typeof rawId === "object" && "guid" in rawId) {
            id = normalizeId((rawId as { guid: string }).guid);
        }
        if (id) {
            stateItemId = id;
            // Convert GUID to a stable numeric value for statusValue
            // Use first 8 characters of GUID hex to create a consistent number
            const guidNum = parseInt(id.substring(0, 8), 16) || 0;
            statusValue = guidNum > 0 ? guidNum : 1;
            statusLabel = stateItemRef.name || "";
            console.log(`[TaskMapper] Task ${taskId} mapped to statusValue=${statusValue}, statusLabel=${statusLabel}, stateItemId=${stateItemId}`);
        } else {
            // Fallback to first column if ID parsing failed
            console.warn("[TaskMapper] Failed to parse stateItemId");
            statusValue = columns[0]?.value ?? 0;
            statusLabel = columns[0]?.label ?? "Open";
        }
    } else {
        // No state item reference - this task cannot be displayed properly
        console.warn(`[TaskMapper] Task ${taskId} (${name}) has no stateItemId lookup value`, { stateItemRef });
        // Fallback to first column if no state item
        statusValue = columns[0]?.value ?? 0;
        statusLabel = columns[0]?.label ?? "Open";
    }

    const { alertLevel, daysDiff } = computeAlertLevel(targetDate, isActive, now);

    return {
        id: taskId,
        name,
        description: (record.getValue(FIELDS.description) as string | null) ?? "",
        statusValue,
        statusLabel,
        stateItemId,
        bookableResourceId: resource.id,
        bookableResourceName: resource.name,
        targetDate,
        originalEstimate: effort?.originalEstimate ?? (Number(record.getValue(FIELDS.originalEstimate)) || 0),
        completedWork: effort?.completedWork ?? (Number(record.getValue(FIELDS.completedWork)) || 0),
        remainingWork: effort?.remainingWork ?? (Number(record.getValue(FIELDS.remainingWork)) || 0),
        isActive,
        alertLevel,
        daysDiff,
    };
}

export function areTasksEqual(a: IExecutionTask, b: IExecutionTask): boolean {
    return (
        a.id === b.id &&
        a.name === b.name &&
        a.description === b.description &&
        a.statusValue === b.statusValue &&
        a.statusLabel === b.statusLabel &&
        a.bookableResourceId === b.bookableResourceId &&
        a.bookableResourceName === b.bookableResourceName &&
        (a.targetDate?.getTime() ?? null) === (b.targetDate?.getTime() ?? null) &&
        a.originalEstimate === b.originalEstimate &&
        a.completedWork === b.completedWork &&
        a.remainingWork === b.remainingWork &&
        a.isActive === b.isActive &&
        a.alertLevel === b.alertLevel &&
        a.daysDiff === b.daysDiff
    );
}

/**
 * Returns `next` with every unchanged task replaced by its previous instance,
 * or `prev` itself when nothing changed, so React can skip re-rendering.
 */
export function reuseUnchangedTasks(prev: IExecutionTask[], next: IExecutionTask[]): IExecutionTask[] {
    const prevById = new Map<string, IExecutionTask>();
    for (const t of prev) prevById.set(t.id, t);

    let allSame = prev.length === next.length;
    const result = next.map((t, i) => {
        const old = prevById.get(t.id);
        const reused = old && areTasksEqual(old, t) ? old : t;
        if (allSame && prev[i] !== reused) allSame = false;
        return reused;
    });
    return allSame ? prev : result;
}
