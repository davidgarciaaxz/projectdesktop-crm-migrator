import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ProjectHubView } from "./components/ProjectHubView";
import { HubService } from "./services/HubService";
import { formNavigator } from "./services/navigation";

/** Project home panel: one tile per area with its key figure and traffic light; a click opens the tab of the form. */
export class ProjectHub implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private service!: HubService;
    private context!: ComponentFramework.Context<IInputs>;
    /** Stable function: always reads the latest context. */
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    public init(context: ComponentFramework.Context<IInputs>): void {
        context.mode.trackContainerResize(true);
        this.context = context;
        this.service = new HubService(context.webAPI);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const mode = context.mode as ComponentFramework.Mode & { contextInfo?: { entityId?: string; entityTypeName?: string } };
        const contextInfo = mode.contextInfo ?? {};
        return React.createElement(ProjectHubView, {
            projectId: (contextInfo.entityId ?? "").replace(/[{}]/g, "").toLowerCase(),
            service: this.service,
            getString: this.getString,
            locale: (context.userSettings.languageId & 1023) === 10 ? "es-ES" : "en-US",
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            width: context.mode.allocatedWidth,
            tabMap: context.parameters.tabMap?.raw ?? "",
            summaryTab: context.parameters.summaryTab?.raw ?? "",
            hiddenTiles: context.parameters.hiddenTiles?.raw ?? "",
            navigator: formNavigator,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // Nothing to release: the view is unmounted by the platform.
    }
}
