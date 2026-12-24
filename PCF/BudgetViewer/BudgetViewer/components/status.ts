import { Light, LightReason } from "../model/budget";
import { BUDGET_STATUS, BudgetLine, BudgetVersion, GetString } from "../model/types";
import { EMPTY, Formatters, template } from "./format";
import { PillTone } from "./styles";

const STATUS_KEYS: Record<number, string> = {
    [BUDGET_STATUS.draft]: "status1",
    [BUDGET_STATUS.inReview]: "status2",
    [BUDGET_STATUS.approved]: "status3",
    [BUDGET_STATUS.rejected]: "status4",
    [BUDGET_STATUS.revised]: "status5",
};

/** Status of a version: the formatted statuscode of Dataverse, else the resx name. */
export function statusText(version: BudgetVersion, getString: GetString): string {
    if (version.statusLabel !== "") return version.statusLabel;
    const key = version.status === undefined ? undefined : STATUS_KEYS[version.status] as string | undefined;
    return key ? getString(key) : getString("statusUnknown");
}

export function statusTone(version: BudgetVersion): PillTone {
    switch (version.status) {
        case BUDGET_STATUS.approved:
            return "ok";
        case BUDGET_STATUS.inReview:
            return "warning";
        case BUDGET_STATUS.rejected:
            return "error";
        default:
            return "neutral";
    }
}

/** Text of the version selector: "Version - 1.1 · Approved 15/10/2026". */
export function versionOption(version: BudgetVersion, getString: GetString, fmt: Formatters): string {
    const status = statusText(version, getString);
    return version.approvedOn !== undefined && version.status === BUDGET_STATUS.approved
        ? template(getString("versionOptionDate"), version.name || EMPTY, status, fmt.day(version.approvedOn))
        : template(getString("versionOption"), version.name || EMPTY, status);
}

/** Name of the cost type of a line: Labour, Expenses, Material, or the formatted classification of any other type. */
export function costTypeName(line: BudgetLine, getString: GetString): string {
    switch (line.costType) {
        case "time":
            return getString("typeTime");
        case "expense":
            return getString("typeExpense");
        case "material":
            return getString("typeMaterial");
        default:
            return line.classLabel || getString("typeOther");
    }
}

const LIGHT_KEYS: Record<Light, string> = { red: "lightRed", amber: "lightAmber", green: "lightGreen" };
const REASON_KEYS: Record<LightReason, string> = {
    consumptionOver: "reasonConsumptionOver",
    forecastOverCeiling: "reasonForecastOverCeiling",
    consumptionHigh: "reasonConsumptionHigh",
    forecastOverBudget: "reasonForecastOverBudget",
};

export const lightText = (light: Light, getString: GetString): string => getString(LIGHT_KEYS[light]);

/** Tooltip of a traffic light: why it has that colour, and the standard consumption of Project Operations. */
export function lightTip(light: Light, reasons: readonly LightReason[], standardConsumption: number | undefined, getString: GetString, fmt: Formatters): string {
    const why = reasons.length > 0 ? reasons.map((reason) => getString(REASON_KEYS[reason])).join(" · ") : getString("reasonGreen");
    return `${lightText(light, getString)}: ${why}. ${template(getString("standardConsumption"), fmt.points(standardConsumption))}`;
}

/** Label of a line inside its group: task and role (by cost type) or role / resource / description (by task). */
export function lineLabel(line: BudgetLine, byTask: boolean, getString: GetString): string {
    const who = line.role || line.resource;
    if (byTask) return who || line.description || costTypeName(line, getString);
    const parts = [line.taskName || getString("noTask"), who].filter((part) => part !== "");
    return parts.join(" · ");
}
