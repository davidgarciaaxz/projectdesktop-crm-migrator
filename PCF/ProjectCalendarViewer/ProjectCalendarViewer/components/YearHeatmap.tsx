import * as React from "react";
import { GetString, ProjectCalendarDay, ProjectCalendarYear } from "../models";
import { buildHoursColors, DifferentShift, dayColor, heatmapColors, readableTextColor } from "../services/heatmapPalette";
import { formatHours, formatLongDate } from "../services/formatting";
import { dateKeyOf } from "../services/TeamCalendarService";
import { useCalendarStyles } from "./calendarStyles";

export interface YearHeatmapProps {
    data: ProjectCalendarYear;
    shift: DifferentShift | undefined;
    getString: GetString;
    locale: string;
    /** Days (yyyy-MM-dd) drawn with an accent border. */
    highlightedDates?: Set<string>;
}

const MONTH_INDEXES = Array.from({ length: 12 }, (_, month) => month);
const DAY_NUMBERS = Array.from({ length: 31 }, (_, day) => day + 1);
const MIN_CELL_WIDTH_ONE_LETTER = 18;
const MIN_CELL_WIDTH_TWO_LETTERS = 22;
const ONE_LETTER_RATIO = 0.6;
const ONE_LETTER_MAX_SIZE = 12;
const TWO_LETTERS_RATIO = 0.45;
const TWO_LETTERS_MAX_SIZE = 11;
const WEDNESDAY = 3;

function isSpanishLocale(locale: string): boolean {
    return locale.toLowerCase().startsWith("es");
}

/** Weekday labels indexed by Date.getDay() (0 = Sunday): one letter in Spanish, two letters (Mo, Tu...) elsewhere. */
function buildWeekdayLabels(locale: string): string[] {
    const spanish = isSpanishLocale(locale);
    let formatter: Intl.DateTimeFormat;
    try {
        formatter = new Intl.DateTimeFormat(locale, { weekday: spanish ? "narrow" : "short" });
    } catch {
        formatter = new Intl.DateTimeFormat(undefined, { weekday: spanish ? "narrow" : "short" });
    }
    // 7 January 2024 is a Sunday; local-time constructor avoids time zone shifts.
    return Array.from({ length: 7 }, (_, weekday) => {
        if (spanish) return weekday === WEDNESDAY ? "X" : formatter.format(new Date(2024, 0, 7 + weekday));
        const text = formatter.format(new Date(2024, 0, 7 + weekday)).replace(/\./g, "").trim();
        const first = text.charAt(0).toLocaleUpperCase(locale);
        const second = text.charAt(1).toLocaleLowerCase(locale);
        return `${first}${second}`;
    });
}

export const YearHeatmap: React.FC<YearHeatmapProps> = ({ data, shift, getString, locale, highlightedDates }) => {
    const styles = useCalendarStyles();
    const unit = getString("hoursUnit");
    const monthNames = getString("monthsShort").split(",");
    const hoursColors = React.useMemo(() => buildHoursColors(data.days, shift), [data.days, shift]);
    const weekdayLabels = React.useMemo(() => buildWeekdayLabels(locale), [locale]);
    const headRef = React.useRef<HTMLDivElement>(null);
    const [cellWidth, setCellWidth] = React.useState(0);
    React.useEffect(() => {
        const element = headRef.current;
        if (!element) return undefined;
        const update = (): void => setCellWidth(element.getBoundingClientRect().width);
        update();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    const twoLetters = !isSpanishLocale(locale);
    const showLetter = cellWidth >= (twoLetters ? MIN_CELL_WIDTH_TWO_LETTERS : MIN_CELL_WIDTH_ONE_LETTER);
    const letterSize = twoLetters
        ? Math.min(TWO_LETTERS_MAX_SIZE, Math.floor(cellWidth * TWO_LETTERS_RATIO))
        : Math.min(ONE_LETTER_MAX_SIZE, Math.floor(cellWidth * ONE_LETTER_RATIO));
    const lookup = React.useMemo(() => {
        const table = MONTH_INDEXES.map(() => new Array<ProjectCalendarDay | undefined>(32).fill(undefined));
        for (const day of data.days) table[day.date.getMonth()][day.date.getDate()] = day;
        return table;
    }, [data.days]);

    const colorOf = (day: ProjectCalendarDay): string => dayColor(day, hoursColors);
    const tooltipOf = (day: ProjectCalendarDay): string => {
        const detail = day.type === "holiday" ? day.holidayName ?? "" : formatHours(day.hours, locale, unit);
        return `${formatLongDate(day.date, locale)} · ${detail}`;
    };
    const legendHours = [...hoursColors.entries()].sort((left, right) => left[0] - right[0]);

    return (
        <div>
            <div className={styles.scroll}>
                <div className={styles.grid}>
                    <div />
                    {DAY_NUMBERS.map((day) => (
                        <div key={`head-${day}`} ref={day === 1 ? headRef : undefined} className={styles.gridHead}>{day}</div>
                    ))}
                    <div />
                    {MONTH_INDEXES.map((month) => (
                        <React.Fragment key={`month-${month}`}>
                            <div className={styles.monthLabel}>{monthNames[month] ?? ""}</div>
                            {DAY_NUMBERS.map((dayNumber) => {
                                const day = lookup[month][dayNumber];
                                if (!day) return <div key={`${month}-${dayNumber}`} />;
                                const tooltip = tooltipOf(day);
                                const background = colorOf(day);
                                const highlighted = highlightedDates?.has(dateKeyOf(day.date)) === true;
                                return (
                                    <div
                                        key={`${month}-${dayNumber}`} className={highlighted ? `${styles.cell} ${styles.cellHighlighted}` : styles.cell} title={tooltip} aria-label={tooltip}
                                        style={{ backgroundColor: background }}
                                    >
                                        {showLetter && (
                                            <span className={styles.cellLetter} style={{ color: readableTextColor(background), fontSize: `${letterSize}px` }}>
                                                {weekdayLabels[day.date.getDay()]}
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                            <div className={styles.monthTotal}>{formatHours(data.monthlyHours[month], locale, unit)}</div>
                        </React.Fragment>
                    ))}
                </div>
            </div>
            <div className={styles.legend}>
                {legendHours.map(([hours, color]) => (
                    <span key={hours} className={styles.legendItem}>
                        <span className={styles.swatch} style={{ backgroundColor: color }} />
                        {formatHours(hours, locale, unit)}
                    </span>
                ))}
                <span className={styles.legendItem}>
                    <span className={styles.swatch} style={{ backgroundColor: heatmapColors.holiday }} />
                    {getString("legendHoliday")}
                </span>
                <span className={styles.legendItem}>
                    <span className={styles.swatch} style={{ backgroundColor: heatmapColors.weekend }} />
                    {getString("legendWeekend")}
                </span>
            </div>
        </div>
    );
};
