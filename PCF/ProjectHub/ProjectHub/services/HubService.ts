/**
 * Data of the tiles (read only). Each tile has its own loader so that a failure only affects that tile; the queries shared by
 * several tiles (tasks, latest EVM snapshot) run once per load and only when a visible tile needs them.
 * Column names come from the controls and plugins that own each table:
 * - msdyn_projecttask / axz_progressupdate: ProgressEntry; msdyn_project.axz_pmpercentcomplete: AvancePM RecalculatePMProgressPlugin;
 * - axz_evmsnapshot / axz_evmthreshold / msdyn_projectrisk: EvmDashboard (api.ts);
 * - axz_projectbaseline: CalculateEvmPlugin (current = status Completed 2 or Approved 4, highest number); axz_baselinedate: MultipleBaseLine;
 * - msdyn_budgetline / axz_approvedbudget: BudgetViewer; msdyn_contractlinescheduleofvalue: ProjectBilling;
 * - msdyn_projectteam / bookableresource / msdyn_resourceassignment: AssignmentLoad; axz_projectlog: projectlog-tabla.ps1.
 */
import { DAY_MS, DayKey, dateOnlyKey, localDayKey, localInstant, monthOf } from "../model/period";
import {
    ASSIGNMENT_DAYS, LogRow, MilestoneRow, RiskRow, TeamRow, ThresholdRow, billingInfo, evmRules, hoursInWindow, logInfo, parsePlannedWork,
    progressInfo, riskInfo, taskStats, teamInfo,
} from "../model/rules";
import {
    AssignmentInfo, BaselineInfo, BillingInfo, BudgetInfo, EvmSnapshot, LogInfo, RiskInfo, TaskRow, TaskStats, TeamInfo, TileLoaders,
} from "../model/types";
import { FORMATTED, Row, checkedId, guid, num, retrieveAll, text } from "./dataverse";

const BASELINE_COMPLETED = 2;
const BASELINE_APPROVED = 4;
/** msdyn_module of cost lines (the budget also has revenue lines). */
const MODULE_COST = 192350000;
const BATCH = 50;

const TASK_COLUMNS = "msdyn_projecttaskid,_msdyn_parenttask_value,msdyn_summary,msdyn_scheduledstart,msdyn_scheduledend,axz_pmpercentcomplete";
const SNAPSHOT_BASE = "axz_periodstart,axz_cutoffdate,axz_bac,axz_ac,axz_cpi,axz_spi,axz_eac,axz_etc,axz_aclabor,axz_acmaterial";
/** PMO OESIA 22/12/2026 columns, then A.19 EV by cost type: read only if they exist (same fallbacks as EvmDashboard). */
const SNAPSHOT_PLAN = `${SNAPSHOT_BASE},axz_eacplan,axz_etcplan,axz_svtmonths`;
const SNAPSHOT_TYPE = `${SNAPSHOT_PLAN},axz_evlabor,axz_evmaterial`;
const RISK_SELECTS = [
    "msdyn_riskprobability,axz_impact,axz_isshowstopper",
    "msdyn_riskprobability,axz_impact",
    "msdyn_riskprobability",
    "msdyn_projectriskid",
];

const formatted = (row: Row, column: string): string => text(row[`${column}${FORMATTED}`]);

/** Runs the queries in order and returns the first that works (optional columns that may not exist yet). */
async function firstWorking<T>(attempts: readonly (() => Promise<T>)[]): Promise<T> {
    let last: unknown;
    for (const attempt of attempts) {
        try {
            return await attempt();
        } catch (error: unknown) {
            last = error;
        }
    }
    throw last instanceof Error ? last : new Error(String(last));
}

/** The promise of a shared query, created on first use. */
function once<T>(factory: () => Promise<T>): () => Promise<T> {
    let promise: Promise<T> | undefined;
    return () => {
        promise ??= factory();
        return promise;
    };
}

function snapshotOf(row: Row): EvmSnapshot {
    return {
        periodStart: localDayKey(row.axz_periodstart),
        cutoff: localDayKey(row.axz_cutoffdate),
        bac: num(row.axz_bac),
        ac: num(row.axz_ac),
        cpi: num(row.axz_cpi),
        spi: num(row.axz_spi),
        eac: num(row.axz_eac),
        etc: num(row.axz_etc),
        eacPlan: num(row.axz_eacplan),
        etcPlan: num(row.axz_etcplan),
        svtMonths: num(row.axz_svtmonths),
        acLabor: num(row.axz_aclabor),
        acMaterial: num(row.axz_acmaterial),
        evLabor: num(row.axz_evlabor),
        evMaterial: num(row.axz_evmaterial),
    };
}

