import * as React from "react";
import {
    Badge,
    Link,
    Text,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import {
    CalendarLtrRegular,
    PersonRegular,
    WarningRegular,
    ErrorCircleRegular,
    LinkRegular,
} from "@fluentui/react-icons";
import { IExecutionTask } from "../models/KanbanModels";
import { DRAG_MIME } from "../config/constants";

interface KanbanCardProps {
    task: IExecutionTask;
    isSaving: boolean;
    locale: string;
    getString: (key: string) => string;
    onOpenTask: (id: string) => void;
}

const useStyles = makeStyles({
    card: {
        cursor: "pointer",
        padding: tokens.spacingVerticalS,
        backgroundColor: tokens.colorNeutralBackground1,
        borderRadius: tokens.borderRadiusMedium,
        boxShadow: tokens.shadow2,
        transition: "box-shadow 0.15s ease-in-out, transform 0.1s ease-in-out",
        ":hover": {
            boxShadow: tokens.shadow4,
            transform: "translateY(-1px)",
        },
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalXS,
        borderInlineStartWidth: "4px",
        borderInlineStartStyle: "solid",
    },
    saving: {
        opacity: 0.6,
        cursor: "progress",
    },
    borderNone: {
        borderInlineStartColor: tokens.colorNeutralStroke1,
    },
    borderWarning: {
        borderInlineStartColor: tokens.colorPaletteGoldBorderActive,
    },
    borderOverdue: {
        borderInlineStartColor: tokens.colorPaletteRedBorderActive,
    },
    header: {
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: tokens.spacingHorizontalXS,
    },
    title: {
        fontWeight: tokens.fontWeightSemibold,
        fontSize: tokens.fontSizeBase300,
        color: tokens.colorNeutralForeground1,
        wordBreak: "break-word",
        textAlign: "start",
        minWidth: 0,
    },
    metaRow: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXS,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
    },
    metaIcon: {
        fontSize: "14px",
        flexShrink: 0,
    },
    effortBox: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: tokens.colorNeutralBackground2,
        padding: `${tokens.spacingVerticalXXS} ${tokens.spacingHorizontalXS}`,
        borderRadius: tokens.borderRadiusSmall,
        marginTop: tokens.spacingVerticalXXS,
        fontSize: tokens.fontSizeBase200,
    },
    effortItem: {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
    },
    effortLabel: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground3,
        textTransform: "uppercase",
    },
    effortValue: {
        fontWeight: tokens.fontWeightSemibold,
        color: tokens.colorNeutralForeground1,
    },
    devOpsLink: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXXS,
        marginTop: tokens.spacingVerticalXXS,
        fontSize: tokens.fontSizeBase200,
    },
});

const KanbanCardComponent: React.FC<KanbanCardProps> = ({
    task,
    isSaving,
    locale,
    getString,
    onOpenTask,
}) => {
    const styles = useStyles();

    const borderClass =
        task.alertLevel === "overdue"
            ? styles.borderOverdue
            : task.alertLevel === "warning_7days"
            ? styles.borderWarning
            : styles.borderNone;

    const dateFormatter = React.useMemo(
        () => new Intl.DateTimeFormat(locale, { dateStyle: "short" }),
        [locale]
    );
    const formattedDate = task.targetDate ? dateFormatter.format(task.targetDate) : null;

    const isDraggingRef = React.useRef(false);
    const dragTimerRef = React.useRef<number | undefined>(undefined);
    React.useEffect(() => () => window.clearTimeout(dragTimerRef.current), []);

    const handleDragStart = (e: React.DragEvent<HTMLDivElement>): void => {
        isDraggingRef.current = true;
        e.dataTransfer.setData(DRAG_MIME, task.id);
        e.dataTransfer.effectAllowed = "move";
    };

    const handleDragEnd = (): void => {
        window.clearTimeout(dragTimerRef.current);
        dragTimerRef.current = window.setTimeout(() => {
            isDraggingRef.current = false;
        }, 150);
    };

    // Mouse convenience: clicking anywhere on the card opens it. The title link covers keyboard users.
    const handleCardClick = (): void => {
        if (isDraggingRef.current) return;
        onOpenTask(task.id);
    };

    const handleTitleClick = (e: React.MouseEvent): void => {
        e.stopPropagation();
        onOpenTask(task.id);
    };

    const alertText =
        task.alertLevel === "overdue"
            ? getString("Alert_Overdue_Tooltip")
            : task.alertLevel === "warning_7days"
            ? getString("Alert_Soon_Tooltip")
            : "";
    const days = task.daysDiff !== null ? `${Math.abs(task.daysDiff)}${getString("Days_Unit")}` : "";
    const hours = getString("Hours_Unit");
    const resourceName = task.bookableResourceName?.trim() ? task.bookableResourceName : getString("Unassigned");

    return (
        <div
            role="listitem"
            draggable={!isSaving}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onClick={handleCardClick}
            aria-busy={isSaving}
            className={`${styles.card} ${borderClass} ${isSaving ? styles.saving : ""}`}
        >
            <div className={styles.header}>
                <Link as="button" className={styles.title} onClick={handleTitleClick} title={task.name}>
                    {task.name}
                </Link>
            </div>

            <div className={styles.metaRow}>
                <PersonRegular className={styles.metaIcon} />
                <Text truncate wrap={false}>
                    {resourceName}
                </Text>
            </div>

            {formattedDate && (
                <div className={styles.metaRow}>
                    <CalendarLtrRegular className={styles.metaIcon} />
                    <Text>{formattedDate}</Text>
                    {task.alertLevel !== "none" && (
                        <Badge
                            appearance="filled"
                            color={task.alertLevel === "overdue" ? "danger" : "warning"}
                            size="small"
                            icon={task.alertLevel === "overdue" ? <ErrorCircleRegular /> : <WarningRegular />}
                            title={alertText}
                            aria-label={`${alertText} ${days}`}
                        >
                            {days}
                        </Badge>
                    )}
                </div>
            )}

            <div className={styles.effortBox}>
                <div className={styles.effortItem}>
                    <span className={styles.effortLabel}>{getString("Original")}</span>
                    <span className={styles.effortValue}>{task.originalEstimate}{hours}</span>
                </div>
                <div className={styles.effortItem}>
                    <span className={styles.effortLabel}>{getString("Completed")}</span>
                    <span className={styles.effortValue}>{task.completedWork}{hours}</span>
                </div>
                <div className={styles.effortItem}>
                    <span className={styles.effortLabel}>{getString("Remaining")}</span>
                    <span className={styles.effortValue}>{task.remainingWork}{hours}</span>
                </div>
            </div>

            {task.devOpsUrl && (
                <div className={styles.devOpsLink}>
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
                </div>
            )}
        </div>
    );
};

export const KanbanCard = React.memo(KanbanCardComponent);
