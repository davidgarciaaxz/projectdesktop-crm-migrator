import { IKanbanColumn } from "../models/KanbanModels";

export const PCF_VERSION = "2.0.5";
export const ENTITY_NAME = "axz_executiontask";

export const FIELDS = {
    name: "axz_name",
    description: "axz_description",
    project: "axz_projectid",
    teamProject: "axz_teamprojectid",
    areaPath: "axz_areapathid",
    workItem: "axz_workitemid",
    stateItem: "axz_stateitemid",
    createWorkItemDevOps: "axz_createworkitemdevops",
    devOpsId: "axz_devopsid",
    devOpsUrl: "axz_devopsurl",
    bookableResource: "axz_bookableresourceid",
    targetDate: "axz_target_date",
    originalEstimate: "axz_originalestimate",
    completedWork: "axz_completed_work",
    remainingWork: "axz_remaining_work",
    stateCode: "statecode",
} as const;

export const ENTITY_ID_FIELD = "axz_executiontaskid";

/** Ids per Web API request when reading effort values (keeps the URL short). */
export const EFFORT_CHUNK_SIZE = 50;

export const PAGE_SIZE = 5000;
export const DEFAULT_HEIGHT = 720;
export const COMPACT_WIDTH = 640;

/** Days ahead of the target date at which the "due soon" alert starts. */
export const ALERT_THRESHOLD_DAYS = 7;

/** How long an optimistic status change is kept after a successful save while waiting for the dataset to catch up. */
export const PENDING_TTL_MS = 15000;

/** Filter/grouping key for tasks without a bookable resource. */
export const UNASSIGNED_KEY = "__unassigned__";

/** Custom drag type so only cards from this board are accepted on drop. */
export const DRAG_MIME = "application/x-axz-executiontask";

/** Used only when the Choice metadata cannot be retrieved. */
export const FALLBACK_STATUS_COLUMNS: IKanbanColumn[] = [
    { value: 424190000, label: "Open" },
    { value: 424190001, label: "On Hold" },
    { value: 424190002, label: "In progress" },
    { value: 424190003, label: "Testing" },
    { value: 424190004, label: "Closed" },
];

export const LOCALES: Record<number, string> = {
    1033: "en-US",
    2057: "en-GB",
    1034: "es-ES",
    3082: "es-ES",
    1036: "fr-FR",
    1031: "de-DE",
    1040: "it-IT",
    2070: "pt-PT",
    1046: "pt-BR",
};
export const DEFAULT_LOCALE = "en-US";
