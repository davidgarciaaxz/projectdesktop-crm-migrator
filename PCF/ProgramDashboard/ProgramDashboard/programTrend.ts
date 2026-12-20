import { safeRatio } from "./programMetrics";
import { TrendSnapshotInput } from "./models";

export const TREND_MONTHS = 6;

export interface TrendMonth {
    /** yyyy-MM. */
    month: string;
    /** ΣEV / ΣAC over the projects with a snapshot that month and AC > 0; null when none. */
    cpi: number | null;
    /** ΣEV / ΣPV over the projects with a snapshot that month; null when ΣPV is 0. */
    spi: number | null;
    /** Projects with a snapshot that month (included in SPI). */
    projectCount: number;
    /** Projects included in CPI (snapshot with AC > 0). */
    cpiCount: number;
    /** False when no project has a snapshot that month: the chart draws no point. */
    hasData: boolean;
}

export interface ProgramTrend {
    months: TrendMonth[];
    /** Months with at least one snapshot. */
    monthsWithData: number;
}

/** yyyy-MM shifted by a number of calendar months (negative = earlier). */
export function addMonths(month: string, delta: number): string {
    const [year, part] = month.split("-").map(Number);
    const index = year * 12 + (part - 1) + delta;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** First day (yyyy-MM-dd) of the oldest month of the window that ends at `endMonth`. */
export function windowStart(endMonth: string): string {
    return `${addMonths(endMonth, -(TREND_MONTHS - 1))}-01`;
}

/** First day (yyyy-MM-dd) of the month after `endMonth`. */
export function windowEnd(endMonth: string): string {
    return `${addMonths(endMonth, 1)}-01`;
}

/** One snapshot per project and month: the one with the latest cut-off date. */
function onePerProjectMonth(snapshots: TrendSnapshotInput[], projectIds: Set<string>): Map<string, TrendSnapshotInput[]> {
    const best = new Map<string, TrendSnapshotInput>();
    for (const snapshot of snapshots) {
        const month = snapshot.periodStart?.slice(0, 7) ?? "";
        if (month === "" || !projectIds.has(snapshot.projectId)) continue;
        const key = `${snapshot.projectId}|${month}`;
        const current = best.get(key);
        if (!current || (snapshot.cutoffDate ?? "") > (current.cutoffDate ?? "")) best.set(key, snapshot);
    }
    const byMonth = new Map<string, TrendSnapshotInput[]>();
    for (const [key, snapshot] of best) {
        const month = key.slice(key.indexOf("|") + 1);
        const list = byMonth.get(month);
        if (list) list.push(snapshot);
        else byMonth.set(month, [snapshot]);
    }
    return byMonth;
}

function monthOf(month: string, used: TrendSnapshotInput[]): TrendMonth {
    if (used.length === 0) return { month, cpi: null, spi: null, projectCount: 0, cpiCount: 0, hasData: false };
    const total = (items: TrendSnapshotInput[], pick: (item: TrendSnapshotInput) => number | null): number => (
        items.reduce((sum, item) => sum + (pick(item) ?? 0), 0)
    );
    const withAc = used.filter((item) => (item.ac ?? 0) > 0);
    return {
        month,
        cpi: withAc.length === 0 ? null : safeRatio(total(withAc, (item) => item.ev), total(withAc, (item) => item.ac)),
        spi: safeRatio(total(used, (item) => item.ev), total(used, (item) => item.pv)),
        projectCount: used.length,
        cpiCount: withAc.length,
        hasData: true,
    };
}

/** Monthly program CPI/SPI for the TREND_MONTHS months that end at `endMonth` (yyyy-MM); null `endMonth` = no snapshots. */
export function buildTrend(snapshots: TrendSnapshotInput[], projectIds: string[], endMonth: string | null): ProgramTrend {
    if (endMonth === null) return { months: [], monthsWithData: 0 };
    const byMonth = onePerProjectMonth(snapshots, new Set(projectIds));
    const months: TrendMonth[] = [];
    for (let offset = TREND_MONTHS - 1; offset >= 0; offset--) {
        const month = addMonths(endMonth, -offset);
        months.push(monthOf(month, byMonth.get(month) ?? []));
    }
    return { months, monthsWithData: months.filter((item) => item.hasData).length };
}
