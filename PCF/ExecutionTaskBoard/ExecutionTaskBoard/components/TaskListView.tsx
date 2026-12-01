import * as React from "react";
import {
    Badge,
    Button,
    Input,
    Link,
    Select,
    Table,
    TableBody,
    TableCell,
    TableCellLayout,
    TableHeader,
    TableHeaderCell,
    TableRow,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import { AddRegular, EditRegular, ErrorCircleRegular, WarningRegular, LinkRegular } from "@fluentui/react-icons";
import { IExecutionTask, IKanbanColumn, ITaskDraft } from "../models/KanbanModels";
import { ExecutionTaskService } from "../services/ExecutionTaskService";
import { TaskQuickEditor } from "./TaskQuickEditor";

interface TaskListViewProps {
    tasks: IExecutionTask[];
    columns: IKanbanColumn[];
    savingIds: ReadonlySet<string>;
    locale: string;
    getString: (key: string) => string;
    service: ExecutionTaskService;
    disabled: boolean;
    loading: boolean;
    initialDraft: ITaskDraft;
    onSaveTask: (draft: ITaskDraft, taskId?: string) => Promise<void>;
    onEditingChange: (editing: boolean) => void;
    onOpenTask: (id: string) => void;
    onMoveTask: (taskId: string, targetStatusValue: number) => void;
    onChangeCompleted: (taskId: string, completedWork: number) => void;
}

interface CompletedWorkCellProps {
    task: IExecutionTask;
    disabled: boolean;
    unit: string;
    label: string;
    inputClassName: string;
    onCommit: (taskId: string, value: number) => void;
}

/** Number input that keeps a local draft and commits on blur / Enter; Escape reverts. */
const CompletedWorkCell: React.FC<CompletedWorkCellProps> = ({
    task,
    disabled,
    unit,
    label,
    inputClassName,
    onCommit,
}) => {
    const [draft, setDraft] = React.useState<string | null>(null);

    const commit = (): void => {
        if (draft === null) return;
        const value = Number(draft.replace(",", "."));
        setDraft(null);
        if (draft.trim() !== "" && Number.isFinite(value) && value >= 0 && value !== task.completedWork) {
            onCommit(task.id, value);
        }
    };

    return (
        <Input
            className={inputClassName}
            size="small"
            type="number"
            min={0}
            step={0.25}
            contentAfter={unit}
            disabled={disabled}
            aria-label={`${label} – ${task.name}`}
            value={draft ?? String(task.completedWork)}
            onChange={(_, data) => setDraft(data.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                else if (e.key === "Escape") setDraft(null);
            }}
        />
    );
};

const useStyles = makeStyles({
    container: {
        flex: 1,
        minHeight: 0,
        overflow: "auto",
        backgroundColor: tokens.colorNeutralBackground1,
        borderRadius: tokens.borderRadiusMedium,
    },
    actions: { padding: tokens.spacingHorizontalS },
    table: { minWidth: "1000px" },
    description: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        whiteSpace: "pre-wrap",
        display: "-webkit-box",
        WebkitLineClamp: 2,
        WebkitBoxOrient: "vertical",
        overflow: "hidden",
    },
    headerCell: {
        position: "sticky",
        top: 0,
        zIndex: 1,
        backgroundColor: tokens.colorNeutralBackground1,
    },
    saving: {
        opacity: 0.6,
    },
    numeric: {
        justifyContent: "flex-end",
        textAlign: "end",
    },
    numericHeader: {
        justifyContent: "flex-end",
        textAlign: "end",
    },
    workInput: {
        width: "110px",
    },
    statusSelect: {
        minWidth: "140px",
    },
    dateCell: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXS,
    },
    devOpsCell: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
    },
});

