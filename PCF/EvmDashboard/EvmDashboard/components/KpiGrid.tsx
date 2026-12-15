import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { Rag } from "../metrics";
import { palette, toneColor } from "./palette";

export interface KpiItem {
    label: string;
    value: string;
    hint?: string;
    tone: Rag;
}

const useStyles = makeStyles({
    grid: {
        display: "grid",
        gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
        gap: "8px",
        "@media (max-width: 1100px)": { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" },
        "@media print": { gridTemplateColumns: "repeat(6, minmax(0, 1fr))" },
    },
    detail: {
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(128px, 1fr))",
        gap: "8px",
    },
    card: {
        backgroundColor: palette.card,
        borderTopWidth: "3px",
        borderTopStyle: "solid",
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderBottomWidth: "1px",
        borderBottomStyle: "solid",
        borderLeftWidth: "1px",
        borderLeftStyle: "solid",
        borderRightColor: palette.line,
        borderBottomColor: palette.line,
        borderLeftColor: palette.line,
        borderRadius: "8px",
        padding: "8px 10px 10px",
        minWidth: 0,
    },
    label: {
        margin: 0,
        color: palette.muted,
        fontSize: "11px",
        fontWeight: 700,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
    },
    value: {
        margin: "4px 0 0",
        fontSize: "20px",
        fontWeight: 700,
        lineHeight: "1.2",
    },
    hint: {
        margin: "4px 0 0",
        color: palette.muted,
        fontSize: "11px",
        lineHeight: "1.3",
    },
});

export const KpiGrid: React.FC<{ items: KpiItem[]; detail?: boolean }> = ({ items, detail }) => {
    const styles = useStyles();
    return (
        <div className={detail ? styles.detail : styles.grid}>
            {items.map((item) => (
                <article key={item.label} className={styles.card} style={{ borderTopColor: toneColor(item.tone) }}>
                    <p className={styles.label}>{item.label}</p>
                    <p className={styles.value} style={{ color: toneColor(item.tone) }}>{item.value}</p>
                    {item.hint ? <p className={styles.hint}>{item.hint}</p> : null}
                </article>
            ))}
        </div>
    );
};
