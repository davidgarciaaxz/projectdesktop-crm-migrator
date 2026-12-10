import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ProgressBarsControl, IProgressBarsControlProps } from "./components/ProgressBarsControl";
import * as React from "react";
import { Theme, webLightTheme } from "@fluentui/react-components";

interface IValueMapping {
    value: keyof IInputs;
    label: keyof IInputs;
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
        const valueMappings: IValueMapping[] = [
            { value: "value1", label: "label1" },
            { value: "value2", label: "label2" },
            { value: "value3", label: "label3" },
            { value: "value4", label: "label4" },
            { value: "value5", label: "label5" },
        ];

        const barData: IBarData[] = [];
        for (const mapping of valueMappings) {
            const field = context.parameters[mapping.value] as ComponentFramework.PropertyTypes.NumberProperty | undefined;
            const labelField = context.parameters[mapping.label] as ComponentFramework.PropertyTypes.StringProperty | undefined;
            const logicalName = field?.attributes?.LogicalName;
            // A bar is drawn only when the property is bound to a column on the form
            if (typeof logicalName === "string" && logicalName !== "") {
                const customLabel = labelField?.raw;
                const displayName = field?.attributes?.DisplayName;
                let label = logicalName;
                if (typeof customLabel === "string" && customLabel.trim() !== "") {
                    label = customLabel;
                } else if (typeof displayName === "string" && displayName !== "") {
                    label = displayName;
                }
                const value = typeof field?.raw === "number" ? field.raw : null;
                barData.push({ label, value });
            }
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const amberThresholdRaw: any = context.parameters.amberThreshold?.raw;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const redThresholdRaw: any = context.parameters.redThreshold?.raw;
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
