import * as React from "react";
import { Button, MessageBar, MessageBarBody, Spinner, Text, tokens } from "@fluentui/react-components";
import { DataService } from "../data/dataService";
import { buildJson } from "../proa/analyzer";
import { downloadJson } from "../proa/download";
import { buildImportRecord } from "../proa/importRecord";
import { IMPORT_ENTITY, STATUS_PENDING } from "../proa/importStatus";
import { buildProaForm, missingFields } from "../proa/projectForm";
import { DuplicateInfo, ProaFileInfo, ProaModel, ProjectForm, Translate } from "../proa/types";
import { DuplicateAlerts } from "./DuplicateAlerts";
import { StepHeader } from "./StepHeader";

export interface IConfirmStepProps {
    t: Translate;
    model: ProaModel;
    fileInfo: ProaFileInfo;
    form: ProjectForm;
    dataService: DataService | null;
    mockReason: string;
    onBack: () => void;
    /** Opens the created record in Dataverse. */
    onOpenRecord: (entityName: string, id: string) => Promise<void>;
    /** Shows the tracking view of the request (used in the test harness, where there is no navigation). */
    onTrack: (importId: string) => void;
}

type Phase = "idle" | "creating" | "attaching" | "queueing" | "opening";

const PHASE_LABEL: Record<Exclude<Phase, "idle">, string> = {
    creating: "Confirm_StepCreating",
    attaching: "Confirm_StepAttaching",
    queueing: "Confirm_StepQueueing",
    opening: "Confirm_StepOpening",
};

const HASH_PREFIX_LENGTH = 12;

function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

const Section: React.FC<{ title: string; rows: [string, string][] }> = ({ title, rows }) => (
    <div
        style={{
            border: `1px solid ${tokens.colorNeutralStroke2}`,
            borderRadius: tokens.borderRadiusMedium,
            padding: tokens.spacingHorizontalM,
            display: "flex",
            flexDirection: "column",
            gap: tokens.spacingVerticalS,
        }}
    >
        <Text weight="semibold">{title}</Text>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1fr) 2fr", gap: tokens.spacingVerticalXS }}>
            {rows.map(([label, value]) => (
                <React.Fragment key={label}>
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                        {label}
                    </Text>
                    <Text size={200} style={{ overflowWrap: "anywhere" }}>
                        {value}
                    </Text>
                </React.Fragment>
            ))}
        </div>
    </div>
);

