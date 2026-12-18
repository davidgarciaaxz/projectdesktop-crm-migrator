import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ForecastApp } from "./src/components/ForecastApp";

export class ProjectFinancialForecast implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    public init(context: ComponentFramework.Context<IInputs>): void {
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        const mode = context.mode as ComponentFramework.Mode & { contextInfo?: { entityId?: string } };
        return React.createElement(ForecastApp, {
            projectId: (mode.contextInfo?.entityId ?? "").replace(/[{}]/g, ""),
            webAPI: context.webAPI,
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
        // Nothing to release.
    }
}
