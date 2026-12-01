import { IKanbanColumn } from "../models/KanbanModels";

/**
 * Extracts the Choice options from the result of context.utils.getEntityMetadata.
 * The metadata shape differs between hosts, so several layouts are accepted.
 */
export function parseStatusColumns(metadata: unknown, fieldName: string): IKanbanColumn[] {
    const attributes = (metadata as { Attributes?: unknown } | null | undefined)?.Attributes;
    let attribute: unknown;
    if (attributes && typeof (attributes as { get?: unknown }).get === "function") {
        attribute = (attributes as { get: (n: string) => unknown }).get(fieldName);
    } else if (attributes && typeof attributes === "object") {
        attribute = (attributes as Record<string, unknown>)[fieldName];
    }

    const optionSet = (attribute as { OptionSet?: unknown } | undefined)?.OptionSet
        ?? (metadata as { OptionSet?: unknown } | null | undefined)?.OptionSet;
    if (!optionSet || typeof optionSet !== "object") return [];

    const items: unknown[] = Array.isArray(optionSet) ? optionSet : Object.values(optionSet);
    const columns: IKanbanColumn[] = [];
    for (const item of items) {
        const opt = item as {
            Value?: number; value?: number;
            Label?: string; label?: string; text?: string; Text?: string;
        };
        const value = Number(opt.Value ?? opt.value);
        if (!Number.isFinite(value)) continue;
        columns.push({ value, label: opt.Label ?? opt.label ?? opt.text ?? opt.Text ?? String(value) });
    }
    return columns.sort((a, b) => a.value - b.value);
}

export function sameColumns(a: IKanbanColumn[], b: IKanbanColumn[]): boolean {
    return a.length === b.length && a.every((c, i) => c.value === b[i].value && c.label === b[i].label);
}
