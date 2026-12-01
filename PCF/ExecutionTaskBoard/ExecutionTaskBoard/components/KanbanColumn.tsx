import * as React from "react";
import {
    Badge,
    Text,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import { IExecutionTask, IKanbanColumn } from "../models/KanbanModels";
import { DRAG_MIME } from "../config/constants";
import { KanbanCard } from "./KanbanCard";

interface KanbanColumnProps {
    column: IKanbanColumn;
    tasks: IExecutionTask[];
    savingIds: ReadonlySet<string>;
    compact: boolean;
    locale: string;
    getString: (key: string) => string;
    onOpenTask: (id: string) => void;
    onDropTask: (taskId: string, targetStatusValue: number) => void;
}

const useStyles = makeStyles({
    column: {
        display: "flex",
        flexDirection: "column",
        flex: "1 1 300px",
        minWidth: "280px",
        maxWidth: "360px",
        backgroundColor: tokens.colorNeutralBackground3,
        borderRadius: tokens.borderRadiusLarge,
        padding: tokens.spacingVerticalS,
        height: "100%",
        boxSizing: "border-box",
        transition: "background-color 0.2s ease",
    },
    columnCompact: {
        flex: "0 0 85%",
        minWidth: 0,
        maxWidth: "none",
        scrollSnapAlign: "start",
    },
    columnDragOver: {
        backgroundColor: tokens.colorNeutralBackground3Hover,
        outlineWidth: "2px",
        outlineStyle: "dashed",
        outlineColor: tokens.colorBrandStroke1,
    },
    header: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: tokens.spacingVerticalS,
        paddingInline: tokens.spacingHorizontalXS,
    },
    titleGroup: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXS,
        minWidth: 0,
    },
    title: {
        fontWeight: tokens.fontWeightSemibold,
        fontSize: tokens.fontSizeBase300,
        color: tokens.colorNeutralForeground1,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    },
    cardsContainer: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalS,
        overflowY: "auto",
        flex: 1,
        minHeight: "80px",
        paddingRight: tokens.spacingHorizontalXXS,
    },
    emptyPlaceholder: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: tokens.spacingVerticalXL,
        color: tokens.colorNeutralForeground3,
        fontStyle: "italic",
        fontSize: tokens.fontSizeBase200,
    },
});

const hasDragType = (e: React.DragEvent<HTMLDivElement>): boolean =>
    Array.prototype.indexOf.call(e.dataTransfer.types, DRAG_MIME) >= 0;

const KanbanColumnComponent: React.FC<KanbanColumnProps> = ({
    column,
    tasks,
    savingIds,
    compact,
    locale,
    getString,
    onOpenTask,
    onDropTask,
}) => {
    const styles = useStyles();
    const [isDragOver, setIsDragOver] = React.useState(false);

    const handleDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!hasDragType(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!isDragOver) setIsDragOver(true);
    };

    const handleDragLeave = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsDragOver(false);
        }
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
        if (!hasDragType(e)) return;
        e.preventDefault();
        setIsDragOver(false);
        const taskId = e.dataTransfer.getData(DRAG_MIME);
        if (taskId) {
            const taskBeingDropped = tasks.find((t) => t.id === taskId);
            if (taskBeingDropped?.createWorkItemDevOps) {
                console.warn("[KanbanColumn] Cannot move task with createWorkItemDevOps=true");
                return;
            }
            onDropTask(taskId, column.value);
        }
    };

    return (
        <section
            aria-label={`${column.label} (${tasks.length})`}
            className={`${styles.column} ${compact ? styles.columnCompact : ""} ${isDragOver ? styles.columnDragOver : ""}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            <div className={styles.header}>
                <div className={styles.titleGroup}>
                    <Text className={styles.title} title={column.label}>
                        {column.label}
                    </Text>
                    <Badge appearance="tint" size="medium">
                        {tasks.length}
                    </Badge>
                </div>
            </div>

            <div className={styles.cardsContainer} role="list">
                {tasks.map((task) => (
                    <KanbanCard
                        key={task.id}
                        task={task}
                        isSaving={savingIds.has(task.id)}
                        locale={locale}
                        getString={getString}
                        onOpenTask={onOpenTask}
                    />
                ))}
                {tasks.length === 0 && (
                    <div className={styles.emptyPlaceholder}>
                        <Text>{getString("No_Tasks")}</Text>
                    </div>
                )}
            </div>
        </section>
    );
};

export const KanbanColumn = React.memo(KanbanColumnComponent);
