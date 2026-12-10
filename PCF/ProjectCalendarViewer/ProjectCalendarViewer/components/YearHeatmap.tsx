import * as React from "react";
import { GetString, ProjectCalendarDay, ProjectCalendarYear } from "../models";
import { buildHoursColors, DifferentShift, dayColor, heatmapColors } from "../services/heatmapPalette";
import { formatHours, formatLongDate } from "../services/formatting";
import { useCalendarStyles } from "./calendarStyles";

export interface YearHeatmapProps {
    data: ProjectCalendarYear;
    shift: DifferentShift | undefined;
    getString: GetString;
    locale: string;
}

const MONTH_INDEXES = Array.from({ length: 12 }, (_, month) => month);
const DAY_NUMBERS = Array.from({ length: 31 }, (_, day) => day + 1);

export const YearHeatmap: React.FC<YearHeatmapProps> = ({ data, shift, getString, locale }) => {
    const styles = useCalendarStyles();
    const unit = getString("hoursUnit");
    const monthNames = getString("monthsShort").split(",");
    const hoursColors = React.useMemo(() => buildHoursColors(data.days, shift), [data.days, shift]);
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
                    {DAY_NUMBERS.map((day) => <div key={`head-${day}`} className={styles.gridHead}>{day}</div>)}
                    <div />
                    {MONTH_INDEXES.map((month) => (
                        <React.Fragment key={`month-${month}`}>
                            <div className={styles.monthLabel}>{monthNames[month] ?? ""}</div>
                            {DAY_NUMBERS.map((dayNumber) => {
                                const day = lookup[month][dayNumber];
                                if (!day) return <div key={`${month}-${dayNumber}`} />;
                                const tooltip = tooltipOf(day);
                                return (
                                    <div
                                        key={`${month}-${dayNumber}`} className={styles.cell} title={tooltip} aria-label={tooltip}
                                        style={{ backgroundColor: colorOf(day) }}
                                    />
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
