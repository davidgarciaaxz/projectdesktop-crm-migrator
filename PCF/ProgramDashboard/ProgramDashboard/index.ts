import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { isGuid } from "./api";
import { Dashboard } from "./components/Dashboard";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { DashboardMode } from "./models";

interface ContextInfo {
    entityId?: string;
    entityTypeName?: string;
}

interface Target {
    /** null = any table other than axz_program / axz_portfolio. */
    mode: DashboardMode | null;
    /** Empty for a new unsaved record. */
    id: string;
}

/** Mode from the table of the form (contextInfo.entityTypeName) and the id of the record (contextInfo.entityId). */
function targetOf(mode: ComponentFramework.Mode): Target {
    if (!("contextInfo" in mode) || !mode.contextInfo || typeof mode.contextInfo !== "object") return { mode: null, id: "" };
    const info = mode.contextInfo as ContextInfo;
    const id = typeof info.entityId === "string" ? info.entityId.replace(/[{}]/g, "").toLowerCase() : "";
    const entity = typeof info.entityTypeName === "string" ? info.entityTypeName.toLowerCase() : "";
    const dashboardMode: DashboardMode | null = entity === "axz_program" ? "program" : entity === "axz_portfolio" ? "portfolio" : null;
    return { mode: dashboardMode, id: isGuid(id) ? id : "" };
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

    private readonly openProgram = (programId: string): void => {
        this.context.navigation.openForm({ entityName: "axz_program", entityId: programId }).catch((error: unknown) => {
            console.warn(`ProgramDashboard: could not open the program form: ${error instanceof Error ? error.message : String(error)}`);
        });
    };

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const language = context.userSettings.languageId ?? 1033;
        const target = targetOf(context.mode);
        return React.createElement(Dashboard, {
            mode: target.mode,
            recordId: target.id,
            webAPI: context.webAPI,
            getString: this.getString,
            locale: localeOf(language),
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            onOpenProject: this.openProject,
            onOpenProgram: this.openProgram,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}
