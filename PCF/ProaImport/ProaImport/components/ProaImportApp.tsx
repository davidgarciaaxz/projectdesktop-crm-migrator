import * as React from "react";
import { FluentProvider, MessageBar, MessageBarBody, Spinner, webLightTheme, tokens } from "@fluentui/react-components";
import { IInputs } from "../generated/ManifestTypes";
import { createDataService, DataServiceResult } from "../data/dataService";
import { IMPORT_ENTITY, STATUS_DRAFT } from "../proa/importStatus";
import { createInitialForm } from "../proa/projectForm";
import { ImportStatus, ProaAnalysis, ProaFileInfo, ProaModel, ProjectForm, Translate } from "../proa/types";
import { StepIndicator } from "./StepIndicator";
import { FileStep } from "./FileStep";
import { ChecksStep } from "./ChecksStep";
import { ProjectStep } from "./ProjectStep";
import { ConfirmStep } from "./ConfirmStep";
import { TrackingView } from "./TrackingView";

export interface IProaImportAppProps {
    context: ComponentFramework.Context<IInputs>;
}

interface ModeWithContextInfo {
    contextInfo?: { entityId?: string; entityTypeName?: string };
}

/** Id of the axz_proaimport record the control is placed on (empty in a new form or in the test harness). */
function readImportId(context: ComponentFramework.Context<IInputs>): string {
    const mode = context.mode as unknown as ModeWithContextInfo | undefined;
    const info = mode?.contextInfo;
    return info?.entityId && info.entityTypeName === IMPORT_ENTITY ? info.entityId : "";
}

function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

export const ProaImportApp: React.FC<IProaImportAppProps> = ({ context }) => {
    const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
    const [fileInfo, setFileInfo] = React.useState<ProaFileInfo | null>(null);
    const [analysis, setAnalysis] = React.useState<ProaAnalysis | null>(null);
    const [form, setForm] = React.useState<ProjectForm | null>(null);
    const [dataResult, setDataResult] = React.useState<DataServiceResult | null>(null);
    const [targetId] = React.useState(() => readImportId(context));
    const [resolved, setResolved] = React.useState(!targetId);
    const [initError, setInitError] = React.useState("");
    const [trackingId, setTrackingId] = React.useState("");
    const [trackingInitial, setTrackingInitial] = React.useState<ImportStatus | null>(null);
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
            let current: ImportStatus | null = null;
            let failure = "";
            if (targetId) {
                try {
                    current = await result.service.getImportStatus(targetId);
                } catch (e) {
                    failure = errorMessage(e);
                }
            }
            if (cancelled) return;
            setDataResult(result);
            // A request that is no longer a Draft is shown in the tracking view instead of the wizard.
            if (current && current.statuscode !== STATUS_DRAFT) {
                setTrackingInitial(current);
                setTrackingId(current.id);
            }
            setInitError(failure);
            setResolved(true);
        };
        void init();
        return () => {
            cancelled = true;
        };
    }, [targetId]);

    const openRecord = React.useCallback(async (entityName: string, entityId: string): Promise<void> => {
        await contextRef.current.navigation.openForm({ entityName, entityId });
    }, []);

    const onTrack = React.useCallback((importId: string): void => {
        setTrackingInitial(null);
        setTrackingId(importId);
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
        if (step === 3) {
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
                    onNext={() => setStep(4)}
                />
            );
        }
        return (
            <ConfirmStep
                t={t}
                model={model}
                fileInfo={fileInfo}
                form={form}
                dataService={dataResult?.service ?? null}
                mockReason={dataResult?.mockReason ?? ""}
                onBack={() => setStep(3)}
                onOpenRecord={openRecord}
                onTrack={onTrack}
            />
        );
    };

    const renderContent = (): React.ReactNode => {
        if (!resolved) return <Spinner size="small" label={t("Track_Loading")} labelPosition="after" />;
        if (trackingId && dataResult) {
            return (
                <TrackingView
                    t={t}
                    dataService={dataResult.service}
                    importId={trackingId}
                    initial={trackingInitial}
                    onOpenRecord={openRecord}
                />
            );
        }
        return (
            <>
                {initError && (
                    <MessageBar intent="error">
                        <MessageBarBody>{t("Data_Error", initError)}</MessageBarBody>
                    </MessageBar>
                )}
                <StepIndicator current={step} t={t} />
                {renderStep()}
            </>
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
                {renderContent()}
            </div>
        </FluentProvider>
    );
};
