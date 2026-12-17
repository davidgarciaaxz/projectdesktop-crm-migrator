import * as React from "react";
import {
    Button,
    Dropdown,
    Field,
    Input,
    MessageBar,
    MessageBarBody,
    Option,
    Radio,
    RadioGroup,
    Spinner,
    Switch,
    Text,
    Textarea,
    Tooltip,
    tokens,
} from "@fluentui/react-components";
import { DataService } from "../data/dataService";
import { buildJson } from "../proa/analyzer";
import { downloadJson } from "../proa/download";
import { CODE_PATTERN, DEFAULT_TEMPLATE_NAME, missingFields } from "../proa/projectForm";
import { DuplicateInfo, NamedRef, ProaFileInfo, ProaModel, ProjectForm, Translate, UserRef } from "../proa/types";
import { UserPicker } from "./UserPicker";

export interface IProjectStepProps {
    t: Translate;
    model: ProaModel;
    fileInfo: ProaFileInfo;
    form: ProjectForm;
    dataService: DataService | null;
    onChange: (updater: (form: ProjectForm) => ProjectForm) => void;
    onBack: () => void;
}

interface LoginLookup {
    login: string;
    found: boolean;
}

const NARROW_WIDTH = 700;
const DUPLICATE_DEBOUNCE_MS = 500;
const FULL_ROW: React.CSSProperties = { gridColumn: "1 / -1" };

function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

function fichaValue(ficha: Record<string, string>, pattern: RegExp): string {
    const key = Object.keys(ficha).find((k) => pattern.test(k));
    return key ? ficha[key] : "";
}

function useIsNarrow(ref: React.RefObject<HTMLDivElement>): boolean {
    const [narrow, setNarrow] = React.useState(false);
    React.useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const update = (): void => setNarrow(el.clientWidth < NARROW_WIDTH);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref]);
    return narrow;
}