export const TaskListView: React.FC<TaskListViewProps> = ({
    tasks,
    columns,
    savingIds,
    locale,
    getString,
    service,
    disabled,
    loading,
    initialDraft,
    onSaveTask,
    onEditingChange,
    onOpenTask,
    onMoveTask,
    onChangeCompleted,
}) => {
    const styles = useStyles();
    const [editor, setEditor] = React.useState<{ id?: string; initial: ITaskDraft } | null>(null);
    const newTaskRef = React.useRef<HTMLButtonElement>(null);
    const restoreFocus = React.useRef(false);
    React.useEffect(() => {
        if (!editor && !loading && !disabled && restoreFocus.current) {
            newTaskRef.current?.focus();
            restoreFocus.current = false;
        }
    }, [editor, loading, disabled]);
    const openEditor = (id?: string): void => {
        setEditor({ id, initial: initialDraft });
        onEditingChange(true);
    };
    const closeEditor = (): void => {
        restoreFocus.current = true;
        setEditor(null);
        onEditingChange(false);
    };

    const dateFormatter = React.useMemo(
        () => new Intl.DateTimeFormat(locale, { dateStyle: "short" }),
        [locale]
    );
    const hours = getString("Hours_Unit");
    const days = getString("Days_Unit");

    return (
        <div className={styles.container}>
            <div className={styles.actions}>
                <Button ref={newTaskRef} appearance="primary" icon={<AddRegular />} disabled={disabled || loading || editor !== null}
                    onClick={() => openEditor()}>
                    {getString("New_Task")}
                </Button>
            </div>
            <Table className={styles.table} size="small" aria-label={getString("View_List")}>
                <TableHeader>
                    <TableRow>
                        <TableHeaderCell className={styles.headerCell}>{getString("Col_Task")}</TableHeaderCell>
                        <TableHeaderCell className={styles.headerCell}>{getString("Col_Status")}</TableHeaderCell>
                        <TableHeaderCell className={styles.headerCell}>{getString("Col_Resource")}</TableHeaderCell>
                        <TableHeaderCell className={styles.headerCell}>{getString("Target_Date")}</TableHeaderCell>
                        <TableHeaderCell className={`${styles.headerCell} ${styles.numericHeader}`}>
                            {getString("Original")}
                        </TableHeaderCell>
                        <TableHeaderCell className={`${styles.headerCell} ${styles.numericHeader}`}>
                            {getString("Completed")}
                        </TableHeaderCell>
                        <TableHeaderCell className={`${styles.headerCell} ${styles.numericHeader}`}>
                            {getString("Remaining")}
                        </TableHeaderCell>
                        <TableHeaderCell className={styles.headerCell}>DevOps</TableHeaderCell>
                        <TableHeaderCell className={styles.headerCell}>{getString("Actions")}</TableHeaderCell>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {editor && (
                        <TableRow>
                            <TableCell colSpan={9}>
                                <TaskQuickEditor taskId={editor.id} initialDraft={editor.initial} columns={columns} service={service} disabled={disabled}
                                    getString={getString} onSave={onSaveTask} onClose={closeEditor} />
                            </TableCell>
                        </TableRow>
                    )}
                    {tasks.map((task) => {
                        const isSaving = savingIds.has(task.id);
                        const taskDisabled = disabled || isSaving || editor?.id === task.id;
                        const resourceName = task.bookableResourceName?.trim()
                            ? task.bookableResourceName
                            : getString("Unassigned");
                        const alertText =
                            task.alertLevel === "overdue"
                                ? getString("Alert_Overdue_Tooltip")
                                : task.alertLevel === "warning_7days"
                                ? getString("Alert_Soon_Tooltip")
                                : "";
                        const diff = task.daysDiff !== null ? `${Math.abs(task.daysDiff)}${days}` : "";

                        return (
                            <TableRow key={task.id} className={isSaving ? styles.saving : undefined} aria-busy={isSaving}>
                                <TableCell>
                                    <TableCellLayout truncate>
                                        <Link as="button" onClick={() => onOpenTask(task.id)} title={task.name}>
                                            {task.name}
                                        </Link>
                                    </TableCellLayout>
                                    {task.description && <div className={styles.description} title={task.description}>{task.description}</div>}
                                </TableCell>
                                <TableCell>
                                    <Select
                                        size="small"
                                        className={styles.statusSelect}
                                        value={String(task.statusValue)}
                                        disabled={taskDisabled}
                                        aria-label={`${getString("Move_To")} – ${task.name}`}
                                        onChange={(_, data) => onMoveTask(task.id, Number(data.value))}
                                    >
                                        {columns.map((c) => (
                                            <option key={c.value} value={String(c.value)}>
                                                {c.label}
                                            </option>
                                        ))}
                                    </Select>
                                </TableCell>
                                <TableCell>
                                    <TableCellLayout truncate>{resourceName}</TableCellLayout>
                                </TableCell>
                                <TableCell>
                                    <div className={styles.dateCell}>
                                        {task.targetDate ? dateFormatter.format(task.targetDate) : ""}
                                        {task.alertLevel === "overdue" && (
                                            <Badge
                                                appearance="filled"
                                                color="danger"
                                                size="small"
                                                icon={<ErrorCircleRegular />}
                                                title={alertText}
                                            >
                                                {diff}
                                            </Badge>
                                        )}
                                        {task.alertLevel === "warning_7days" && (
                                            <Badge
                                                appearance="filled"
                                                color="warning"
                                                size="small"
                                                icon={<WarningRegular />}
                                                title={alertText}
                                            >
                                                {diff}
                                            </Badge>
                                        )}
                                    </div>
                                </TableCell>
                                <TableCell className={styles.numeric}>{`${task.originalEstimate}${hours}`}</TableCell>
                                <TableCell className={styles.numeric}>
                                    <CompletedWorkCell
                                        task={task}
                                        disabled={taskDisabled}
                                        unit={hours}
                                        label={getString("Completed_Work")}
                                        inputClassName={styles.workInput}
                                        onCommit={onChangeCompleted}
                                    />
                                </TableCell>
                                <TableCell className={styles.numeric}>{`${task.remainingWork}${hours}`}</TableCell>
                                <TableCell className={styles.devOpsCell}>
                                    {task.devOpsUrl && (
                                        <Link
                                            as="a"
                                            href={task.devOpsUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title="Open DevOps URL"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <LinkRegular />
                                        </Link>
                                    )}
                                </TableCell>
                                <TableCell>
                                    <Button size="small" icon={<EditRegular />} disabled={disabled || loading || isSaving || editor !== null}
                                        aria-label={`${getString("Edit_Task")} - ${task.name}`} onClick={() => openEditor(task.id)}>
                                        {getString("Edit")}
                                    </Button>
                                </TableCell>
                            </TableRow>
                        );
                    })}
                </TableBody>
            </Table>
            {tasks.length === 0 && <div className={styles.actions}>{getString("No_Records")}</div>}
        </div>
    );
};
