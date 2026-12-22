import { buildJson } from "./analyzer";
import { buildProaForm } from "./projectForm";
import { ProaModel, ProjectForm } from "./types";

/** Text of the proa-payload.json note: compact (one line) when it is attached to the request, indented otherwise. */
export function buildPayloadText(model: ProaModel, fileName: string, form: ProjectForm, fileHash: string, compact: boolean): string {
    return JSON.stringify(buildJson(model, fileName, buildProaForm(model, form, fileHash)), null, compact ? undefined : 1);
}
