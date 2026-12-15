import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { Dashboard } from "./components/Dashboard";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { canMaintainSnapshots } from "./metrics";

interface ContextInfo {
    entityId?: string;
    entityTypeName?: string;
}

function recordContext(mode: ComponentFramework.Mode): ContextInfo {
    if (!("contextInfo" in mode) || !mode.contextInfo || typeof mode.contextInfo !== "object") return {};
    const info = mode.contextInfo as ContextInfo;
    return {
        entityId: typeof info.entityId === "string" ? info.entityId : "",
        entityTypeName: typeof info.entityTypeName === "string" ? info.entityTypeName : "",
    };
}

function localeOf(languageId: number): string {
    if (languageId === 3082) return "es-ES";
    if (languageId === 1033) return "en-US";
    return typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
}

export class EvmDashboard implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const info = recordContext(context.mode);
        const utils = context.utils as ComponentFramework.Utility & {
            hasEntityPrivilege?: (entityName: string, privilegeType: number, privilegeDepth: number) => boolean;
        };
        const canSave = typeof utils.hasEntityPrivilege === "function"
            ? canMaintainSnapshots(utils.hasEntityPrivilege.bind(utils))
            : true;
        const language = context.userSettings.languageId ?? 1033;
        return React.createElement(Dashboard, {
            projectId: (info.entityId ?? "").replace(/[{}]/g, "").toLowerCase(),
            entityName: (info.entityTypeName ?? "").toLowerCase(),
            webAPI: context.webAPI,
            getString: this.getString,
            canSave,
            disabled: context.mode.isControlDisabled,
            locale: localeOf(language),
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}
