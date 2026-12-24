import * as React from "react";
import { Button, Tooltip, makeStyles } from "@fluentui/react-components";
import { Rag } from "../metrics";
import { palette, toneColor } from "./palette";
import { HelpText } from "./HelpText";

export interface KpiItem {
    label: string;
    value: string;
    subtitle?: string;
    hint?: string;
    tone: Rag;
    negative?: boolean;
    help?: string;
}

const useStyles = makeStyles({
    grid: {
        display: "grid",
        gridTemplateColumns: "repeat(8, minmax(0, 1fr))",
        gap: "8px",
        "@media (max-width: 1100px)": { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" },
        "@media print": { gridTemplateColumns: "repeat(8, minmax(0, 1fr))" },
    },
    detail: {
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(128px, 1fr))",
        gap: "8px",
    },
    card: {
        backgroundColor: palette.card,
        border: `1px solid ${palette.border}`,
        borderLeftWidth: "4px",
        borderRadius: "8px",
        padding: "8px 10px 10px",
        minWidth: 0,
    },
    labelRow: { display: "flex", alignItems: "center", gap: "2px" },
    helpIcon: {
        minWidth: "20px",
        height: "20px",
        padding: 0,
        color: palette.textMuted,
        fontSize: "13px",
        lineHeight: "1",
        "@media print": { display: "none" },
    },
    label: {
        margin: 0,
        color: palette.textMuted,
        fontSize: "11px",
        fontWeight: 600,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
    },
    value: {
        margin: "4px 0 0",
        color: palette.text,
        fontSize: "20px",
        fontWeight: 600,
        lineHeight: "1.2",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        minWidth: 0,
    },
    subtitle: {
        margin: "2px 0 0",
        color: palette.textMuted,
        fontSize: "11px",
        lineHeight: "1.3",
    },
    hint: {
        margin: "4px 0 0",
        color: palette.textMuted,
        fontSize: "11px",
        lineHeight: "1.3",
    },
});

const VALUE_FONT_PX = 20;

const valueFontSize = (value: string): string => {
    const length = value.length;
    if (length >= 14) return `${VALUE_FONT_PX * 0.75}px`;
    if (length >= 12) return `${VALUE_FONT_PX * 0.85}px`;
    return `${VALUE_FONT_PX}px`;
};

export const HelpIcon: React.FC<{ help: string; label: string }> = ({ help, label }) => {
    const styles = useStyles();
    return (
        <Tooltip content={<HelpText text={help} />} relationship="description">
            <Button data-noprint className={styles.helpIcon} appearance="transparent" size="small" aria-label={label}>ⓘ</Button>
        </Tooltip>
    );
};

export const KpiGrid: React.FC<{ items: KpiItem[]; detail?: boolean; helpLabel?: string }> = ({ items, detail, helpLabel }) => {
    const styles = useStyles();
    return (
        <div className={detail ? styles.detail : styles.grid}>
            {items.map((item) => {
                const valueColor = item.tone !== "neutral" ? toneColor(item.tone) : item.negative ? palette.bad : undefined;
                return (
                    <article key={item.label} className={styles.card} style={{ borderLeftColor: toneColor(item.tone) }}>
                        <div className={styles.labelRow}>
                            <p className={styles.label}>{item.label}</p>
                            {item.help ? <HelpIcon help={item.help} label={helpLabel ?? item.label} /> : null}
                        </div>
                        {item.subtitle ? <p className={styles.subtitle}>{item.subtitle}</p> : null}
                        <p className={styles.value} style={{ fontSize: valueFontSize(item.value), ...(valueColor ? { color: valueColor } : {}) }} title={item.value}>{item.value}</p>
                        {item.hint ? <p className={styles.hint}>{item.hint}</p> : null}
                    </article>
                );
            })}
        </div>
    );
};
