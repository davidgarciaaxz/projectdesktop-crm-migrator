export const IMPORT_ENTITY = "axz_proaimport";
export const PROJECT_ENTITY = "msdyn_project";

export const STATE_ACTIVE = 0;
export const STATE_INACTIVE = 1;

export const STATUS_DRAFT = 1;
export const STATUS_PENDING = 309520000;
export const STATUS_IMPORTING = 309520001;
export const STATUS_FAILED = 309520002;
export const STATUS_COMPLETED = 2;
export const STATUS_CANCELLED = 309520003;

/** The worker is (or will be) processing the request, so the state keeps changing. */
export function isInProgress(statuscode: number): boolean {
    return statuscode === STATUS_PENDING || statuscode === STATUS_IMPORTING;
}
