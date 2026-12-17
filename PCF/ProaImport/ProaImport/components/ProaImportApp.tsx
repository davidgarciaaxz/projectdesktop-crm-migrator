import * as React from "react";
import { FluentProvider, webLightTheme, tokens } from "@fluentui/react-components";
import { IInputs } from "../generated/ManifestTypes";
import { ProaAnalysis, ProaFileInfo, ProaModel, Translate } from "../proa/types";
import { StepIndicator } from "./StepIndicator";
import { FileStep } from "./FileStep";
import { ChecksStep } from "./ChecksStep";

export interface IProaImportAppProps {
    context: ComponentFramework.Context<IInputs>;
}

export const ProaImportApp: React.FC<IProaImportAppProps> = ({ context }) => {
    const [step, setStep] = React.useState<1 | 2>(1);
    const [fileInfo, setFileInfo] = React.useState<ProaFileInfo | null>(null);
    const [analysis, setAnalysis] = React.useState<ProaAnalysis | null>(null);
    const resources = context.resources;
    const t = React.useCallback<Translate>(
        (key, ...params) =>
            params.reduce<string>((s, p, i) => s.split(`{${i}}`).join(String(p)), resources.getString(key)),
        [resources],
    );
    const model: ProaModel | null = analysis ? analysis.model : null;

    const onAnalyzed = (info: ProaFileInfo | null, result: ProaAnalysis | null): void => {
        setFileInfo(info);
        setAnalysis(result);
    };

    return (
        <FluentProvider theme={webLightTheme} style={{ width: "100%" }}>
            <div
                style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: tokens.spacingHorizontalL,
                    background: tokens.colorNeutralBackground1,
                    color: tokens.colorNeutralForeground1,
                    fontFamily: tokens.fontFamilyBase,
                    fontSize: tokens.fontSizeBase300,
                }}
            >
                <StepIndicator current={step} t={t} />
                {step === 1 || !model || !fileInfo ? (
                    <FileStep
                        t={t}
                        fileInfo={fileInfo}
                        analysis={analysis}
                        onAnalyzed={onAnalyzed}
                        onNext={() => setStep(2)}
                    />
                ) : (
                    <ChecksStep t={t} model={model} fileInfo={fileInfo} onBack={() => setStep(1)} />
                )}
            </div>
        </FluentProvider>
    );
};
