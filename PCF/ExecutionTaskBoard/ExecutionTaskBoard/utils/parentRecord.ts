import { ITaskParentRecord } from "../models/KanbanModels";
import { normalizeId } from "./ids";

function parseParentRecord(id: unknown, entityTypeName: unknown): ITaskParentRecord | null {
    if (typeof id !== "string" || typeof entityTypeName !== "string") return null;
    const cleanId = normalizeId(id);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(cleanId) || !/^[a-z][a-z0-9_]*$/.test(entityTypeName)) return null;
    return { id: cleanId, entityTypeName };
}

export function getParentRecord(mode: ComponentFramework.Mode, url: string): ITaskParentRecord | null {
    // Some model-driven hosts expose the containing record here, although PCF typings omit it.
    // Prefer it to the URL so a side-pane record cannot inherit the main page's project.
    if ("contextInfo" in mode && mode.contextInfo && typeof mode.contextInfo === "object") {
        const info = mode.contextInfo;
        if ("entityId" in info || "entityTypeName" in info) {
            return parseParentRecord("entityId" in info ? info.entityId : null, "entityTypeName" in info ? info.entityTypeName : null);
        }
    }
    const parameters = new URL(url).searchParams;
    if (parameters.get("pagetype") !== "entityrecord") return null;
    return parseParentRecord(parameters.get("id"), parameters.get("etn"));
}
