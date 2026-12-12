import { ProjectCalendarYear, TeamComparison, TeamDayDifference, TeamDifferenceType, TeamMemberComparison } from "../models";
import { CalendarExpansionService } from "./CalendarExpansionService";
import { CalendarRuleNormalizer } from "./CalendarRuleNormalizer";
import { CalendarTreeService, normalizeGuid, object, text } from "./CalendarTreeService";
import { expandCalendarYear, MAX_PARALLEL_CALLS, mapLimited } from "./ProjectCalendarService";

export const MAX_TEAM_RESOURCES = 50;
const HOURS_TOLERANCE = 0.01;
const GENERIC_RESOURCE_TYPE = 1;
const EMPTY_CALENDAR_ERROR = "The resource calendar has no rules.";

export type TeamProgress = (done: number, total: number) => void;

interface TeamResource {
    id: string;
    name: string;
    calendarId: string;
    /** Set when the resource record could not be read. */
    error?: string;
}

interface ResourceLookup {
    resources: TeamResource[];
    totalNominative: number;
    truncated: boolean;
}

function pad(value: number): string {
    return value.toString().padStart(2, "0");
}

export function dateKeyOf(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

function differenceTypeOf(projectHours: number, resourceHours: number): TeamDifferenceType {
    if (projectHours > 0 && resourceHours === 0) return "notWorking";
    if (projectHours === 0) return "workingOnProjectNonWorkingDay";
    return resourceHours < projectHours ? "fewerHours" : "moreHours";
}

/** Day by day comparison (resource - project) restricted to the days of the project year. */
export function compareYears(project: ProjectCalendarYear, resource: ProjectCalendarYear): TeamDayDifference[] {
    const resourceByDay = new Map<string, number>();
    for (const day of resource.days) resourceByDay.set(dateKeyOf(day.date), day.hours);
    const differences: TeamDayDifference[] = [];
    for (const day of project.days) {
        const dateKey = dateKeyOf(day.date);
        const resourceHours = resourceByDay.get(dateKey) ?? 0;
        const difference = round2(resourceHours - day.hours);
        if (Math.abs(difference) <= HOURS_TOLERANCE) continue;
        differences.push({
            date: day.date, dateKey, type: differenceTypeOf(day.hours, resourceHours), projectHours: day.hours, resourceHours, difference,
        });
    }
    return differences;
}

export class TeamCalendarService {
    private readonly trees: CalendarTreeService;
    private readonly normalizer = new CalendarRuleNormalizer();

    public constructor(private readonly webAPI: ComponentFramework.WebApi, private readonly expansion: CalendarExpansionService) {
        this.trees = new CalendarTreeService(webAPI);
    }

    /** Loads the named resources of the project team and compares each calendar with the project calendar for the given year. */
    public async compare(projectId: string, project: ProjectCalendarYear, onProgress: TeamProgress): Promise<TeamComparison> {
        onProgress(0, 0);
        const { resources, totalNominative, truncated } = await this.loadResources(projectId);
        let done = 0;
        onProgress(done, resources.length);
        // Each resource expands its months one by one, so at most MAX_PARALLEL_CALLS ExpandCalendar calls run at the same time.
        const members = await mapLimited(resources, MAX_PARALLEL_CALLS, async (resource) => {
            const member = await this.compareResource(resource, project);
            done += 1;
            onProgress(done, resources.length);
            return member;
        });
        return { year: project.year, totalResources: totalNominative, truncated, members };
    }

    private async compareResource(resource: TeamResource, project: ProjectCalendarYear): Promise<TeamMemberComparison> {
        const base = { bookableResourceId: resource.id, name: resource.name };
        if (resource.error) return { ...base, error: resource.error, differences: [], differenceDays: 0, differenceHours: 0 };
        try {
            const { tree } = await this.trees.loadTree(resource.calendarId);
            if (tree.length === 0) throw new Error(EMPTY_CALENDAR_ERROR);
            const resourceYear = await expandCalendarYear(this.expansion, this.normalizer, tree, resource.calendarId, project.year, 1);
            const differences = compareYears(project, resourceYear);
            const differenceHours = round2(differences.reduce((sum, item) => sum + Math.abs(item.difference), 0));
            return { ...base, differences, differenceDays: differences.length, differenceHours };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            return { ...base, error: message, differences: [], differenceDays: 0, differenceHours: 0 };
        }
    }

    private async loadResources(projectId: string): Promise<ResourceLookup> {
        const filter = `_msdyn_project_value eq ${normalizeGuid(projectId)} and _msdyn_bookableresourceid_value ne null`;
        const names = new Map<string, string>();
        let nextQuery: string | undefined = `?$select=msdyn_name,_msdyn_bookableresourceid_value&$filter=${filter}`;
        while (nextQuery) {
            const response: ComponentFramework.WebApi.RetrieveMultipleResponse = await this.webAPI.retrieveMultipleRecords(
                "msdyn_projectteam", nextQuery);
            for (const entity of response.entities) {
                const row = object(entity);
                const resourceId = text(row._msdyn_bookableresourceid_value);
                if (!resourceId) continue;
                const id = normalizeGuid(resourceId);
                if (!names.has(id)) names.set(id, text(row.msdyn_name)?.trim() ?? "");
            }
            nextQuery = response.nextLink ? new URL(response.nextLink).search : undefined;
        }

        const candidates = await mapLimited([...names.entries()], MAX_PARALLEL_CALLS, async ([id, memberName]) => {
            try {
                const record = object(await this.webAPI.retrieveRecord("bookableresource", id, "?$select=name,resourcetype,_calendarid_value"));
                const calendarId = text(record._calendarid_value);
                if (record.resourcetype === GENERIC_RESOURCE_TYPE || !calendarId) return undefined;
                const resource: TeamResource = { id, name: text(record.name)?.trim() || memberName, calendarId: normalizeGuid(calendarId) };
                return resource;
            } catch (error: unknown) {
                const failed: TeamResource = { id, name: memberName, calendarId: "", error: error instanceof Error ? error.message : String(error) };
                return failed;
            }
        });
        const nominative = candidates.filter((item): item is TeamResource => item !== undefined)
            .sort((left, right) => left.name.localeCompare(right.name));
        return {
            resources: nominative.slice(0, MAX_TEAM_RESOURCES), totalNominative: nominative.length, truncated: nominative.length > MAX_TEAM_RESOURCES,
        };
    }
}
