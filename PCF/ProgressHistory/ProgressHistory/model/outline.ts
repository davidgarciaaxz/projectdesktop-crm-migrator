import { TaskRecord } from "./types";

/** A task in outline order with its outline number (1, 1.2, 1.2.3). */
export interface OutlineNode {
    task: TaskRecord;
    outline: string;
    /** Indent level (0 = top level): msdyn_outlinelevel - 1, or the depth in the tree when the level is empty. */
    indent: number;
    /** Leaf task: not a summary and without children. Only leaf tasks are editable. */
    leaf: boolean;
    /** Ids of the parent, grandparent... (nearest first). */
    ancestors: string[];
}

const order = (a: TaskRecord, b: TaskRecord): number =>
    (a.displaySequence ?? Number.MAX_VALUE) - (b.displaySequence ?? Number.MAX_VALUE) || a.subject.localeCompare(b.subject);

/**
 * There is no WBS column on msdyn_projecttask: the outline number is built from the parent task and the display sequence.
 * Tasks whose parent is not in the project are placed at the top level; a cycle never loops (each task is visited once).
 */
export function buildOutline(tasks: readonly TaskRecord[]): OutlineNode[] {
    const byId = new Map<string, TaskRecord>();
    for (const task of tasks) byId.set(task.id, task);
    const children = new Map<string, TaskRecord[]>();
    for (const task of tasks) {
        const parent = task.parentId !== "" && task.parentId !== task.id && byId.has(task.parentId) ? task.parentId : "";
        const list = children.get(parent) ?? [];
        list.push(task);
        children.set(parent, list);
    }
    for (const list of children.values()) list.sort(order);

    const result: OutlineNode[] = [];
    const visited = new Set<string>();
    let topNumber = 0;
    const visit = (root: TaskRecord): void => {
        topNumber += 1;
        const stack: { task: TaskRecord; outline: string; depth: number; ancestors: string[] }[] = [
            { task: root, outline: String(topNumber), depth: 0, ancestors: [] },
        ];
        while (stack.length > 0) {
            const item = stack.pop();
            if (!item || visited.has(item.task.id)) continue;
            visited.add(item.task.id);
            const kids = (children.get(item.task.id) ?? []).filter((kid) => !visited.has(kid.id));
            const level = item.task.outlineLevel;
            result.push({
                task: item.task,
                outline: item.outline,
                indent: level !== undefined && level >= 1 ? level - 1 : item.depth,
                leaf: !item.task.summary && kids.length === 0,
                ancestors: item.ancestors,
            });
            const ancestors = [item.task.id, ...item.ancestors];
            for (let index = kids.length - 1; index >= 0; index--) {
                stack.push({ task: kids[index], outline: `${item.outline}.${index + 1}`, depth: item.depth + 1, ancestors });
            }
        }
    };
    for (const root of children.get("") ?? []) {
        if (!visited.has(root.id)) visit(root);
    }
    // Tasks only reachable through a cycle.
    for (const task of [...tasks].sort(order)) {
        if (!visited.has(task.id)) visit(task);
    }
    return result;
}
