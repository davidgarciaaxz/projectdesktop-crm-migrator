import * as React from "react";
import { Tooltip, mergeClasses, tokens } from "@fluentui/react-components";
import {
    CalendarRegular, ClockRegular, AirplaneRegular, PersonProhibitedRegular, PauseRegular,
    CalendarCancelRegular, WarningRegular, QuestionCircleRegular,
} from "@fluentui/react-icons";
import { DateRange, GetString, ResourceCalendarEvent, ResourceCalendarEventType } from "../models";
import { addDays, calculateMetrics, datesInRange, overlaps, today } from "../services/calendarAnalytics";
import { DayInfo, eventCategory } from "./plannerModel";
import { useCalendarStyles } from "./calendarStyles";

export const eventIcons: Record<ResourceCalendarEventType, React.ElementType> = {
    working: ClockRegular, break: PauseRegular, vacation: AirplaneRegular, absence: PersonProhibitedRegular,
    nonWorking: CalendarRegular, businessClosure: CalendarCancelRegular, exception: WarningRegular, unknown: QuestionCircleRegular,
};

export function formatDate(date: Date, locale: string, options: Intl.DateTimeFormatOptions = {}): string {
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC", ...options }).format(date);
}

export function formatNumber(value: number, locale: string): string {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

export function eventLabel(event: ResourceCalendarEvent, getString: GetString, locale: string): string {
    const time = (date: Date): string => formatDate(date, locale, { hour: "2-digit", minute: "2-digit" });
    return `${getString(event.type)}: ${event.title} · ${time(event.start)} – ${time(event.end)} UTC · ${formatNumber(event.durationMinutes / 60, locale)} h`;
}

interface ViewProps {
    events: ResourceCalendarEvent[];
    range: DateRange;
    locale: string;
    getString: GetString;
    disabled: boolean;
    onEvent: (event: ResourceCalendarEvent) => void;
}

export const KIND_CLASS = {
    working: "kindWorking", holiday: "kindHoliday", vacation: "kindVacation", partialAbsence: "kindPartialAbsence",
    absence: "kindAbsence", exception: "kindException", nonWorking: "kindNonWorking", unknown: "kindUnknown",
} as const;

export function template(text: string, ...values: string[]): string {
    return values.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

interface DayCellProps {
    info: DayInfo;
    tall: boolean;
    todayTime: number;
    overloaded: boolean;
    locale: string;
    getString: GetString;
    disabled: boolean;
    onDay: (date: Date) => void;
}

function DayCell({ info, tall, todayTime, overloaded, locale, getString, disabled, onDay }: DayCellProps): React.ReactElement {
    const styles = useCalendarStyles();
    const { date, kind } = info;
    const letters = getString("cal_letters").split(",");
    const category = eventCategory(kind);
    const letter = category === "holiday" ? letters[0] : category === "vacation" ? letters[1] : category === "absence" ? letters[2]
        : category === "exception" ? letters[3] : "";
    const text = info.working > 0 ? formatNumber(info.working, locale) : letter;
    const hours = (value: number): string => info.known ? `${formatNumber(value, locale)} h` : "—";
    const percent = info.availability === undefined ? "—" : `${formatNumber(info.availability, locale)}%`;
    const label = `${formatDate(date, locale)} · ${getString("availability")}: ${info.availability === undefined ? getString("notAvailable") : percent}`;
    const tip = <div className={styles.tip}>
        <strong>{formatDate(date, locale, { weekday: "long", year: "numeric" })}</strong>
        {info.name && <span>{info.name}</span>}
        <span>{getString("working")}: {hours(info.working)}</span>
        <span>{getString("vacation")}: {hours(info.vacation)}</span>
        <span>{getString("absence")}: {hours(info.absence)}</span>
        <span>{getString("availability")}: {percent}</span>
        {overloaded && <span>● {getString("cal_overallocated")}</span>}
    </div>;
    return <Tooltip content={tip} relationship="description">
        <button type="button" disabled={disabled} onClick={() => onDay(date)} aria-label={label}
            className={mergeClasses(styles.dayCell, tall && styles.dayCellTall, styles[KIND_CLASS[kind]], +date < todayTime && styles.pastDay,
                +date === todayTime && styles.todayCell)}>
            <span className={styles.dayNum}>{date.getUTCDate()}</span>
            <span className={styles.dayHours}>{text}</span>
            {overloaded && <span className={styles.overDot} />}
        </button>
    </Tooltip>;
}

export interface MonthsViewProps {
    infos: DayInfo[];
    events: ResourceCalendarEvent[];
    range: DateRange;
    monthCount: 1 | 3;
    threeColumns: boolean;
    overloaded: ReadonlySet<number>;
    locale: string;
    getString: GetString;
    disabled: boolean;
    onDay: (date: Date) => void;
}

export function MonthsView({ infos, events, range, monthCount, threeColumns, overloaded, locale, getString, disabled, onDay }: MonthsViewProps): React.ReactElement {
    const styles = useCalendarStyles();
    const infoByTime = new Map(infos.map((info) => [+info.date, info]));
    const todayTime = +today();
    const tall = monthCount === 1;
    return <div className={mergeClasses(styles.monthsGrid, monthCount === 3 && threeColumns && styles.monthsGridThree)}>
        {Array.from({ length: monthCount }, (_, index) => {
            const start = new Date(Date.UTC(range.start.getUTCFullYear(), range.start.getUTCMonth() + index, 1));
            const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
            const lead = (start.getUTCDay() + 6) % 7;
            const monday = addDays(start, -lead);
            const raw = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(start);
            const metrics = calculateMetrics(events, { start, end });
            return <div key={+start} className={styles.monthBox}>
                <span className={styles.monthTitle}>{raw.charAt(0).toLocaleUpperCase(locale) + raw.slice(1)}</span>
                <div className={styles.dayGrid}>
                    {Array.from({ length: 7 }, (__, day) => <span key={day} className={styles.dayHead}>
                        {formatDate(addDays(monday, day), locale, { weekday: tall ? "short" : "narrow", day: undefined, month: undefined })}
                    </span>)}
                    {Array.from({ length: lead }, (__, blank) => <span key={`blank${blank}`} />)}
                    {datesInRange({ start, end }).map((date) => {
                        const info = infoByTime.get(+date);
                        return info ? <DayCell key={+date} info={info} tall={tall} todayTime={todayTime} overloaded={overloaded.has(+date)}
                            locale={locale} getString={getString} disabled={disabled} onDay={onDay} /> : <span key={+date} />;
                    })}
                </div>
                <span className={styles.monthFooter}>
                    {template(getString("cal_monthFooter"), formatNumber(metrics.hours.working, locale), formatNumber(metrics.workingDays, locale))}
                </span>
            </div>;
        })}
    </div>;
}

interface LayoutEvent {
    event: ResourceCalendarEvent;
    start: number;
    end: number;
    lane: number;
}

function layoutEvents(events: ResourceCalendarEvent[], day: Date): { items: LayoutEvent[]; lanes: number } {
    const end = addDays(day, 1);
    const sorted = events.filter((event) => overlaps(event, { start: day, end }))
        .map((event) => ({ event, start: Math.max(+event.start, +day), end: Math.min(+event.end, +end), lane: 0 }))
        .sort((left, right) => left.start - right.start || right.end - left.end);
    const lanes: number[] = [];
    for (const item of sorted) {
        let lane = lanes.findIndex((laneEnd) => laneEnd <= item.start);
        if (lane < 0) lane = lanes.length;
        item.lane = lane;
        lanes[lane] = item.end;
    }
    return { items: sorted, lanes: Math.max(1, lanes.length) };
}

export function WeekView({ events, range, locale, getString, disabled, onEvent }: ViewProps): React.ReactElement {
    const styles = useCalendarStyles();
    const days = datesInRange(range);
    return <div className={styles.scroll}><div className={styles.week}>
        <span className={styles.weekday}>UTC</span>
        {days.map((day) => <div key={+day} className={mergeClasses(styles.weekday, +day === +today() && styles.today)}>
            {formatDate(day, locale, { weekday: "short", day: "numeric", month: undefined })}
        </div>)}
        <div className={styles.weekColumn}>
            {Array.from({ length: 24 }, (_, hour) => <span key={hour} className={styles.timeLabel} style={{ top: `${hour / 24 * 100}%` }}>
                {String(hour).padStart(2, "0")}:00
            </span>)}
        </div>
        {days.map((day) => {
            const { items, lanes } = layoutEvents(events, day);
            return <div key={+day} className={styles.weekColumn}>
                {Array.from({ length: 24 }, (_, hour) => <div key={hour} className={styles.hourLine} style={{ top: `${hour / 24 * 100}%` }} />)}
                {items.map(({ event, start, end, lane }) => {
                    const Icon = eventIcons[event.type];
                    const label = eventLabel(event, getString, locale);
                    return <Tooltip key={event.id} content={label} relationship="description">
                        <button type="button" disabled={disabled} onClick={() => onEvent(event)} aria-label={label}
                            className={mergeClasses(styles.block, styles[event.type])}
                            style={{ top: `${(start - +day) / 86400000 * 100}%`, height: `${(end - start) / 86400000 * 100}%`,
                                left: `${lane / lanes * 100}%`, width: `${100 / lanes}%` }}>
                            <span><Icon /> {getString(event.type)}</span>
                            {(end - start) >= 3600000 && <>
                                <span>{formatDate(new Date(start), locale, { hour: "2-digit", minute: "2-digit", day: undefined, month: undefined })}
                                    {" – "}{formatDate(new Date(end), locale, { hour: "2-digit", minute: "2-digit", day: undefined, month: undefined })}</span>
                                <span>{formatNumber((end - start) / 3600000, locale)} h</span>
                            </>}
                        </button>
                    </Tooltip>;
                })}
            </div>;
        })}
    </div></div>;
}

export function TimelineView({ events, range, locale, getString, disabled, onEvent }: ViewProps): React.ReactElement {
    const styles = useCalendarStyles();
    return <div className={styles.scroll}><div className={styles.timeline}>
        <div className={styles.timelineRow}><span>UTC</span><div className={styles.header}><span>00:00</span><span>12:00</span><span>24:00</span></div></div>
        {datesInRange(range).map((day) => {
            const { items, lanes } = layoutEvents(events, day);
            return <div key={+day} className={styles.timelineRow}>
                <span className={styles.muted}>{formatDate(day, locale)}</span>
                <div className={styles.timelineTrack} style={{ height: `calc(${lanes} * ${tokens.spacingVerticalXXXL})` }}>
                    {items.map(({ event, start, end, lane }) => {
                        const Icon = eventIcons[event.type];
                        const label = eventLabel(event, getString, locale);
                        return <Tooltip key={event.id} content={label} relationship="description">
                            <button type="button" disabled={disabled} onClick={() => onEvent(event)} aria-label={label}
                                className={mergeClasses(styles.block, styles[event.type])}
                                style={{ left: `${(start - +day) / 86400000 * 100}%`, width: `${(end - start) / 86400000 * 100}%`,
                                    top: `${lane / lanes * 100}%`, height: `${100 / lanes}%` }}>
                                <span><Icon /> {getString(event.type)}</span>
                            </button>
                        </Tooltip>;
                    })}
                </div>
            </div>;
        })}
    </div></div>;
}

export function CalendarLegend({ getString, overlay }: { getString: GetString; overlay: boolean }): React.ReactElement {
    const styles = useCalendarStyles();
    const items: [keyof typeof KIND_CLASS, string][] = [
        ["working", "working"], ["holiday", "businessClosure"], ["vacation", "vacation"], ["partialAbsence", "cal_partialTimeOff"],
        ["exception", "exception"], ["nonWorking", "nonWorking"],
    ];
    return <div className={styles.row}>
        {items.map(([kind, key]) => <span key={kind} className={styles.legendItem}>
            <span className={mergeClasses(styles.legendSwatch, styles[KIND_CLASS[kind]])} />{getString(key)}
        </span>)}
        {overlay && <span className={styles.legendItem}><span className={styles.legendDot}>●</span>{getString("cal_overallocated")}</span>}
    </div>;
}