export class HubService {
    constructor(private readonly webApi: ComponentFramework.WebApi) {}

    /** One loader per tile for a project and a day (today). */
    public loaders(projectIdRaw: string, today: DayKey): TileLoaders {
        const projectId = checkedId(projectIdRaw);
        const tasks = once(() => this.tasks(projectId));
        const stats = once(async (): Promise<TaskStats> => taskStats(await tasks(), today));
        const snapshot = once(() => this.latestSnapshot(projectId));
        return {
            tasks: () => stats(),
            execution: () => Promise.resolve(null),
            baseline: () => this.baseline(projectId),
            progress: async () => {
                const [percent, taskCounts, updated] = await Promise.all([this.projectPercent(projectId), stats(), this.updatedTasks(projectId, today)]);
                return progressInfo(percent, taskCounts, updated);
            },
            evm: async () => {
                const [last, thresholds] = await Promise.all([snapshot(), this.thresholds()]);
                return { snapshot: last, rules: evmRules(thresholds) };
            },
            schedule: async () => {
                const last = await snapshot();
                let milestonesOverdue: number | undefined;
                try {
                    milestonesOverdue = (await stats()).milestonesOverdue;
                } catch (error: unknown) {
                    // With SV(t) the tile can still be shown; without it the tile fails.
                    if (last?.svtMonths === undefined) throw error;
                }
                return { svtMonths: last?.svtMonths, milestonesOverdue, hasSnapshot: last !== undefined };
            },
            budget: () => this.budget(projectId),
            forecast: async () => {
                const last = await snapshot();
                const eac = last?.eacPlan ?? last?.eac;
                const etc = last?.etcPlan ?? last?.etc;
                const pending = etc ?? (eac !== undefined && last?.ac !== undefined ? eac - last.ac : undefined);
                return { pending, eac, ac: last?.ac, cutoff: last?.cutoff };
            },
            billing: () => this.billing(projectId, today),
            team: () => this.team(projectId),
            assignments: () => this.assignments(projectId, today),
            calendar: () => Promise.resolve(null),
            risks: () => this.risks(projectId),
            log: () => this.log(projectId),
        };
    }

    /** Tasks of the project; msdyn_ismilestone is optional (the query is repeated without it, as ProgressEntry). */
    private async tasks(projectId: string): Promise<TaskRow[]> {
        const query = (columns: string): string => `?$select=${columns}&$filter=_msdyn_project_value eq ${projectId}`;
        const rows = await firstWorking([
            () => retrieveAll(this.webApi, "msdyn_projecttask", query(`${TASK_COLUMNS},msdyn_ismilestone`)),
            () => retrieveAll(this.webApi, "msdyn_projecttask", query(TASK_COLUMNS)),
        ]);
        return rows.map((row) => ({
            id: guid(row.msdyn_projecttaskid),
            parentId: guid(row._msdyn_parenttask_value),
            summary: row.msdyn_summary === true,
            milestone: row.msdyn_ismilestone === true,
            start: localDayKey(row.msdyn_scheduledstart),
            finish: localDayKey(row.msdyn_scheduledend),
            percent: num(row.axz_pmpercentcomplete),
        }));
    }

    /** Project progress written by axz_RecalculatePMProgress. */
    private async projectPercent(projectId: string): Promise<number | undefined> {
        const row = await this.webApi.retrieveRecord("msdyn_project", projectId, "?$select=axz_pmpercentcomplete");
        return num(row.axz_pmpercentcomplete);
    }

    /** Tasks with an axz_progressupdate row of the current month (axz_periodend = last day of the month). */
    private async updatedTasks(projectId: string, today: DayKey): Promise<Set<string>> {
        const rows = await retrieveAll(this.webApi, "axz_progressupdate",
            `?$select=_axz_taskid_value&$filter=_axz_projectid_value eq ${projectId} and axz_periodend eq ${monthOf(today).endIso}`);
        return new Set(rows.map((row) => guid(row._axz_taskid_value)).filter((id) => id !== ""));
    }

