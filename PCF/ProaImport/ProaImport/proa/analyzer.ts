import {
    ProaAnalysis,
    ProaCheck,
    ProaForm,
    ProaJson,
    ProaJsonDependency,
    ProaJsonTask,
    ProaLink,
    ProaMessage,
    ProaModel,
    ProaTask,
} from "./types";
import { resolveLinkLimits } from "./limits";

const NS = "http://schemas.microsoft.com/project";
const MAX_TASKS = 3000;
const MAX_PREDECESSORS = 20;
const MAX_NOTES_LENGTH = 2000;

function kids(el: Element, tag: string): Element[] {
    return Array.from(el.children).filter((c) => c.localName === tag);
}

function val(el: Element, tag: string): string | null {
    const c = kids(el, tag)[0] as Element | undefined;
    return c ? c.textContent : null;
}

export function dedupe(notes: string): string {
    const out: string[] = [];
    const seen = new Set<string>();
    notes.split(/\r?\n/).forEach((line) => {
        const key = line.trim();
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(line);
    });
    return out.join("\n");
}

export function countDesc(task: ProaTask): number {
    return task.children.reduce((acc, c) => acc + 1 + countDesc(c), 0);
}

export async function sha256Hex(text: string): Promise<string> {
    const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}

function fail(code: string): ProaAnalysis {
    return { model: null, msgs: [{ level: "err", code, params: [] }] };
}

function readFicha(notes: string): Record<string, string> {
    const ficha: Record<string, string> = {};
    const re = /^([A-ZÁÉÍÓÚÑ ]+):\s*([\s\S]*?)(?=^[A-ZÁÉÍÓÚÑ ]+:|$(?![\s\S]))/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(notes)) !== null) ficha[m[1].trim()] = m[2].trim();
    if (ficha["DESCRIPCION PROYECTO"]) {
        const body = new DOMParser().parseFromString(ficha["DESCRIPCION PROYECTO"], "text/html").body;
        ficha["DESCRIPCION PROYECTO"] = (body.textContent ?? "").trim();
    }
    return ficha;
}

function readTasks(tasksEl: Element): ProaTask[] {
    return kids(tasksEl, "Task").map((t) => ({
        uid: val(t, "UID") ?? "",
        name: (val(t, "Name") ?? "").trim(),
        lvl: val(t, "OutlineLevel"),
        notes: val(t, "Notes") ?? "",
        preds: kids(t, "PredecessorLink").map((l) => ({
            p: val(l, "PredecessorUID"),
            type: val(l, "Type"),
            lag: Number(val(l, "LinkLag")) || 0,
        })),
        level: 0,
        parent: null,
        children: [],
        summary: false,
        milestone: false,
    }));
}

/** Counts back edges with an explicit stack (no recursion, so 3,000 tasks cannot overflow). */
function countCycles(tasks: ProaTask[], links: ProaLink[]): number {
    const adj = new Map<string, string[]>();
    links.forEach((l) => {
        const list = adj.get(l.p.uid) ?? [];
        list.push(l.s.uid);
        adj.set(l.p.uid, list);
    });
    const state = new Map<string, number>();
    let cycles = 0;
    for (const task of tasks) {
        if (state.has(task.uid)) continue;
        const stack: { u: string; i: number }[] = [{ u: task.uid, i: 0 }];
        state.set(task.uid, 1);
        while (stack.length) {
            const frame = stack[stack.length - 1];
            const next = adj.get(frame.u) ?? [];
            if (frame.i < next.length) {
                const v = next[frame.i];
                frame.i++;
                const s = state.get(v);
                if (s === 1) cycles++;
                else if (s === undefined) {
                    state.set(v, 1);
                    stack.push({ u: v, i: 0 });
                }
            } else {
                state.set(frame.u, 2);
                stack.pop();
            }
        }
    }
    return cycles;
}

