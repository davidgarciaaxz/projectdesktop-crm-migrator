import { LinkLimits } from "./limits";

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
    /** Project Operations limits resolved on the final link set (same figures as the importer; errors block the creation). */
    limits: LinkLimits;
    /** The same limits resolved with options.summaryLinks = "skip". */
    limitsSkip: LinkLimits;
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
    projectManagerId?: string;
    projectManagerName?: string;
    technicalLeadId?: string;
    technicalLeadName?: string;
    workHourTemplateId?: string;
    workHourTemplateName?: string;
    portfolioId?: string;
    portfolioName?: string;
    description?: string;
    options?: ProjectOptions;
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

export interface UserRef {
    id: string;
    fullName: string;
    login: string;
    email: string;
}

export interface NamedRef {
    id: string;
    name: string;
}

export interface DuplicateInfo {
    projects: { id: string; name: string; createdOn: string }[];
    imports: { id: string; name: string; completedOn: string; projectId: string; projectName: string }[];
}

export interface ProjectOptions {
    milestones: boolean;
    notesToDescription: boolean;
    summaryLinks: "import" | "skip";
}

/** Data of a new axz_proaimport record (empty strings are omitted when it is created). */
export interface ImportRecord {
    name: string;
    fileName: string;
    fileSize: number;
    fileHash: string;
    /** Compact JSON of the analysis. */
    analysis: string;
    projectName: string;
    projectCode: string;
    /** yyyy-mm-dd */
    startDate: string;
    projectType: string;
    securityClassification: string;
    offerStatus: string;
    projectManagerLogin: string;
    technicalLeadLogin: string;
    /** ISO date-time; empty when the PROA sheet date is not valid. */
    exportDate: string;
    exportAuthor: string;
    template: string;
    /** JSON of the chosen options. */
    options: string;
    taskCount: number;
    dependencyCount: number;
    warningCount: number;
    projectManagerId: string;
    technicalLeadId: string;
    workHourTemplateId: string;
    portfolioId: string;
}

export interface ImportStatus {
    id: string;
    name: string;
    statuscode: number;
    statecode: number;
    log: string;
    errorMessage: string;
    taskCount: number;
    dependencyCount: number;
    warningCount: number;
    startedOn: string;
    completedOn: string;
    processedBy: string;
    projectId: string;
    /** Formatted name of the created project (lookup). */
    projectDisplayName: string;
    projectName: string;
    projectCode: string;
    fileName: string;
    createdOn: string;
}

export interface ProjectForm {
    name: string;
    code: string;
    /** yyyy-mm-dd */
    startDate: string;
    projectManager: UserRef | null;
    technicalLead: UserRef | null;
    workHourTemplate: NamedRef | null;
    portfolio: NamedRef | null;
    description: string;
    options: ProjectOptions;
}
