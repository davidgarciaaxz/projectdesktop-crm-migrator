import { fichaSummary } from "./projectForm";
import { ImportRecord, ProaFileInfo, ProaModel, ProjectForm } from "./types";

const NAME_MAX_LENGTH = 200;
const FILE_NAME_MAX_LENGTH = 260;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function pad(n: number): string {
    return String(n).padStart(2, "0");
}

/** "dd/MM/yyyy HH:mm" in local time. */
export function formatStamp(date: Date): string {
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "<project name> - dd/MM/yyyy HH:mm", with the project name trimmed so it fits in 200 characters. */
export function buildImportName(projectName: string, now: Date): string {
    const suffix = ` - ${formatStamp(now)}`;
    return `${projectName.trim().slice(0, NAME_MAX_LENGTH - suffix.length)}${suffix}`;
}

/** ISO date-time of the PROA export date, or "" when the date in the sheet is not a valid yyyy-mm-dd. */
export function toExportIso(exp: string): string {
    if (!DATE_ONLY.test(exp)) return "";
    const date = new Date(exp);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== exp ? "" : date.toISOString();
}

/** Compact analysis JSON. `code` is the resx key of the check detail (the check id when it has none). */
export function buildAnalysisJson(model: ProaModel, now: Date): string {
    return JSON.stringify({
        version: 1,
        analyzedOn: now.toISOString(),
        stats: model.stats,
        checks: model.checks.map((c) => ({ status: c.status, code: c.detailKey || c.id, params: c.params })),
    });
}

export function buildImportRecord(model: ProaModel, fileInfo: ProaFileInfo, form: ProjectForm, now: Date): ImportRecord {
    const ficha = fichaSummary(model.ficha);
    return {
        name: buildImportName(form.name, now),
        fileName: fileInfo.name.slice(0, FILE_NAME_MAX_LENGTH),
        fileSize: fileInfo.sizeBytes,
        fileHash: fileInfo.hash,
        analysis: buildAnalysisJson(model, now),
        projectName: form.name.trim(),
        projectCode: form.code.trim(),
        startDate: form.startDate,
        projectType: ficha.type,
        securityClassification: ficha.security,
        offerStatus: ficha.offer,
        projectManagerLogin: model.ficha["JEFE DE PROYECTO"] || "",
        technicalLeadLogin: model.ficha["RESPONSABLE TECNICO"] || "",
        exportDate: toExportIso(model.exp),
        exportAuthor: ficha.author,
        template: model.template,
        options: JSON.stringify(form.options),
        taskCount: model.stats.tasks,
        dependencyCount: model.stats.links,
        warningCount: model.stats.warn,
        projectManagerId: form.projectManager?.id ?? "",
        technicalLeadId: form.technicalLead?.id ?? "",
        workHourTemplateId: form.workHourTemplate?.id ?? "",
        portfolioId: form.portfolio?.id ?? "",
    };
}
