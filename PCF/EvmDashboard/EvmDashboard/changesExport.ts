import { ExcelCell, SheetData, buildAndDownload, costFileName, dayDate, rounded } from "./costExport";
import { ChangeCards, FinishChange, PlanChecks, ScheduleMode, TaskChange, TypeRow } from "./changes";
import { SnapshotHeader } from "./metrics";

export interface ChangesExportRequest {
    projectName: string;
    a: SnapshotHeader;
    b: SnapshotHeader;
    cards: ChangeCards;
    types: TypeRow[];
    tasks: TaskChange[];
    finishes: FinishChange[];
    /** Mode of the schedule table on screen: the «Schedule» sheet uses the same columns. */
    scheduleMode: ScheduleMode;
    checks: PlanChecks | null;
    /** One-sentence summary shown on screen. */
    summary: string;
    getString: (key: string) => string;
}

const TYPE_LABEL: Record<TypeRow["key"], string> = { labor: "CostLabor", material: "CostMaterial", expense: "CostExpense", total: "CostTotal" };
const STATUS_LABEL: Record<TaskChange["status"], string> = { both: "ChgStatusBoth", new: "ChgStatusNew", removed: "ChgStatusRemoved" };

/** Excel of the «What changed» tab: Summary, By type, Tasks (all) and Schedule, with the existing ExcelJS writer. */
export async function exportChanges(request: ChangesExportRequest): Promise<void> {
    const text = request.getString;
    const { a, b, cards, checks } = request;
    const triple = (label: string, value: { a: number | null; b: number | null; delta: number | null }): ExcelCell[] => [
        label, rounded(value.a), rounded(value.b), rounded(value.delta),
    ];
    const summaryRows: ExcelCell[][] = [
        [text("ChgSummaryLabel"), request.summary, null, null],
        [text("ColCutoff"), dayDate(a.header.cutoffDate), dayDate(b.header.cutoffDate), null],
        [text("ColBaseline"), a.header.baselineName, b.header.baselineName, checks?.baselineChanged ? text("ChgBaselineChanged") : text("ChgBaselineSame")],
        triple(text("KpiCpi"), cards.cpi),
        triple(text("KpiSpi"), cards.spi),
        triple(text("ChgCardSvt"), cards.svt),
        triple(text("ExpEac"), cards.eac),
        triple(text("KpiBac"), { a: a.header.bac, b: b.header.bac, delta: a.header.bac === null || b.header.bac === null ? null : a.header.bac - b.header.bac }),
        triple(text("KpiEv"), cards.progress),
        [text("ChgCardEvMonth"), null, null, rounded(cards.evMonth)],
        [text("ChgCardAcMonth"), null, null, rounded(cards.acMonth)],
        [text("ChgCpiMonth"), null, null, rounded(cards.cpiMonth)],
    ];
    if (checks) {
        summaryRows.push(
            [text("ChgCheckNewRemoved"), checks.newTasks, checks.removedTasks, null],
            [text("ChgCheckInformed"), checks.informed, checks.inProgress, null],
            [text("ChgCheckJumps"), checks.jumps, checks.jumpsWithComment, null],
        );
    }
    const summary: SheetData = {
        name: text("ExpSheetSummary"),
        header: [text("ColIndicator"), text("ChgColA"), text("ChgColB"), text("ChgColDelta")],
        rows: summaryRows,
        boldLast: false,
    };
    const types: SheetData = {
        name: text("ChgSheetTypes"),
        header: [text("ColType"), text("ChgColEvMonth"), text("ChgColAcMonth"), text("ChgCpiMonth"), text("ChgColCpiA"), text("ChgColCpiB"), text("ChgColDelta")],
        rows: request.types.map((row) => [
            text(TYPE_LABEL[row.key]), rounded(row.evMonth), rounded(row.acMonth), rounded(row.cpiMonth), rounded(row.cpi.a), rounded(row.cpi.b), rounded(row.cpi.delta),
        ]),
        boldLast: true,
    };
    const tasks: SheetData = {
        name: text("ExpSheetTasks"),
        header: [
            text("ExpColWbs"), text("ColTask"), text("ChgColStatus"), text("ChgColPercentB"), text("ChgColPercentA"), text("ChgColEvB"), text("ChgColEvA"),
            text("ChgColEvMonth"), text("ChgColAcB"), text("ChgColAcA"), text("ChgColAcMonth"), text("ChgColImpact"), text("ChgColComment"),
        ],
        rows: request.tasks.map((row) => [
            row.wbs, row.name, text(STATUS_LABEL[row.status]), rounded(row.percentB), rounded(row.percentA), rounded(row.evB), rounded(row.evA),
            rounded(row.evDelta), rounded(row.acB), rounded(row.acA), rounded(row.acDelta), rounded(row.impact), row.comment,
        ]),
        boldLast: false,
    };
    const byClosing = request.scheduleMode === "closing";
    const schedule: SheetData = {
        name: text("ChgSheetSchedule"),
        header: [
            text("ExpColWbs"), text("ChgColTaskMilestone"), text("ChgColMilestone"),
            text(byClosing ? "ChgColFinishB" : "ChgColBaselineFinish"), text(byClosing ? "ChgColFinishA" : "ChgColCurrentFinish"), text("ChgColDays"),
        ],
        rows: request.finishes.map((row) => [
            row.wbs, row.name, row.milestone ? text("ChgYes") : "", dayDate(row.before), dayDate(row.after), row.days,
        ]),
        boldLast: false,
    };
    await buildAndDownload(costFileName(request.projectName, "Changes", "xlsx", new Date()), [summary, types, tasks, schedule]);
}
