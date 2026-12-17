import { dedupe } from "./analyzer";
import { ProaModel, ProaTask } from "./types";

const MAX_PREDECESSORS = 20;
const LAG_UNITS_PER_HOUR = 600;

export type ReviewWarning = "manyPreds" | "summaryLink" | "lag";

export interface ReviewLinkRef {
    uid: string;
    wbs: string;
    name: string;
    lagHours: number;
}

export interface ReviewTask {
    uid: string;
    name: string;
    level: number;
    summary: boolean;
    milestone: boolean;
    parentUid: string | null;
    childUids: string[];
    wbs: string;
    predCount: number;
    hasNotes: boolean;
    notes: string;
    warnings: ReviewWarning[];
    preds: ReviewLinkRef[];
    succs: ReviewLinkRef[];
}

export interface ReviewData {
    rows: ReviewTask[];
    byUid: Map<string, ReviewTask>;
}

function toHours(lag: number): number {
    return lag ? Math.round((lag / LAG_UNITS_PER_HOUR) * 10) / 10 : 0;
}

export function buildReview(model: ProaModel): ReviewData {
    const wbsOf = new Map<ProaTask, string>();
    const siblingIndex = new Map<ProaTask | null, number>();
    model.tasks.forEach((t) => {
        const n = (siblingIndex.get(t.parent) ?? 0) + 1;
        siblingIndex.set(t.parent, n);
        const parentWbs = t.parent ? wbsOf.get(t.parent) : undefined;
        wbsOf.set(t, parentWbs ? `${parentWbs}.${n}` : String(n));
    });

    const preds = new Map<ProaTask, ReviewLinkRef[]>();
    const succs = new Map<ProaTask, ReviewLinkRef[]>();
    const lagged = new Set<ProaTask>();
    const inLink = new Set<ProaTask>();
    const push = (map: Map<ProaTask, ReviewLinkRef[]>, key: ProaTask, ref: ReviewLinkRef): void => {
        const list = map.get(key);
        if (list) list.push(ref);
        else map.set(key, [ref]);
    };
    model.links.forEach((l) => {
        const lagHours = toHours(l.lag);
        push(preds, l.s, { uid: l.p.uid, wbs: wbsOf.get(l.p) ?? "", name: l.p.name, lagHours });
        push(succs, l.p, { uid: l.s.uid, wbs: wbsOf.get(l.s) ?? "", name: l.s.name, lagHours });
        if (l.lag) lagged.add(l.s);
        inLink.add(l.s);
        inLink.add(l.p);
    });

    const rows: ReviewTask[] = [];
    const byUid = new Map<string, ReviewTask>();
    model.tasks.forEach((t) => {
        const myPreds = preds.get(t) ?? [];
        const warnings: ReviewWarning[] = [];
        if (myPreds.length > MAX_PREDECESSORS) warnings.push("manyPreds");
        if (t.summary && inLink.has(t)) warnings.push("summaryLink");
        if (lagged.has(t)) warnings.push("lag");
        const row: ReviewTask = {
            uid: t.uid,
            name: t.name,
            level: t.level,
            summary: t.summary,
            milestone: t.milestone,
            parentUid: t.parent ? t.parent.uid : null,
            childUids: t.children.map((c) => c.uid),
            wbs: wbsOf.get(t) ?? "",
            predCount: myPreds.length,
            hasNotes: t.notes.trim() !== "",
            notes: dedupe(t.notes),
            warnings,
            preds: myPreds,
            succs: succs.get(t) ?? [],
        };
        rows.push(row);
        byUid.set(row.uid, row);
    });
    return { rows, byUid };
}
