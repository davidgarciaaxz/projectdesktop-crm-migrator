import { EFFORT_CHUNK_SIZE, ENTITY_ID_FIELD, ENTITY_NAME, FIELDS } from "../config/constants";
import { ITaskDetails, IResourceOption, ITaskDraft, ITaskEditorMetadata, ITaskParentRecord } from "../models/KanbanModels";
import { normalizeId } from "../utils/ids";
import { isValidTaskDraft, toDataverseDate, toDateInput, toTaskDate } from "../utils/taskEditing";

interface ITaskEditRecord {
    axz_name?: string | null;
    axz_description?: string | null;
    axz_target_date?: string | null;
    axz_stateitemid?: string | null;
    _axz_stateitemid_value?: string | null;
    "_axz_stateitemid_value@OData.Community.Display.V1.FormattedValue"?: string;
    _axz_bookableresourceid_value?: string | null;
    "_axz_bookableresourceid_value@OData.Community.Display.V1.FormattedValue"?: string;
}

export class TaskProjectContextError extends Error {
    constructor() {
        super("A saved project record is required to create an execution task");
        this.name = "TaskProjectContextError";
    }
}

export class ExecutionTaskService {
    private webApi: ComponentFramework.WebApi;
    private navigation: ComponentFramework.Navigation;
    private editorMetadata?: ITaskEditorMetadata;
    private originalDates = new Map<string, string | null>();
    private getParentRecord: () => ITaskParentRecord | null;
    private projectBindings = new Map<string, { navigationProperty: string; entitySet: string }>();

    constructor(webApi: ComponentFramework.WebApi, navigation: ComponentFramework.Navigation, getParentRecord: () => ITaskParentRecord | null) {
        this.webApi = webApi;
        this.navigation = navigation;
        this.getParentRecord = getParentRecord;
    }

    private async readMetadata<T>(path: string): Promise<T> {
        // The PCF WebApi exposes records, not relationship/attribute metadata.
        const response = await fetch(`${window.location.origin}/api/data/v9.2/${path}`, {
            credentials: "same-origin",
            headers: { Accept: "application/json", "OData-Version": "4.0", "OData-MaxVersion": "4.0" },
        });
        if (!response.ok) throw new Error(`Task editor metadata request failed (${response.status})`);
        return await response.json() as T;
    }

    public async getEditorMetadata(): Promise<ITaskEditorMetadata> {
        if (this.editorMetadata) return this.editorMetadata;
        const [relationships, resource, date] = await Promise.all([
            this.readMetadata<{ value: { ReferencingEntityNavigationPropertyName: string }[] }>(
                `EntityDefinitions(LogicalName='${ENTITY_NAME}')/ManyToOneRelationships`
                + `?$select=ReferencingEntityNavigationPropertyName&$filter=ReferencingAttribute eq '${FIELDS.bookableResource}'`
            ),
            this.readMetadata<{ EntitySetName: string }>("EntityDefinitions(LogicalName='bookableresource')?$select=EntitySetName"),
            this.readMetadata<{ DateTimeBehavior: { Value: string } }>(
                `EntityDefinitions(LogicalName='${ENTITY_NAME}')/Attributes(LogicalName='${FIELDS.targetDate}')`
                + "/Microsoft.Dynamics.CRM.DateTimeAttributeMetadata?$select=DateTimeBehavior"
            ),
        ]);
        const navigationProperty = relationships.value[0]?.ReferencingEntityNavigationPropertyName;
        const behavior = date.DateTimeBehavior.Value;
        if (!navigationProperty || !resource.EntitySetName
            || (behavior !== "DateOnly" && behavior !== "UserLocal" && behavior !== "TimeZoneIndependent")) {
            throw new Error("Incomplete task editor metadata");
        }
        this.editorMetadata = {
            resourceNavigationProperty: navigationProperty,
            resourceEntitySet: resource.EntitySetName,
            dateBehavior: behavior,
        };
        return this.editorMetadata;
    }

    public async searchResources(query: string): Promise<IResourceOption[]> {
        return this.searchEntity("bookableresource", "bookableresourceid", "name", query);
    }

