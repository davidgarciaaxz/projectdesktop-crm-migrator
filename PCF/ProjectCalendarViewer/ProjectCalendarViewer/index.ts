import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ProjectCalendarDashboard } from "./components/ProjectCalendarDashboard";
import { ProjectCalendarService } from "./services/ProjectCalendarService";
import { CalendarExpansionService } from "./services/CalendarExpansionService";

export class ProjectCalendarViewer implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private service: ProjectCalendarService;
    private expansionService: CalendarExpansionService;

    public init(context: ComponentFramework.Context<IInputs>): void {
        context.mode.trackContainerResize(true);
        this.expansionService = new CalendarExpansionService();
        this.service = new ProjectCalendarService(context.webAPI, this.expansionService);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        const mode = context.mode as ComponentFramework.Mode & { contextInfo?: { entityId?: string; entityTypeName?: string } };
        const contextInfo = mode.contextInfo ?? {};
        return React.createElement(ProjectCalendarDashboard, {
            projectId: (contextInfo.entityId ?? "").replace(/[{}]/g, ""),
            entityTypeName: contextInfo.entityTypeName ?? "",
            nativeCalendarTabName: (context.parameters.nativeCalendarTabName.raw ?? "").trim(),
            service: this.service,
            getString: (key: string) => context.resources.getString(key),
            locale: (context.userSettings.languageId & 1023) === 10 ? "es-ES" : "en-US",
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            width: context.mode.allocatedWidth,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        this.expansionService.clear();
    }
}
