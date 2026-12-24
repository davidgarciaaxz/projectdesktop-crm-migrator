export type Row = ComponentFramework.WebApi.Entity;

export const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** All the rows of a query, following nextLink page by page (same paging as AssignmentLoad). */
export async function retrieveAll(webApi: ComponentFramework.WebApi, entity: string, query: string): Promise<Row[]> {
    const rows: Row[] = [];
    let options: string | undefined = query;
    for (let page = 0; options && page < 200; page++) {
        const result = await webApi.retrieveMultipleRecords(entity, options, 5000);
        rows.push(...result.entities);
        const link: string | undefined = result.nextLink;
        const index = link ? link.indexOf("?") : -1;
        options = index >= 0 && link ? link.substring(index) : undefined;
    }
    return rows;
}

/** Runs task over items with at most limit calls at the same time; results keep the order of items. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await task(items[index]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
    return results;
}

export function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error !== null && "message" in error) return String((error as { message: unknown }).message);
    return String(error);
}

export function text(value: unknown): string {
    return typeof value === "string" ? value : "";
}

export function num(value: unknown): number | undefined {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

export function guid(value: unknown): string {
    return typeof value === "string" ? value.replace(/[{}]/g, "").toLowerCase() : "";
}

/** The id goes into an OData filter or a URL: only a GUID is accepted. */
export function checkedId(value: string): string {
    const id = guid(value);
    if (!GUID.test(id)) throw new Error(`Invalid record id: ${value}`);
    return id;
}

export function instant(value: unknown): Date | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
}