    /** Latest active snapshot (by axz_periodstart); undefined when the project has none. */
    private async latestSnapshot(projectId: string): Promise<EvmSnapshot | undefined> {
        const query = (select: string): string =>
            `?$select=${select}&$filter=_axz_projectid_value eq ${projectId} and statecode eq 0&$orderby=axz_periodstart desc,axz_cutoffdate desc&$top=1`;
        const result = await firstWorking([SNAPSHOT_TYPE, SNAPSHOT_PLAN, SNAPSHOT_BASE].map((select) =>
            () => this.webApi.retrieveMultipleRecords("axz_evmsnapshot", query(select))));
        const row = result.entities[0] as Row | undefined;
        return row ? snapshotOf(row) : undefined;
    }

    /** Active axz_evmthreshold rows; none when the table cannot be read (the provisional constants apply). */
    private async thresholds(): Promise<ThresholdRow[]> {
        try {
            const rows = await retrieveAll(this.webApi, "axz_evmthreshold", "?$select=axz_name,axz_metric,axz_direction,axz_amberlimit,axz_redlimit&$filter=statecode eq 0");
            return rows.map((row) => ({
                name: text(row.axz_name),
                metricLabel: formatted(row, "axz_metric") || text(row.axz_name),
                directionLabel: formatted(row, "axz_direction"),
                amber: num(row.axz_amberlimit),
                red: num(row.axz_redlimit),
            }));
        } catch {
            return [];
        }
    }

    private async baseline(projectId: string): Promise<BaselineInfo | null> {
        const query = (extra: string): string =>
            `?$select=axz_projectbaselineid,axz_name,axz_baselinenumber,axz_mppbaselinenumber,axz_status,createdon${extra}&$filter=_axz_projectid_value eq ${projectId}`;
        const rows = await firstWorking([
            () => retrieveAll(this.webApi, "axz_projectbaseline", query(",axz_baselinedate")),
            () => retrieveAll(this.webApi, "axz_projectbaseline", query("")),
        ]);
        const best = rows
            .filter((row) => {
                const status = num(row.axz_status);
                return status === BASELINE_COMPLETED || status === BASELINE_APPROVED;
            })
            .sort((a, b) => (num(b.axz_baselinenumber) ?? -1) - (num(a.axz_baselinenumber) ?? -1)
                || (num(b.axz_mppbaselinenumber) ?? -1) - (num(a.axz_mppbaselinenumber) ?? -1))[0] as Row | undefined;
        if (!best) return null;
        return {
            name: text(best.axz_name),
            number: num(best.axz_baselinenumber),
            date: localDayKey(best.axz_baselinedate) ?? localDayKey(best.createdon),
        };
    }

    private async budget(projectId: string): Promise<BudgetInfo> {
        const project = await firstWorking([
            () => this.webApi.retrieveRecord("msdyn_project", projectId, "?$select=_msdyn_budget_value,axz_approvedbudget,axz_approvedbudgetdate"),
            () => this.webApi.retrieveRecord("msdyn_project", projectId, "?$select=_msdyn_budget_value"),
        ]);
        const budgetId = guid(project._msdyn_budget_value);
        const approved = num(project.axz_approvedbudget);
        const approvedDate = localDayKey(project.axz_approvedbudgetdate);
        if (budgetId === "") return { hasBudget: false, approved, approvedDate };
        const fetchXml = "<fetch aggregate=\"true\"><entity name=\"msdyn_budgetline\">"
            + "<attribute name=\"msdyn_forecastamount\" alias=\"total\" aggregate=\"sum\" />"
            + `<filter><condition attribute="statecode" operator="eq" value="0" /><condition attribute="msdyn_module" operator="eq" value="${MODULE_COST}" />`
            + `<condition attribute="msdyn_budget" operator="eq" value="${checkedId(budgetId)}" /></filter></entity></fetch>`;
        const result = await this.webApi.retrieveMultipleRecords("msdyn_budgetline", `?fetchXml=${encodeURIComponent(fetchXml)}`);
        const row = result.entities[0] as Row | undefined;
        return { hasBudget: true, approved, approvedDate, forecast: row ? num(row.total) ?? 0 : 0 };
    }

