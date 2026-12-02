export type AlertLevel = "none" | "warning_7days" | "overdue";

export interface IExecutionTask {
    id: string;
    name: string;
    description?: string;
    statusValue: number;
    statusLabel: string;
    stateItemId?: string;
    teamProjectId?: string;
    areaPathId?: string;
    workItemId?: string;
    createWorkItemDevOps?: boolean;
    devOpsId?: string;
    devOpsUrl?: string;
    /** Undefined when the task has no bookable resource. */
    bookableResourceId?: string;
    bookableResourceName?: string;
    targetDate: Date | null;    
    originalEstimate: number;
    completedWork: number;
    remainingWork: number;
    isActive: boolean;
    alertLevel: AlertLevel;
    daysDiff: number | null;
}

export interface IResourceOption {
    id: string;
    name: string;
}

export interface ITaskDraft {
    name: string;
    description: string;
    targetDate: string;
    resource: IResourceOption | null;
    statusValue: number;
}

export interface INewTaskDraft {
    name: string;
    description: string;
    targetDate: string;
    teamProject: IResourceOption | null;
    areaPath: IResourceOption | null;
    workItem: IResourceOption | null;
    stateItem: IResourceOption | null;
}

export interface ITaskParentRecord {
    id: string;
    entityTypeName: string;
}

export interface ITaskEditorMetadata {
    resourceNavigationProperty: string;
    resourceEntitySet: string;
    dateBehavior: "DateOnly" | "UserLocal" | "TimeZoneIndependent";
}

/** Effort values read straight from Dataverse (the dataset only returns columns present in the view). */
export interface IEffort {
    originalEstimate: number;
    completedWork: number;
    remainingWork: number;
}

export interface ITaskDetails extends IEffort {
    name: string;
    description: string;
    statusValue?: number;
    bookableResourceId?: string;
    bookableResourceName?: string;
    targetDate: Date | null;
    isActive: boolean;
    createWorkItemDevOps?: boolean;
    devOpsId?: string;
    devOpsUrl?: string;
}

export interface IKanbanColumn {
    value: number;
    label: string;
}

export interface IKpiResourceSummary {
    id: string;
    name: string;
    count: number;
}

export interface IKpiSummary {
    total: number;
    overdueCount: number;
    dueIn7DaysCount: number;
    byStatus: Map<number, { label: string; count: number }>;
    byResource: Map<string, IKpiResourceSummary>;
}

export type ViewMode = "kanban" | "list";

export type FilterAlertMode = "all" | "overdue" | "warning_7days";

export interface IFilterState {
    search: string;
    resourceId: string; // "" means all
    statusValue: number | null; // null means all statuses
    alertMode: FilterAlertMode;
}