export function analyzeXml(xmlText: string, fileName: string): ProaAnalysis {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return fail("Msg_InvalidXml");
    const root = doc.documentElement;
    if (root.localName !== "Project" || root.namespaceURI !== NS) return fail("Msg_NotMspdi");
    const names = kids(root, "Name").map((n) => n.textContent ?? "");
    const tasksEl = kids(root, "Tasks")[0] as Element | undefined;
    if (!tasksEl) return fail("Msg_NoTasks");

    const msgs: ProaMessage[] = [];
    const allTasks = readTasks(tasksEl);
    const task0 = allTasks.find((t) => t.uid === "0");
    const ficha = task0 ? readFicha(task0.notes) : {};
    const hasSheet = !!ficha["NOMBRE PROYECTO"];
    const projName = ficha["NOMBRE PROYECTO"] || names[0] || "";
    if (!hasSheet) msgs.push({ level: "warn", code: "Msg_NoProaSheet", params: [] });

    const tasks = allTasks.filter((t) => t.uid !== "0");
    const byUid = new Map<string, ProaTask>();
    let dupUid = 0;
    tasks.forEach((t) => {
        if (byUid.has(t.uid)) dupUid++;
        byUid.set(t.uid, t);
        t.level = Number(t.lvl) + 1;
    });
    if (dupUid) msgs.push({ level: "err", code: "Msg_DupUid", params: [String(dupUid)] });

    const stack: ProaTask[] = [];
    let jumps = 0;
    tasks.forEach((t, i) => {
        while (stack.length && stack[stack.length - 1].level >= t.level) stack.pop();
        if (i > 0 && t.level - tasks[i - 1].level > 1) jumps++;
        t.parent = stack.length ? stack[stack.length - 1] : null;
        t.children = [];
        if (t.parent) t.parent.children.push(t);
        stack.push(t);
    });
    if (jumps) msgs.push({ level: "err", code: "Msg_LevelJumps", params: [String(jumps)] });
    tasks.forEach((t) => {
        t.summary = t.children.length > 0;
    });

    const hc = tasks.find((t) => t.level === 1 && /^HITOS CONTRACTUALES$/i.test(t.name));
    tasks.forEach((t) => {
        t.milestone = !!hc && t.parent === hc && !t.summary;
    });

    // Ancestors computed once per task (parents always precede their children).
    const ancestors = new Map<ProaTask, Set<ProaTask>>();
    tasks.forEach((t) => {
        const set = new Set<ProaTask>();
        if (t.parent) {
            ancestors.get(t.parent)?.forEach((a) => set.add(a));
            set.add(t.parent);
        }
        ancestors.set(t, set);
    });

    const links: ProaLink[] = [];
    const lags: string[] = [];
    const seen = new Set<string>();
    let missing = 0;
    let selfAnc = 0;
    let dup = 0;
    tasks.forEach((t) =>
        t.preds.forEach((l) => {
            const p = l.p === null ? undefined : byUid.get(l.p);
            if (!p) {
                missing++;
                return;
            }
            if (ancestors.get(t)?.has(p) || ancestors.get(p)?.has(t)) {
                selfAnc++;
                return;
            }
            const k = t.uid + ">" + p.uid;
            if (seen.has(k)) {
                dup++;
                return;
            }
            seen.add(k);
            if (l.lag) lags.push(`${p.name} → ${t.name}: ${(l.lag / 600).toFixed(1)} h`);
            links.push({ s: t, p, type: l.type, lag: l.lag });
        }),
    );
    const sumLinks = links.filter((l) => l.s.summary || l.p.summary).length;
    const cnt = new Map<string, number>();
    links.forEach((l) => cnt.set(l.s.uid, (cnt.get(l.s.uid) ?? 0) + 1));
    const many = Array.from(cnt.values()).filter((v) => v > MAX_PREDECESSORS);
    const cyc = countCycles(tasks, links);
    const levels = tasks.reduce((max, t) => Math.max(max, t.level), 0);

    const checks: ProaCheck[] = [];
    const add = (id: string, status: ProaCheck["status"], detailKey: string, params: (string | number)[] = [], list?: string[]) =>
        checks.push({ id, status, detailKey, params: params.map(String), list });
    add("Format", root.namespaceURI === NS ? "ok" : "err", names.length > 1 ? "Check_Format_Template" : "", [names[1] ?? ""]);
    add("Sheet", hasSheet ? "ok" : "warn", hasSheet ? "Check_Sheet_Found" : "Check_Sheet_Missing", [Object.keys(ficha).length]);
    add(
        "Hierarchy",
        dupUid || jumps ? "err" : "ok",
        dupUid || jumps ? "Check_Hierarchy_Bad" : "Check_Hierarchy_Ok",
        dupUid || jumps ? [dupUid, jumps] : [tasks.length, levels],
    );
    add("Limit", tasks.length > MAX_TASKS ? "err" : "ok", "Check_Limit_Detail", [tasks.length]);
    add(
        "Links",
        missing || cyc ? "err" : "ok",
        missing || cyc ? "Check_Links_Bad" : "Check_Links_Ok",
        missing || cyc ? [missing, cyc] : [links.length],
    );
    add("SumLinks", sumLinks ? "warn" : "ok", sumLinks ? "Check_SumLinks_Warn" : "Check_SumLinks_None", [sumLinks, links.length]);
    add("Max20", many.length ? "warn" : "ok", many.length ? "Check_Max20_Warn" : "Check_Max20_Ok", [many.length, Math.max(0, ...many)]);
    add(
        "Redundant",
        selfAnc || dup ? "warn" : "ok",
        selfAnc || dup ? "Check_Redundant_Warn" : "Check_Redundant_None",
        [selfAnc, dup],
    );
    add("Lags", lags.length ? "warn" : "ok", lags.length ? "Check_Lags_Warn" : "Check_Lags_None", [lags.length], lags);
    const longNotes = tasks.filter((t) => dedupe(t.notes).length > MAX_NOTES_LENGTH).length;
    const withNotes = tasks.filter((t) => t.notes.trim()).length;
    add("Notes", longNotes ? "warn" : "ok", longNotes ? "Check_Notes_DetailTrim" : "Check_Notes_Detail", [withNotes, longNotes]);
    add("NotImported", "info", "Check_NotImported_Detail");

    const start = (val(root, "StartDate") ?? "").slice(0, 10);
    const exp = (ficha["FECHA DE EXPORTACION"] || "").slice(0, 10);
    const code = (/I-\d{4}(?:\.\d+)*/.exec(fileName) ?? [""])[0];
    const model: ProaModel = {
        projName,
        ficha,
        tasks,
        links,
        start,
        exp,
        code,
        template: names[1] ?? "",
        checks,
        hasErr: checks.some((c) => c.status === "err"),
        limits: resolveLinkLimits(tasks.map(toJsonTask), toJsonDependencies(links)),
        limitsSkip: resolveLinkLimits(tasks.map(toJsonTask), toJsonDependencies(links), { skipSummaryLinks: true }),
        stats: {
            tasks: tasks.length,
            summ: tasks.filter((t) => t.summary).length,
            leaf: tasks.filter((t) => !t.summary).length,
            ms: tasks.filter((t) => t.milestone).length,
            links: links.length,
            levels,
            notes: withNotes,
            sumLinks,
            warn: checks.filter((c) => c.status === "warn").length,
            err: checks.filter((c) => c.status === "err").length,
            blocks: tasks.filter((t) => t.level === 1).map((b) => ({ name: b.name, count: countDesc(b) })),
        },
    };
    return { model, msgs };
}

/** A task exactly as it goes in the payload, without its notes (the limits do not use them). */
export function toJsonTask(t: ProaTask): Omit<ProaJsonTask, "notes"> {
    return {
        uid: Number(t.uid),
        parentUid: t.parent ? Number(t.parent.uid) : null,
        level: t.level,
        name: t.name,
        summary: t.summary,
        milestone: t.milestone,
    };
}

/** The dependencies exactly as they go in the payload (MSPDI lags are tenths of a minute). */
export function toJsonDependencies(links: ProaLink[]): ProaJsonDependency[] {
    return links.map((l) => ({
        predecessorUid: Number(l.p.uid),
        successorUid: Number(l.s.uid),
        type: "FS",
        lagMinutes: l.lag / 10,
    }));
}

export function buildJson(model: ProaModel, fileName: string, form: ProaForm): ProaJson {
    return {
        source: "PROA",
        file: fileName,
        template: model.template,
        project: { ...form, proa: model.ficha },
        tasks: model.tasks.map((t) => ({ ...toJsonTask(t), notes: dedupe(t.notes) })),
        dependencies: toJsonDependencies(model.links),
    };
}
