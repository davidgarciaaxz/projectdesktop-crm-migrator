export interface CalendarRuleDto {
    calendarruleid: string;
    name?: string;
    description?: string;
    starttime?: string;
    endtime?: string;
    duration?: number;
    effort?: number;
    pattern?: string;
    rank?: number;
    timecode?: number;
    subcode?: number;
    timezonecode?: number;
    innercalendarid?: string;
    isvaried?: boolean;
    issimple?: boolean;
    effectiveintervalstart?: string;
    effectiveintervalend?: string;
    offset?: number;
    extentcode?: number;
}

export interface CalendarDto {
    calendarid: string;
    name?: string;
    description?: string;
    type?: number;
    calendar_calendar_rules: CalendarRuleDto[];
}

export interface CalendarRuleNode {
    rule: CalendarRuleDto;
    children: CalendarRuleNode[];
    sourceCalendarId: string;
    depth: number;
}

export type ResourceCalendarEventType =
    "working" | "break" | "vacation" | "absence" | "nonWorking" | "businessClosure" | "exception" | "unknown";

export interface CalendarTimeBlockDto {
    Start: string;
    End: string;
    TimeCode?: string | number;
    SubCode?: string | number;
    CalendarId?: string;
    SourceId?: string;
    SourceTypeCode?: number;
    DisplayText?: string;
    Effort?: number;
    IsActivity?: boolean;
    ActivityStatusCode?: number;
}

export interface ResourceCalendarEvent {
    id: string;
    type: ResourceCalendarEventType;
    title: string;
    start: Date;
    end: Date;
    durationMinutes: number;
    allDay: boolean;
    capacity?: number;
    sourceCalendarId: string;
    sourceRuleId?: string;
    isRecurring: boolean;
    recurrencePattern?: string;
    timeZoneCode?: number;
    rawRule?: CalendarRuleDto;
    rawTimeBlock?: CalendarTimeBlockDto;
    hierarchyDepth?: number;
}

export type WarningCode =
    "invalidRule" | "invalidInterval" | "unknownRule" | "recurrence" | "nestedExtent" | "priority"
    | "cycle" | "depth" | "duplicate" | "truncated" | "timeZone";

export interface CalendarWarning {
    code: WarningCode;
    ruleId?: string;
    calendarId?: string;
}

export interface CalendarNormalizationResult {
    events: ResourceCalendarEvent[];
    warnings: CalendarWarning[];
    unplacedRules: CalendarRuleNode[];
    discardedDuplicates: number;
}

export interface CalendarTreeData {
    calendar?: CalendarDto;
    tree: CalendarRuleNode[];
    warnings: CalendarWarning[];
    nestedCalendarCount: number;
}

export interface DateRange {
    start: Date;
    end: Date;
}

export type GetString = (key: string) => string;

export type ProjectDayType = "working" | "holiday" | "weekend" | "nonworking";

export interface ProjectCalendarDay {
    /** Local midnight of the day. */
    date: Date;
    hours: number;
    type: ProjectDayType;
    holidayName?: string;
}

export interface ProjectCalendarException {
    /** First day of the exception, clipped to the selected year (local midnight). */
    start: Date;
    /** Last day of the exception, clipped to the selected year (local midnight, inclusive). */
    end: Date;
    label: string;
    /** Monday-Friday days of the clipped range. */
    workingDays: number;
}

export interface ProjectCalendarYear {
    projectName: string;
    calendarName: string;
    year: number;
    days: ProjectCalendarDay[];
    monthlyHours: number[];
    totalHours: number;
    workingDays: number;
    /** Monday-Friday days of type "holiday". */
    nonWorkingDays: number;
    exceptions: ProjectCalendarException[];
}

export type TeamDifferenceType = "notWorking" | "fewerHours" | "moreHours" | "workingOnProjectNonWorkingDay";

export interface TeamDayDifference {
    /** Local midnight of the day. */
    date: Date;
    /** Local date as yyyy-MM-dd. */
    dateKey: string;
    type: TeamDifferenceType;
    projectHours: number;
    resourceHours: number;
    /** resourceHours - projectHours. */
    difference: number;
}

export interface TeamMemberComparison {
    bookableResourceId: string;
    name: string;
    /** Set when this resource could not be compared; the other fields are then empty. */
    error?: string;
    differences: TeamDayDifference[];
    differenceDays: number;
    /** Sum of the absolute differences, in hours. */
    differenceHours: number;
}

export interface TeamComparison {
    year: number;
    /** Nominative resources found in the project team (before the cap). */
    totalResources: number;
    /** True when only the first resources by name were compared. */
    truncated: boolean;
    members: TeamMemberComparison[];
}
