import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { BudgetViewerView } from "./components/BudgetViewerView";
import { BudgetService } from "./services/BudgetService";

/** Read-only budget panel of the project: versions, cost lines, actuals, forecast, variance and the EVM baseline BAC. */
export class BudgetViewer implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private service!: BudgetService;
    private context!: ComponentFramework.Context<IInputs>;
    /** Stable function (the table rows are memoized): always reads the latest context. */
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    public init(context: ComponentFramework.Context<IInputs>): void {
        context.mode.trackContainerResize(true);
        this.context = context;
        this.service = new BudgetService(context.webAPI);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const mode = context.mode as ComponentFramework.Mode & { contextInfo?: { entityId?: string; entityTypeName?: string } };
        const contextInfo = mode.contextInfo ?? {};
        return React.createElement(BudgetViewerView, {
            projectId: (contextInfo.entityId ?? "").replace(/[{}]/g, "").toLowerCase(),
            service: this.service,
            getString: this.getString,
            locale: (context.userSettings.languageId & 1023) === 10 ? "es-ES" : "en-US",
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            width: context.mode.allocatedWidth,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // Nothing to release: the view is unmounted by the platform.
    }
}
