export function normalizeId(id: string | null | undefined): string {
    if (!id) return "";
    return id.replace(/[{}]/g, "").toLowerCase();
}
