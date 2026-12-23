import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { Viewer } from "./components/Viewer";
import { IInputs, IOutputs } from "./generated/ManifestTypes";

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

/** Create privilege on axz_projectbaseline at any depth (hasEntityPrivilege checks one depth). Unknown = allowed: Dataverse still checks on save. */
function canCreateBaselines(context: ComponentFramework.Context<IInputs>): boolean {
    const utils = context.utils as { hasEntityPrivilege?: (entity: string, type: number, depth: number) => boolean };
    const check = utils.hasEntityPrivilege;
    if (typeof check !== "function") return true;
    const create = 1;
    return [0, 1, 2, 3].some((depth) => {
        try { return check.call(utils, "axz_projectbaseline", create, depth); } catch { return false; }
    });
}

export class BaselineViewer implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    public init(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.context = context;
        const info = recordContext(context.mode);
        const language = context.userSettings.languageId ?? 1033;
        return React.createElement(Viewer, {
            projectId: (info.entityId ?? "").replace(/[{}]/g, "").toLowerCase(),
            entityName: (info.entityTypeName ?? "").toLowerCase(),
            webAPI: context.webAPI,
            getString: this.getString,
            locale: localeOf(language),
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
            canCreate: canCreateBaselines(context),
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}
