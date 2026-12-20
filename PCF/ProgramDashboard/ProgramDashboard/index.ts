import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { isGuid } from "./api";
import { Dashboard } from "./components/Dashboard";
import { IInputs, IOutputs } from "./generated/ManifestTypes";

interface ContextInfo {
    entityId?: string;
}

function recordId(mode: ComponentFramework.Mode): string {
    if (!("contextInfo" in mode) || !mode.contextInfo || typeof mode.contextInfo !== "object") return "";
    const info = mode.contextInfo as ContextInfo;
    const id = typeof info.entityId === "string" ? info.entityId.replace(/[{}]/g, "").toLowerCase() : "";
    return isGuid(id) ? id : "";
}

function localeOf(languageId: number): string {
    if (languageId === 3082) return "es-ES";
    if (languageId === 1033) return "en-US";
    return typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
}

export class ProgramDashboard implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    private readonly openProject = (projectId: string): void => {
        this.context.navigation.openForm({ entityName: "msdyn_project", entityId: projectId }).catch((error: unknown) => {
            console.warn(`ProgramDashboard: could not open the project form: ${error instanceof Error ? error.message : String(error)}`);
        });
    };

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const language = context.userSettings.languageId ?? 1033;
        return React.createElement(Dashboard, {
            programId: recordId(context.mode),
            webAPI: context.webAPI,
            getString: this.getString,
            locale: localeOf(language),
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            onOpenProject: this.openProject,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}
