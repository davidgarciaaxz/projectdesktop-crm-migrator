import * as React from "react";
import { makeStyles, tokens, Theme } from "@fluentui/react-components";

export interface IProgressBarProps {
    label: string;
    value: number | null;
    amberThreshold: number;
    redThreshold: number;
    disabled: boolean;
    theme: Theme;
}

const useStyles = makeStyles({
    container: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalXS,
        width: "100%",
    },
    row: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalM,
        justifyContent: "space-between",
    },
    barWrapper: {
        flex: 1,
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalS,
    },
    bar: {
        flex: 1,
        height: "10px",
        borderRadius: tokens.borderRadiusSmall,
        backgroundColor: "#E6E9EE",
        overflow: "hidden",
        position: "relative",
    },
    barFill: {
        height: "100%",
        transition: "width 0.3s ease",
        borderRadius: tokens.borderRadiusSmall,
    },
    label: {
        fontSize: tokens.fontSizeBase300,
        color: tokens.colorNeutralForeground1,
        fontWeight: tokens.fontWeightSemibold,
        minWidth: "150px",
    },
    value: {
        fontSize: tokens.fontSizeBase300,
        fontWeight: tokens.fontWeightSemibold,
        minWidth: "60px",
        textAlign: "right",
    },
    valueNo: {
        color: "#9AA3AF",
    },
    valueGreen: {
        color: "#3DB36B",
    },
    valueAmber: {
        color: "#F2B134",
    },
    valueRed: {
        color: "#E05A47",
    },
});

const getColor = (value: number | null, amberThreshold: number, redThreshold: number): string => {
    if (value === null || value === undefined) return "#E6E9EE";
    if (value < amberThreshold) return "#3DB36B";
    if (value < redThreshold) return "#F2B134";
    return "#E05A47";
};

const getValueClass = (value: number | null, amberThreshold: number, redThreshold: number, styles: ReturnType<typeof useStyles>) => {
    if (value === null || value === undefined) return styles.valueNo;
    if (value < amberThreshold) return styles.valueGreen;
    if (value < redThreshold) return styles.valueAmber;
    return styles.valueRed;
};

export const ProgressBar: React.FC<IProgressBarProps> = ({
    label,
    value,
    amberThreshold,
    redThreshold,
    disabled,
    theme,
}) => {
    const styles = useStyles();

    const displayValue = value === null || value === undefined ? "Sin datos" : `${value.toFixed(2)}%`;
    const fillWidth = value === null || value === undefined ? "0%" : `${Math.min(value, 100)}%`;
    const fillColor = getColor(value, amberThreshold, redThreshold);
    const valueClass = getValueClass(value, amberThreshold, redThreshold, styles);

    return (
        <div className={styles.container}>
            <div className={styles.row}>
                <div className={styles.label}>{label}</div>
                <div className={styles.barWrapper}>
                    <div className={styles.bar}>
                        <div
                            className={styles.barFill}
                            style={{
                                width: fillWidth,
                                backgroundColor: fillColor,
                            }}
                        />
                    </div>
                </div>
                <div className={`${styles.value} ${valueClass}`}>
                    {displayValue}
                </div>
            </div>
        </div>
    );
};
