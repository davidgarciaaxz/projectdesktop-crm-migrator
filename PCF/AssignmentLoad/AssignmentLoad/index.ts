import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { AssignmentLoadView } from "./components/AssignmentLoadView";
import { AssignmentLoadService } from "./services/AssignmentLoadService";
import { CalendarExpansionService } from "./services/CalendarExpansionService";
import { DEFAULT_WEEKS, normalizeWeeks } from "./matrix/matrix";

/** Read-only resource x week matrix of the project team: load in this and other projects against each resource calendar. */
export class AssignmentLoad implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private expansionService: CalendarExpansionService;
    private service: AssignmentLoadService;

    public init(context: ComponentFramework.Context<IInputs>): void {
        context.mode.trackContainerResize(true);
        this.expansionService = new CalendarExpansionService();
        this.service = new AssignmentLoadService(context.webAPI, this.expansionService);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        const mode = context.mode as ComponentFramework.Mode & { contextInfo?: { entityId?: string; entityTypeName?: string } };
        const contextInfo = mode.contextInfo ?? {};
        return React.createElement(AssignmentLoadView, {
            projectId: (contextInfo.entityId ?? "").replace(/[{}]/g, "").toLowerCase(),
            service: this.service,
            getString: (key: string) => context.resources.getString(key),
            locale: (context.userSettings.languageId & 1023) === 10 ? "es-ES" : "en-US",
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            width: context.mode.allocatedWidth,
            initialWeeks: normalizeWeeks(context.parameters.weeks?.raw ?? DEFAULT_WEEKS),
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        this.service.clear();
    }
}
