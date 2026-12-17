import * as React from "react";
import { Text, tokens } from "@fluentui/react-components";
import { Translate } from "../proa/types";

export interface IStepIndicatorProps {
    current: number;
    t: Translate;
}

const STEP_KEYS = ["Step_File", "Step_Checks", "Step_Project", "Step_Confirm"];
const ENABLED_STEPS = 3;

export const StepIndicator: React.FC<IStepIndicatorProps> = ({ current, t }) => (
    <div style={{ display: "flex", gap: tokens.spacingHorizontalL, flexWrap: "wrap", marginBottom: tokens.spacingVerticalL }}>
        {STEP_KEYS.map((key, i) => {
            const n = i + 1;
            const disabled = n > ENABLED_STEPS;
            const active = n === current;
            return (
                <div
                    key={key}
                    aria-disabled={disabled}
                    aria-current={active ? "step" : undefined}
                    style={{ display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, opacity: disabled ? 0.5 : 1 }}
                >
                    <span
                        style={{
                            width: 28,
                            height: 28,
                            borderRadius: "50%",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontWeight: tokens.fontWeightSemibold,
                            background: active ? tokens.colorBrandBackground : tokens.colorNeutralBackground5,
                            color: active ? tokens.colorNeutralForegroundOnBrand : tokens.colorNeutralForeground2,
                        }}
                    >
                        {n}
                    </span>
                    <span style={{ display: "flex", flexDirection: "column" }}>
                        <Text weight={active ? "semibold" : "regular"}>{t(key)}</Text>
                        {disabled && <Text size={200}>{t("Step_ComingSoon")}</Text>}
                    </span>
                </div>
            );
        })}
    </div>
);
