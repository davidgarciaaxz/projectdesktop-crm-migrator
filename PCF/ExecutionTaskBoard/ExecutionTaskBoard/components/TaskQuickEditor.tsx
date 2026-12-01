import * as React from "react";
import {
    Button, Combobox, Field, Input, MessageBar, MessageBarBody, Option, Select, Spinner, Textarea, makeStyles, tokens,
} from "@fluentui/react-components";
import { IKanbanColumn, IResourceOption, ITaskDraft } from "../models/KanbanModels";
import { ExecutionTaskService, TaskProjectContextError } from "../services/ExecutionTaskService";
import { isValidTaskDraft } from "../utils/taskEditing";

interface TaskQuickEditorProps {
    taskId?: string;
    initialDraft: ITaskDraft;
    columns: IKanbanColumn[];
    service: ExecutionTaskService;
    disabled: boolean;
    getString: (key: string) => string;
    onSave: (draft: ITaskDraft, taskId?: string) => Promise<void>;
    onClose: () => void;
}

const useStyles = makeStyles({
    root: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalS,
        padding: tokens.spacingHorizontalM,
        backgroundColor: tokens.colorNeutralBackground2,
    },
    fields: {
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
        gap: tokens.spacingHorizontalS,
    },
    actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalS },
    resource: { minWidth: 0, width: "100%" },
    hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
});

