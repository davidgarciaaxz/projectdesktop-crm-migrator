export type CheckStatus = "ok" | "warn" | "err" | "info";

export type Translate = (key: string, ...params: (string | number)[]) => string;

export interface ProaPredLink {
    p: string | null;
    type: string | null;
    lag: number;
}

export interface ProaTask {
    uid: string;
    name: string;
    lvl: string | null;
    notes: string;
    preds: ProaPredLink[];
    level: number;
    parent: ProaTask | null;
    children: ProaTask[];
    summary: boolean;
    milestone: boolean;
}

export interface ProaLink {
    s: ProaTask;
    p: ProaTask;
    type: string | null;
    lag: number;
}

export interface ProaCheck {
    id: string;
    status: CheckStatus;
    /** Resx key of the detail text; empty when the check has no detail. */
    detailKey: string;
    params: string[];
    list?: string[];
}

export interface ProaMessage {
    level: "err" | "warn";
    /** Resx key of the message. */
    code: string;
    params: string[];
}

export interface ProaBlock {
    name: string;
    count: number;
}

export interface ProaStats {
    tasks: number;
    summ: number;
    leaf: number;
    ms: number;
    links: number;
    levels: number;
    notes: number;
    sumLinks: number;
    warn: number;
    err: number;
    blocks: ProaBlock[];
}

export interface ProaModel {
    projName: string;
    ficha: Record<string, string>;
    tasks: ProaTask[];
    links: ProaLink[];
    start: string;
    exp: string;
    code: string;
    template: string;
    checks: ProaCheck[];
    hasErr: boolean;
    stats: ProaStats;
}

export interface ProaAnalysis {
    model: ProaModel | null;
    msgs: ProaMessage[];
}

export interface ProaForm {
    name: string;
    code: string;
    startDate: string;
    projectManagerLogin: string;
    technicalLeadLogin: string;
    fileHash: string;
}

export interface ProaJsonTask {
    uid: number;
    parentUid: number | null;
    level: number;
    name: string;
    summary: boolean;
    milestone: boolean;
    notes: string;
}

export interface ProaJsonDependency {
    predecessorUid: number;
    successorUid: number;
    type: "FS";
    lagMinutes: number;
}

export interface ProaJson {
    source: "PROA";
    file: string;
    template: string;
    project: ProaForm & { proa: Record<string, string> };
    tasks: ProaJsonTask[];
    dependencies: ProaJsonDependency[];
}

export interface ProaFileInfo {
    name: string;
    sizeBytes: number;
    hash: string;
}
