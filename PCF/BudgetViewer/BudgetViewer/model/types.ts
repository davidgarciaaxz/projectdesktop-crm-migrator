import { DayKey } from "./period";

export type GetString = (key: string) => string;

/** msdyn_transactionclassification of a cost line: Time, Expense, Material or anything else. */
export type CostType = "time" | "expense" | "material" | "other";

/** statuscode of msdyn_budget. */
export const BUDGET_STATUS = { draft: 1, inReview: 2, approved: 3, rejected: 4, revised: 5 } as const;

/** One msdyn_budget (budget version) of the project. */
export interface BudgetVersion {
    id: string;
    /** msdyn_name, for example "Version - 1.1". */
    name: string;
    major?: number;
    minor?: number;
    status?: number;
    /** Formatted statuscode (user language); empty when Dataverse did not send it. */
    statusLabel: string;
    approvedOn?: DayKey;
    approvedBy: string;
    /** Formatted msdyn_budgetperiodinterval. */
    interval: string;
    createdOn?: Date;
    /** Σ msdyn_budgetamount of its active cost lines (aggregate query); undefined when it could not be read. */
    total?: number;
}

/** One period (normally a month) of a budget line: msdyn_budgetlinedetail rows of the same month added up. */
export interface BudgetMonth {
    /** year * 12 + month (0-11) of the period start. */
    index: number;
    start?: DayKey;
    end?: DayKey;
    amount: number;
    actual: number;
    forecast: number;
    quantity: number;
}

/** One active cost msdyn_budgetline of the selected version. */
export interface BudgetLine {
    id: string;
    costType: CostType;
    /** Formatted msdyn_transactionclassification. */
    classLabel: string;
    taskId: string;
    taskName: string;
    role: string;
    resource: string;
    description: string;
    start?: DayKey;
    end?: DayKey;
    quantity?: number;
    /** msdyn_amount: budget without contingency. */
    amount: number;
    /** msdyn_budgetcontingency. */
    contingency: number;
    /** msdyn_budgetamount: budget with contingency. */
    budgetAmount: number;
    actual: number;
    forecast: number;
    forecastWithContingency?: number;
    /** msdyn_amountvariance of Project Operations (budget with contingency − forecast). */
    standardVariance?: number;
    /** msdyn_consumptionpercent of Project Operations. */
    standardConsumption?: number;
    modifiedOn?: Date;
    /** Monthly distribution, sorted by month. */
    months: BudgetMonth[];
}

/** Current EVM baseline (Completed or Approved, highest number), same choice as the CalculateEvm plugin. */
export interface BaselineInfo {
    id: string;
    name: string;
    /** Σ axz_totalcost of all non-summary baseline tasks. */
    bacTotal: number;
}

export interface ProjectInfo {
    name: string;
    /** _msdyn_budget_value: budget version in force. */
    currentBudgetId: string;
    /** axz_approvedbudget (missing in older environments). */
    approvedBudget?: number;
    approvedBudgetDate?: DayKey;
}

/** Everything that does not depend on the selected version. */
export interface BudgetHeader {
    project: ProjectInfo;
    /** Newest first. */
    versions: BudgetVersion[];
    totalsError?: string;
    baseline?: BaselineInfo;
    baselineError?: string;
}

export interface LineLoad {
    budgetId: string;
    lines: BudgetLine[];
    /** The monthly distribution could not be read: lines come without months. */
    detailsError?: string;
}