    private async searchEntity(entityName: string, idField: string, nameField: string, query: string): Promise<IResourceOption[]> {
        const filter = `statecode eq 0 and contains(${nameField},'${query.trim().replace(/'/g, "''")}')`;
        const response = await this.webApi.retrieveMultipleRecords(
            entityName, `?$select=${idField},${nameField}&$filter=${encodeURIComponent(filter)}&$orderby=${nameField}&$top=20`
        );
        return response.entities.map((row) => ({
            id: normalizeId(row[idField] as string),
            name: row[nameField] as string,
        }));
    }

    public async getTaskDraft(taskId: string): Promise<ITaskDraft> {
        const metadata = await this.getEditorMetadata();
        const select = [FIELDS.name, FIELDS.description, FIELDS.targetDate, `_${FIELDS.bookableResource}_value`].join(",");
        const row = await this.webApi.retrieveRecord(ENTITY_NAME, normalizeId(taskId), `?$select=${select}`) as ITaskEditRecord;
        this.originalDates.set(normalizeId(taskId), row.axz_target_date ?? null);
        const resourceId = normalizeId(row._axz_bookableresourceid_value);
        let resource: IResourceOption | null = null;
        if (resourceId) {
            let name = row["_axz_bookableresourceid_value@OData.Community.Display.V1.FormattedValue"];
            if (!name) {
                const record = await this.webApi.retrieveRecord("bookableresource", resourceId, "?$select=name");
                name = record.name as string;
            }
            resource = { id: resourceId, name };
        }
        return {
            name: row.axz_name ?? "",
            description: row.axz_description ?? "",
            targetDate: toDateInput(row.axz_target_date ?? null, metadata.dateBehavior),
            resource,
            statusValue: NaN,
        };
    }

    public async saveTask(draft: ITaskDraft, taskId?: string): Promise<string> {
        if (!isValidTaskDraft(draft) || !draft.resource) throw new Error("Invalid task draft");
        const parentRecord = taskId ? null : this.getParentRecord();
        if (!taskId && !parentRecord) throw new TaskProjectContextError();
        const metadata = await this.getEditorMetadata();
        const payload: Record<string, string | number> = {
            [FIELDS.name]: draft.name.trim(),
            [FIELDS.description]: draft.description,
            [FIELDS.targetDate]: toDataverseDate(draft.targetDate, metadata.dateBehavior),
            [`${metadata.resourceNavigationProperty}@odata.bind`]: `/${metadata.resourceEntitySet}(${normalizeId(draft.resource.id)})`,
        };
        if (taskId) {
            const id = normalizeId(taskId);
            if (this.originalDates.has(id) && toDateInput(this.originalDates.get(id) ?? null, metadata.dateBehavior) === draft.targetDate) {
                delete payload[FIELDS.targetDate];
            }
            await this.webApi.updateRecord(ENTITY_NAME, id, payload);
            this.originalDates.delete(id);
            return id;
        }
        if (!parentRecord) throw new TaskProjectContextError();
        const projectBinding = await this.getProjectBinding(parentRecord);
        payload[`${projectBinding.navigationProperty}@odata.bind`] = `/${projectBinding.entitySet}(${normalizeId(parentRecord.id)})`;
        const result = await this.webApi.createRecord(ENTITY_NAME, payload);
        return normalizeId(result.id);
    }

