import * as React from "react";
import { MessageBar, MessageBarBody, Spinner, Switch, mergeClasses } from "@fluentui/react-components";
import { DateRange, GetString, ResourceCalendarEvent } from "../models";
import { addDays, today } from "../services/calendarAnalytics";
import { MonthsView, formatDate, formatNumber } from "./CalendarViews";
import { ACCENT, useCalendarStyles } from "./calendarStyles";
import { DayInfo, EventCategory, typicalWeek, upcomingEvents } from "./plannerModel";

const WIDE_WIDTH = 1100;
const MAX_UPCOMING = 15;
const CATEGORY_ACCENT: Record<EventCategory, string> = {
    holiday: ACCENT.red, vacation: ACCENT.blue, absence: ACCENT.purple, exception: ACCENT.orange,
};
const CATEGORY_LABEL: Record<EventCategory, string> = {
    holiday: "businessClosure", vacation: "vacation", absence: "absence", exception: "exception",
};

export interface CalendarPlannerProps {
    monthCount: 1 | 3;
    infos: DayInfo[];
    events: ResourceCalendarEvent[];
    range: DateRange;
    locale: string;
    getString: GetString;
    disabled: boolean;
    onDay: (date: Date) => void;
    overlay: boolean;
    onOverlay: (value: boolean) => void;
    overlayLoading: boolean;
    overlayError: boolean;
    overloaded: ReadonlySet<number>;
}

function useElementWidth(): [React.RefObject<HTMLDivElement>, number] {
    const ref = React.useRef<HTMLDivElement>(null);
    const [width, setWidth] = React.useState(0);
    React.useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return undefined;
        setWidth(element.getBoundingClientRect().width);
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    return [ref, width];
}

export function CalendarPlanner(props: CalendarPlannerProps): React.ReactElement {
    const { monthCount, infos, events, range, locale, getString, disabled, onDay, overlay, onOverlay, overlayLoading, overlayError, overloaded } = props;
    const styles = useCalendarStyles();
    const [ref, width] = useElementWidth();
    const wide = width >= WIDE_WIDTH;
    const monday = addDays(range.start, -((range.start.getUTCDay() + 6) % 7));
    const typical = typicalWeek(infos);
    const upcoming = upcomingEvents(infos, today()).slice(0, MAX_UPCOMING);
    const dateText = (date: Date): string => formatDate(date, locale, { day: "2-digit", month: "2-digit" });
    return <div ref={ref} className={styles.plannerRoot}>
        <div className={styles.row}>
            <Switch checked={overlay} disabled={disabled} label={getString("cal_overlayWorkload")} onChange={(_, change) => onOverlay(change.checked)} />
            {overlayLoading && <Spinner size="tiny" />}
        </div>
        {overlayError && <MessageBar intent="error"><MessageBarBody>{getString("loadError")}</MessageBarBody></MessageBar>}
        <div className={mergeClasses(styles.plannerBody, wide && styles.plannerBodyWide)}>
            <MonthsView infos={infos} events={events} range={range} monthCount={monthCount} threeColumns={wide} overloaded={overloaded}
                locale={locale} getString={getString} disabled={disabled} onDay={onDay} />
            <aside className={styles.panel}>
                <section className={styles.panelCard}>
                    <h3 className={styles.panelTitle}>{getString("cal_typicalWeek")}</h3>
                    <div className={styles.typical}>{typical.map((hours, index) => <span key={index} className={styles.typicalCell}>
                        {formatDate(addDays(monday, index), locale, { weekday: "narrow", day: undefined, month: undefined })}
                        <span className={styles.dayHours}>{hours === undefined ? "–" : formatNumber(hours, locale)}</span>
                    </span>)}</div>
                </section>
                <section className={styles.panelCard}>
                    <h3 className={styles.panelTitle}>{getString("cal_upcoming")}</h3>
                    {upcoming.length === 0 ? <span className={styles.monthFooter}>{getString("cal_noEvents")}</span>
                        : <div className={styles.eventList}>{upcoming.map((item) => {
                            const dates = +item.first === +item.last ? dateText(item.first) : `${dateText(item.first)} – ${dateText(item.last)}`;
                            const hours = item.hours > 0 ? `${formatNumber(item.hours, locale)} h` : getString("cal_noWorkingTime");
                            return <button key={`${item.category}:${+item.first}`} type="button" className={styles.eventRow} disabled={disabled}
                                onClick={() => onDay(item.first)}>
                                <span className={styles.eventBar} style={{ backgroundColor: CATEGORY_ACCENT[item.category] }} />
                                <span className={styles.eventText}>
                                    <strong className={styles.monthFooter}>{dates}</strong>
                                    <span className={styles.eventName}>{item.name || getString(CATEGORY_LABEL[item.category])}</span>
                                    <span className={styles.monthFooter}>{hours}</span>
                                </span>
                            </button>;
                        })}</div>}
                </section>
            </aside>
        </div>
    </div>;
}
