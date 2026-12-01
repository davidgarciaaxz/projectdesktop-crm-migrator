import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { IExecutionTask, IKanbanColumn } from "./models/KanbanModels";
import { ExecutionTaskService } from "./services/ExecutionTaskService";
import { mapRecordToTask, reuseUnchangedTasks } from "./services/TaskMapper";
import { sameColumns } from "./services/ColumnService";
import { ExecutionTaskBoardApp } from "./components/ExecutionTaskBoardApp";
import { getParentRecord } from "./utils/parentRecord";
import {
    DEFAULT_HEIGHT,
    DEFAULT_LOCALE,
    ENTITY_NAME,
    FALLBACK_STATUS_COLUMNS,
    FIELDS,
    LOCALES,
    PAGE_SIZE,
    PCF_VERSION,
} from "./config/constants";

console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Module loaded`);

export class ExecutionTaskBoard implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private service!: ExecutionTaskService;
    private notifyOutputChanged!: () => void;
    private destroyed = false;

    /** Choice options loaded from metadata; empty until loaded (or if loading fails). */
    private metadataColumns: IKanbanColumn[] = [];
    private columns: IKanbanColumn[] = FALLBACK_STATUS_COLUMNS;
    private tasks: IExecutionTask[] = [];

    // Stable callbacks so the React tree does not see new props on every updateView.
    private readonly getString = (key: string): string => this.context.resources.getString(key);
    private readonly refreshDataset = (): void => {
        try {
            this.context.parameters.tasksDataset.refresh();
        } catch (e) {
            console.warn("[ExecutionTaskBoard] Error refreshing dataset:", e);
        }
    };

    public init(
        context: ComponentFramework.Context<IInputs>,
        notifyOutputChanged?: () => void
    ): void {
        console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Initializing...`);
        this.context = context;
        this.notifyOutputChanged = notifyOutputChanged ?? (() => undefined);
        this.service = new ExecutionTaskService(context.webAPI, context.navigation, () => getParentRecord(this.context.mode, window.location.href));
        context.mode.trackContainerResize(true);
        context.parameters.tasksDataset.paging.setPageSize(PAGE_SIZE);
        this.loadStatusColumns(context);
        console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Initialized successfully`);
    }

    private loadStatusColumns(context: ComponentFramework.Context<IInputs>): void {
        // Status columns are now dynamically generated from stateItemId values in data.
        // Use fallback columns only as initial defaults.
        if (this.destroyed) return;
        this.metadataColumns = FALLBACK_STATUS_COLUMNS;
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const dataset = context.parameters.tasksDataset;

        console.log(`[ExecutionTaskBoard v${PCF_VERSION}] updateView - dataset.loading=${dataset.loading}, hasNextPage=${dataset.paging.hasNextPage}, recordCount=${dataset.sortedRecordIds.length}`);

        // Load remaining pages (records accumulate in the dataset).
        if (!dataset.loading && dataset.paging.hasNextPage) {
            console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Loading next page...`);
            dataset.paging.loadNextPage();
        }

        const baseColumns = this.metadataColumns.length > 0 ? this.metadataColumns : FALLBACK_STATUS_COLUMNS;
        const hasRecords = dataset.sortedRecordIds.length > 0;

        if (hasRecords) {
            console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Dataset has ${dataset.sortedRecordIds.length} records:`, dataset.sortedRecordIds);
            console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Records available:`, Object.keys(dataset.records).length);
        }

        // Keep the previous board while the dataset is reloading and momentarily empty.
        if (!(dataset.loading && !hasRecords && this.tasks.length > 0)) {
            const now = new Date();
            const unnamed = this.getString("Unnamed_Task");
            const mapped: IExecutionTask[] = [];
            for (const recordId of dataset.sortedRecordIds) {
                const record = dataset.records[recordId];
                if (record) {
                    console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Processing record ${recordId}`, { name: record.getValue(FIELDS.name), stateItem: record.getValue(FIELDS.stateItem) });
                    const task = mapRecordToTask(record, baseColumns, unnamed, now);
                    mapped.push(task);
                } else {
                    console.warn(`[ExecutionTaskBoard v${PCF_VERSION}] Record ${recordId} not found in dataset.records`);
                }
            }
            console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Mapped ${mapped.length} tasks from ${dataset.sortedRecordIds.length} records`);
            this.tasks = reuseUnchangedTasks(this.tasks, mapped);

            // Statuses present in the data but missing from the options still get a column.
            const known = new Set(baseColumns.map((c) => c.value));
            const extra: IKanbanColumn[] = [];
            for (const task of this.tasks) {
                if (!known.has(task.statusValue)) {
                    known.add(task.statusValue);
                    extra.push({ value: task.statusValue, label: task.statusLabel });
                }
            }
            const nextColumns = extra.length > 0 ? [...baseColumns, ...extra] : baseColumns;
            if (!sameColumns(this.columns, nextColumns)) {
                console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Columns changed. New columns:`, nextColumns);
                this.columns = nextColumns;
            }
        } else {
            console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Skipping update - dataset is reloading`);
        }

        const height = Number(context.mode.allocatedHeight);
        const width = Number(context.mode.allocatedWidth);

        console.log(`[ExecutionTaskBoard v${PCF_VERSION}] Rendering with ${this.tasks.length} tasks, ${this.columns.length} columns`);

        return React.createElement(ExecutionTaskBoardApp, {
            tasks: this.tasks,
            columns: this.columns,
            service: this.service,
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            locale: LOCALES[context.userSettings.languageId] ?? DEFAULT_LOCALE,
            width: Number.isFinite(width) && width > 0 ? width : 0,
            height: Number.isFinite(height) && height > 0 ? height : DEFAULT_HEIGHT,
            loading: dataset.loading || dataset.paging.hasNextPage,
            disabled: context.mode.isControlDisabled,
            getString: this.getString,
            onRefreshDataset: this.refreshDataset,
            version: PCF_VERSION,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        this.destroyed = true;
        this.context.mode.trackContainerResize(false);
    }
}
