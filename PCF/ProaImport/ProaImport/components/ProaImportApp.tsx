import * as React from "react";
import { FluentProvider, webLightTheme, tokens } from "@fluentui/react-components";
import { IInputs } from "../generated/ManifestTypes";
import { createDataService, DataServiceResult } from "../data/dataService";
import { createInitialForm } from "../proa/projectForm";
import { ProaAnalysis, ProaFileInfo, ProaModel, ProjectForm, Translate } from "../proa/types";
import { StepIndicator } from "./StepIndicator";
import { FileStep } from "./FileStep";
import { ChecksStep } from "./ChecksStep";
import { ProjectStep } from "./ProjectStep";

export interface IProaImportAppProps {
    context: ComponentFramework.Context<IInputs>;
}

export const ProaImportApp: React.FC<IProaImportAppProps> = ({ context }) => {
    const [step, setStep] = React.useState<1 | 2 | 3>(1);
    const [fileInfo, setFileInfo] = React.useState<ProaFileInfo | null>(null);
    const [analysis, setAnalysis] = React.useState<ProaAnalysis | null>(null);
    const [form, setForm] = React.useState<ProjectForm | null>(null);
    const [dataResult, setDataResult] = React.useState<DataServiceResult | null>(null);
    const contextRef = React.useRef(context);
    const resources = context.resources;
    const t = React.useCallback<Translate>(
        (key, ...params) =>
            params.reduce<string>((s, p, i) => s.split(`{${i}}`).join(String(p)), resources.getString(key)),
        [resources],
    );
    const model: ProaModel | null = analysis ? analysis.model : null;

    React.useEffect(() => {
        let cancelled = false;
        const init = async (): Promise<void> => {
            const result = await createDataService(contextRef.current);
            if (!cancelled) setDataResult(result);
        };
        void init();
        return () => {
            cancelled = true;
        };
    }, []);

    const onAnalyzed = (info: ProaFileInfo | null, result: ProaAnalysis | null): void => {
        setFileInfo(info);
        setAnalysis(result);
        setForm(result?.model ? createInitialForm(result.model) : null);
    };

    const onFormChange = React.useCallback((updater: (f: ProjectForm) => ProjectForm): void => {
        setForm((prev) => (prev ? updater(prev) : prev));
    }, []);

    const renderStep = (): React.ReactNode => {
        if (step === 1 || !model || !fileInfo) {
            return (
                <FileStep
                    t={t}
                    fileInfo={fileInfo}
                    analysis={analysis}
                    onAnalyzed={onAnalyzed}
                    onNext={() => setStep(2)}
                />
            );
        }
        if (step === 2 || !form) {
            return <ChecksStep t={t} model={model} fileInfo={fileInfo} onBack={() => setStep(1)} onNext={() => setStep(3)} />;
        }
        return (
            <ProjectStep
                t={t}
                model={model}
                fileInfo={fileInfo}
                form={form}
                dataService={dataResult?.service ?? null}
                mockReason={dataResult?.mockReason ?? ""}
                onChange={onFormChange}
                onBack={() => setStep(2)}
            />
        );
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
                {renderStep()}
            </div>
        </FluentProvider>
    );
};