export const ConfirmStep: React.FC<IConfirmStepProps> = ({
    t,
    model,
    fileInfo,
    form,
    dataService,
    mockReason,
    onBack,
    onOpenRecord,
    onTrack,
}) => {
    const [phase, setPhase] = React.useState<Phase>("idle");
    const [error, setError] = React.useState("");
    /** Id of the record already created as Draft (set when step b or c failed, so a retry does not create another one). */
    const [createdId, setCreatedId] = React.useState<string | null>(null);
    const [duplicates, setDuplicates] = React.useState<DuplicateInfo | null>(null);
    const [duplicatesError, setDuplicatesError] = React.useState("");

    React.useEffect(() => {
        const name = form.name.trim();
        if (!dataService || !name) return undefined;
        let cancelled = false;
        const run = async (): Promise<void> => {
            try {
                const result = await dataService.findDuplicates(name, fileInfo.hash);
                if (!cancelled) setDuplicates(result);
            } catch (e) {
                if (!cancelled) setDuplicatesError(errorMessage(e));
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [dataService, form.name, fileInfo.hash]);

    const busy = phase !== "idle";
    const missing = missingFields(form).map((key) => t(key));
    const limits = form.options.summaryLinks === "skip" ? model.limitsSkip : model.limits;
    const limitsBlocked = limits.errors.length > 0;
    const canCreate = !!dataService && missing.length === 0 && !model.hasErr && !limitsBlocked && !busy;

    const buildPayload = (compact: boolean): string =>
        JSON.stringify(buildJson(model, fileInfo.name, buildProaForm(model, form, fileInfo.hash)), null, compact ? undefined : 1);

    const onDownload = (): void => {
        downloadJson(buildPayload(false), `${form.code.trim() || form.name.trim()}-proa.json`);
    };

    const onCreate = async (): Promise<void> => {
        if (!dataService || !canCreate) return;
        setError("");
        let id = createdId;
        if (!id) {
            setPhase("creating");
            try {
                id = await dataService.createImport(buildImportRecord(model, fileInfo, form, new Date()));
                setCreatedId(id);
            } catch (e) {
                setError(errorMessage(e));
                setPhase("idle");
                return;
            }
        }
        try {
            setPhase("attaching");
            // On a retry, a previous (possibly half-done) note is removed first so the record has exactly one payload.
            if (createdId) await dataService.deletePayloadNotes(id);
            await dataService.attachPayload(id, buildPayload(true));
            setPhase("queueing");
            await dataService.setStatus(id, STATUS_PENDING);
        } catch (e) {
            setError(errorMessage(e));
            setPhase("idle");
            return;
        }
        setPhase("opening");
        if (dataService.isMock) {
            onTrack(id);
            return;
        }
        try {
            await onOpenRecord(IMPORT_ENTITY, id);
        } catch {
            onTrack(id);
        }
    };

    const formatDate = (isoDate: string): string =>
        isoDate ? new Date(`${isoDate}T00:00:00`).toLocaleDateString(t("Review_Locale")) : "";
    const none = t("Checks_None");
    const orNone = (value: string | undefined): string => (value === undefined || value === "" ? none : value);
    const yesNo = (value: boolean): string => (value ? t("Confirm_Yes") : t("Confirm_No"));
    const hash = fileInfo.hash ? `${fileInfo.hash.slice(0, HASH_PREFIX_LENGTH)}…` : none;
    const { stats } = model;

    const projectRows: [string, string][] = [
        [t("Project_Name"), form.name.trim() || none],
        [t("Project_Code"), form.code.trim() || none],
        [t("Project_StartDate"), formatDate(form.startDate) || none],
        [t("Project_Manager"), orNone(form.projectManager?.fullName)],
        [t("Project_TechLead"), orNone(form.technicalLead?.fullName)],
        [t("Project_Calendar"), orNone(form.workHourTemplate?.name)],
        [t("Project_Portfolio"), orNone(form.portfolio?.name)],
    ];
    const fileRows: [string, string][] = [
        [t("File_Name"), fileInfo.name],
        [t("File_Size"), t("File_SizeKb", (fileInfo.sizeBytes / 1024).toFixed(1))],
        [t("File_Hash"), hash],
        [t("Checks_Template"), model.template || none],
    ];
    const contentRows: [string, string][] = [
        [t("Card_Tasks"), String(stats.tasks)],
        [t("Card_Summaries"), String(stats.summ)],
        [t("Card_Milestones"), String(stats.ms)],
        [t("Card_Links"), String(stats.links)],
        [t("Card_Warnings"), String(stats.warn)],
    ];
    const optionRows: [string, string][] = [
        [t("Project_OptMilestones"), yesNo(form.options.milestones)],
        [t("Project_OptNotes"), yesNo(form.options.notesToDescription)],
        [
            t("Project_OptSummaryLinks"),
            form.options.summaryLinks === "skip" ? t("Project_SumLinksSkip") : t("Project_SumLinksImport"),
        ],
    ];

    return (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL }}>
            <StepHeader
                title={t("Step_Confirm")}
                below={missing.length > 0 ? <Text size={200}>{t("Project_Missing", missing.join(", "))}</Text> : undefined}
            >
                <Button disabled={busy || !!createdId} onClick={onBack}>
                    {t("Nav_Back")}
                </Button>
                <Button disabled={busy} onClick={onDownload}>
                    {t("Nav_DownloadJson")}
                </Button>
                <Button appearance="primary" disabled={!canCreate} onClick={() => void onCreate()}>
                    {createdId ? t("Nav_Retry") : t("Nav_Create")}
                </Button>
            </StepHeader>

            {dataService?.isMock && (
                <MessageBar intent="info">
                    <MessageBarBody>{t("Data_MockInfo", mockReason)}</MessageBarBody>
                </MessageBar>
            )}
            {model.hasErr && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Checks_HasErrors")}</MessageBarBody>
                </MessageBar>
            )}
            {limitsBlocked && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Confirm_LimitsBlocked")}</MessageBarBody>
                </MessageBar>
            )}
            {phase !== "idle" && <Spinner size="tiny" label={t(PHASE_LABEL[phase])} labelPosition="after" />}
            {error && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Data_Error", error)}</MessageBarBody>
                </MessageBar>
            )}
            {createdId && !busy && (
                <MessageBar intent="warning">
                    <MessageBarBody>{t("Confirm_RetryHint")}</MessageBarBody>
                </MessageBar>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: tokens.spacingHorizontalL }}>
                <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM }}>
                    <Section title={t("Confirm_SecProject")} rows={projectRows} />
                    <Section title={t("Confirm_SecOptions")} rows={optionRows} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM }}>
                    <Section title={t("Confirm_SecFile")} rows={fileRows} />
                    <Section title={t("Confirm_SecContent")} rows={contentRows} />
                </div>
            </div>

            {duplicatesError && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Data_Error", duplicatesError)}</MessageBarBody>
                </MessageBar>
            )}
            <DuplicateAlerts t={t} duplicates={duplicates} />
        </div>
    );
};
