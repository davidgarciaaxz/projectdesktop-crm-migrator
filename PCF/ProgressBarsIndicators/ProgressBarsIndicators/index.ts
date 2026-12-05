import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ProgressBarsControl, IProgressBarsControlProps } from "./components/ProgressBarsControl";
import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";

interface IFieldMapping {
    campo: keyof IInputs;
    etiqueta: keyof IInputs;
}

interface IBarData {
    label: string;
    value: number | null;
}

export class ProgressBarsIndicators implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private notifyOutputChanged: () => void;

    public init(context: ComponentFramework.Context<IInputs>, notifyOutputChanged: () => void): void {
        this.notifyOutputChanged = notifyOutputChanged;
        context.mode.trackContainerResize(true);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        const fields: IFieldMapping[] = [
            { campo: "campo1", etiqueta: "etiqueta1" },
            { campo: "campo2", etiqueta: "etiqueta2" },
            { campo: "campo3", etiqueta: "etiqueta3" },
            { campo: "campo4", etiqueta: "etiqueta4" },
            { campo: "campo5", etiqueta: "etiqueta5" },
        ];

        const barData: IBarData[] = [];
        for (const f of fields) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const field: any = context.parameters[f.campo];
            // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
            const attrs = field?.attributes;
            if (attrs) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const labelField: any = context.parameters[f.etiqueta];
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
                const customLabel = labelField?.raw;
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
                const displayName = attrs.DisplayName ?? "";
                // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
                const label = typeof customLabel === "string" && customLabel ? customLabel : displayName;
                // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment
                const value = typeof field.raw === "number" ? field.raw : null;
                // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
                barData.push({ label, value });
            }
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const amberThresholdRaw: any = context.parameters.umbralAmbar?.raw;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const redThresholdRaw: any = context.parameters.umbralRojo?.raw;
        const amberThreshold = typeof amberThresholdRaw === "number" ? amberThresholdRaw : 70;
        const redThreshold = typeof redThresholdRaw === "number" ? redThresholdRaw : 100;

        const props: IProgressBarsControlProps = {
            bars: barData,
            amberThreshold,
            redThreshold,
            disabled: context.mode.isControlDisabled,
            masked: context.parameters.host.security?.readable === false,
            theme: (context.fluentDesignLanguage?.tokenTheme as Theme | undefined) ?? webLightTheme,
        };

        return React.createElement(ProgressBarsControl, props);
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        // nada que liberar
    }
}
