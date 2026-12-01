import * as React from "react";
import {
    Dialog,
    DialogSurface,
    DialogBody,
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Input,
    Textarea,
    Combobox,
    Option,
    Spinner,
    makeStyles,
    tokens,
    Label,
} from "@fluentui/react-components";
import { IResourceOption, INewTaskDraft } from "../models/KanbanModels";
import { ExecutionTaskService } from "../services/ExecutionTaskService";
import { toDateInput } from "../utils/taskEditing";

interface CreateTaskModalProps {
    open: boolean;
    service: ExecutionTaskService;
    onClose: () => void;
    onTaskCreated: (taskId: string) => void;
    getString: (key: string) => string;
}

const useStyles = makeStyles({
    content: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalM,
    },
    field: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalXS,
    },
    actions: {
        display: "flex",
        gap: tokens.spacingHorizontalM,
        justifyContent: "flex-end",
    },
    loading: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: tokens.spacingVerticalXL,
    },
    error: {
        color: tokens.colorPaletteRedForeground1,
        fontSize: tokens.fontSizeBase200,
        marginTop: tokens.spacingVerticalXS,
    },
});

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
    open,
    service,
    onClose,
    onTaskCreated,
    getString,
}) => {
    const styles = useStyles();

    const [draft, setDraft] = React.useState<INewTaskDraft>({
        name: "",
        description: "",
        targetDate: (() => {
            const today = new Date();
            return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
        })(),
        teamProject: null,
        areaPath: null,
        workItem: null,
        stateItem: null,
    });

    const [teamProjectOptions, setTeamProjectOptions] = React.useState<IResourceOption[]>([]);
    const [areaPathOptions, setAreaPathOptions] = React.useState<IResourceOption[]>([]);
    const [workItemOptions, setWorkItemOptions] = React.useState<IResourceOption[]>([]);
    const [stateItemOptions, setStateItemOptions] = React.useState<IResourceOption[]>([]);

    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [searchingField, setSearchingField] = React.useState<string | null>(null);
    const [saveAndCreateAnother, setSaveAndCreateAnother] = React.useState(false);

    const handleSearchTeamProject = React.useCallback(
        (query: string) => {
            if (!query || query.length < 2) {
                setTeamProjectOptions([]);
                return;
            }
            setSearchingField("teamProject");
            void (async () => {
                try {
                    const results = await service.searchTeamProjects(query);
                    setTeamProjectOptions(results);
                } catch (err) {
                    console.error("Error searching team projects:", err);
                } finally {
                    setSearchingField(null);
                }
            })();
        },
        [service]
    );

    const handleSearchAreaPath = React.useCallback(
        (query: string) => {
            if (!draft.teamProject || !query || query.length < 2) {
                setAreaPathOptions([]);
                return;
            }
            const tpId = draft.teamProject.id;
            setSearchingField("areaPath");
            void (async () => {
                try {
                    const results = await service.searchAreaPaths(tpId, query);
                    setAreaPathOptions(results);
                } catch (err) {
                    console.error("Error searching area paths:", err);
                } finally {
                    setSearchingField(null);
                }
            })();
        },
        [service, draft.teamProject]
    );

    const handleSearchWorkItem = React.useCallback(
        (query: string) => {
            if (!draft.teamProject || !query || query.length < 2) {
                setWorkItemOptions([]);
                return;
            }
            const tpId = draft.teamProject.id;
            setSearchingField("workItem");
            void (async () => {
                try {
                    const results = await service.searchWorkItems(tpId, query);
                    setWorkItemOptions(results);
                } catch (err) {
                    console.error("Error searching work items:", err);
                } finally {
                    setSearchingField(null);
                }
            })();
        },
        [service, draft.teamProject]
    );

    const handleSearchStateItem = React.useCallback(
        (query: string) => {
            if (!draft.teamProject || !draft.workItem || !query || query.length < 2) {
                setStateItemOptions([]);
                return;
            }
            setSearchingField("stateItem");
            void (async () => {
                try {
                    const results = await service.searchStateItems(draft.teamProject!.id, draft.workItem!.id, query);
                    setStateItemOptions(results);
                } catch (err) {
                    console.error("Error searching state items:", err);
                } finally {
                    setSearchingField(null);
                }
            })();
        },
        [service, draft.teamProject, draft.workItem]
    );

    const handleCreateTask = React.useCallback(async () => {
        if (
            !draft.name.trim() ||
            !draft.description.trim() ||
            !draft.targetDate ||
            !draft.teamProject ||
            !draft.areaPath ||
            !draft.workItem ||
            !draft.stateItem
        ) {
            setError("All fields are required");
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const taskId = await service.createExecutionTask(
                draft.name,
                draft.description,
                draft.targetDate,
                draft.teamProject.id,
                draft.areaPath.id,
                draft.workItem.id,
                draft.stateItem.id
            );

            if (saveAndCreateAnother) {
                // Reset only the name field, keep others
                setDraft((prev) => ({
                    ...prev,
                    name: "",
                }));
                setSaveAndCreateAnother(false);
            } else {
                onTaskCreated(taskId);
                onClose();
            }
        } catch (err) {
            console.error("Error creating task:", err);
            setError(err instanceof Error ? err.message : "Failed to create task");
        } finally {
            setLoading(false);
        }
    }, [draft, service, onTaskCreated, onClose, saveAndCreateAnother]);

    const handleClose = React.useCallback(() => {
        if (!loading) {
            const today = new Date();
            const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
            setDraft({
                name: "",
                description: "",
                targetDate: dateStr,
                teamProject: null,
                areaPath: null,
                workItem: null,
                stateItem: null,
            });
            setError(null);
            onClose();
        }
    }, [loading, onClose]);

    return (
        <Dialog open={open} onOpenChange={(event, data) => !data.open && handleClose()}>
            <DialogSurface>
                <DialogBody>
                    <DialogTitle>Create Execution Task</DialogTitle>
                    <DialogContent className={styles.content}>
                        {loading && <div className={styles.loading}><Spinner label="Creating task..." /></div>}

                        {!loading && (
                            <>
                                <div className={styles.field}>
                                    <Label htmlFor="name-input">Task Name *</Label>
                                    <Input
                                        id="name-input"
                                        value={draft.name}
                                        onChange={(e, data) => setDraft({ ...draft, name: data.value })}
                                        placeholder="Enter task name"
                                        disabled={loading}
                                    />
                                </div>

                                <div className={styles.field}>
                                    <Label htmlFor="description-input">Description *</Label>
                                    <Textarea
                                        id="description-input"
                                        value={draft.description}
                                        onChange={(e, data) => setDraft({ ...draft, description: data.value })}
                                        placeholder="Enter description"
                                        disabled={loading}
                                    />
                                </div>

                                <div className={styles.field}>
                                    <Label htmlFor="date-input">Target Date *</Label>
                                    <Input
                                        id="date-input"
                                        type="date"
                                        value={draft.targetDate}
                                        onChange={(e, data) => setDraft({ ...draft, targetDate: data.value })}
                                        disabled={loading}
                                    />
                                </div>

                                <div className={styles.field}>
                                    <Label htmlFor="teamproject-combo">Team Project *</Label>
                                    <Combobox
                                        id="teamproject-combo"
                                        value={draft.teamProject?.name ?? ""}
                                        onOptionSelect={(e, data) => {
                                            const selected = teamProjectOptions.find((o) => o.name === data.optionValue);
                                            if (selected) {
                                                setDraft({
                                                    ...draft,
                                                    teamProject: selected,
                                                    areaPath: null,
                                                    workItem: null,
                                                    stateItem: null,
                                                });
                                                setAreaPathOptions([]);
                                                setWorkItemOptions([]);
                                                setStateItemOptions([]);
                                            }
                                        }}
                                        onInput={(e) => handleSearchTeamProject(e.currentTarget.value)}
                                        disabled={loading}
                                    >
                                        {teamProjectOptions.map((option) => (
                                            <Option key={option.id} value={option.name}>
                                                {option.name}
                                            </Option>
                                        ))}
                                    </Combobox>
                                </div>

                                {draft.teamProject && (
                                    <div className={styles.field}>
                                        <Label htmlFor="areapath-combo">Area Path *</Label>
                                        <Combobox
                                            id="areapath-combo"
                                            value={draft.areaPath?.name ?? ""}
                                            onOptionSelect={(e, data) => {
                                                const selected = areaPathOptions.find((o) => o.name === data.optionValue);
                                                if (selected) {
                                                    setDraft({
                                                        ...draft,
                                                        areaPath: selected,
                                                        workItem: null,
                                                        stateItem: null,
                                                    });
                                                    setWorkItemOptions([]);
                                                    setStateItemOptions([]);
                                                }
                                            }}
                                            onInput={(e) => handleSearchAreaPath(e.currentTarget.value)}
                                            disabled={loading}
                                        >
                                            {areaPathOptions.map((option) => (
                                                <Option key={option.id} value={option.name}>
                                                    {option.name}
                                                </Option>
                                            ))}
                                        </Combobox>
                                    </div>
                                )}

                                {draft.areaPath && (
                                    <div className={styles.field}>
                                        <Label htmlFor="workitem-combo">Work Item *</Label>
                                        <Combobox
                                            id="workitem-combo"
                                            value={draft.workItem?.name ?? ""}
                                            onOptionSelect={(e, data) => {
                                                const selected = workItemOptions.find((o) => o.name === data.optionValue);
                                                if (selected) {
                                                    setDraft({
                                                        ...draft,
                                                        workItem: selected,
                                                        stateItem: null,
                                                    });
                                                    setStateItemOptions([]);
                                                }
                                            }}
                                            onInput={(e) => handleSearchWorkItem(e.currentTarget.value)}
                                            disabled={loading}
                                        >
                                            {workItemOptions.map((option) => (
                                                <Option key={option.id} value={option.name}>
                                                    {option.name}
                                                </Option>
                                            ))}
                                        </Combobox>
                                    </div>
                                )}

                                {draft.workItem && (
                                    <div className={styles.field}>
                                        <Label htmlFor="stateitem-combo">State Item *</Label>
                                        <Combobox
                                            id="stateitem-combo"
                                            value={draft.stateItem?.name ?? ""}
                                            onOptionSelect={(e, data) => {
                                                const selected = stateItemOptions.find((o) => o.name === data.optionValue);
                                                if (selected) {
                                                    setDraft({
                                                        ...draft,
                                                        stateItem: selected,
                                                    });
                                                }
                                            }}
                                            onInput={(e) => handleSearchStateItem(e.currentTarget.value)}
                                            disabled={loading}
                                        >
                                            {stateItemOptions.map((option) => (
                                                <Option key={option.id} value={option.name}>
                                                    {option.name}
                                                </Option>
                                            ))}
                                        </Combobox>
                                    </div>
                                )}

                                {error && <div className={styles.error}>{error}</div>}
                            </>
                        )}
                    </DialogContent>

                    {!loading && (
                        <DialogActions className={styles.actions}>
                            <Button appearance="secondary" onClick={handleClose}>
                                Cancel
                            </Button>
                            <Button
                                appearance="primary"
                                onClick={() => void handleCreateTask()}
                                disabled={!draft.stateItem}
                            >
                                Create Task
                            </Button>
                            {draft.stateItem && (
                                <Button
                                    appearance="secondary"
                                    onClick={() => {
                                        setSaveAndCreateAnother(true);
                                        void handleCreateTask();
                                    }}
                                >
                                    Create & New
                                </Button>
                            )}
                        </DialogActions>
                    )}
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};
