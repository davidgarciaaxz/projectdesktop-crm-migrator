import * as React from "react";
import {
    Button,
    FluentProvider,
    MessageBar,
    MessageBarActions,
    MessageBarBody,
    Spinner,
    Theme,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import { DismissRegular, AddRegular } from "@fluentui/react-icons";
import {
    ITaskDetails,
    ITaskDraft,
    IExecutionTask,
    IKanbanColumn,
    IFilterState,
    FilterAlertMode,
    ViewMode,
} from "../models/KanbanModels";
import { ExecutionTaskService } from "../services/ExecutionTaskService";
import { exportTasksToExcel } from "../services/ExcelExportService";
import { computeAlertLevel, computeKpiSummary } from "../services/TaskAlertService";
import { COMPACT_WIDTH, PENDING_TTL_MS, UNASSIGNED_KEY } from "../config/constants";
import { KpiHeader } from "./KpiHeader";
import { KanbanToolbar } from "./KanbanToolbar";
import { KanbanColumn } from "./KanbanColumn";
import { TaskListView } from "./TaskListView";
import { CreateTaskModal } from "./CreateTaskModal";

const VIEW_MODE_STORAGE_KEY = "axz.executionTaskBoard.viewMode";

const readStoredViewMode = (): ViewMode => {
    try {
        return window.sessionStorage.getItem(VIEW_MODE_STORAGE_KEY) === "list" ? "list" : "kanban";
    } catch {
        return "kanban";
    }
};

interface ExecutionTaskBoardAppProps {
    tasks: IExecutionTask[];
    columns: IKanbanColumn[];
    service: ExecutionTaskService;
    theme: Theme;
    locale: string;
    width: number;
    height: number;
    loading: boolean;
    disabled: boolean;
    getString: (key: string) => string;
    onRefreshDataset: () => void;
    version?: string;
}

/** Optimistic status change. `saving` is true until Dataverse confirms; afterwards it expires. */
interface IPendingUpdate {
    value: number;
    saving: boolean;
}

const useStyles = makeStyles({
    root: {
        width: "100%",
        minWidth: 0,
        color: tokens.colorNeutralForeground1,
        padding: tokens.spacingHorizontalM,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalS,
        overflow: "visible",
        position: "relative",
    },
    versionBadge: {
        position: "absolute",
        top: "12px",
        right: "12px",
        padding: "4px 10px",
        backgroundColor: tokens.colorBrandBackground,
        color: tokens.colorNeutralForegroundOnBrand,
        borderRadius: "4px",
        fontSize: "11px",
        fontWeight: "600",
        zIndex: 1000,
        fontFamily: "monospace",
        whiteSpace: "nowrap",
    },
    boardScroll: {
        display: "flex",
        flexDirection: "row",
        alignItems: "stretch",
        gap: tokens.spacingHorizontalM,
        overflowX: "auto",
        overflowY: "hidden",
        flex: 1,
        minHeight: 0,
        paddingBottom: tokens.spacingVerticalS,
    },
    boardScrollCompact: {
        scrollSnapType: "x mandatory",
    },
    centered: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flex: 1,
        color: tokens.colorNeutralForeground3,
    },
    srOnly: {
        position: "absolute",
        width: "1px",
        height: "1px",
        overflow: "hidden",
        clipPath: "inset(50%)",
        whiteSpace: "nowrap",
    },
});

const EMPTY_FILTERS: IFilterState = {
    search: "",
    resourceId: "",
    statusValue: null,
    alertMode: "all",
};

