import * as React from "react";
import { makeStyles } from "@fluentui/react-components";
import { ProgramProject, ScheduleData } from "../models";
import { buildMilestoneRows, todayKey } from "../programSchedule";
import { MilestonesTable } from "./MilestonesTable";
import { palette } from "./palette";
import { ProgramTimeline } from "./ProgramTimeline";

export interface ScheduleTabProps {
    projects: ProgramProject[];
    data: ScheduleData;
    locale: string;
    getString: (key: string) => string;
    /** Print mode: fixed timeline width in px, all milestones, no controls. */
    printWidth?: number;
    /** Portfolio mode: program name by project id (adds the Program column to the milestones). */
    programNames?: ReadonlyMap<string, string>;
}

const useStyles = makeStyles({
    root: { display: "flex", flexDirection: "column", gap: "20px", width: "100%", minWidth: 0, boxSizing: "border-box" },
    title: { margin: "0 0 8px", fontSize: "16px", fontWeight: 600 },
    section: { borderTop: `1px solid ${palette.border}`, paddingTop: "16px" },
});

export const ScheduleTab: React.FC<ScheduleTabProps> = ({ projects, data, locale, getString, printWidth, programNames }) => {
    const styles = useStyles();
    const today = todayKey();
    const milestones = React.useMemo(() => buildMilestoneRows(projects, data, today), [projects, data, today]);
    return (
        <div className={styles.root}>
            <section>
                <h3 className={styles.title}>{getString("TimelineTitle")}</h3>
                <ProgramTimeline projects={projects} milestones={milestones} today={today} locale={locale} getString={getString} fixedWidth={printWidth} />
            </section>
            <section className={styles.section}>
                <MilestonesTable
                    milestones={milestones}
                    locale={locale}
                    getString={getString}
                    print={printWidth !== undefined}
                    programNames={programNames}
                />
            </section>
        </div>
    );
};