    private async getProjectBinding(parentRecord: ITaskParentRecord): Promise<{ navigationProperty: string; entitySet: string }> {
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(normalizeId(parentRecord.id))
            || !/^[a-z][a-z0-9_]*$/.test(parentRecord.entityTypeName)) {
            throw new TaskProjectContextError();
        }
        const cached = this.projectBindings.get(parentRecord.entityTypeName);
        if (cached) return cached;
        const relationships = await this.readMetadata<{
            value: { ReferencingEntityNavigationPropertyName: string; ReferencedEntity: string }[];
        }>(
            `EntityDefinitions(LogicalName='${ENTITY_NAME}')/ManyToOneRelationships`
            + `?$select=ReferencingEntityNavigationPropertyName,ReferencedEntity&$filter=ReferencingAttribute eq '${FIELDS.project}'`
        );
        const relationship = relationships.value.find((item) => item.ReferencedEntity === parentRecord.entityTypeName);
        if (!relationship?.ReferencingEntityNavigationPropertyName) throw new TaskProjectContextError();
        const project = await this.readMetadata<{ EntitySetName: string }>(
            `EntityDefinitions(LogicalName='${relationship.ReferencedEntity}')?$select=EntitySetName`
        );
        if (!project.EntitySetName) throw new Error("Missing project entity set metadata");
        const binding = { navigationProperty: relationship.ReferencingEntityNavigationPropertyName, entitySet: project.EntitySetName };
        this.projectBindings.set(parentRecord.entityTypeName, binding);
        return binding;
    }

    public updateTaskStatus(taskId: string, newStatusValue: number): void {
        const cleanId = normalizeId(taskId);

        if (!cleanId || !Number.isFinite(newStatusValue)) {
            throw new Error(`Invalid parameters: taskId=${taskId}, newStatusValue=${newStatusValue}`);
        }

        // Moving tasks between phases is disabled. Status is now managed via axz_stateitemid lookup.
        throw new Error("Moving tasks between phases is not allowed. Please edit the execution task directly.");
    }

    public async updateTaskCompletedWork(taskId: string, completedWork: number): Promise<void> {
        const cleanId = normalizeId(taskId);

        if (!cleanId || !Number.isFinite(completedWork) || completedWork < 0) {
            throw new Error(`Invalid parameters: taskId=${taskId}, completedWork=${completedWork}`);
        }

        await this.webApi.updateRecord(ENTITY_NAME, cleanId, {
            [FIELDS.completedWork]: completedWork,
        });
    }

    /** Enrich only dataset records, preserving the configured view's membership and permissions. */
    public async getTaskDetailsByIds(taskIds: string[]): Promise<Map<string, ITaskDetails>> {
        const result = new Map<string, ITaskDetails>();
        const ids = taskIds.map(normalizeId).filter((id) => id.length > 0);
        if (ids.length === 0) return result;
        const metadata = await this.getEditorMetadata();
        const select = [
            ENTITY_ID_FIELD, FIELDS.name, FIELDS.description, FIELDS.targetDate, FIELDS.stateCode,
            `_${FIELDS.bookableResource}_value`, FIELDS.originalEstimate, FIELDS.completedWork, FIELDS.remainingWork,
            FIELDS.createWorkItemDevOps, FIELDS.devOpsId, FIELDS.devOpsUrl,
        ].join(",");

        for (let i = 0; i < ids.length; i += EFFORT_CHUNK_SIZE) {
            const filter = ids
                .slice(i, i + EFFORT_CHUNK_SIZE)
                .map((id) => `${ENTITY_ID_FIELD} eq ${id}`)
                .join(" or ");
            const response = await this.webApi.retrieveMultipleRecords(
                ENTITY_NAME,
                `?$select=${select}&$filter=${filter}`
            );
            for (const row of response.entities) {
                const id = normalizeId(row[ENTITY_ID_FIELD] as string | undefined);
                if (!id) continue;
                result.set(id, {
                    name: (row[FIELDS.name] as string | null) ?? "",
                    description: (row[FIELDS.description] as string | null) ?? "",
                    statusValue: NaN,
                    bookableResourceId: normalizeId(row[`_${FIELDS.bookableResource}_value`] as string | null) || undefined,
                    bookableResourceName: row[`_${FIELDS.bookableResource}_value@OData.Community.Display.V1.FormattedValue`] as string | undefined,
                    targetDate: toTaskDate((row[FIELDS.targetDate] as string | null) ?? null, metadata.dateBehavior),
                    isActive: Number(row[FIELDS.stateCode]) === 0,
                    originalEstimate: Number(row[FIELDS.originalEstimate]) || 0,
                    completedWork: Number(row[FIELDS.completedWork]) || 0,
                    remainingWork: Number(row[FIELDS.remainingWork]) || 0,
                    createWorkItemDevOps: row[FIELDS.createWorkItemDevOps] as boolean | undefined,
                    devOpsId: (row[FIELDS.devOpsId] as string | null) ?? undefined,
                    devOpsUrl: (row[FIELDS.devOpsUrl] as string | null) ?? undefined,
                });
            }
        }
        return result;
    }

    public async openTaskForm(taskId: string): Promise<void> {
        await this.navigation.openForm({
            entityName: ENTITY_NAME,
            entityId: normalizeId(taskId),
        });
    }

    public async searchTeamProjects(query: string): Promise<IResourceOption[]> {
        return this.searchEntityWithFilter("axz_teamproject", "axz_teamprojectid", "axz_teamproject", query);
    }

    public async searchAreaPaths(teamProjectId: string, query: string): Promise<IResourceOption[]> {
        const cleanId = normalizeId(teamProjectId);
        const filter = `statecode eq 0 and _axz_teamprojectid_value eq ${cleanId} and contains(axz_name,'${query.trim().replace(/'/g, "''")}')`;
        return this.searchEntityCustom("axz_areapath", "axz_areapathid", "axz_name", filter);
    }

    public async searchWorkItems(teamProjectId: string, query: string): Promise<IResourceOption[]> {
        const cleanId = normalizeId(teamProjectId);
        const filter = `statecode eq 0 and _axz_teamprojectid_value eq ${cleanId} and contains(axz_name,'${query.trim().replace(/'/g, "''")}')`;
        return this.searchEntityCustom("axz_teamprojectworkitem", "axz_teamprojectworkitemid", "axz_name", filter);
    }

    public async searchStateItems(teamProjectId: string, workItemId: string, query: string): Promise<IResourceOption[]> {
        const cleanTPId = normalizeId(teamProjectId);
        const cleanWIId = normalizeId(workItemId);
        const filter = `statecode eq 0 and _axz_teamprojectid_value eq ${cleanTPId} and _axz_workitemid_value eq ${cleanWIId} and contains(axz_name,'${query.trim().replace(/'/g, "''")}')`;
        return this.searchEntityCustom("axz_teamprojectstateworkitem", "axz_teamprojectstateworkitemid", "axz_name", filter);
    }

    private async searchEntityWithFilter(entityName: string, idField: string, nameField: string, query: string): Promise<IResourceOption[]> {
        const filter = `statecode eq 0 and contains(${nameField},'${query.trim().replace(/'/g, "''")}')`;
        return this.searchEntityCustom(entityName, idField, nameField, filter);
    }

    private async searchEntityCustom(entityName: string, idField: string, nameField: string, filter: string): Promise<IResourceOption[]> {
        const response = await this.webApi.retrieveMultipleRecords(
            entityName, `?$select=${idField},${nameField}&$filter=${encodeURIComponent(filter)}&$orderby=${nameField}&$top=20`
        );
        return response.entities.map((row) => ({
            id: normalizeId(row[idField] as string),
            name: row[nameField] as string,
        }));
    }

    public async createExecutionTask(
        name: string,
        description: string,
        targetDate: string,
        teamProjectId: string,
        areaPathId: string,
        workItemId: string,
        stateItemId: string
    ): Promise<string> {
        const cleanTPId = normalizeId(teamProjectId);
        const cleanAPId = normalizeId(areaPathId);
        const cleanWIId = normalizeId(workItemId);
        const cleanSIId = normalizeId(stateItemId);

        if (!cleanTPId || !cleanAPId || !cleanWIId || !cleanSIId || !name.trim()) {
            throw new Error("Invalid task data: all fields are required");
        }

        const metadata = await this.getEditorMetadata();

        const record = {
            [FIELDS.name]: name.trim(),
            [FIELDS.description]: description.trim(),
            [FIELDS.targetDate]: toDataverseDate(targetDate, metadata.dateBehavior),
            [FIELDS.teamProject]: `/axz_teamprojects(${cleanTPId})`,
            [FIELDS.areaPath]: `/axz_areapaths(${cleanAPId})`,
            [FIELDS.workItem]: `/axz_teamprojectworkitems(${cleanWIId})`,
            [FIELDS.stateItem]: `/axz_teamprojectstateworkitems(${cleanSIId})`,
            [FIELDS.originalEstimate]: 0,
        };

        const response = await this.webApi.createRecord(ENTITY_NAME, record);
        return normalizeId(response.id) || "";
    }
}
