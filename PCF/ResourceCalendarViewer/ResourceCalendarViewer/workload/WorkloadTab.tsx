import * as React from "react";
import {
    Badge, Button, Card, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Link, MessageBar, MessageBarBody,
    Select, Spinner, Switch, mergeClasses, tokens,
} from "@fluentui/react-components";
import { ArrowClockwiseRegular, ChevronDownRegular, ChevronUpRegular } from "@fluentui/react-icons";
import { GetString, ResourceCalendarData } from "../models";
import { CalendarExpansionService } from "../services/CalendarExpansionService";
import { useCalendarStyles } from "../components/calendarStyles";
import { formatNumber } from "../components/CalendarViews";
import { KpiHelpIcon, kpiHelp } from "../components/HelpDialog";
import {
    DayKey, DayTotals, EPSILON, IMPOSSIBLE_HOURS, Level, Notice, PROJECT_PALETTE, ProjectRow, Workload, buildWorkload, cellAmounts, computeWindow, daysBetween,
    isWeekend, loadLevel,
} from "./compute";
import { WorkloadInputs, getCachedWorkload, invalidateWorkload, loadWorkload, workloadKey } from "./loadData";
import { NAME_WIDTH, TOTAL_WIDTH, ZERO_DAY_WIDTH, useWorkloadStyles } from "./workloadStyles";

export interface WorkloadTabProps {
    resourceId: string;
    webApi: ComponentFramework.WebApi;
    data: ResourceCalendarData;
    expansionService: CalendarExpansionService;
    getString: GetString;
    locale: string;
    disabled: boolean;
    openProject: (projectId: string) => void;
}

interface LoadedState { key: string; status: "loading" | "loaded" | "error"; inputs?: WorkloadInputs }

const LEVEL_COLORS: Record<Level, { background: string; color: string }> = {
    none: { background: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground2 },
    green: { background: tokens.colorPaletteGreenBackground3, color: "#FFFFFF" },
    amber: { background: tokens.colorPaletteYellowBackground3, color: "#242424" },
    red: { background: tokens.colorPaletteRedBackground3, color: "#FFFFFF" },
};
const SEVERITY_COLORS = { red: tokens.colorPaletteRedBackground3, amber: tokens.colorPaletteYellowBackground3, info: tokens.colorBrandBackground };
const LEVEL_BADGES = { none: "informative", green: "success", amber: "warning", red: "danger" } as const;

function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