export const ExecutionTaskBoardApp: React.FC<ExecutionTaskBoardAppProps> = ({
    tasks: rawTasks,
    columns,
    service,
    theme,
    locale,
    width,
    height,
    loading,
    disabled,
    getString,
    onRefreshDataset,
    version,
}) => {
    const styles = useStyles();

    const [pending, setPending] = React.useState<Record<string, IPendingUpdate>>({});
    const [error, setError] = React.useState<string | null>(null);
    const [taskSaved, setTaskSaved] = React.useState(false);
    const [createTaskModalOpen, setCreateTaskModalOpen] = React.useState(false);

    // Load editable fields and effort even when the configured view omits those columns.
    const [details, setDetails] = React.useState<Map<string, ITaskDetails>>(() => new Map());
    const [refreshVersion, setRefreshVersion] = React.useState(0);
    const [editing, setEditing] = React.useState(false);
    const idsKey = React.useMemo(() => rawTasks.map((t) => t.id).join(","), [rawTasks]);
    React.useEffect(() => {
        if (loading || !idsKey) return;
        let cancelled = false;
        void (async (): Promise<void> => {
            try {
                const result = await service.getTaskDetailsByIds(idsKey.split(","));
                if (!cancelled) setDetails(result);
            } catch (err) {
                console.error("[ExecutionTaskBoardApp] Could not load task details");
                if (!cancelled) {
                    setError(getString("Task_Details_Load_Failed"));
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [idsKey, loading, service, getString, refreshVersion]);

    const datasetTasks = React.useMemo(
        () => (details.size === 0 ? rawTasks : rawTasks.map((t) => {
            const e = details.get(t.id);
            if (!e) return t;
            // Never overwrite statusValue if detail doesn't provide a valid numeric status
            const effectiveStatusValue = Number.isFinite(e.statusValue) ? e.statusValue! : t.statusValue;
            const effectiveStatusLabel = columns.find((column) => column.value === effectiveStatusValue)?.label ?? t.statusLabel;
            return {
                ...t,
                ...e,
                statusValue: effectiveStatusValue,
                statusLabel: effectiveStatusLabel,
                ...computeAlertLevel(e.targetDate, e.isActive, new Date()),
            };
        })),
        [rawTasks, details, columns]
    );
    const [announcement, setAnnouncement] = React.useState("");
    const [filters, setFilters] = React.useState<IFilterState>(EMPTY_FILTERS);
    const [viewMode, setViewMode] = React.useState<ViewMode>(readStoredViewMode);

    const handleChangeViewMode = React.useCallback((mode: ViewMode): void => {
        setViewMode(mode);
        try {
            window.sessionStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
        } catch {
            // Storage unavailable: the choice just won't persist.
        }
    }, []);

    const timersRef = React.useRef<number[]>([]);
    React.useEffect(() => {
        const timers = timersRef;
        return () => timers.current.forEach((t) => window.clearTimeout(t));
    }, []);

    const removePending = React.useCallback((taskId: string): void => {
        setPending((prev) => {
            if (!(taskId in prev)) return prev;
            const next = { ...prev };
            delete next[taskId];
            return next;
        });
    }, []);

    const [pendingWork, setPendingWork] = React.useState<Record<string, IPendingUpdate>>({});

    const removePendingWork = React.useCallback((taskId: string): void => {
        setPendingWork((prev) => {
            if (!(taskId in prev)) return prev;
            const next = { ...prev };
            delete next[taskId];
            return next;
        });
    }, []);

    // Dataset tasks with in-flight optimistic changes applied.
    const tasks = React.useMemo(() => {
        if (Object.keys(pending).length === 0 && Object.keys(pendingWork).length === 0) return datasetTasks;
        return datasetTasks.map((t) => {
            let result = t;
            const p = pending[t.id];
            if (p && p.value !== t.statusValue) {
                const col = columns.find((c) => c.value === p.value);
                result = { ...result, statusValue: p.value, statusLabel: col?.label ?? t.statusLabel };
            }
            const w = pendingWork[t.id];
            if (w && w.value !== t.completedWork) {
                result = { ...result, completedWork: w.value };
            }
            return result;
        });
    }, [datasetTasks, pending, pendingWork, columns]);

    // Drop saved optimistic entries once the dataset reflects them.
    React.useEffect(() => {
        setPending((prev) => {
            let next: Record<string, IPendingUpdate> | null = null;
            for (const t of datasetTasks) {
                const p = prev[t.id];
                if (p && !p.saving && p.value === t.statusValue) {
                    next = next ?? { ...prev };
                    delete next[t.id];
                }
            }
            return next ?? prev;
        });
    }, [datasetTasks]);

    React.useEffect(() => {
        setPendingWork((prev) => {
            let next: Record<string, IPendingUpdate> | null = null;
            for (const t of datasetTasks) {
                const w = prev[t.id];
                if (w && !w.saving && w.value === t.completedWork) {
                    next = next ?? { ...prev };
                    delete next[t.id];
                }
            }
            return next ?? prev;
        });
    }, [datasetTasks]);

    const savingIds = React.useMemo(
        () =>
            new Set([
                ...Object.keys(pending).filter((id) => pending[id].saving),
                ...Object.keys(pendingWork).filter((id) => pendingWork[id].saving),
            ]),
        [pending, pendingWork]
    );

    // Latest values for stable callbacks.
    const tasksRef = React.useRef(tasks);
    tasksRef.current = tasks;
    const columnsRef = React.useRef(columns);
    columnsRef.current = columns;

    const kpiSummary = React.useMemo(
        () => computeKpiSummary(tasks, columns, getString("Unassigned")),
        [tasks, columns, getString]
    );

    const resourcesList = React.useMemo(() => Array.from(kpiSummary.byResource.values()), [kpiSummary]);

    // Tasks passing the search/resource/alert filters (status column filter is applied per view).
    const filteredTasks = React.useMemo(() => {
        const query = filters.search.trim().toLowerCase();
        return tasks.filter((task) => {
            if (query && !task.name.toLowerCase().includes(query)) return false;
            if (filters.resourceId && (task.bookableResourceId ?? UNASSIGNED_KEY) !== filters.resourceId) return false;
            if (filters.alertMode !== "all" && task.alertLevel !== filters.alertMode) return false;
            return true;
        });
    }, [tasks, filters.search, filters.resourceId, filters.alertMode]);

    const tasksByStatus = React.useMemo(() => {
        const grouped = new Map<number, IExecutionTask[]>();
        for (const task of filteredTasks) {
            const list = grouped.get(task.statusValue);
            if (list) list.push(task);
            else grouped.set(task.statusValue, [task]);
        }
        return grouped;
    }, [filteredTasks]);

    const handleMoveTask = React.useCallback(
        (taskId: string, targetVal: number): void => {
            if (!Number.isFinite(targetVal)) return;
            const task = tasksRef.current.find((t) => t.id === taskId);
            if (!task || task.statusValue === targetVal) return;

            // Prevent moving tasks with createWorkItemDevOps=true
            if (task.createWorkItemDevOps) {
                setError("Cannot move execution tasks when 'Create DevOps?' is enabled. Please disable it or edit the task directly.");
                return;
            }

            const targetColumn = columnsRef.current.find((c) => c.value === targetVal);
            if (!targetColumn) return;

            setError(null);
            setPending((prev) => ({ ...prev, [taskId]: { value: targetVal, saving: true } }));

            try {
                service.updateTaskStatus(taskId, targetVal);
                setPending((prev) => ({ ...prev, [taskId]: { value: targetVal, saving: false } }));
                setAnnouncement(getString("Task_Moved").replace("{0}", targetColumn.label));
                onRefreshDataset();
                // Safety net: stop overriding the dataset if it never reports the new value.
                timersRef.current.push(window.setTimeout(() => removePending(taskId), PENDING_TTL_MS));
            } catch (err) {
                console.error("[ExecutionTaskBoardApp] Error updating task status:", err);
                removePending(taskId);
                const detail = err instanceof Error ? err.message : String(err);
                const message = getString("Update_Failed").replace("{0}", detail);
                setError(message);
                setAnnouncement(message);
            }
        },
        [service, getString, onRefreshDataset, removePending]
    );

    const handleChangeCompleted = React.useCallback(
        (taskId: string, value: number): void => {
            if (!Number.isFinite(value) || value < 0) return;
            const task = tasksRef.current.find((t) => t.id === taskId);
            if (!task || task.completedWork === value) return;

            setError(null);
            setPendingWork((prev) => ({ ...prev, [taskId]: { value, saving: true } }));

            void (async (): Promise<void> => {
                try {
                    await service.updateTaskCompletedWork(taskId, value);
                    setPendingWork((prev) => ({ ...prev, [taskId]: { value, saving: false } }));
                    onRefreshDataset();
                    timersRef.current.push(window.setTimeout(() => removePendingWork(taskId), PENDING_TTL_MS));
                } catch (err) {
                    console.error("[ExecutionTaskBoardApp] Error updating completed work:", err);
                    removePendingWork(taskId);
                    const detail = err instanceof Error ? err.message : String(err);
                    setError(getString("Update_Work_Failed").replace("{0}", detail));
                }
            })();
        },
        [service, getString, onRefreshDataset, removePendingWork]
    );

    const handleOpenTask = React.useCallback(
        (taskId: string): void => {
            service.openTaskForm(taskId).catch((err: unknown) => {
                console.error("[ExecutionTaskBoardApp] Error opening task form:", err);
                setError(getString("Open_Failed").replace("{0}", err instanceof Error ? err.message : String(err)));
            });
        },
        [service, getString]
    );

    const handleSaveTask = React.useCallback(async (draft: ITaskDraft, taskId?: string): Promise<void> => {
        if (disabled) throw new Error("Task board is read-only");
        await service.saveTask(draft, taskId);
        if (taskId) removePending(taskId);
        setTaskSaved(true);
        setAnnouncement(getString("Task_Saved"));
        setRefreshVersion((value) => value + 1);
        onRefreshDataset();
    }, [disabled, service, getString, onRefreshDataset, removePending]);

    const handleSelectAlertMode = (mode: FilterAlertMode): void => {
        setFilters((prev) => ({ ...prev, alertMode: mode }));
    };

    const handleUpdateFilters = (partial: Partial<IFilterState>): void => {
        setFilters((prev) => ({ ...prev, ...partial }));
    };

    const handleSelectStatus = (statusValue: number | null): void => {
        setFilters((prev) => ({ ...prev, statusValue }));
    };

    const visibleColumns = React.useMemo(
        () => (filters.statusValue === null ? columns : columns.filter((c) => c.value === filters.statusValue)),
        [columns, filters.statusValue]
    );

    // Visible tasks: ordered by column and honouring the status filter. Shared by list view and export.
    const visibleTasks = React.useMemo(
        () => visibleColumns.flatMap((c) => tasksByStatus.get(c.value) ?? EMPTY_TASKS),
        [visibleColumns, tasksByStatus]
    );

    const handleExport = React.useCallback((): void => {
        setError(null);
        exportTasksToExcel(visibleTasks, getString).catch((err: unknown) => {
            console.error("[ExecutionTaskBoardApp] Error exporting to Excel:", err);
            setError(getString("Export_Failed").replace("{0}", err instanceof Error ? err.message : String(err)));
        });
    }, [visibleTasks, getString]);

    const compact = width > 0 && width < COMPACT_WIDTH;
    const showEmpty = !loading && tasks.length === 0;

    return (
        <FluentProvider theme={theme} className={styles.root} style={{ height: `${height}px` }}>
            {version && <div className={styles.versionBadge}>v{version}</div>}
            <KpiHeader
                kpi={kpiSummary}
                activeAlertMode={filters.alertMode}
                selectedStatusValue={filters.statusValue}
                getString={getString}
                onSelectAlertMode={handleSelectAlertMode}
                onSelectStatus={handleSelectStatus}
            />

            <KanbanToolbar
                filters={filters}
                resources={resourcesList}
                viewMode={viewMode}
                viewChangeDisabled={editing}
                exportDisabled={visibleTasks.length === 0}
                getString={getString}
                onUpdateFilters={handleUpdateFilters}
                onClearFilters={() => setFilters(EMPTY_FILTERS)}
                onChangeViewMode={handleChangeViewMode}
                onExport={handleExport}
                onCreateTask={() => setCreateTaskModalOpen(true)}
            />

            {error && (
                <MessageBar intent="error">
                    <MessageBarBody>{error}</MessageBarBody>
                    <MessageBarActions
                        containerAction={
                            <Button
                                appearance="transparent"
                                size="small"
                                icon={<DismissRegular />}
                                aria-label={getString("Dismiss")}
                                onClick={() => setError(null)}
                            />
                        }
                    />
                </MessageBar>
            )}

            {taskSaved && (
                <MessageBar intent="success">
                    <MessageBarBody>{getString("Task_Saved")}</MessageBarBody>
                    <MessageBarActions containerAction={
                        <Button appearance="transparent" size="small" icon={<DismissRegular />} aria-label={getString("Dismiss")}
                            onClick={() => setTaskSaved(false)} />
                    } />
                </MessageBar>
            )}

            {loading && <Spinner size="tiny" labelPosition="after" label={getString("Loading_Tasks")} />}

            {showEmpty && viewMode !== "list" ? (
                <div className={styles.centered}>{getString("No_Records")}</div>
            ) : viewMode === "list" ? (
                <TaskListView
                    tasks={visibleTasks}
                    columns={columns}
                    savingIds={savingIds}
                    locale={locale}
                    getString={getString}
                    service={service}
                    disabled={disabled}
                    loading={loading}
                    initialDraft={{
                        name: "",
                        description: "",
                        targetDate: "",
                        resource: resourcesList.find((resource) => resource.id === filters.resourceId && resource.id !== UNASSIGNED_KEY) ?? null,
                        statusValue: filters.statusValue ?? columns[0]?.value ?? NaN,
                    }}
                    onSaveTask={handleSaveTask}
                    onEditingChange={setEditing}
                    onOpenTask={handleOpenTask}
                    onMoveTask={handleMoveTask}
                    onChangeCompleted={handleChangeCompleted}
                />
            ) : (
                <div className={`${styles.boardScroll} ${compact ? styles.boardScrollCompact : ""}`}>
                    {visibleColumns.map((column) => (
                        <KanbanColumn
                            key={column.value}
                            column={column}
                            tasks={tasksByStatus.get(column.value) ?? EMPTY_TASKS}
                            savingIds={savingIds}
                            compact={compact}
                            locale={locale}
                            getString={getString}
                            onOpenTask={handleOpenTask}
                            onDropTask={handleMoveTask}
                        />
                    ))}
                </div>
            )}

            <div className={styles.srOnly} role="status" aria-live="polite">
                {announcement}
            </div>

            <CreateTaskModal
                open={createTaskModalOpen}
                onClose={() => setCreateTaskModalOpen(false)}
                service={service}
                getString={getString}
                onTaskCreated={() => {
                    setCreateTaskModalOpen(false);
                    onRefreshDataset();
                }}
            />
        </FluentProvider>
    );
};

const EMPTY_TASKS: IExecutionTask[] = [];
