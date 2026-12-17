import { IInputs } from "../generated/ManifestTypes";
import {
    IMPORT_ENTITY,
    STATE_ACTIVE,
    STATE_INACTIVE,
    STATUS_COMPLETED,
    STATUS_DRAFT,
    STATUS_IMPORTING,
    STATUS_PENDING,
} from "../proa/importStatus";
import { DuplicateInfo, ImportRecord, ImportStatus, NamedRef, UserRef } from "../proa/types";

type Ctx = ComponentFramework.Context<IInputs>;
type Entity = ComponentFramework.WebApi.Entity;

export interface DataService {
    readonly isMock: boolean;
    findUsers(text: string): Promise<UserRef[]>;
    /** The user who is importing (the one signed in to the model-driven app). */
    getCurrentUser(): Promise<UserRef>;
    getWorkHourTemplates(): Promise<NamedRef[]>;
    pickPortfolio(): Promise<NamedRef | null>;
    findDuplicates(projectName: string, fileHash: string): Promise<DuplicateInfo>;
    /** Creates the axz_proaimport record (Draft) and returns its id. */
    createImport(payload: ImportRecord): Promise<string>;
    /** Attaches the JSON as the "proa-payload.json" note of the request. */
    attachPayload(importId: string, json: string): Promise<void>;
    setStatus(importId: string, statuscode: number, statecode?: number): Promise<void>;
    getImportStatus(importId: string): Promise<ImportStatus>;
    /** Deletes the payload notes of the request and returns how many were deleted. */
    deletePayloadNotes(importId: string): Promise<number>;
}

const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const ACTIVE_USER = "isdisabled eq false and accessmode ne 3 and accessmode ne 5";
const USER_SELECT = "$select=systemuserid,fullname,domainname,internalemailaddress";
const COMPLETED_STATUS = STATUS_COMPLETED;
const PAYLOAD_FILENAME = "proa-payload.json";
const IMPORT_STATUS_SELECT =
    "$select=axz_name,statuscode,statecode,axz_log,axz_errormessage,axz_taskcount,axz_dependencycount,axz_warningcount," +
    "axz_startedon,axz_completedon,axz_processedby,_axz_projectid_value,axz_projectname,axz_projectcode,axz_filename,createdon";
/** Multiple of 3 (about 32 KB) so the base64 of each block can be concatenated without padding. */
const BASE64_BLOCK_BYTES = 32766;

function str(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
    return typeof value === "number" ? value : 0;
}

/** UTF-8 base64 of a text, built block by block (btoa over the whole string would fail with large JSON). */
function toBase64(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let out = "";
    for (let i = 0; i < bytes.length; i += BASE64_BLOCK_BYTES) {
        const block = bytes.subarray(i, i + BASE64_BLOCK_BYTES);
        out += btoa(String.fromCharCode.apply(null, block as unknown as number[]));
    }
    return out;
}

