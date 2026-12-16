import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { Dashboard } from "./components/Dashboard";
import { ProjectItem } from "./components/ProjectList";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { dayKey, num, todayKey } from "./util";

const PAGE_SIZE = 250;
const MAX_PROJECTS = 5000;

function localeOf(languageId: number): string {
    if (languageId === 3082) return "es-ES";
    if (languageId === 1033) return "en-US";
    return typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
}

export class ScheduleDashboard implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
        context.parameters.projects.paging.setPageSize(PAGE_SIZE);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const dataset = context.parameters.projects;
        const count = dataset.sortedRecordIds.length;
        const hasMore = dataset.paging.hasNextPage && count < MAX_PROJECTS;
        // Each loaded page triggers a new updateView, which asks for the next one until the view is complete.
        if (!dataset.loading && hasMore) dataset.paging.loadNextPage();
        const projects: ProjectItem[] = dataset.sortedRecordIds.slice(0, MAX_PROJECTS).map((id) => {
            const row = dataset.records[id];
            return {
                id: row.getRecordId().replace(/[{}]/g, "").toLowerCase(),
                name: row.getFormattedValue("msdyn_subject") || "",
                finish: finishKey(row.getValue("msdyn_finish")),
                lastCpi: numberOf(row, "axz_lastcpi"),
                lastSpi: numberOf(row, "axz_lastspi"),
                lastCutoff: finishKey(row.getValue("axz_lastcutoffdate")),
            };
        });
        const language = context.userSettings.languageId ?? 1033;
        return React.createElement(Dashboard, {
            projects,
            loadingProjects: dataset.loading || hasMore,
            webAPI: context.webAPI,
            navigation: context.navigation,
            getString: this.getString,
            locale: localeOf(language),
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            width: context.mode.allocatedWidth,
            height: context.mode.allocatedHeight,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}

/** Numeric view column, or null when the view does not include it or it is empty. */
function numberOf(row: ComponentFramework.PropertyHelper.DataSetApi.EntityRecord, column: string): number | null {
    return num(row.getValue(column));
}

/** Raw dataset value (Date or ISO string) as a local calendar day, or null when empty. */
function finishKey(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : todayKey(value);
    return dayKey(value);
}
