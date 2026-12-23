import { Theme, webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import { Viewer } from "./components/Viewer";
import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { maxValueOf } from "./util";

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

export class ProjectBilling implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private context!: ComponentFramework.Context<IInputs>;
    private readonly getString = (key: string): string => this.context.resources.getString(key);

    /** Opens a record in the form of the app (the milestone of a row). */
    private readonly openRecord = (entityName: string, entityId: string): void => {
        void this.context.navigation.openForm({ entityName, entityId });
    };

    /** MaxValue of a column from the metadata, to know the scale of msdyn_progress. Null when it cannot be read. */
    private readonly readMaxValue = async (entityName: string, attribute: string): Promise<number | null> => {
        const metadata = (await this.context.utils.getEntityMetadata(entityName, [attribute])) as unknown;
        return maxValueOf(metadata, attribute);
    };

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
            openRecord: this.openRecord,
            readMaxValue: this.readMaxValue,
        });
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // The React tree is released by the host.
    }
}
