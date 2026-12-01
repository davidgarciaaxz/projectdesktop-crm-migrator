import { AlertLevel, IExecutionTask, IKpiSummary, IKpiResourceSummary } from "../models/KanbanModels";
import { ALERT_THRESHOLD_DAYS, UNASSIGNED_KEY } from "../config/constants";

export interface IAlertResult {
    alertLevel: AlertLevel;
    daysDiff: number | null;
}

const MS_PER_DAY = 86400000;

/** Calendar day number (local date, DST-safe) so time of day never affects the comparison. */
function toDayNumber(date: Date): number {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY);
}

export function computeAlertLevel(
    targetDate: Date | null,
    isActive: boolean,
    now: Date = new Date()
): IAlertResult {
    if (!targetDate || !isActive) {
        return { alertLevel: "none", daysDiff: null };
    }

    const diffDays = toDayNumber(targetDate) - toDayNumber(now);

    let alertLevel: AlertLevel = "none";
    if (diffDays < 0) {
        alertLevel = "overdue";
    } else if (diffDays <= ALERT_THRESHOLD_DAYS) {
        alertLevel = "warning_7days";
    }

    return { alertLevel, daysDiff: diffDays };
}

export function computeKpiSummary(
    tasks: IExecutionTask[],
    columnDefinitions: { value: number; label: string }[],
    unassignedLabel: string
): IKpiSummary {
    let overdueCount = 0;
    let dueIn7DaysCount = 0;

    const byStatus = new Map<number, { label: string; count: number }>();
    for (const col of columnDefinitions) {
        byStatus.set(col.value, { label: col.label, count: 0 });
    }

    const byResource = new Map<string, IKpiResourceSummary>();

    for (const task of tasks) {
        if (task.alertLevel === "overdue") {
            overdueCount++;
        } else if (task.alertLevel === "warning_7days") {
            dueIn7DaysCount++;
        }

        const currentStatus = byStatus.get(task.statusValue);
        if (currentStatus) {
            currentStatus.count++;
        } else {
            byStatus.set(task.statusValue, { label: task.statusLabel || String(task.statusValue), count: 1 });
        }

        const resKey = task.bookableResourceId ?? UNASSIGNED_KEY;
        const existing = byResource.get(resKey);
        if (existing) {
            existing.count++;
        } else {
            byResource.set(resKey, {
                id: resKey,
                // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- empty string must fall back too
                name: task.bookableResourceName || unassignedLabel,
                count: 1,
            });
        }
    }

    return {
        total: tasks.length,
        overdueCount,
        dueIn7DaysCount,
        byStatus,
        byResource,
    };
}
