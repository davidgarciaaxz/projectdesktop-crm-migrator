import { ScheduleBundle, allRecords } from "./api";
import { ExcelCell, buildAndDownload, dayDate, downloadBlob, fileDate, roundedNumber, safeFileName } from "./excel";
import {
    BaselineTask,
    LinkType,
    ProjectTask,
    TaskDependency,
    computeWbs,
    csvDate,
    csvLine,
    csvNumber,
    csvText,
    linkTypeOf,
    predecessorsText,
    wbsMap,
} from "./schedule";
import { dayKey, dayNumber, guid, num, text } from "./util";

export type PlanFormat = "xlsx" | "csv" | "json";

const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const TEAM_MEMBER_NAME_KEY = `_msdyn_projectteamid_value${FORMATTED}`;
const RESOURCE_NAME_KEY = `_msdyn_bookableresourceid_value${FORMATTED}`;
const PLAN_FILE_KIND = "Plan";
const PLAN_SHEET = "Plan";
const CSV_MIME = "text/csv;charset=utf-8";
const JSON_MIME = "application/json;charset=utf-8";
const CSV_BOM = "﻿";
const INDENT = "  ";

const PLAN_TASK_SELECT = [
    "msdyn_projecttaskid", "msdyn_subject", "msdyn_scheduledstart", "msdyn_scheduledend", "msdyn_duration", "msdyn_effort",
    "axz_pmpercentcomplete", "msdyn_ismilestone", "msdyn_summary", "msdyn_outlinelevel", "_msdyn_parenttask_value", "msdyn_displaysequence",
    "axz_actualstart", "axz_actualfinish", "axz_contractualdate",
].join(",");

const ASSIGNMENT_SELECT = "_msdyn_taskid_value,_msdyn_projectteamid_value,_msdyn_bookableresourceid_value,msdyn_effort";

interface PlanTask extends ProjectTask {
    durationDays: number | null;
    effortHours: number | null;
    actualStart: string | null;
}

interface Assignment {
    taskId: string;
    name: string;
    hours: number;
}

export interface PlanResource {
    name: string;
    hours: number;
}

export interface PlanRow {
    wbs: string;
    level: number | null;
    name: string;
    isSummary: boolean;
    isMilestone: boolean;
    start: string | null;
    finish: string | null;
    durationDays: number | null;
    effortHours: number | null;
    pmPercent: number | null;
    actualStart: string | null;
    actualFinish: string | null;
    baselineStart: string | null;
    baselineFinish: string | null;
    /** Finish minus baseline finish, in calendar days. Null without both dates. */
    finishDeviationDays: number | null;
    contractualDate: string | null;
    predecessors: { wbs: string; type: LinkType }[];
    resources: PlanResource[];
    assignedHours: number | null;
}

export interface PlanExportRequest {
    webAPI: ComponentFramework.WebApi;
    projectId: string;
    projectName: string;
    bundle: ScheduleBundle;
    /** User language (for example "es-ES"): decides the link type codes and the CSV decimal separator. */
    locale: string;
    /** Evaluation day (YYYY-MM-DD) shown in the panel. */
    evaluated: string;
    format: PlanFormat;
    getString: (key: string) => string;
}

function isSpanish(locale: string): boolean {
    return locale.toLowerCase().startsWith("es");
}

async function planTasksOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<PlanTask[]> {
    const rows = await allRecords(
        webAPI,
        "msdyn_projecttask",
        `?$select=${PLAN_TASK_SELECT}&$filter=_msdyn_project_value eq ${projectId}&$orderby=msdyn_displaysequence asc`,
    );
    return rows.map((row) => ({
        id: guid(row.msdyn_projecttaskid),
        name: text(row.msdyn_subject),
        start: dayKey(row.msdyn_scheduledstart),
        end: dayKey(row.msdyn_scheduledend),
        isMilestone: row.msdyn_ismilestone === true,
        isSummary: row.msdyn_summary === true,
        outlineLevel: num(row.msdyn_outlinelevel),
        displaySequence: num(row.msdyn_displaysequence),
        parentId: guid(row._msdyn_parenttask_value) || null,
        percent: num(row.axz_pmpercentcomplete),
        contractualDate: dayKey(row.axz_contractualdate),
        actualFinish: dayKey(row.axz_actualfinish),
        durationDays: num(row.msdyn_duration),
        effortHours: num(row.msdyn_effort),
        actualStart: dayKey(row.axz_actualstart),
    })).filter((task) => task.id !== "");
}

