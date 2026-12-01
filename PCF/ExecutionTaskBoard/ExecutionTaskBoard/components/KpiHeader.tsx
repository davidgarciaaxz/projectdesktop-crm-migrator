import * as React from "react";
import {
    Badge,
    ToggleButton,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import {
    ErrorCircleRegular,
    WarningRegular,
    TaskListSquareLtrRegular,
} from "@fluentui/react-icons";
import { FilterAlertMode, IKpiSummary } from "../models/KanbanModels";

interface KpiHeaderProps {
    kpi: IKpiSummary;
    activeAlertMode: FilterAlertMode;
    selectedStatusValue: number | null;
    getString: (key: string) => string;
    onSelectAlertMode: (mode: FilterAlertMode) => void;
    onSelectStatus: (statusValue: number | null) => void;
}

const useStyles = makeStyles({
    root: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: tokens.spacingHorizontalM,
        paddingBottom: tokens.spacingVerticalS,
        borderBottomWidth: "1px",
        borderBottomStyle: "solid",
        borderBottomColor: tokens.colorNeutralStroke2,
    },
    metricsGroup: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: tokens.spacingHorizontalS,
    },
    kpiCard: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXS,
        paddingTop: tokens.spacingVerticalXXS,
        paddingBottom: tokens.spacingVerticalXXS,
        paddingLeft: tokens.spacingHorizontalS,
        paddingRight: tokens.spacingHorizontalS,
        backgroundColor: tokens.colorNeutralBackground2,
        borderRadius: tokens.borderRadiusMedium,
        cursor: "pointer",
        userSelect: "none",
        fontFamily: "inherit",
        color: tokens.colorNeutralForeground1,
        transitionProperty: "background-color, border-color",
        transitionDuration: "0.1s",
        transitionTimingFunction: "ease",
        borderTopWidth: "1px",
        borderBottomWidth: "1px",
        borderLeftWidth: "1px",
        borderRightWidth: "1px",
        borderTopStyle: "solid",
        borderBottomStyle: "solid",
        borderLeftStyle: "solid",
        borderRightStyle: "solid",
        borderTopColor: "transparent",
        borderBottomColor: "transparent",
        borderLeftColor: "transparent",
        borderRightColor: "transparent",
        ":hover": {
            backgroundColor: tokens.colorNeutralBackground2Hover,
        },
    },
    kpiCardActive: {
        borderTopColor: tokens.colorBrandStroke1,
        borderBottomColor: tokens.colorBrandStroke1,
        borderLeftColor: tokens.colorBrandStroke1,
        borderRightColor: tokens.colorBrandStroke1,
        backgroundColor: tokens.colorNeutralBackground1,
    },
    statusBadgesGroup: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalXS,
        flexWrap: "wrap",
    },
    label: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground2,
    },
    value: {
        fontWeight: tokens.fontWeightSemibold,
        fontSize: tokens.fontSizeBase300,
    },
});

export const KpiHeader: React.FC<KpiHeaderProps> = ({
    kpi,
    activeAlertMode,
    selectedStatusValue,
    getString,
    onSelectAlertMode,
    onSelectStatus,
}) => {
    const styles = useStyles();

    return (
        <div className={styles.root}>
            <div className={styles.metricsGroup}>
                {/* Total Tareas */}
                <button
                    type="button"
                    aria-pressed={activeAlertMode === "all"}
                    className={`${styles.kpiCard} ${activeAlertMode === "all" ? styles.kpiCardActive : ""}`}
                    onClick={() => onSelectAlertMode("all")}
                    title={getString("Total_Tasks")}
                >
                    <TaskListSquareLtrRegular />
                    <span className={styles.label}>{getString("Total_Tasks")}:</span>
                    <span className={styles.value}>{kpi.total}</span>
                </button>

                {/* Alerta Vencidas */}
                <button
                    type="button"
                    aria-pressed={activeAlertMode === "overdue"}
                    className={`${styles.kpiCard} ${activeAlertMode === "overdue" ? styles.kpiCardActive : ""}`}
                    onClick={() =>
                        onSelectAlertMode(activeAlertMode === "overdue" ? "all" : "overdue")
                    }
                    title={getString("Alert_Overdue_Tooltip")}
                >
                    <Badge
                        appearance="filled"
                        color="danger"
                        icon={<ErrorCircleRegular />}
                        size="medium"
                    >
                        {kpi.overdueCount}
                    </Badge>
                    <span className={styles.label}>{getString("Overdue_Tasks")}</span>
                </button>

                {/* Alerta <= 7 Días */}
                <button
                    type="button"
                    aria-pressed={activeAlertMode === "warning_7days"}
                    className={`${styles.kpiCard} ${activeAlertMode === "warning_7days" ? styles.kpiCardActive : ""}`}
                    onClick={() =>
                        onSelectAlertMode(activeAlertMode === "warning_7days" ? "all" : "warning_7days")
                    }
                    title={getString("Alert_Soon_Tooltip")}
                >
                    <Badge
                        appearance="filled"
                        color="warning"
                        icon={<WarningRegular />}
                        size="medium"
                    >
                        {kpi.dueIn7DaysCount}
                    </Badge>
                    <span className={styles.label}>{getString("Due_Soon_Tasks")}</span>
                </button>

                {/* Conteo por cada Estado del Choice - Clickable para filtrar */}
                <div className={styles.statusBadgesGroup}>
                    {Array.from(kpi.byStatus.entries()).map(([value, item]) => {
                        const isSelected = selectedStatusValue === value;
                        return (
                            <ToggleButton
                                key={value}
                                size="small"
                                shape="circular"
                                checked={isSelected}
                                appearance={isSelected ? "primary" : "outline"}
                                onClick={() => onSelectStatus(isSelected ? null : value)}
                                title={`${item.label}: ${item.count} (${isSelected ? getString("Clear_Filters") : getString("Filter_By_Status")})`}
                            >
                                {item.label}: {item.count}
                            </ToggleButton>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};
