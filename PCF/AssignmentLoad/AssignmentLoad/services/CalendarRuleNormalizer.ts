/** Copied from ResourceCalendarViewer; only normalizeExpanded is kept (the rrule-based normalize() is not used here). */
import { CalendarNormalizationResult, CalendarRuleNode, CalendarTimeBlockDto, CalendarWarning, DateRange, ResourceCalendarEvent } from "../models";
import { CalendarRuleClassifier } from "./calendarRuleMappings";

function parseDate(value?: string): Date | undefined {
    if (!value || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return undefined;
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
}

export class CalendarRuleNormalizer {
    public normalizeExpanded(blocks: CalendarTimeBlockDto[], tree: CalendarRuleNode[], range: DateRange, calendarId: string): CalendarNormalizationResult {
        const events: ResourceCalendarEvent[] = [];
        const warnings: CalendarWarning[] = [];
        const ruleIndex = new Map<string, CalendarRuleNode>();
        const indexRules = (nodes: CalendarRuleNode[]): void => {
            for (const node of nodes) {
                ruleIndex.set(node.rule.calendarruleid.toLowerCase(), node);
                indexRules(node.children);
            }
        };
        indexRules(tree);
        const seen = new Set<string>();
        const classifier = new CalendarRuleClassifier();
        let discardedDuplicates = 0;
        for (const block of blocks) {
            const sourceId = block.SourceId?.replace(/[{}]/g, "").toLowerCase();
            const sourceCalendarId = block.CalendarId?.replace(/[{}]/g, "").toLowerCase() ?? calendarId;
            const start = parseDate(block.Start);
            const end = parseDate(block.End);
            const node = sourceId ? ruleIndex.get(sourceId) : undefined;
            if (!start || !end || end <= start) {
                warnings.push({ code: "invalidInterval", ruleId: sourceId, calendarId: sourceCalendarId });
                continue;
            }
            if (start >= range.end || end <= range.start) continue;
            const type = classifier.classifyTimeBlock(block);
            const key = JSON.stringify([sourceCalendarId, sourceId, type, start.toISOString(), end.toISOString(),
                block.TimeCode, block.SubCode, block.Effort, block.DisplayText, block.IsActivity, block.SourceTypeCode, block.ActivityStatusCode]);
            if (seen.has(key)) {
                discardedDuplicates += 1;
                continue;
            }
            seen.add(key);
            if (type === "unknown") warnings.push({ code: "unknownRule", ruleId: sourceId ?? key, calendarId: sourceCalendarId });
            events.push({
                id: key, type, title: block.DisplayText ?? node?.rule.name ?? "", start, end,
                durationMinutes: (+end - +start) / 60000,
                allDay: +end - +start >= 86400000 && start.getUTCHours() === 0,
                capacity: block.Effort, sourceCalendarId, sourceRuleId: node?.rule.calendarruleid,
                isRecurring: Boolean(node?.rule.pattern), recurrencePattern: node?.rule.pattern,
                timeZoneCode: node?.rule.timezonecode, rawRule: node?.rule, rawTimeBlock: block, hierarchyDepth: node?.depth,
            });
        }
        return { events: events.sort((left, right) => +left.start - +right.start), warnings, unplacedRules: [], discardedDuplicates };
    }
}
