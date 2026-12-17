import { ProaForm, ProaModel, ProjectForm } from "./types";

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

export function fichaValue(ficha: Record<string, string>, pattern: RegExp): string {
    const key = Object.keys(ficha).find((k) => pattern.test(k));
    return key ? ficha[key] : "";
}

export interface FichaSummary {
    type: string;
    security: string;
    offer: string;
    author: string;
}

export function fichaSummary(ficha: Record<string, string>): FichaSummary {
    return {
        type: fichaValue(ficha, /^TIPO/),
        security: fichaValue(ficha, /SEGURIDAD/),
        offer: fichaValue(ficha, /OFERTA/),
        author: fichaValue(ficha, /AUTOR|EXPORTADO POR|USUARIO/),
    };
}

/** Form data of the JSON sent to the importer (shared by "Download JSON" and the request payload). */
export function buildProaForm(model: ProaModel, form: ProjectForm, fileHash: string): ProaForm {
    return {
        name: form.name.trim(),
        code: form.code.trim(),
        startDate: form.startDate,
        projectManagerId: form.projectManager?.id ?? "",
        projectManagerLogin: model.ficha["JEFE DE PROYECTO"] || "",
        projectManagerName: form.projectManager?.fullName ?? "",
        technicalLeadId: form.technicalLead?.id ?? "",
        technicalLeadLogin: model.ficha["RESPONSABLE TECNICO"] || "",
        technicalLeadName: form.technicalLead?.fullName ?? "",
        workHourTemplateId: form.workHourTemplate?.id ?? "",
        workHourTemplateName: form.workHourTemplate?.name ?? "",
        portfolioId: form.portfolio?.id ?? "",
        portfolioName: form.portfolio?.name ?? "",
        description: form.description,
        options: form.options,
        fileHash,
    };
}

/** Resx keys of the labels of the required fields that are still empty. */
export function missingFields(form: ProjectForm): string[] {
    const missing: string[] = [];
    if (!form.name.trim()) missing.push("Project_Name");
    if (!form.startDate) missing.push("Project_StartDate");
    if (!form.projectManager) missing.push("Project_Manager");
    if (!form.workHourTemplate) missing.push("Project_Calendar");
    return missing;
}
