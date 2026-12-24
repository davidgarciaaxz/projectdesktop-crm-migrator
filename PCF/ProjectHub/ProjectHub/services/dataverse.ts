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

export type Settled<T> = { status: "fulfilled"; value: T } | { status: "rejected"; reason: unknown };

/** Same as Promise.allSettled (not in the ES2019 library of pcf-scripts): waits for every promise, never rejects. */
export function allSettled<T>(promises: readonly Promise<T>[]): Promise<Settled<T>[]> {
    return Promise.all(promises.map((promise) => promise.then(
        (value): Settled<T> => ({ status: "fulfilled", value }),
        (reason: unknown): Settled<T> => ({ status: "rejected", reason }),
    )));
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