/** Escapes single quotes for OData and URL-encodes the literal. */
function odata(text: string): string {
    return encodeURIComponent(text.replace(/'/g, "''"));
}

function cleanId(id: string): string {
    return id.replace(/[{}]/g, "").toLowerCase();
}

function toUser(e: Entity): UserRef {
    return {
        id: str(e.systemuserid),
        fullName: str(e.fullname),
        login: str(e.domainname),
        email: str(e.internalemailaddress),
    };
}

class DataverseDataService implements DataService {
    public readonly isMock = false;

    constructor(private readonly context: Ctx) {}

    private async query(entity: string, options: string): Promise<Entity[]> {
        const result = await this.context.webAPI.retrieveMultipleRecords(entity, options);
        return result.entities;
    }

    public async findUsers(text: string): Promise<UserRef[]> {
        const q = odata(text.trim());
        const filter = `${ACTIVE_USER} and (contains(fullname,'${q}') or startswith(domainname,'${q}'))`;
        const rows = await this.query("systemuser", `?${USER_SELECT}&$filter=${filter}&$orderby=fullname&$top=20`);
        return rows.map(toUser);
    }

    public async getCurrentUser(): Promise<UserRef> {
        const settings = this.context.userSettings;
        const id = cleanId(settings.userId);
        try {
            const e = await this.context.webAPI.retrieveRecord(
                "systemuser",
                id,
                "?$select=fullname,domainname,internalemailaddress",
            );
            return { id, fullName: str(e.fullname), login: str(e.domainname), email: str(e.internalemailaddress) };
        } catch {
            return { id, fullName: settings.userName, login: "", email: "" };
        }
    }

    public async getWorkHourTemplates(): Promise<NamedRef[]> {
        const rows = await this.query(
            "msdyn_workhourtemplate",
            "?$select=msdyn_workhourtemplateid,msdyn_name&$orderby=msdyn_name",
        );
        return rows.map((e) => ({ id: str(e.msdyn_workhourtemplateid), name: str(e.msdyn_name) }));
    }

    public async pickPortfolio(): Promise<NamedRef | null> {
        const result = await this.context.utils.lookupObjects({
            entityTypes: ["axz_portfolio"],
            allowMultiSelect: false,
            defaultEntityType: "axz_portfolio",
        });
        return result.length > 0 ? { id: cleanId(result[0].id), name: result[0].name ?? "" } : null;
    }

    public async findDuplicates(projectName: string, fileHash: string): Promise<DuplicateInfo> {
        const name = odata(projectName);
        const hash = odata(fileHash);
        const [projects, imports] = await Promise.all([
            this.query("msdyn_project", `?$select=msdyn_projectid,msdyn_subject,createdon&$filter=msdyn_subject eq '${name}'&$top=5`),
            this.query(
                "axz_proaimport",
                `?$select=axz_proaimportid,axz_name,axz_completedon,_axz_projectid_value&$filter=axz_filehash eq '${hash}' and statuscode eq ${COMPLETED_STATUS}&$top=5`,
            ),
        ]);
        return {
            projects: projects.map((e) => ({ id: str(e.msdyn_projectid), name: str(e.msdyn_subject), createdOn: str(e.createdon) })),
            imports: imports.map((e) => ({
                id: str(e.axz_proaimportid),
                name: str(e.axz_name),
                completedOn: str(e.axz_completedon),
                projectId: str(e._axz_projectid_value),
                projectName: str(e[`_axz_projectid_value${FORMATTED}`]),
            })),
        };
    }

    public async createImport(p: ImportRecord): Promise<string> {
        const data: Entity = {
            axz_name: p.name,
            axz_filename: p.fileName,
            axz_filesize: p.fileSize,
            axz_taskcount: p.taskCount,
            axz_dependencycount: p.dependencyCount,
            axz_warningcount: p.warningCount,
        };
        const optionalText: [string, string][] = [
            ["axz_filehash", p.fileHash],
            ["axz_analysis", p.analysis],
            ["axz_projectname", p.projectName],
            ["axz_projectcode", p.projectCode],
            ["axz_startdate", p.startDate],
            ["axz_proaprojecttype", p.projectType],
            ["axz_securityclassification", p.securityClassification],
            ["axz_offerstatus", p.offerStatus],
            ["axz_projectmanagerlogin", p.projectManagerLogin],
            ["axz_technicalleadlogin", p.technicalLeadLogin],
            ["axz_proaexportdate", p.exportDate],
            ["axz_proaexportauthor", p.exportAuthor],
            ["axz_proatemplate", p.template],
            ["axz_options", p.options],
        ];
        optionalText.forEach(([column, value]) => {
            if (value) data[column] = value;
        });
        const lookups: [string, string, string][] = [
            ["axz_projectmanagerid@odata.bind", "systemusers", p.projectManagerId],
            ["axz_technicalleadid@odata.bind", "systemusers", p.technicalLeadId],
            ["axz_workhourtemplateid@odata.bind", "msdyn_workhourtemplates", p.workHourTemplateId],
            ["axz_portfolioid@odata.bind", "axz_portfolios", p.portfolioId],
        ];
        lookups.forEach(([column, entitySet, id]) => {
            if (id) data[column] = `/${entitySet}(${cleanId(id)})`;
        });
        const result = await this.context.webAPI.createRecord(IMPORT_ENTITY, data);
        return cleanId(result.id);
    }

    public async attachPayload(importId: string, json: string): Promise<void> {
        await this.context.webAPI.createRecord("annotation", {
            "objectid_axz_proaimport@odata.bind": `/axz_proaimports(${cleanId(importId)})`,
            subject: "PROA payload",
            filename: PAYLOAD_FILENAME,
            mimetype: "application/json",
            isdocument: true,
            documentbody: toBase64(json),
        });
    }

    public async setStatus(importId: string, statuscode: number, statecode?: number): Promise<void> {
        const data: Entity = statecode === undefined ? { statuscode } : { statecode, statuscode };
        await this.context.webAPI.updateRecord(IMPORT_ENTITY, cleanId(importId), data);
    }

    public async getImportStatus(importId: string): Promise<ImportStatus> {
        const e = await this.context.webAPI.retrieveRecord(IMPORT_ENTITY, cleanId(importId), `?${IMPORT_STATUS_SELECT}`);
        return {
            id: cleanId(importId),
            name: str(e.axz_name),
            statuscode: num(e.statuscode),
            statecode: num(e.statecode),
            log: str(e.axz_log),
            errorMessage: str(e.axz_errormessage),
            taskCount: num(e.axz_taskcount),
            dependencyCount: num(e.axz_dependencycount),
            warningCount: num(e.axz_warningcount),
            startedOn: str(e.axz_startedon),
            completedOn: str(e.axz_completedon),
            processedBy: str(e.axz_processedby),
            projectId: cleanId(str(e._axz_projectid_value)),
            projectDisplayName: str(e[`_axz_projectid_value${FORMATTED}`]),
            projectName: str(e.axz_projectname),
            projectCode: str(e.axz_projectcode),
            fileName: str(e.axz_filename),
            createdOn: str(e.createdon),
        };
    }

    public async deletePayloadNotes(importId: string): Promise<number> {
        const id = cleanId(importId);
        const notes = await this.query(
            "annotation",
            `?$select=annotationid&$filter=_objectid_value eq ${id} and filename eq '${PAYLOAD_FILENAME}'`,
        );
        await Promise.all(notes.map((n) => this.context.webAPI.deleteRecord("annotation", str(n.annotationid))));
        return notes.length;
    }
}

const MOCK_USERS: UserRef[] = [
    { id: "demo-1", fullName: "Javier Llorens", login: "j.llorens@demo.com", email: "j.llorens@demo.com" },
    { id: "demo-2", fullName: "Pablo Cortés", login: "p.cortes@demo.com", email: "p.cortes@demo.com" },
    { id: "demo-3", fullName: "David García", login: "d.garcia@demo.com", email: "d.garcia@demo.com" },
];

const MOCK_TEMPLATES: NamedRef[] = [
    { id: "demo-t1", name: "MPP - Calendario 09-13 15-19" },
    { id: "demo-t2", name: "Standard 8h" },
];

const MOCK_DELAY_MS = 200;

function delay<T>(value: T): Promise<T> {
    return new Promise((resolve) => window.setTimeout(() => resolve(value), MOCK_DELAY_MS));
}

const MOCK_PENDING_MS = 3000;
const MOCK_STEP_MS = 2000;
const MOCK_LOG_STEPS = [
    "Reading the PROA payload",
    "Creating the project",
    "Creating the tasks",
    "Creating the dependencies",
    "Applying the options and finishing",
];

interface MockImport {
    record: ImportRecord;
    statuscode: number;
    statecode: number;
    createdOn: string;
    hasPayload: boolean;
    queuedAt: number | null;
    finishedOn: string;
}

function clock(ms: number): string {
    return new Date(ms).toTimeString().slice(0, 8);
}

class MockDataService implements DataService {
    public readonly isMock = true;
    private readonly imports = new Map<string, MockImport>();
    private nextId = 1;

    private find(importId: string): MockImport {
        const item = this.imports.get(importId);
        if (!item) throw new Error(`Import ${importId} not found (sample data)`);
        return item;
    }

    public createImport(payload: ImportRecord): Promise<string> {
        const id = `demo-import-${this.nextId++}`;
        this.imports.set(id, {
            record: payload,
            statuscode: STATUS_DRAFT,
            statecode: STATE_ACTIVE,
            createdOn: new Date().toISOString(),
            hasPayload: false,
            queuedAt: null,
            finishedOn: "",
        });
        return delay(id);
    }

    public attachPayload(importId: string): Promise<void> {
        this.find(importId).hasPayload = true;
        return delay(undefined);
    }

    public setStatus(importId: string, statuscode: number, statecode?: number): Promise<void> {
        const item = this.find(importId);
        item.statuscode = statuscode;
        item.statecode = statecode ?? item.statecode;
        item.queuedAt = statuscode === STATUS_PENDING ? Date.now() : null;
        return delay(undefined);
    }

    public deletePayloadNotes(importId: string): Promise<number> {
        const item = this.find(importId);
        const count = item.hasPayload ? 1 : 0;
        item.hasPayload = false;
        return delay(count);
    }

    /** Pending for 3 s, then Importing with a growing log, then Completed with the "demo" project. */
    public getImportStatus(importId: string): Promise<ImportStatus> {
        const item = this.find(importId);
        const lines: string[] = [];
        let startedOn = "";
        let processedBy = "";
        if (item.queuedAt !== null && Date.now() - item.queuedAt >= MOCK_PENDING_MS) {
            const started = item.queuedAt + MOCK_PENDING_MS;
            const done = Math.min(MOCK_LOG_STEPS.length, Math.floor((Date.now() - started) / MOCK_STEP_MS) + 1);
            startedOn = new Date(started).toISOString();
            processedBy = "proa-worker (sample)";
            for (let i = 0; i < done; i++) lines.push(`[${clock(started + i * MOCK_STEP_MS)}] ${MOCK_LOG_STEPS[i]}`);
            const finished = started + MOCK_LOG_STEPS.length * MOCK_STEP_MS;
            if (Date.now() >= finished) {
                lines.push(`[${clock(finished)}] Done`);
                item.statuscode = STATUS_COMPLETED;
                item.statecode = STATE_INACTIVE;
                item.finishedOn = new Date(finished).toISOString();
                item.queuedAt = null;
            } else {
                item.statuscode = STATUS_IMPORTING;
            }
        }
        const completed = item.statuscode === STATUS_COMPLETED;
        const record = item.record;
        return delay({
            id: importId,
            name: record.name,
            statuscode: item.statuscode,
            statecode: item.statecode,
            log: lines.join("\n"),
            errorMessage: "",
            taskCount: record.taskCount,
            dependencyCount: record.dependencyCount,
            warningCount: record.warningCount,
            startedOn,
            completedOn: completed ? item.finishedOn : "",
            processedBy,
            projectId: completed ? "demo" : "",
            projectDisplayName: completed ? "demo" : "",
            projectName: record.projectName,
            projectCode: record.projectCode,
            fileName: record.fileName,
            createdOn: item.createdOn,
        });
    }

    public findUsers(text: string): Promise<UserRef[]> {
        const q = text.trim().toLowerCase();
        return delay(MOCK_USERS.filter((u) => u.fullName.toLowerCase().includes(q) || u.login.toLowerCase().startsWith(q)));
    }

    public getCurrentUser(): Promise<UserRef> {
        return delay(MOCK_USERS[0]);
    }

    public getWorkHourTemplates(): Promise<NamedRef[]> {
        return delay(MOCK_TEMPLATES);
    }

    public pickPortfolio(): Promise<NamedRef | null> {
        return delay({ id: "demo", name: "Portfolio demo" });
    }

    public findDuplicates(): Promise<DuplicateInfo> {
        return delay({ projects: [], imports: [] });
    }
}

export interface DataServiceResult {
    service: DataService;
    isMock: boolean;
    mockReason: string;
}

function describeError(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error !== null) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === "string" && message) return message;
        try {
            return JSON.stringify(error);
        } catch {
            return "unknown error";
        }
    }
    return typeof error === "string" ? error : "unknown error";
}

function toMock(reason: string, error?: unknown): DataServiceResult {
    console.error("[ProaImport] Dataverse no disponible:", error ?? reason);
    return { service: new MockDataService(), isMock: true, mockReason: reason };
}

/** Uses Dataverse when a cheap read works; otherwise falls back to sample data. */
export async function createDataService(context: Ctx): Promise<DataServiceResult> {
    const webApi = context.webAPI as Ctx["webAPI"] | undefined;
    if (!webApi) return toMock("webAPI no disponible");
    try {
        await webApi.retrieveMultipleRecords("systemuser", "?$select=systemuserid&$top=1");
        return { service: new DataverseDataService(context), isMock: false, mockReason: "" };
    } catch (error) {
        return toMock(describeError(error), error);
    }
}
