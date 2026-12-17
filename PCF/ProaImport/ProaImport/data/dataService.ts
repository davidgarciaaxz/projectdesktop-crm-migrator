import { IInputs } from "../generated/ManifestTypes";
import { DuplicateInfo, NamedRef, UserRef } from "../proa/types";

type Ctx = ComponentFramework.Context<IInputs>;
type Entity = ComponentFramework.WebApi.Entity;

export interface DataService {
    readonly isMock: boolean;
    findUsers(text: string): Promise<UserRef[]>;
    findUserByLogin(login: string): Promise<UserRef | null>;
    getWorkHourTemplates(): Promise<NamedRef[]>;
    pickPortfolio(): Promise<NamedRef | null>;
    findDuplicates(projectName: string, fileHash: string): Promise<DuplicateInfo>;
}

const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const ACTIVE_USER = "isdisabled eq false and accessmode ne 3 and accessmode ne 5";
const USER_SELECT = "$select=systemuserid,fullname,domainname,internalemailaddress";
const COMPLETED_STATUS = 2;

function str(value: unknown): string {
    return typeof value === "string" ? value : "";
}

/** Escapes single quotes for OData and URL-encodes the literal. */
function odata(text: string): string {
    return encodeURIComponent(text.replace(/'/g, "''"));
}

function cleanId(id: string): string {
    return id.replace(/[{}]/g, "").toLowerCase();
}

/** "domain\jgarcia" -> "jgarcia". */
function normalizeLogin(login: string): string {
    const trimmed = login.trim();
    return trimmed.slice(trimmed.lastIndexOf("\\") + 1).trim();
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

    public async findUserByLogin(login: string): Promise<UserRef | null> {
        const normalized = normalizeLogin(login);
        if (!normalized) return null;
        const q = odata(normalized);
        const match = normalized.includes("@") ? `domainname eq '${q}'` : `startswith(domainname,'${q}@')`;
        const rows = await this.query("systemuser", `?${USER_SELECT}&$filter=${ACTIVE_USER} and ${match}&$top=1`);
        return rows.length > 0 ? toUser(rows[0]) : null;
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

class MockDataService implements DataService {
    public readonly isMock = true;

    public findUsers(text: string): Promise<UserRef[]> {
        const q = text.trim().toLowerCase();
        return delay(MOCK_USERS.filter((u) => u.fullName.toLowerCase().includes(q) || u.login.toLowerCase().startsWith(q)));
    }

    public findUserByLogin(login: string): Promise<UserRef | null> {
        return delay(normalizeLogin(login).toLowerCase().startsWith("j.llorens") ? MOCK_USERS[0] : null);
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
