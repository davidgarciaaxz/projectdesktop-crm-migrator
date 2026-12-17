import * as React from "react";
import { MessageBar, MessageBarBody } from "@fluentui/react-components";
import { DuplicateInfo, Translate } from "../proa/types";

export interface IDuplicateAlertsProps {
    t: Translate;
    duplicates: DuplicateInfo | null;
}

/** Warnings about projects with the same name and files that were already imported. */
export const DuplicateAlerts: React.FC<IDuplicateAlertsProps> = ({ t, duplicates }) => {
    const formatDate = (iso: string): string => (iso ? new Date(iso).toLocaleDateString(t("Review_Locale")) : "");
    return (
        <>
            {duplicates && duplicates.projects.length > 0 && (
                <MessageBar intent="warning">
                    <MessageBarBody>
                        {t("Project_DupProjects", duplicates.projects.map((p) => `${p.name} (${formatDate(p.createdOn)})`).join("; "))}
                    </MessageBarBody>
                </MessageBar>
            )}
            {duplicates?.imports.map((i) => (
                <MessageBar key={i.id} intent="warning">
                    <MessageBarBody>
                        {t("Project_DupImport", i.name || t("Project_Unnamed"), formatDate(i.completedOn), i.projectName || t("Project_Unnamed"))}
                    </MessageBarBody>
                </MessageBar>
            ))}
        </>
    );
};