    private async billing(projectId: string, today: DayKey): Promise<BillingInfo> {
        const rows = await retrieveAll(this.webApi, "msdyn_contractlinescheduleofvalue",
            `?$select=msdyn_amount,msdyn_milestonedate,msdyn_invoicestatus&$filter=_msdyn_project_value eq ${projectId} and statecode eq 0`);
        const milestones: MilestoneRow[] = rows.map((row) => ({
            amount: num(row.msdyn_amount),
            date: dateOnlyKey(row.msdyn_milestonedate) ?? localDayKey(row.msdyn_milestonedate),
            status: num(row.msdyn_invoicestatus),
        }));
        return billingInfo(milestones, today);
    }

    private async team(projectId: string): Promise<TeamInfo> {
        const rows = await retrieveAll(this.webApi, "msdyn_projectteam",
            `?$select=msdyn_projectteamid,_msdyn_bookableresourceid_value&$filter=_msdyn_project_value eq ${projectId}`);
        const members: TeamRow[] = rows.map((row) => ({ resourceId: guid(row._msdyn_bookableresourceid_value) }));
        const types = new Map<string, number | undefined>();
        const resourceIds = [...new Set(members.map((member) => member.resourceId).filter((id) => id !== ""))];
        for (let index = 0; index < resourceIds.length; index += BATCH) {
            const filter = resourceIds.slice(index, index + BATCH).map((id) => `bookableresourceid eq ${checkedId(id)}`).join(" or ");
            for (const row of await retrieveAll(this.webApi, "bookableresource", `?$select=bookableresourceid,resourcetype&$filter=${filter}`)) {
                types.set(guid(row.bookableresourceid), num(row.resourcetype));
            }
        }
        return teamInfo(members, types);
    }

    /** Planned hours of this project's assignments in the next four weeks (no cross-project load: see AssignmentLoad). */
    private async assignments(projectId: string, today: DayKey): Promise<AssignmentInfo> {
        const from = today;
        const to = today + (ASSIGNMENT_DAYS - 1) * DAY_MS;
        const fromIso = localInstant(from).toISOString();
        const toIso = localInstant(to + DAY_MS).toISOString();
        const rows = await retrieveAll(this.webApi, "msdyn_resourceassignment",
            "?$select=msdyn_plannedwork,_msdyn_projectteamid_value,_msdyn_bookableresourceid_value"
            + `&$filter=_msdyn_projectid_value eq ${projectId} and statecode eq 0 and msdyn_start lt ${toIso} and msdyn_finish gt ${fromIso}`);
        let hours = 0;
        const members = new Set<string>();
        for (const row of rows) {
            const rowHours = parsePlannedWork(text(row.msdyn_plannedwork)).reduce((total, chunk) => total + hoursInWindow(chunk, from, to), 0);
            if (rowHours <= 0) continue;
            hours += rowHours;
            const member = guid(row._msdyn_projectteamid_value) || guid(row._msdyn_bookableresourceid_value);
            if (member !== "") members.add(member);
        }
        return { hours, members: members.size, from, to };
    }

    /** Active risks of the project (msdyn_projectrisk, Axazure columns optional as in EvmDashboard). */
    private async risks(projectId: string): Promise<RiskInfo> {
        const filter = `&$filter=_msdyn_project_value eq ${projectId} and statecode eq 0`;
        const rows = await firstWorking(RISK_SELECTS.map((select) => () => retrieveAll(this.webApi, "msdyn_projectrisk", `?$select=${select}${filter}`)));
        const risks: RiskRow[] = rows.map((row) => ({
            probability: num(row.msdyn_riskprobability),
            impactLabel: formatted(row, "axz_impact"),
            showstopper: row.axz_isshowstopper === true,
        }));
        return riskInfo(risks);
    }

    /** Open entries (statecode 0) of axz_projectlog. */
    private async log(projectId: string): Promise<LogInfo> {
        const rows = await retrieveAll(this.webApi, "axz_projectlog",
            `?$select=axz_type,statuscode&$filter=_axz_projectid_value eq ${projectId} and statecode eq 0`);
        const entries: LogRow[] = rows.map((row) => ({ type: num(row.axz_type), status: num(row.statuscode) }));
        return logInfo(entries);
    }
}
