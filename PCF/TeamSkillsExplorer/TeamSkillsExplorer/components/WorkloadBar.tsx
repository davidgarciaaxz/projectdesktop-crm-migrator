import { Spinner } from "@fluentui/react-components";
import * as React from "react";
import { PersonWorkload } from "../data/model";
import { WorkloadTone, workloadTone, workloadTooltipValues } from "../logic/workloadView";
import { palette } from "./palette";
import { GetString, fill } from "./util";

export interface WorkloadBarProps {
    workload: PersonWorkload;
    /** Occupancy % from which the bar turns amber. */
    threshold: number;
    getString: GetString;
    locale: string;
    /** Narrower bar for the list view. */
    compact?: boolean;
}

// Green below the threshold, amber from the threshold to 100 %, red above 100 %.
const BAR_COLORS: Record<WorkloadTone, string> = { ok: "#107C10", watch: "#B97A00", risk: "#C4314B" };

const styles: Record<string, React.CSSProperties> = {
    inline: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: palette.textMuted },
    muted: { fontSize: "12px", color: palette.textMuted },
    bar: { display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600, color: palette.navy },
    track: { flex: "1 1 auto", height: "10px", overflow: "hidden", backgroundColor: palette.soft, borderRadius: "5px" },
    fill: { display: "block", height: "100%", borderRadius: "5px" },
    value: { minWidth: "40px", textAlign: "right" },
};

export const WorkloadBar: React.FC<WorkloadBarProps> = ({ workload, threshold, getString, locale, compact = false }) => {
    if (workload.status === "loading") {
        const label = getString("WorkloadCalculating");
        return (
            <span style={styles.inline} role="status" aria-label={label} title={label}>
                <Spinner size="tiny" />
                <span>{label}</span>
            </span>
        );
    }
    if (workload.status === "error") {
        return <span style={styles.muted} title={workload.message}>{getString("WorkloadUnavailable")}</span>;
    }
    const values = workloadTooltipValues(workload, locale) ?? [];
    const tooltip = fill(getString("WorkloadTooltip"), ...values);
    if (workload.percent === null) return <span style={styles.muted} title={tooltip}>{getString("WorkloadNoCapacity")}</span>;
    const color = BAR_COLORS[workloadTone(workload.percent, threshold)];
    const percentText = `${workload.percent} %`;
    return (
        <span style={{ ...styles.bar, width: compact ? "130px" : "170px", maxWidth: "100%" }} title={tooltip} aria-label={`${percentText}. ${tooltip}`}>
            <span style={styles.track} aria-hidden="true">
                <span style={{ ...styles.fill, width: `${Math.min(100, workload.percent)}%`, backgroundColor: color }} />
            </span>
            <span style={styles.value}>{percentText}</span>
        </span>
    );
};
