import { ProaModel, ProjectForm } from "./types";

export const CODE_PATTERN = /^I-\d{4}(\.\d+)*$/;
export const DEFAULT_TEMPLATE_NAME = "MPP - Calendario 09-13 15-19";

export function createInitialForm(model: ProaModel): ProjectForm {
    return {
        name: model.projName,
        code: model.code,
        startDate: "",
        projectManager: null,
        technicalLead: null,
        workHourTemplate: null,
        portfolio: null,
        description: model.ficha["DESCRIPCION PROYECTO"] || "",
        options: { milestones: true, notesToDescription: true, summaryLinks: "import" },
    };
}

/** Resx keys of the labels of the required fields that are still empty. */
export function missingFields(form: ProjectForm): string[] {
    const missing: string[] = [];
    if (!form.name.trim()) missing.push("Project_Name");
    if (!form.code.trim()) missing.push("Project_Code");
    if (!form.startDate) missing.push("Project_StartDate");
    if (!form.projectManager) missing.push("Project_Manager");
    if (!form.workHourTemplate) missing.push("Project_Calendar");
    return missing;
}
