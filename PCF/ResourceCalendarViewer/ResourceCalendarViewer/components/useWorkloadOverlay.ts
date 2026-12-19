import * as React from "react";
import { DateRange, ResourceCalendarData } from "../models";
import { CalendarExpansionService } from "../services/CalendarExpansionService";
import { WindowRange, buildWorkload, localDayKey } from "../workload/compute";
import { WorkloadInputs, getCachedWorkload, loadWorkload, workloadKey } from "../workload/loadData";

export interface OverlayOptions {
    enabled: boolean;
    resourceId: string;
    webApi: ComponentFramework.WebApi;
    data?: ResourceCalendarData;
    expansionService: CalendarExpansionService;
    range: DateRange;
    noProjectName: string;
    onError: () => void;
}

const NONE: ReadonlySet<number> = new Set<number>();

function toWindow(range: DateRange): WindowRange {
    const fromDate = new Date(range.start.getUTCFullYear(), range.start.getUTCMonth(), range.start.getUTCDate());
    const toDate = new Date(range.end.getUTCFullYear(), range.end.getUTCMonth(), range.end.getUTCDate());
    return { from: localDayKey(+fromDate), to: localDayKey(+toDate), fromDate, toDate };
}

/** Days of the range whose workload level is amber or red, reusing the Workload tab data and cache. */
export function useWorkloadOverlay(options: OverlayOptions): { overloaded: ReadonlySet<number>; loading: boolean } {
    const { enabled, resourceId, webApi, data, expansionService, range, noProjectName } = options;
    const [result, setResult] = React.useState<{ key: string; days: ReadonlySet<number> }>({ key: "", days: NONE });
    const errorRef = React.useRef(options.onError);
    errorRef.current = options.onError;
    const startTime = +range.start;
    const endTime = +range.end;
    const window = React.useMemo(() => toWindow({ start: new Date(startTime), end: new Date(endTime) }), [startTime, endTime]);
    const key = workloadKey(resourceId, window);

    React.useEffect(() => {
        if (!enabled || !data) return undefined;
        let active = true;
        const apply = (inputs: WorkloadInputs): void => {
            const workload = buildWorkload({
                from: window.from, to: window.to, bookings: inputs.bookings, chunks: inputs.chunks, capacity: inputs.capacity,
                holidays: inputs.holidays, names: inputs.names, noProjectName,
            });
            const days = new Set(workload.totals.filter((day) => day.level === "amber" || day.level === "red").map((day) => day.day));
            setResult({ key, days });
        };
        const cached = getCachedWorkload(key);
        if (cached) { apply(cached); return undefined; }
        loadWorkload(webApi, resourceId, window, data, expansionService)
            .then((inputs) => {
                if (!active) return;
                if (inputs.calendarFailed) throw new Error("calendar");
                apply(inputs);
            })
            .catch(() => { if (active) errorRef.current(); });
        return () => { active = false; };
    }, [enabled, data, key, window, webApi, resourceId, expansionService, noProjectName]);

    const ready = enabled && result.key === key;
    return { overloaded: ready ? result.days : NONE, loading: enabled && !ready };
}
