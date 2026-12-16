import { RiskItem } from "../models/Risk";
import { classifyRisk } from "../utils/RiskCalculator";

const columns = {
    subject: "msdyn_subject",
    probability: "msdyn_riskprobability",
    impact: "axz_impact",
    description: "msdyn_description",
    mitigationPlan: "msdyn_mitigationplan",
    contingencyPlan: "msdyn_contingencyplan",
    project: "msdyn_project",
    showstopper: "axz_isshowstopper",
    owner: "ownerid",
};

function asBoolean(value: unknown): boolean | null {
    if (typeof value === "boolean") {
        return value;
    }
    if (typeof value === "number") {
        return value === 1;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const normalized = value.trim().toLocaleLowerCase();
        return normalized === "true" || normalized === "1";
    }
    return null;
}

function asText(value: unknown): string {
    if (typeof value === "string") {
        return value.trim();
    }
    return "";
}

export function mapRiskDataset(
    recordIds: string[],
    records: Record<string, ComponentFramework.PropertyHelper.DataSetApi.EntityRecord>,
    datasetColumns: ComponentFramework.PropertyHelper.DataSetApi.Column[],
    getString: (key: string) => string,
): RiskItem[] {
    const availableColumns = new Set(datasetColumns.map((column) => column.name));
    const readValue = (
        record: ComponentFramework.PropertyHelper.DataSetApi.EntityRecord,
        columnName: string,
    ): unknown => availableColumns.has(columnName) ? record.getValue(columnName) : undefined;
    const readFormattedValue = (
        record: ComponentFramework.PropertyHelper.DataSetApi.EntityRecord,
        columnName: string,
    ): string => availableColumns.has(columnName)
        ? asText(record.getFormattedValue(columnName))
        : "";

    return recordIds.flatMap((recordId, index) => {
        const record = records[recordId];
        if (!record) {
            return [];
        }
        const rawSubject = readValue(record, columns.subject);
        const subject = asText(rawSubject) || readFormattedValue(record, columns.subject) || getString("Untitled_Risk");
        const formattedImpact = readFormattedValue(record, columns.impact);
        const classification = classifyRisk(readValue(record, columns.probability), formattedImpact, getString);
        const description = asText(readValue(record, columns.description));
        const mitigationPlan = asText(readValue(record, columns.mitigationPlan));
        const contingencyPlan = asText(readValue(record, columns.contingencyPlan));
        const projectName = readFormattedValue(record, columns.project);
        const isShowstopper = asBoolean(readValue(record, columns.showstopper));
        const ownerName = readFormattedValue(record, columns.owner) || null;

        return [{
            id: record.getRecordId() || recordId,
            displayId: `R${index + 1}`,
            subject,
            ...classification,
            description: description || undefined,
            mitigationPlan: mitigationPlan || undefined,
            contingencyPlan: contingencyPlan || undefined,
            projectName: projectName || undefined,
            isShowstopper,
            ownerName,
        }];
    });
}
