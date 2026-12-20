import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { TeamSkillsExplorerView } from "./components/TeamSkillsExplorer";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { DEFAULT_FREE_CAPACITY_THRESHOLD } from "./logic/filters";
import { DEFAULT_EXPERT_LEVEL } from "./logic/matrix";

const DEFAULT_CATEGORY_CODES = "IS,IJ,OP";

const PAGE_SIZE = 5000;

function localeOf(languageId: number): string {
    if (languageId === 3082) return "es-ES";
    if (languageId === 1033) return "en-US";
    return typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
}

export class TeamSkillsExplorer implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);
    // The id list keeps its identity while the view returns the same resources, so the data is not reloaded on every updateView.
    private resourceIds: string[] = [];
    private idsKey = "";

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
        context.parameters.resources.paging.setPageSize(PAGE_SIZE);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const dataset = context.parameters.resources;
        // Each loaded page triggers a new updateView, which asks for the next one until the view is complete.
        if (!dataset.loading && dataset.paging.hasNextPage) dataset.paging.loadNextPage();
        const datasetReady = !dataset.loading && !dataset.paging.hasNextPage;
        if (datasetReady) {
            const key = dataset.sortedRecordIds.join("|");
            if (key !== this.idsKey) {
                this.idsKey = key;
                this.resourceIds = dataset.sortedRecordIds.map((id) => id.replace(/[{}]/g, "").toLowerCase());
            }
        }
        const expertRaw = context.parameters.expertLevel?.raw;
        const expertLevel = expertRaw !== null && expertRaw !== undefined && expertRaw >= 1 ? expertRaw : DEFAULT_EXPERT_LEVEL;
        const thresholdRaw = context.parameters.freeCapacityThreshold?.raw;
        const freeCapacityThreshold = thresholdRaw !== null && thresholdRaw !== undefined && thresholdRaw >= 1 && thresholdRaw <= 100
            ? thresholdRaw
            : DEFAULT_FREE_CAPACITY_THRESHOLD;
        const language = context.userSettings.languageId ?? 1033;
        return React.createElement(TeamSkillsExplorerView, {
            resourceIds: this.resourceIds,
            datasetReady,
            categoryCodes: context.parameters.categoryCodes?.raw ?? DEFAULT_CATEGORY_CODES,
            expertLevel,
            freeCapacityThreshold,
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