export const ProjectStep: React.FC<IProjectStepProps> = ({ t, model, fileInfo, form, dataService, onChange, onBack }) => {
    const { ficha } = model;
    const containerRef = React.useRef<HTMLDivElement>(null);
    const narrow = useIsNarrow(containerRef);
    const entryForm = React.useRef(form).current;
    const firstDuplicateCheck = React.useRef(true);

    const [templates, setTemplates] = React.useState<NamedRef[]>([]);
    const [loadingTemplates, setLoadingTemplates] = React.useState(false);
    const [managerLookup, setManagerLookup] = React.useState<LoginLookup | null>(null);
    const [leadLookup, setLeadLookup] = React.useState<LoginLookup | null>(null);
    const [duplicates, setDuplicates] = React.useState<DuplicateInfo | null>(null);
    const [duplicatesError, setDuplicatesError] = React.useState("");
    const [errors, setErrors] = React.useState<string[]>([]);

    const addError = React.useCallback((message: string): void => {
        setErrors((prev) => (prev.includes(message) ? prev : [...prev, message]));
    }, []);

    const update = (patch: Partial<ProjectForm>): void => onChange((f) => ({ ...f, ...patch }));

    React.useEffect(() => {
        if (!dataService) return undefined;
        let cancelled = false;
        const run = async (): Promise<void> => {
            setLoadingTemplates(true);
            try {
                const list = await dataService.getWorkHourTemplates();
                if (cancelled) return;
                setTemplates(list);
                const preferred = list.find((x) => x.name === DEFAULT_TEMPLATE_NAME);
                if (preferred) onChange((f) => (f.workHourTemplate ? f : { ...f, workHourTemplate: preferred }));
            } catch (e) {
                if (!cancelled) addError(errorMessage(e));
            } finally {
                if (!cancelled) setLoadingTemplates(false);
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [dataService, onChange, addError]);

    React.useEffect(() => {
        if (!dataService) return undefined;
        let cancelled = false;
        const resolve = async (
            login: string,
            alreadySet: boolean,
            setLookup: (lookup: LoginLookup) => void,
            assign: (f: ProjectForm, user: UserRef) => ProjectForm,
        ): Promise<void> => {
            if (!login || alreadySet) return;
            try {
                const user = await dataService.findUserByLogin(login);
                if (cancelled) return;
                if (user) onChange((f) => assign(f, user));
                setLookup({ login, found: !!user });
            } catch (e) {
                if (!cancelled) addError(errorMessage(e));
            }
        };
        void resolve(ficha["JEFE DE PROYECTO"] || "", !!entryForm.projectManager, setManagerLookup, (f, u) =>
            f.projectManager ? f : { ...f, projectManager: u },
        );
        void resolve(ficha["RESPONSABLE TECNICO"] || "", !!entryForm.technicalLead, setLeadLookup, (f, u) =>
            f.technicalLead ? f : { ...f, technicalLead: u },
        );
        return () => {
            cancelled = true;
        };
    }, [dataService, onChange, addError, ficha, entryForm]);

    React.useEffect(() => {
        const name = form.name.trim();
        if (!dataService || !name) {
            setDuplicates(null);
            return undefined;
        }
        let cancelled = false;
        const wait = firstDuplicateCheck.current ? 0 : DUPLICATE_DEBOUNCE_MS;
        firstDuplicateCheck.current = false;
        const run = async (): Promise<void> => {
            try {
                const result = await dataService.findDuplicates(name, fileInfo.hash);
                if (cancelled) return;
                setDuplicates(result);
                setDuplicatesError("");
            } catch (e) {
                if (!cancelled) setDuplicatesError(errorMessage(e));
            }
        };
        const timer = window.setTimeout(() => void run(), wait);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [dataService, form.name, fileInfo.hash]);

    const formatDate = (iso: string): string => (iso ? new Date(iso).toLocaleDateString(t("Review_Locale")) : "");

    const loginHint = (lookup: LoginLookup | null): { hint?: string; warning?: string } => {
        if (!lookup) return {};
        return lookup.found ? { hint: t("Project_LoginFound", lookup.login) } : { warning: t("Project_LoginNotFound", lookup.login) };
    };
    const manager = loginHint(managerLookup);
    const lead = loginHint(leadLookup);

    const pickPortfolio = async (): Promise<void> => {
        if (!dataService) return;
        try {
            const picked = await dataService.pickPortfolio();
            if (picked) update({ portfolio: picked });
        } catch (e) {
            addError(errorMessage(e));
        }
    };

    const onDownload = (): void => {
        const json = buildJson(model, fileInfo.name, {
            name: form.name.trim(),
            code: form.code.trim(),
            startDate: form.startDate,
            projectManagerId: form.projectManager?.id ?? "",
            projectManagerLogin: form.projectManager?.login ?? "",
            projectManagerName: form.projectManager?.fullName ?? "",
            technicalLeadId: form.technicalLead?.id ?? "",
            technicalLeadLogin: form.technicalLead?.login ?? "",
            technicalLeadName: form.technicalLead?.fullName ?? "",
            workHourTemplateId: form.workHourTemplate?.id ?? "",
            workHourTemplateName: form.workHourTemplate?.name ?? "",
            portfolioId: form.portfolio?.id ?? "",
            portfolioName: form.portfolio?.name ?? "",
            description: form.description,
            options: form.options,
            fileHash: fileInfo.hash,
        });
        downloadJson(JSON.stringify(json, null, 1), `${form.code.trim() || form.name.trim()}-proa.json`);
    };

    const missing = missingFields(form).map((key) => t(key));
    const codeWarning = form.code.trim() && !CODE_PATTERN.test(form.code.trim()) ? t("Project_CodeFormatWarn") : undefined;
    const ficha1: [string, string][] = [
        ["Project_FichaType", fichaValue(ficha, /^TIPO/)],
        ["Project_FichaSecurity", fichaValue(ficha, /SEGURIDAD/)],
        ["Project_FichaOffer", fichaValue(ficha, /OFERTA/)],
        ["Project_FichaExportDate", formatDate(model.exp)],
        ["Project_FichaExportAuthor", fichaValue(ficha, /AUTOR|EXPORTADO POR|USUARIO/)],
    ];

    return (
        <div ref={containerRef} style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL }}>
            <Text size={500} weight="semibold">
                {t("Project_Title")}
            </Text>

            {dataService?.isMock && (
                <MessageBar intent="info">
                    <MessageBarBody>{t("Data_MockInfo")}</MessageBarBody>
                </MessageBar>
            )}
            {errors.map((message) => (
                <MessageBar key={message} intent="error">
                    <MessageBarBody>{t("Data_Error", message)}</MessageBarBody>
                </MessageBar>
            ))}
            {!dataService && <Spinner size="tiny" label={t("Project_Loading")} labelPosition="after" />}

            <div
                style={{
                    display: "grid",
                    gridTemplateColumns: narrow ? "1fr" : "1fr 1fr",
                    gap: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
                    alignItems: "start",
                }}
            >
                <Field label={t("Project_Name")} required>
                    <Input value={form.name} maxLength={200} onChange={(_e, d) => update({ name: d.value })} />
                </Field>
                <Field
                    label={t("Project_Code")}
                    required
                    hint={model.code ? t("Project_CodeFromFile") : t("Project_CodeNotInXml")}
                    validationState={codeWarning ? "warning" : "none"}
                    validationMessage={codeWarning}
                >
                    <Input value={form.code} onChange={(_e, d) => update({ code: d.value })} />
                </Field>

                <Field label={t("Project_StartDate")} required hint={t("Project_StartDateHint")}>
                    <Input type="date" value={form.startDate} onChange={(_e, d) => update({ startDate: d.value })} />
                </Field>
                <Field label={t("Project_Calendar")} required>
                    <Dropdown
                        disabled={!dataService || loadingTemplates}
                        placeholder={loadingTemplates ? t("Project_Loading") : t("Project_CalendarPlaceholder")}
                        value={form.workHourTemplate?.name ?? ""}
                        selectedOptions={form.workHourTemplate ? [form.workHourTemplate.id] : []}
                        onOptionSelect={(_e, d) => {
                            const picked = templates.find((x) => x.id === d.optionValue);
                            if (picked) update({ workHourTemplate: picked });
                        }}
                    >
                        {templates.map((x) => (
                            <Option key={x.id} value={x.id} text={x.name}>
                                {x.name}
                            </Option>
                        ))}
                    </Dropdown>
                </Field>

                <UserPicker
                    t={t}
                    dataService={dataService}
                    label={t("Project_Manager")}
                    required
                    value={form.projectManager}
                    hint={manager.hint}
                    warning={manager.warning}
                    onSelect={(u) => update({ projectManager: u })}
                    onError={addError}
                />
                <UserPicker
                    t={t}
                    dataService={dataService}
                    label={t("Project_TechLead")}
                    value={form.technicalLead}
                    hint={lead.hint}
                    warning={lead.warning}
                    onSelect={(u) => update({ technicalLead: u })}
                    onError={addError}
                />

                <Field label={t("Project_Portfolio")} style={FULL_ROW}>
                    <div style={{ display: "flex", gap: tokens.spacingHorizontalS, alignItems: "center" }}>
                        <Input
                            readOnly
                            style={{ flex: 1 }}
                            value={form.portfolio?.name ?? ""}
                            placeholder={t("Project_PortfolioNone")}
                        />
                        <Button disabled={!dataService} onClick={() => void pickPortfolio()}>
                            {t("Project_PortfolioSelect")}
                        </Button>
                        <Button disabled={!form.portfolio} onClick={() => update({ portfolio: null })}>
                            {t("Project_PortfolioRemove")}
                        </Button>
                    </div>
                </Field>

                <Field label={t("Project_Description")} style={FULL_ROW}>
                    <Textarea
                        rows={5}
                        resize="vertical"
                        value={form.description}
                        onChange={(_e, d) => update({ description: d.value })}
                    />
                </Field>

                <div style={{ ...FULL_ROW, display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS }}>
                    <Text weight="semibold">{t("Project_Options")}</Text>
                    <Switch
                        label={t("Project_OptMilestones")}
                        checked={form.options.milestones}
                        onChange={(_e, d) => update({ options: { ...form.options, milestones: d.checked } })}
                    />
                    <Switch
                        label={t("Project_OptNotes")}
                        checked={form.options.notesToDescription}
                        onChange={(_e, d) => update({ options: { ...form.options, notesToDescription: d.checked } })}
                    />
                    <Field label={t("Project_OptSummaryLinks")}>
                        <RadioGroup
                            layout="horizontal"
                            value={form.options.summaryLinks}
                            onChange={(_e, d) =>
                                update({ options: { ...form.options, summaryLinks: d.value === "skip" ? "skip" : "import" } })
                            }
                        >
                            <Radio value="import" label={t("Project_SumLinksImport")} />
                            <Radio value="skip" label={t("Project_SumLinksSkip")} />
                        </RadioGroup>
                    </Field>
                </div>
            </div>

            <details>
                <summary>
                    <Text weight="semibold">{t("Project_FichaTitle")}</Text>
                </summary>
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "minmax(160px, 1fr) 3fr",
                        gap: tokens.spacingVerticalXS,
                        marginTop: tokens.spacingVerticalS,
                    }}
                >
                    {ficha1.map(([key, value]) => (
                        <React.Fragment key={key}>
                            <Text weight="semibold" size={200}>
                                {t(key)}
                            </Text>
                            <Text size={200}>{value || t("Checks_None")}</Text>
                        </React.Fragment>
                    ))}
                </div>
            </details>

            {duplicatesError && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Data_Error", duplicatesError)}</MessageBarBody>
                </MessageBar>
            )}
            {duplicates && duplicates.projects.length > 0 && (
                <MessageBar intent="warning">
                    <MessageBarBody>
                        {t("Project_DupProjects", duplicates.projects.map((p) => `${p.name} (${formatDate(p.createdOn)})`).join("; "))}
                    </MessageBarBody>
                </MessageBar>
            )}
            {duplicates?.imports.map((i) => (
                <MessageBar key={i.id} intent="warning">
                    <MessageBarBody>
                        {t("Project_DupImport", i.name || t("Project_Unnamed"), formatDate(i.completedOn), i.projectName || t("Project_Unnamed"))}
                    </MessageBarBody>
                </MessageBar>
            ))}

            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: tokens.spacingVerticalS }}>
                <div style={{ display: "flex", gap: tokens.spacingHorizontalM }}>
                    <Button onClick={onBack}>{t("Nav_Back")}</Button>
                    <Button onClick={onDownload}>{t("Nav_DownloadJson")}</Button>
                    <Tooltip content={t("Step_ComingSoon")} relationship="description">
                        <span>
                            <Button appearance="primary" disabled>
                                {t("Nav_Next")}
                            </Button>
                        </span>
                    </Tooltip>
                </div>
                {missing.length > 0 && <Text size={200}>{t("Project_Missing", missing.join(", "))}</Text>}
            </div>
        </div>
    );
};