/** Active assignments of the project. A failed query is logged and leaves the resource columns empty. */
async function assignmentsOf(webAPI: ComponentFramework.WebApi, projectId: string): Promise<Assignment[]> {
    try {
        const rows = await allRecords(
            webAPI,
            "msdyn_resourceassignment",
            `?$select=${ASSIGNMENT_SELECT}&$filter=_msdyn_projectid_value eq ${projectId} and statecode eq 0`,
        );
        return rows.map((row) => ({
            taskId: guid(row._msdyn_taskid_value),
            name: text(row[TEAM_MEMBER_NAME_KEY]) || text(row[RESOURCE_NAME_KEY]),
            hours: num(row.msdyn_effort) ?? 0,
        })).filter((assignment) => assignment.taskId !== "" && assignment.name !== "");
    } catch (error) {
        console.warn(`ScheduleDashboard: plan assignments query failed: ${error instanceof Error ? error.message : String(error)}`);
        return [];
    }
}

function resourcesByTask(assignments: Assignment[]): Map<string, PlanResource[]> {
    const byTask = new Map<string, PlanResource[]>();
    for (const assignment of assignments) {
        const list = byTask.get(assignment.taskId) ?? [];
        const same = list.find((resource) => resource.name === assignment.name);
        if (same) same.hours += assignment.hours;
        else list.push({ name: assignment.name, hours: assignment.hours });
        byTask.set(assignment.taskId, list);
    }
    return byTask;
}

function predecessorsByTask(
    tasks: PlanTask[], dependencies: TaskDependency[] | null, wbs: Map<string, string>,
): Map<string, { wbs: string; type: LinkType; sequence: number }[]> {
    const sequences = new Map<string, number>();
    for (const task of tasks) sequences.set(task.id, task.displaySequence ?? 0);
    const bySuccessor = new Map<string, { wbs: string; type: LinkType; sequence: number }[]>();
    for (const dependency of dependencies ?? []) {
        const type = linkTypeOf(dependency.linkType);
        const code = wbs.get(dependency.predecessorId);
        if (type === null || code === undefined) continue;
        const list = bySuccessor.get(dependency.successorId) ?? [];
        list.push({ wbs: code, type, sequence: sequences.get(dependency.predecessorId) ?? 0 });
        bySuccessor.set(dependency.successorId, list);
    }
    for (const list of bySuccessor.values()) list.sort((a, b) => a.sequence - b.sequence);
    return bySuccessor;
}

/** Pure: one row per task in plan order (display sequence) with WBS, baseline dates, predecessors and resources. */
function buildPlanRows(
    tasks: PlanTask[], baseline: BaselineTask[] | null, dependencies: TaskDependency[] | null, assignments: Assignment[],
): PlanRow[] {
    const wbs = wbsMap(baseline, computeWbs(tasks));
    const baselineByTask = new Map<string, BaselineTask>();
    for (const row of baseline ?? []) baselineByTask.set(row.taskId, row);
    const predecessors = predecessorsByTask(tasks, dependencies, wbs);
    const resources = resourcesByTask(assignments);
    const ordered = [...tasks].sort((a, b) => (a.displaySequence ?? Number.MAX_SAFE_INTEGER) - (b.displaySequence ?? Number.MAX_SAFE_INTEGER));
    return ordered.map((task) => {
        const base = baselineByTask.get(task.id);
        const baselineFinish = base?.finish ?? null;
        const taskResources = resources.get(task.id) ?? [];
        return {
            wbs: wbs.get(task.id) ?? "",
            level: task.outlineLevel,
            name: task.name,
            isSummary: task.isSummary,
            isMilestone: task.isMilestone,
            start: task.start,
            finish: task.end,
            durationDays: task.durationDays,
            effortHours: task.effortHours,
            pmPercent: task.percent,
            actualStart: task.actualStart,
            actualFinish: task.actualFinish,
            baselineStart: base?.start ?? null,
            baselineFinish,
            finishDeviationDays: task.end !== null && baselineFinish !== null ? dayNumber(task.end) - dayNumber(baselineFinish) : null,
            contractualDate: task.contractualDate,
            predecessors: (predecessors.get(task.id) ?? []).map((item) => ({ wbs: item.wbs, type: item.type })),
            resources: taskResources,
            assignedHours: taskResources.length > 0 ? taskResources.reduce((total, resource) => total + resource.hours, 0) : null,
        };
    });
}

const COLUMN_KEYS = [
    "ColWbs", "ColLevel", "ColTask", "ColSummary", "ColMilestone", "ColStart", "ColFinish", "ColDuration", "ColEffort", "ColPmPercent",
    "ColActualStart", "ColActualFinish", "ColBaselineStart", "ColBaselineFinish", "ColFinishDeviation", "ColContractualDate",
    "ColPredecessors", "ColResources", "ColAssignedHours",
];

function resourceNames(row: PlanRow): string {
    return row.resources.map((resource) => resource.name).join("; ");
}