function monthStartOf(day: DayKey): DayKey {
    const date = new Date(day);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function nextMonthStart(monthStart: DayKey): DayKey {
    const date = new Date(monthStart);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

const HIGHLIGHT_MS = 2000;

export function WorkloadTab(props: WorkloadTabProps): React.ReactElement {
    const { resourceId, webApi, data, expansionService, getString, locale, disabled, openProject } = props;
    const styles = useWorkloadStyles();
    const common = useCalendarStyles();
    const [fromToday, setFromToday] = React.useState(true);
    const [months, setMonths] = React.useState(3);
    const [reload, setReload] = React.useState(0);
    const [state, setState] = React.useState<LoadedState>({ key: "", status: "loading" });
    const [highlight, setHighlight] = React.useState<DayKey>();
    const [detailDay, setDetailDay] = React.useState<DayKey>();
    const [collapsed, setCollapsed] = React.useState<ReadonlySet<DayKey>>(new Set());
    const [scrollTo, setScrollTo] = React.useState<DayKey>();
    const blockRefs = React.useRef(new Map<DayKey, HTMLDivElement | null>());
    const range = React.useMemo(() => computeWindow(fromToday, months), [fromToday, months]);
    const key = workloadKey(resourceId, range);

    React.useEffect(() => {
        const cached = getCachedWorkload(key);
        if (cached) { setState({ key, status: "loaded", inputs: cached }); return; }
        let active = true;
        setState({ key, status: "loading" });
        loadWorkload(webApi, resourceId, range, data, expansionService)
            .then((inputs) => { if (active) setState({ key, status: "loaded", inputs }); })
            .catch(() => { if (active) setState({ key, status: "error" }); });
        return () => { active = false; };
    }, [key, reload, webApi, resourceId, range, data, expansionService]);

    React.useEffect(() => {
        if (highlight === undefined) return undefined;
        const timer = window.setTimeout(() => setHighlight(undefined), HIGHLIGHT_MS);
        return () => window.clearTimeout(timer);
    }, [highlight]);

    React.useEffect(() => {
        if (scrollTo === undefined) return;
        blockRefs.current.get(scrollTo)?.scrollIntoView({ behavior: "smooth", block: "start" });
        setScrollTo(undefined);
    }, [scrollTo]);

    const noProjectName = getString("wl_noProject");
    const inputs = state.key === key ? state.inputs : undefined;
    const workload = React.useMemo<Workload | undefined>(() => inputs ? buildWorkload({
        from: range.from, to: range.to, bookings: inputs.bookings, chunks: inputs.chunks, capacity: inputs.capacity,
        holidays: inputs.holidays, names: inputs.names, noProjectName,
    }) : undefined, [inputs, range, noProjectName]);

    const fmt = (value: number): string => formatNumber(value, locale);
    const fmtHours = (value: number): string => `${fmt(value)} h`;
    const fmtPct = (ratio: number): string => `${fmt(ratio * 100)} %`;
    const fmtDay = (day: DayKey): string => new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(day));
    const fmtRange = (first: DayKey, last: DayKey): string => first === last ? template(getString("wl_rangeOne"), fmtDay(first))
        : template(getString("wl_rangeMany"), fmtDay(first), fmtDay(last));

    const goToDay = (day: DayKey): void => {
        const month = monthStartOf(day);
        setCollapsed((current) => { const next = new Set(current); next.delete(month); return next; });
        setHighlight(day);
        setScrollTo(month);
    };

    const toggleMonth = (month: DayKey): void => setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(month)) next.add(month);
        return next;
    });

    const recharge = (): void => {
        invalidateWorkload(resourceId);
        expansionService.clear();
        setReload(reload + 1);
    };

    const noticeView = (notice: Notice): { title: string; text: string } => {
        const span = fmtRange(notice.firstDay, notice.lastDay);
        const projects = notice.projects.join(", ");
        const peak = notice.maxRatio !== undefined && notice.maxDay !== undefined
            ? template(getString("wl_noticePeak"), fmtPct(notice.maxRatio), fmtDay(notice.maxDay), projects) : projects;
        switch (notice.kind) {
            case "impossible": return { title: template(getString("wl_noticeImpossible"), notice.projectName ?? ""),
                text: `${template(getString("wl_noticeImpossibleText"), fmt(notice.count ?? 0), fmt(IMPOSSIBLE_HOURS), fmt(notice.hours ?? 0), fmtDay(notice.maxDay ?? notice.firstDay))} `
                    + `(${(notice.ranges ?? []).map((item) => fmtRange(item.first, item.last)).join("; ")})` };
            case "over": return { title: `${getString("wl_noticeOver")} ${span}`, text: peak };
            case "high": return { title: `${getString("wl_noticeHigh")} ${span}`, text: peak };
            case "unbooked": return { title: `${getString("wl_noticeUnbooked")}: ${notice.projectName}`,
                text: template(getString("wl_noticeUnbookedText"), fmtHours(notice.hours ?? 0), fmtDay(notice.firstDay), fmtDay(notice.lastDay)) };
            case "nonWorking": return { title: `${getString("wl_noticeNonWorking")}: ${notice.projectName}`,
                text: template(getString("wl_noticeHoursText"), fmtHours(notice.hours ?? 0), span) };
            case "calendar": return { title: getString("wl_noticeCalendar"), text: template(getString("wl_noticeCalendarText"), fmt(notice.hours ?? 0)) };
            default: return { title: `${getString("wl_noticeProposed")}: ${notice.projectName}`,
                text: template(getString("wl_noticeHoursText"), fmtHours(notice.hours ?? 0), span) };
        }
    };

    const warnings = inputs ? [...new Set(inputs.warnings.map((warning) => warning.kind === "forbidden" ? getString("wl_forbidden") : warning.message))] : [];
    if (inputs?.calendarFailed) warnings.push(getString("expansionError"));
    else if (inputs && !data.calendar) warnings.push(getString("noCalendar"));

    const legendLevels: [Level, string][] = [["green", "wl_legendGreen"], ["amber", "wl_legendAmber"], ["red", "wl_legendRed"]];
    const toolbar = <div className={styles.bar}>
        <Switch checked={fromToday} disabled={disabled} label={getString("wl_fromToday")} onChange={(_, change) => setFromToday(change.checked)} />
        <Select value={String(months)} disabled={disabled} aria-label={getString("wl_range")} onChange={(_, selected) => setMonths(Number(selected.value))}>
            <option value="3">{getString("wl_months3")}</option>
            <option value="6">{getString("wl_months6")}</option>
        </Select>
        <Button icon={<ArrowClockwiseRegular />} disabled={disabled} onClick={recharge}>{getString("wl_reload")}</Button>
        <div className={styles.bar}>{legendLevels.map(([level, label]) => <span key={level} className={styles.legendItem}>
            <span className={styles.swatch} style={{ backgroundColor: LEVEL_COLORS[level].background }} />{getString(label)}
        </span>)}</div>
    </div>;

    if (!workload || state.status === "loading") {
        return <div className={common.section}>{toolbar}
            {state.status === "error" ? <MessageBar intent="error"><MessageBarBody>{getString("loadError")}</MessageBarBody></MessageBar>
                : <Spinner label={getString("loading")} />}
        </div>;
    }

    const { summary, rows, totals } = workload;
    const totalsByDay = new Map(totals.map((day) => [day.day, day]));
    const todayKey = computeWindow(true, 1).from;
    const kpis: { key: string; value: string; alert?: boolean }[] = [
        { key: "wl_capacity", value: fmtHours(summary.capacity) },
        { key: "wl_confirmed", value: fmtHours(summary.confirmed) },
        { key: "wl_proposed", value: fmtHours(summary.proposed) },
        { key: "wl_assigned", value: fmtHours(summary.assigned) },
        { key: "wl_unbooked", value: fmtHours(summary.unbooked), alert: summary.unbooked > EPSILON },
        { key: "wl_occupancy", value: summary.occupancy === undefined ? "—" : fmtPct(summary.occupancy) },
        { key: "wl_overDays", value: fmt(summary.alertDays), alert: summary.alertDays > 0 },
    ];
    const letters = getString("wl_dayLetters").split(",");
    const monthStarts: DayKey[] = [];
    for (let month = monthStartOf(range.from); month < range.to; month = nextMonthStart(month)) monthStarts.push(month);
    const projectColor = (row: ProjectRow): string => PROJECT_PALETTE[rows.indexOf(row) % PROJECT_PALETTE.length];
    const isZeroDay = (day: DayKey): boolean => { const info = totalsByDay.get(day); return info ? info.capacity <= 0 : isWeekend(day); };
    const isOutside = (day: DayKey): boolean => day < range.from || day >= range.to;
    const activate = (day: DayKey) => ({
        role: "button", tabIndex: 0, onClick: () => setDetailDay(day),
        onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") setDetailDay(day); },
    });

    const renderCell = (row: ProjectRow, color: string, day: DayKey): React.ReactElement => {
        const cell = row.cells.get(day);
        const amounts = cell ? cellAmounts(cell) : undefined;
        const shown = Boolean(cell && amounts && amounts.load > EPSILON);
        const full = Boolean(cell && amounts && cell.conf > EPSILON && amounts.unbooked <= EPSILON);
        const style: React.CSSProperties = !shown ? {} : full
            ? { backgroundColor: color, border: `2px solid ${color}`, color: "#FFFFFF" }
            : { backgroundColor: `color-mix(in srgb, ${color} 16%, ${tokens.colorNeutralBackground1})`, border: `2px dashed ${color}`, color };
        const impossible = Boolean(amounts && amounts.load > IMPOSSIBLE_HOURS);
        const partlyUnbooked = Boolean(amounts && amounts.unbooked > EPSILON && amounts.reserved > EPSILON);
        const tipLines = cell && amounts ? [`${row.name} · ${fmtDay(day)}`, `${getString("wl_confirmed")}: ${fmtHours(cell.conf)}`,
            `${getString("wl_proposed")}: ${fmtHours(cell.prop)}`, `${getString("wl_assigned")}: ${fmtHours(cell.asig)}`,
            `${getString("wl_unbooked")}: ${fmtHours(amounts.unbooked)}`] : undefined;
        if (impossible && amounts && tipLines) {
            tipLines.push(template(getString("wl_noticeImpossible"), template(getString("wl_noticeImpossibleText"), "1", fmt(IMPOSSIBLE_HOURS), fmt(amounts.load), fmtDay(day))));
        }
        return <td key={day} className={styles.cellTd}>
            <div className={mergeClasses(styles.cell, !shown && isZeroDay(day) && styles.shaded, day === highlight && styles.highlight)} style={style}
                title={tipLines?.join("\n")} {...activate(day)}>
                {shown && amounts && fmt(amounts.load)}
                {shown && partlyUnbooked && <span className={mergeClasses(styles.flag, impossible && styles.flagLeft)}>!</span>}
                {shown && impossible && <span className={styles.impossible}>‼</span>}
            </div>
        </td>;
    };

    const renderMonth = (monthStart: DayKey): React.ReactElement => {
        const monthDays = daysBetween(monthStart, nextMonthStart(monthStart));
        const dayTotals = monthDays.map((day) => totalsByDay.get(day)).filter((day): day is DayTotals => day !== undefined);
        const capacity = dayTotals.reduce((acc, day) => acc + day.capacity, 0);
        const load = dayTotals.reduce((acc, day) => acc + day.load, 0);
        const unbooked = dayTotals.reduce((acc, day) => acc + day.unbooked, 0);
        const overDays = dayTotals.filter((day) => day.level === "amber" || day.level === "red").length;
        const level = loadLevel(load, capacity);
        const open = !collapsed.has(monthStart);
        const raw = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(monthStart));
        const monthRows = rows.map((row) => {
            const sums = dayTotals.reduce((acc, day) => {
                const cell = row.cells.get(day.day);
                const amounts = cell ? cellAmounts(cell) : undefined;
                return { load: acc.load + (amounts?.load ?? 0), unbooked: acc.unbooked + (amounts?.unbooked ?? 0) };
            }, { load: 0, unbooked: 0 });
            return { row, color: projectColor(row), ...sums };
        }).filter((item) => item.load > EPSILON).sort((left, right) => right.load - left.load || left.row.name.localeCompare(right.row.name));
        const chip = (label: string, value: string, colors?: { background: string; color: string }): React.ReactElement =>
            <span className={styles.chip} style={colors ? { backgroundColor: colors.background, color: colors.color } : undefined}>
                {label}<span className={styles.chipValue}>{value}</span>
            </span>;
        const dayClass = (day: DayKey, extra?: string): string => mergeClasses(extra, isZeroDay(day) && styles.shaded, day === highlight && styles.highlight);

        return <div key={monthStart} className={styles.block} ref={(element) => { blockRefs.current.set(monthStart, element); }}>
            <div className={styles.blockHead}>
                <span className={styles.blockTitle}>
                    <span className={styles.blockName}>{raw.charAt(0).toLocaleUpperCase(locale) + raw.slice(1)}</span>
                    {monthStart < range.from && <span className={styles.blockFrom}>{template(getString("wl_fromDay"), fmtDay(range.from))}</span>}
                </span>
                <span className={styles.chips}>
                    {chip(`${getString("wl_capacity")}: `, fmtHours(capacity))}
                    {chip(`${getString("wl_load")}: `, fmtHours(load))}
                    {chip(`${getString("wl_occupancy")}: `, capacity > 0 && load > EPSILON ? fmtPct(load / capacity) : "—", level === "none" ? undefined : LEVEL_COLORS[level])}
                    {chip(`${getString("wl_overDays")}: `, fmt(overDays), overDays > 0 ? LEVEL_COLORS.red : undefined)}
                </span>
                <Button appearance="subtle" size="small" icon={open ? <ChevronUpRegular /> : <ChevronDownRegular />} aria-expanded={open}
                    title={getString(open ? "wl_collapse" : "wl_expand")} aria-label={getString(open ? "wl_collapse" : "wl_expand")} onClick={() => toggleMonth(monthStart)} />
            </div>
            {open && <table className={styles.table}>
                <colgroup><col style={{ width: NAME_WIDTH }} />
                    {monthDays.map((day) => <col key={day} style={isZeroDay(day) || isOutside(day) ? { width: ZERO_DAY_WIDTH } : undefined} />)}
                    <col style={{ width: TOTAL_WIDTH }} /><col style={{ width: TOTAL_WIDTH }} /></colgroup>
                <thead><tr>
                    <th className={mergeClasses(styles.headCell, styles.headName)}>{getString("wl_project")}</th>
                    {monthDays.map((day) => isOutside(day)
                        ? <th key={day} className={mergeClasses(styles.headCell, styles.dayHead, styles.dim)}>
                            <span className={mergeClasses(styles.dayNumber, styles.outsideNumber)}>{new Date(day).getUTCDate()}</span>
                        </th>
                        : <th key={day} className={dayClass(day, mergeClasses(styles.headCell, styles.dayHead, day === todayKey && styles.todayHead))}>
                            <span className={styles.dayNumber}>{new Date(day).getUTCDate()}</span>
                            <span className={styles.dayLetter}>{letters[(new Date(day).getUTCDay() + 6) % 7]}</span>
                        </th>)}
                    <th className={styles.headCell}>{getString("wl_total")}</th>
                    <th className={styles.headCell}>{getString("wl_unbooked")}</th>
                </tr></thead>
                <tbody>
                    {monthRows.map(({ row, color, load: rowLoad, unbooked: rowUnbooked }) => <tr key={row.projectId || "none"}>
                        <td><div className={styles.nameCell}>
                            <span className={styles.dot} style={{ backgroundColor: color }} /><span className={styles.nameText} title={row.name}>{row.name}</span>
                        </div></td>
                        {monthDays.map((day) => isOutside(day) ? <td key={day} /> : renderCell(row, color, day))}
                        <td className={styles.totalCell}>{fmt(rowLoad)}</td>
                        <td className={mergeClasses(styles.totalCell, rowUnbooked > EPSILON && styles.alertValue)}>{fmt(rowUnbooked)}</td>
                    </tr>)}
                    <tr className={styles.totalRow}>
                        <td><div className={styles.nameCell}><span className={styles.nameText}><strong>{getString("wl_loadCapacity")}</strong></span></div></td>
                        {monthDays.map((day) => {
                            const info = totalsByDay.get(day);
                            if (isOutside(day) || !info) return <td key={day} />;
                            const colors = LEVEL_COLORS[info.level];
                            const tip = `${fmtDay(day)}: ${fmtHours(info.load)} / ${fmtHours(info.capacity)}${info.ratio !== undefined ? ` (${fmtPct(info.ratio)})` : ""}`;
                            if (info.load <= EPSILON) return <td key={day} className={dayClass(day)} title={info.capacity > 0 ? tip : undefined} />;
                            return <td key={day} className={dayClass(day)}>
                                <div className={styles.levelBox} style={{ backgroundColor: colors.background, color: colors.color }} title={tip} {...activate(day)}>
                                    <span className={styles.levelLoad}>{fmt(info.load)}</span><span className={styles.levelCap}>/{fmt(info.capacity)}</span>
                                </div>
                            </td>;
                        })}
                        <td className={styles.totalCell}><strong>{fmt(load)}</strong></td>
                        <td className={mergeClasses(styles.totalCell, unbooked > EPSILON && styles.alertValue)}><strong>{fmt(unbooked)}</strong></td>
                    </tr>
                </tbody>
            </table>}
        </div>;
    };

    const conflictCount = workload.notices.filter((notice) => notice.kind !== "calendar").length;
    const detail = detailDay === undefined ? undefined : totals.find((day) => day.day === detailDay);
    const detailRows = detail ? rows.filter((row) => {
        const cell = row.cells.get(detail.day);
        return cell !== undefined && (cell.conf + cell.prop + cell.asig) > EPSILON;
    }) : [];

    return <div className={common.section}>
        {toolbar}
        {warnings.map((warning) => <MessageBar key={warning} intent="warning"><MessageBarBody>{warning}</MessageBarBody></MessageBar>)}
        <div className={common.kpis}>{kpis.map((kpi) => <Card key={kpi.key} className={common.kpi}>
            <span className={common.row}><span className={common.muted}>{getString(kpi.key)}</span><KpiHelpIcon text={kpiHelp(getString, kpi.key)} label={getString(kpi.key)} /></span>
            <span className={mergeClasses(common.value, kpi.alert && styles.alertValue)}>{kpi.value}</span>
        </Card>)}</div>
        <details open>
            <summary className={styles.summary}>{getString("wl_notices")} ({conflictCount})</summary>
            <div className={styles.notices}>
                {conflictCount === 0 && <span className={common.muted}>{getString("wl_noConflicts")}</span>}
                {workload.notices.map((notice, index) => {
                    const view = noticeView(notice);
                    return <button key={index} type="button" className={styles.notice} style={{ borderLeftColor: SEVERITY_COLORS[notice.severity] }}
                        onClick={() => goToDay(notice.firstDay)}>
                        <span className={styles.noticeTitle}>{view.title}</span>
                        <span className={styles.noticeText}>{view.text}</span>
                    </button>;
                })}
            </div>
        </details>
        {rows.length === 0 && <MessageBar intent="info"><MessageBarBody>{getString("wl_noData")}</MessageBarBody></MessageBar>}
        {rows.length > 0 && <div className={styles.legend}>
            <span className={styles.legendItem}><span className={styles.sample} style={{ backgroundColor: PROJECT_PALETTE[0], border: `2px solid ${PROJECT_PALETTE[0]}` }} />
                {getString("wl_legendSolid")}</span>
            <span className={styles.legendItem}><span className={styles.sample} style={{
                backgroundColor: `color-mix(in srgb, ${PROJECT_PALETTE[0]} 16%, ${tokens.colorNeutralBackground1})`, border: `2px dashed ${PROJECT_PALETTE[0]}` }} />
                {getString("wl_legendLight")}</span>
            <span className={styles.legendItem}><strong className={styles.alertValue}>!</strong>{getString("wl_legendFlag")}</span>
            <span className={styles.legendItem}><span className={mergeClasses(styles.impossible, styles.impossibleStatic)}>‼</span>{getString("wl_legendImpossible")}</span>
        </div>}
        {rows.length > 0 && monthStarts.map(renderMonth)}
        <Dialog open={detail !== undefined} onOpenChange={(_, change) => { if (!change.open) setDetailDay(undefined); }}>
            <DialogSurface><DialogBody>
                <DialogTitle>{detail ? new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(detail.day)) : ""}</DialogTitle>
                <DialogContent>{detail && <div className={common.section}>
                    {detail.holiday && <MessageBar intent="info"><MessageBarBody>{detail.holiday}</MessageBarBody></MessageBar>}
                    <table className={styles.detailTable}>
                        <thead><tr>
                            <th className={mergeClasses(styles.detailHead, styles.detailName)}>{getString("wl_project")}</th>
                            {["wl_confirmed", "wl_proposed", "wl_assigned", "wl_unbooked", "wl_load"].map((label) => <th key={label} className={styles.detailHead}>{getString(label)}</th>)}
                        </tr></thead>
                        <tbody>
                            {detailRows.map((row) => {
                                const cell = row.cells.get(detail.day);
                                const amounts = cell ? cellAmounts(cell) : undefined;
                                return <tr key={row.projectId || "none"}>
                                    <td className={mergeClasses(styles.detailCell, styles.detailName)}>
                                        {row.projectId ? <Link as="button" onClick={() => openProject(row.projectId)}>{row.name}</Link> : row.name}
                                    </td>
                                    <td className={styles.detailCell}>{fmt(cell?.conf ?? 0)}</td><td className={styles.detailCell}>{fmt(cell?.prop ?? 0)}</td>
                                    <td className={styles.detailCell}>{fmt(cell?.asig ?? 0)}</td>
                                    <td className={mergeClasses(styles.detailCell, (amounts?.unbooked ?? 0) > EPSILON && styles.alertValue)}>{fmt(amounts?.unbooked ?? 0)}</td>
                                    <td className={styles.detailCell}>{fmt(amounts?.load ?? 0)}</td>
                                </tr>;
                            })}
                            <tr className={styles.detailTotal}>
                                <td className={mergeClasses(styles.detailCell, styles.detailName, styles.detailTotal)}>{getString("wl_total")}</td>
                                {[detail.conf, detail.prop, detail.asig, detail.unbooked, detail.load].map((value, index) =>
                                    <td key={index} className={mergeClasses(styles.detailCell, styles.detailTotal)}>{fmt(value)}</td>)}
                            </tr>
                        </tbody>
                    </table>
                    <span className={styles.legendItem}>
                        {getString("wl_capacity")}: {fmtHours(detail.capacity)} · {getString("wl_occupancy")}: {detail.ratio === undefined ? "—" : fmtPct(detail.ratio)}
                        <Badge appearance="filled" color={LEVEL_BADGES[detail.level]}>{getString(`wl_level_${detail.level}`)}</Badge>
                    </span>
                </div>}</DialogContent>
                <DialogActions><Button appearance="secondary" onClick={() => setDetailDay(undefined)}>{getString("close")}</Button></DialogActions>
            </DialogBody></DialogSurface>
        </Dialog>
    </div>;
}
