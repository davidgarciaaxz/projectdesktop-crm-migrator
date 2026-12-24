import { cpiOfType, dotOf, plural } from "../model/rules";
import { Dot, GetString, TileDataMap, TileKey, TileState } from "../model/types";
import { EMPTY, Formatters, template } from "./format";

/** What a tile shows: key value, detail line and traffic light. */
export interface TileView {
    value: string;
    detail: string;
    dot: Dot;
    /** Error of its query (tooltip of the tile). */
    error?: string;
    loading: boolean;
}

/** Resx keys of the tiles (literals, so that the static check finds them). */
export const TILE_NAME: Record<TileKey, string> = {
    tasks: "tile_tasks", execution: "tile_execution", baseline: "tile_baseline", progress: "tile_progress", evm: "tile_evm",
    schedule: "tile_schedule", budget: "tile_budget", forecast: "tile_forecast", billing: "tile_billing", team: "tile_team",
    assignments: "tile_assignments", calendar: "tile_calendar", risks: "tile_risks", log: "tile_log",
};

export const TILE_HELP: Record<TileKey, string> = {
    tasks: "help_tileTasks", execution: "help_tileExecution", baseline: "help_tileBaseline", progress: "help_tileProgress", evm: "help_tileEvm",
    schedule: "help_tileSchedule", budget: "help_tileBudget", forecast: "help_tileForecast", billing: "help_tileBilling", team: "help_tileTeam",
    assignments: "help_tileAssignments", calendar: "help_tileCalendar", risks: "help_tileRisks", log: "help_tileLog",
};

type Texts = { [K in TileKey]: (data: TileDataMap[K], fmt: Formatters, getString: GetString) => [string, string] };

/** "1 task|{0} tasks" with its number. */
const count = (getString: GetString, fmt: Formatters, key: string, value: number): string => template(plural(getString(key), value), fmt.integer(value));

const TEXTS: Texts = {
    tasks: (stats, fmt, s) => [
        count(s, fmt, "tasksValue", stats.leaf),
        stats.overdue > 0 ? count(s, fmt, "tasksOverdue", stats.overdue) : s("tasksNoOverdue"),
    ],
    execution: (_data, _fmt, s) => ["", s("executionDetail")],
    baseline: (info, fmt, s) => info === null
        ? [s("baselineNone"), s("baselineNoneDetail")]
        : [
            info.number === undefined ? info.name || EMPTY : template(s("baselineValue"), fmt.integer(info.number)),
            template(s("baselineDetail"), info.name, fmt.day(info.date)),
        ],
    progress: (info, fmt, s) => [
        fmt.points(info.percent),
        info.inProgress === 0
            ? s("progressNone")
            : info.notUpdated > 0
                ? template(s("progressPending"), fmt.integer(info.notUpdated), fmt.integer(info.inProgress))
                : count(s, fmt, "progressOk", info.inProgress),
    ],
    evm: (info, fmt, s) => {
        const snap = info.snapshot;
        if (!snap) return [s("evmNone"), s("evmNoneDetail")];
        const labor = cpiOfType(snap.evLabor, snap.acLabor);
        const material = cpiOfType(snap.evMaterial, snap.acMaterial);
        return [
            template(s("evmValue"), fmt.ratio(snap.cpi), fmt.ratio(snap.spi)),
            labor !== undefined || material !== undefined
                ? template(s("evmDetail"), fmt.ratio(labor), fmt.ratio(material))
                : template(s("evmDetailEac"), fmt.money(snap.eacPlan ?? snap.eac)),
        ];
    },
    schedule: (info, fmt, s) => {
        const milestones = info.milestonesOverdue === undefined ? undefined : count(s, fmt, "scheduleMilestones", info.milestonesOverdue);
        if (info.svtMonths !== undefined) {
            return [template(s("scheduleMonths"), fmt.signed(info.svtMonths)), milestones ? template(s("scheduleDetail"), milestones) : s("scheduleSvt")];
        }
        return [milestones ?? EMPTY, info.hasSnapshot ? s("scheduleNoSvt") : s("scheduleNoSnapshot")];
    },
    budget: (info, fmt, s) => {
        if (!info.hasBudget) return [s("budgetNone"), info.approved === undefined ? "" : template(s("budgetApprovedOnly"), fmt.money(info.approved))];
        if (info.approved === undefined) return [EMPTY, template(s("budgetNoApproved"), fmt.money(info.forecast))];
        return [fmt.money(info.approved), template(s("budgetDetail"), fmt.money(info.forecast))];
    },
    forecast: (info, fmt, s) => info.pending === undefined
        ? [EMPTY, s("forecastNone")]
        : [fmt.money(info.pending), template(s("forecastDetail"), fmt.money(info.eac))],
    billing: (info, fmt, s) => {
        if (info.total === 0) return [s("billingNone"), s("billingNoneDetail")];
        const detail = template(s("billingDetail"), fmt.money(info.pendingAmount));
        return [
            count(s, fmt, "billingValue", info.pending),
            info.overdue > 0 ? `${detail} · ${count(s, fmt, "billingOverdue", info.overdue)}` : detail,
        ];
    },
    team: (info, fmt, s) => [count(s, fmt, "teamValue", info.total), template(s("teamDetail"), fmt.integer(info.generic), fmt.integer(info.named))],
    assignments: (info, fmt, s) => [template(s("assignmentsValue"), fmt.integer(info.hours)), count(s, fmt, "assignmentsDetail", info.members)],
    calendar: (_data, _fmt, s) => ["", s("calendarDetail")],
    risks: (info, fmt, s) => info.open === 0
        ? [s("risksNone"), ""]
        : [count(s, fmt, "risksValue", info.high), template(s("risksDetail"), fmt.integer(info.open), fmt.integer(info.showstoppers))],
    log: (info, fmt, s) => {
        const warnings = count(s, fmt, "logWarnings", info.warnings);
        return [
            count(s, fmt, "logErrors", info.errors),
            info.pendingOesia > 0 ? `${warnings} · ${count(s, fmt, "logPending", info.pendingOesia)}` : warnings,
        ];
    },
};

export function tileView<K extends TileKey>(key: K, state: TileState<TileDataMap[K]> | undefined, fmt: Formatters, getString: GetString): TileView {
    if (!state || state.status === "loading") return { value: "", detail: "", dot: "none", loading: true };
    if (state.status === "error") return { value: EMPTY, detail: "", dot: "grey", error: state.error, loading: false };
    const texts: Texts[K] = TEXTS[key];
    const [value, detail] = texts(state.data, fmt, getString);
    return { value, detail, dot: dotOf(key, state.data), loading: false };
}
