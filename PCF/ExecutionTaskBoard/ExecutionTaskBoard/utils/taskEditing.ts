import { ITaskDraft, ITaskEditorMetadata } from "../models/KanbanModels";

export function isValidTaskDraft(draft: ITaskDraft): boolean {
    const date = new Date(`${draft.targetDate}T00:00:00Z`);
    return Boolean(
        draft.name.trim() && draft.description.trim()
        && /^\d{4}-\d{2}-\d{2}$/.test(draft.targetDate)
        && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === draft.targetDate
        && draft.resource && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(draft.resource.id)
        && Number.isInteger(draft.statusValue)
    );
}

export function toDateInput(value: string | null, behavior: ITaskEditorMetadata["dateBehavior"]): string {
    if (!value) return "";
    if (behavior !== "UserLocal") return value.slice(0, 10);
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error("Invalid task target date");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

export function toDataverseDate(value: string, behavior: ITaskEditorMetadata["dateBehavior"]): string {
    if (behavior === "DateOnly") return value;
    if (behavior === "TimeZoneIndependent") return `${value}T00:00:00Z`;
    return new Date(`${value}T00:00:00`).toISOString();
}

export function toTaskDate(value: string | null, behavior: ITaskEditorMetadata["dateBehavior"]): Date | null {
    if (!value) return null;
    return behavior === "UserLocal" ? new Date(value) : new Date(`${value.slice(0, 10)}T00:00:00`);
}