function excelRow(row: PlanRow, spanish: boolean, yes: string, no: string): ExcelCell[] {
    const indent = INDENT.repeat(Math.max(0, (row.level ?? 1) - 1));
    return [
        row.wbs, row.level, `${indent}${row.name}`, row.isSummary ? yes : no, row.isMilestone ? yes : no,
        dayDate(row.start), dayDate(row.finish), roundedNumber(row.durationDays), roundedNumber(row.effortHours), roundedNumber(row.pmPercent),
        dayDate(row.actualStart), dayDate(row.actualFinish), dayDate(row.baselineStart), dayDate(row.baselineFinish),
        roundedNumber(row.finishDeviationDays), dayDate(row.contractualDate), predecessorsText(row.predecessors, spanish), resourceNames(row),
        roundedNumber(row.assignedHours),
    ];
}

function csvRow(row: PlanRow, spanish: boolean, yes: string, no: string): string {
    const number = (value: number | null): string => csvNumber(value, spanish);
    return csvLine([
        row.wbs, number(row.level), csvText(row.name), row.isSummary ? yes : no, row.isMilestone ? yes : no,
        csvDate(row.start), csvDate(row.finish), number(row.durationDays), number(row.effortHours), number(row.pmPercent),
        csvDate(row.actualStart), csvDate(row.actualFinish), csvDate(row.baselineStart), csvDate(row.baselineFinish),
        number(row.finishDeviationDays), csvDate(row.contractualDate), predecessorsText(row.predecessors, spanish),
        csvText(resourceNames(row)), number(row.assignedHours),
    ]);
}

function jsonText(request: PlanExportRequest, rows: PlanRow[], exportedOn: Date): string {
    const baselineName = request.bundle.baseline?.name ?? "";
    const tasks = rows.map((row) => ({
        wbs: row.wbs,
        level: row.level,
        name: row.name,
        isSummary: row.isSummary,
        isMilestone: row.isMilestone,
        start: row.start,
        finish: row.finish,
        durationDays: row.durationDays,
        effortHours: row.effortHours,
        pmPercent: row.pmPercent,
        actualStart: row.actualStart,
        actualFinish: row.actualFinish,
        baselineStart: row.baselineStart,
        baselineFinish: row.baselineFinish,
        finishDeviationDays: row.finishDeviationDays,
        contractualDate: row.contractualDate,
        predecessors: row.predecessors.map((item) => ({ wbs: item.wbs, type: item.type })),
        resources: row.resources.map((resource) => ({ name: resource.name, hours: resource.hours })),
        assignedHours: row.assignedHours,
    }));
    const project = {
        id: request.projectId,
        name: request.projectName,
        exportedOn: exportedOn.toISOString(),
        baseline: baselineName !== "" ? baselineName : null,
        evaluationDate: request.evaluated,
    };
    return JSON.stringify({ project, tasks }, null, 2);
}

function planFileName(project: string, extension: string, now: Date): string {
    const part = (value: number): string => String(value).padStart(2, "0");
    const stamp = `${fileDate(now)}${part(now.getHours())}${part(now.getMinutes())}`;
    const name = [safeFileName(project), PLAN_FILE_KIND, stamp].filter((item) => item !== "").join(" - ");
    return `${name}.${extension}`;
}

/**
 * Loads what the panel does not hold (tasks with duration, effort and actual start; resource assignments with hours) and downloads
 * the whole plan. The tasks query failing rejects, so the caller can report it; a failed assignments query only leaves resources empty.
 */
export async function exportPlan(request: PlanExportRequest): Promise<void> {
    const [tasks, assignments] = await Promise.all([
        planTasksOf(request.webAPI, request.projectId), assignmentsOf(request.webAPI, request.projectId),
    ]);
    const rows = buildPlanRows(tasks, request.bundle.baselineTasks, request.bundle.dependencies, assignments);
    const now = new Date();
    const spanish = isSpanish(request.locale);
    const yes = request.getString("Yes");
    const no = request.getString("No");
    if (request.format === "xlsx") {
        const header = COLUMN_KEYS.map((key) => request.getString(key));
        const lines = rows.map((row) => excelRow(row, spanish, yes, no));
        await buildAndDownload(planFileName(request.projectName, "xlsx", now), PLAN_SHEET, header, lines, {});
    } else if (request.format === "csv") {
        const lines = [csvLine(COLUMN_KEYS.map((key) => request.getString(key))), ...rows.map((row) => csvRow(row, spanish, yes, no))];
        downloadBlob(`${CSV_BOM}${lines.join("\r\n")}\r\n`, planFileName(request.projectName, "csv", now), CSV_MIME);
    } else {
        downloadBlob(jsonText(request, rows, now), planFileName(request.projectName, "json", now), JSON_MIME);
    }
}