export const TaskQuickEditor: React.FC<TaskQuickEditorProps> = ({
    taskId, initialDraft, columns, service, disabled, getString, onSave, onClose,
}) => {
    const styles = useStyles();
    const [draft, setDraft] = React.useState(initialDraft);
    const [loading, setLoading] = React.useState(true);
    const [loadError, setLoadError] = React.useState(false);
    const [saveError, setSaveError] = React.useState(false);
    const [projectError, setProjectError] = React.useState(false);
    const [invalid, setInvalid] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [attempt, setAttempt] = React.useState(0);
    const [resourceQuery, setResourceQuery] = React.useState(initialDraft.resource?.name ?? "");
    const [resources, setResources] = React.useState<IResourceOption[]>([]);
    const [searching, setSearching] = React.useState(false);
    const [resourceError, setResourceError] = React.useState(false);
    const [searchAttempt, setSearchAttempt] = React.useState(0);
    const nameRef = React.useRef<HTMLInputElement>(null);
    const submitting = React.useRef(false);
    const mounted = React.useRef(true);
    const [saved, setSaved] = React.useState(false);
    const locked = saving || disabled;

    React.useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    React.useEffect(() => {
        let active = true;
        setLoading(true);
        setLoadError(false);
        void (async (): Promise<void> => {
            try {
                if (taskId) {
                    const value = await service.getTaskDraft(taskId);
                    if (active) {
                        setDraft(value);
                        setResourceQuery(value.resource?.name ?? "");
                    }
                } else {
                    await service.getEditorMetadata();
                }
                if (active) setLoading(false);
            } catch {
                console.error("[TaskQuickEditor] Could not load task editor data");
                if (active) { setLoadError(true); setLoading(false); }
            }
        })();
        return () => { active = false; };
    }, [service, taskId, attempt]);

    React.useEffect(() => {
        if (!loading && !loadError) nameRef.current?.focus();
    }, [loading, loadError]);

    React.useEffect(() => {
        if (loading || loadError) return;
        let active = true;
        setSearching(true);
        setResourceError(false);
        setResources([]);
        const timer = window.setTimeout(() => {
            void (async (): Promise<void> => {
                try {
                    const result = await service.searchResources(resourceQuery);
                    if (active) setResources(result);
                } catch {
                    console.error("[TaskQuickEditor] Could not search bookable resources");
                    if (active) setResourceError(true);
                } finally {
                    if (active) setSearching(false);
                }
            })();
        }, 250);
        return () => { active = false; window.clearTimeout(timer); };
    }, [resourceQuery, service, loading, loadError, searchAttempt]);

    const save = async (createAnother: boolean): Promise<void> => {
        if (submitting.current || loading || loadError || disabled) return;
        if (!isValidTaskDraft(draft)) {
            setInvalid(true);
            return;
        }
        submitting.current = true;
        setSaving(true);
        setSaveError(false);
        setProjectError(false);
        setInvalid(false);
        setSaved(false);
        try {
            await onSave(draft, taskId);
            if (!mounted.current) return;
            if (createAnother) {
                setDraft((previous) => ({ ...previous, name: "" }));
                setSaved(true);
            } else {
                onClose();
            }
        } catch (error) {
            console.error("[TaskQuickEditor] Could not save execution task");
            if (mounted.current) {
                setProjectError(error instanceof TaskProjectContextError);
                setSaveError(true);
            }
        } finally {
            submitting.current = false;
            if (mounted.current) {
                setSaving(false);
                nameRef.current?.focus();
            }
        }
    };

    return (
        <form
            className={styles.root}
            aria-label={getString(taskId ? "Edit_Task" : "New_Task")}
            aria-busy={loading || saving}
            onSubmit={(event) => { event.preventDefault(); void save(false); }}
            onKeyDown={(event) => {
                if (event.defaultPrevented || event.nativeEvent.isComposing) return;
                if (event.key === "Escape" && !submitting.current) {
                    event.preventDefault();
                    onClose();
                } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    void save(false);
                }
            }}
        >
            <strong>{getString(taskId ? "Edit_Task" : "New_Task")}</strong>
            {loading && <Spinner size="tiny" label={getString("Editor_Loading")} />}
            {loadError && (
                <MessageBar intent="error">
                    <MessageBarBody>
                        {getString("Editor_Load_Failed")}{" "}
                        <Button size="small" type="button" onClick={() => setAttempt((value) => value + 1)}>{getString("Retry")}</Button>
                    </MessageBarBody>
                </MessageBar>
            )}
            {!loading && !loadError && (
                <>
                    <div className={styles.fields}>
                        <Field label={getString("Col_Task")} required>
                            <Input ref={nameRef} required disabled={locked} value={draft.name}
                                onChange={(_, data) => setDraft((value) => ({ ...value, name: data.value }))} />
                        </Field>
                        <Field label={getString("Target_Date")} required>
                            <Input type="date" required disabled={locked} value={draft.targetDate}
                                onChange={(_, data) => setDraft((value) => ({ ...value, targetDate: data.value }))} />
                        </Field>
                        <Field label={getString("Col_Resource")} required
                            validationState={resourceError ? "error" : "none"}
                            validationMessage={resourceError ? getString("Resource_Search_Failed") : undefined}>
                            <Combobox
                                inlinePopup
                                className={styles.resource}
                                disabled={locked}
                                placeholder={getString("Resource_Search")}
                                value={resourceQuery}
                                selectedOptions={draft.resource ? [draft.resource.id] : []}
                                onChange={(event) => {
                                    setResourceQuery(event.target.value);
                                    setDraft((value) => ({ ...value, resource: null }));
                                }}
                                onOptionSelect={(_, data) => {
                                    const resource = resources.find((option) => option.id === data.optionValue);
                                    if (resource) {
                                        setDraft((value) => ({ ...value, resource }));
                                        setResourceQuery(resource.name);
                                    }
                                }}
                            >
                                {resources.map((resource) => <Option key={resource.id} value={resource.id}>{resource.name}</Option>)}
                                {!searching && !resourceError && resources.length === 0 && (
                                    <Option disabled>{getString("Resource_No_Results")}</Option>
                                )}
                            </Combobox>
                            {searching && <Spinner size="tiny" label={getString("Resource_Searching")} />}
                            {resourceError && (
                                <Button size="small" type="button" onClick={() => setSearchAttempt((value) => value + 1)}>{getString("Retry")}</Button>
                            )}
                        </Field>
                        <Field label={getString("Col_Status")} required>
                            <Select disabled={locked} value={String(draft.statusValue)}
                                onChange={(_, data) => setDraft((value) => ({ ...value, statusValue: Number(data.value) }))}>
                                {!columns.some((column) => column.value === draft.statusValue) && (
                                    <option value={String(draft.statusValue)}>{getString("Select_Status")}</option>
                                )}
                                {columns.map((column) => <option key={column.value} value={String(column.value)}>{column.label}</option>)}
                            </Select>
                        </Field>
                    </div>
                    <Field label={getString("Task_Description")} required>
                        <Textarea required resize="vertical" disabled={locked} value={draft.description} rows={2}
                            onChange={(_, data) => setDraft((value) => ({ ...value, description: data.value }))} />
                    </Field>
                    {(saveError || invalid) && (
                        <MessageBar intent="error">
                            <MessageBarBody>{getString(invalid ? "Task_Required_Fields" : projectError ? "Task_Project_Required" : "Task_Save_Failed")}</MessageBarBody>
                        </MessageBar>
                    )}
                    {saved && <div role="status">{getString("Task_Saved")}</div>}
                    <div className={styles.actions}>
                        <Button appearance="primary" type="submit" disabled={locked}>{getString("Save")}</Button>
                        {!taskId && (
                            <Button type="button" disabled={locked} onClick={() => { void save(true); }}>{getString("Save_Create_Another")}</Button>
                        )}
                        {saving && <Spinner size="tiny" label={getString("Task_Saving")} />}
                        <span className={styles.hint}>{getString("Quick_Edit_Hint")}</span>
                    </div>
                </>
            )}
            <div><Button type="button" disabled={saving} onClick={onClose}>{getString("Cancel")}</Button></div>
        </form>
    );
};
