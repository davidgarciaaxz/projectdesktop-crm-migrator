import * as React from "react";
import { makeStyles, tokens, Theme } from "@fluentui/react-components";
import { ProgressBar } from "./ProgressBar";

interface IProgressBar {
    label: string;
    value: number | null;
}

export interface IProgressBarsControlProps {
    bars: IProgressBar[];
    amberThreshold: number;
    redThreshold: number;
    disabled: boolean;
    masked: boolean;
    theme: Theme;
}

const useStyles = makeStyles({
    root: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalM,
        width: "100%",
        padding: tokens.spacingVerticalS,
    },
    masked: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase300,
    },
});

export const ProgressBarsControl: React.FC<IProgressBarsControlProps> = ({
    bars,
    amberThreshold,
    redThreshold,
    disabled,
    masked,
    theme,
}) => {
    const styles = useStyles();

    if (masked) {
        return <div className={styles.masked}>••••••••</div>;
    }

    if (bars.length === 0) {
        return <div className={styles.masked}>Sin datos</div>;
    }

    return (
        <div className={styles.root}>
            {bars.map((bar, index) => (
                <ProgressBar
                    key={index}
                    label={bar.label}
                    value={bar.value}
                    amberThreshold={amberThreshold}
                    redThreshold={redThreshold}
                    disabled={disabled}
                    theme={theme}
                />
            ))}
        </div>
    );
};
