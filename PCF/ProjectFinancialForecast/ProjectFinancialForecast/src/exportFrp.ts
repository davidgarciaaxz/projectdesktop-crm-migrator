import writeXlsxFile, { Cell, Row } from "write-excel-file";
import { CATEGORY_ORDER, EstimateRow, ProfessionalCategory } from "./model";

// A.14 (24/12/2026): Excel in the layout of OESIA's FRP (Fichero de Revisión de Proyecto), sheets CHAFO,
// "CHAFA + 1 año (mensualizado)" and "CHAFA resto". The FRP is an OESIA document in Spanish, so its labels are fixed here.
// Actual cost = latest active EVM snapshot (opening balance + Project Operations actuals); forecast = current plan
// (labour assignments and material/expense estimate lines, cost measure) in the months AFTER the snapshot cutoff.

const PROJECT_SELECT = "msdyn_subject,msdyn_scheduledstart,msdyn_finish,_msdyn_projectmanager_value,_axz_companyid_value,_axz_sectorid_value,_axz_domainid_value,_axz_subdomainid_value";
const PROJECT_SELECT_MIN = "msdyn_subject,msdyn_scheduledstart,msdyn_finish,_msdyn_projectmanager_value";
const SNAPSHOT_SELECT = "axz_evmsnapshotid,axz_periodstart,axz_cutoffdate,axz_ac,axz_aclabor,axz_acmaterial,axz_acexpense";
const SNAPSHOT_LIMIT = 24;
const FORMATTED = "@OData.Community.Display.V1.FormattedValue";
const MONEY = "#,##0.00 €";
const HOURS = "#,##0.00";
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const REST_YEARS = 12;

type Entity = ComponentFramework.WebApi.Entity;
interface Style { fontWeight?: "bold"; fontSize?: number; backgroundColor?: string; color?: string; align?: "left" | "center" | "right" }
const HEAD: Style = { fontWeight: "bold", backgroundColor: "#1F2A5C", color: "#FFFFFF" };
const HEAD_R: Style = { ...HEAD, align: "right" };
const BOLD: Style = { fontWeight: "bold" };
const TOTAL: Style = { fontWeight: "bold", backgroundColor: "#EEF1F8" };
const GREY: Style = { color: "#616161" };

const round2 = (v: number): number => Math.round(v * 100) / 100;
const text = (value: string, style: Style = {}): Cell => ({ value, type: String, ...style });
const blank = (style: Style = {}): Cell => (Object.keys(style).length === 0 ? null : { ...style });
const num = (value: number | null, format: string, style: Style = {}): Cell =>
    value === null || Math.abs(value) < 0.005 ? blank(style) : { value: round2(value), type: Number, format, ...style };
const pad = (v: number): string => String(v).padStart(2, "0");
const dayText = (d: Date | null): string => (d === null ? "—" : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`);

export interface FrpCosts { labour: number; material: number; expense: number; total: number }
export interface FrpSnapshot { id: string; cutoff: Date; costs: FrpCosts }
export interface FrpHeader {
    project: string; company: string; sector: string; domain: string; subdomain: string; manager: string;
    start: Date | null; finish: Date | null;
}
export interface FrpData { header: FrpHeader; current: FrpSnapshot | null; previous: FrpSnapshot | null; cutoff: Date; rows: EstimateRow[] }

type Line = "material" | "expense" | "subcontract" | "labour";
type Cat = ProfessionalCategory | "none";

/** Forecast after the cutoff month, by month index (year * 12 + month): cost per line, labour cost and hours per category. */
export interface FrpForecast {
    cutoffIndex: number;
    cost: Map<number, Record<Line, number>>;
    catCost: Map<number, Record<Cat, number>>;
    catHours: Map<number, Record<Cat, number>>;
    categories: Cat[];
    lastIndex: number;
}

const zeroLines = (): Record<Line, number> => ({ material: 0, expense: 0, subcontract: 0, labour: 0 });
const zeroCats = (): Record<Cat, number> => ({ IS: 0, IJ: 0, OP: 0, none: 0 });

export function buildForecast(rows: EstimateRow[], cutoff: Date): FrpForecast {
    const cutoffIndex = cutoff.getFullYear() * 12 + cutoff.getMonth();
    const cost = new Map<number, Record<Line, number>>();
    const catCost = new Map<number, Record<Cat, number>>();
    const catHours = new Map<number, Record<Cat, number>>();
    let lastIndex = cutoffIndex;
    let withoutCategory = false;
    rows.filter((r) => r.isCost).forEach((r) => {
        const index = r.date.getFullYear() * 12 + r.date.getMonth();
        if (index <= cutoffIndex) return;
        lastIndex = Math.max(lastIndex, index);
        const lines = cost.get(index) ?? zeroLines();
        cost.set(index, lines);
        if (r.kind === "Material") lines.material += r.amount;
        else if (r.kind === "Expense") lines.expense += r.amount;
        else {
            lines.labour += r.amount;
            const cat: Cat = r.category ?? "none";
            if (cat === "none" && (Math.abs(r.amount) > 0.005 || Math.abs(r.hours ?? 0) > 0.005)) withoutCategory = true;
            const cc = catCost.get(index) ?? zeroCats(); catCost.set(index, cc); cc[cat] += r.amount;
            const ch = catHours.get(index) ?? zeroCats(); catHours.set(index, ch); ch[cat] += r.hours ?? 0;
        }
    });
    const categories: Cat[] = [...CATEGORY_ORDER, ...(withoutCategory ? ["none" as Cat] : [])];
    return { cutoffIndex, cost, catCost, catHours, categories, lastIndex };
}

const sumRange = <K extends string>(map: Map<number, Record<K, number>>, from: number, to: number, key: K): number => {
    let total = 0;
    for (let i = from; i <= to; i++) total += map.get(i)?.[key] ?? 0;
    return total;
};

const catLabel = (cat: Cat): string => (cat === "none" ? "Sin categoría" : cat);

function headerBlock(h: FrpHeader, extra: Row[] = []): Row[] {
    return [
        [null, text("SOCIEDAD", BOLD), text(h.company)],
        [null, text("SECTOR", BOLD), text(h.sector)],
        [null, text("DOMINIO", BOLD), text(h.domain)],
        [null, text("SUBDOMINIO", BOLD), text(h.subdomain)],
        [null, text("PROYECTO", BOLD), text(h.project)],
        [null, text("JEFE DE PROYECTO", BOLD), text(h.manager)],
        ...extra,
        [],
    ];
}

function chafo(d: FrpData, f: FrpForecast): Row[] {
    const year = d.cutoff.getFullYear();
    const endYear = year * 12 + 11;
    const nextFrom = endYear + 1, nextTo = endYear + 12;
    const restFrom = nextTo + 1, restTo = Math.max(f.lastIndex, restFrom);
    const cur = d.current?.costs ?? null;
    const prev = d.previous?.costs ?? null;
    const acOf = (c: FrpCosts | null, line: Line): number | null => {
        if (c === null) return null;
        if (line === "material") return c.material;
        if (line === "expense") return c.expense;
        if (line === "labour") return c.labour;
        return 0;
    };
    const forecastOf = (line: Line, from: number, to: number): number => sumRange(f.cost, from, to, line);
    const lineRow = (label: string, line: Line | "total"): Row => {
        const lines: Line[] = line === "total" ? ["material", "expense", "subcontract", "labour"] : [line];
        const acc = (c: FrpCosts | null): number | null => (c === null ? null : line === "total" ? c.total : lines.reduce((s, l) => s + (acOf(c, l) ?? 0), 0));
        const before = acc(prev), now = acc(cur);
        const last = now === null ? null : now - (before ?? 0);
        const rest = lines.reduce((s, l) => s + forecastOf(l, f.cutoffIndex + 1, endYear), 0);
        const next = lines.reduce((s, l) => s + forecastOf(l, nextFrom, nextTo), 0);
        const after = lines.reduce((s, l) => s + forecastOf(l, restFrom, restTo), 0);
        const style = line === "total" ? TOTAL : {};
        return [null, text(label, line === "total" ? TOTAL : BOLD), num(before, MONEY, style), num(last, MONEY, style), num(now, MONEY, style),
            num(rest, MONEY, style), num(next, MONEY, style), num(after, MONEY, style), num((now ?? 0) + rest + next + after, MONEY, TOTAL)];
    };
    const monthName = MONTHS_LONG[d.cutoff.getMonth()];
    const data: Row[] = headerBlock(d.header, [
        [null, text("FECHA INICIO ESTIMADA", BOLD), text(dayText(d.header.start))],
        [null, text("FECHA FIN ESTIMADA", BOLD), text(dayText(d.header.finish))],
        [null, text("AÑO DEL FRP", BOLD), text(String(year))],
        [null, text("CORTE (COSTE REAL)", BOLD), text(d.current ? dayText(d.current.cutoff) : "Sin foto EVM: sin coste real")],
    ]);
    data.push([null, text("", HEAD), text("Acumulado anterior", HEAD_R), text(`Último mes (${monthName})`, HEAD_R), text("Acumulado hasta la fecha", HEAD_R),
        text(`Resto ${year}`, HEAD_R), text(String(year + 1), HEAD_R), text(`${year + 2} y resto`, HEAD_R), text("TOTAL", HEAD_R)]);
    data.push([null, text("FACTURACIÓN", BOLD), text("Pendiente: hitos de facturación / SAP", GREY)]);
    data.push(lineRow("COSTE", "total"));
    data.push(lineRow("COSTE DE MATERIAL", "material"));
    data.push(lineRow("COSTE DE GASTOS", "expense"));
    data.push(lineRow("COSTE DE SUBCONTRATISTAS", "subcontract"));
    data.push(lineRow("COSTE DE MANO DE OBRA INTERNA", "labour"));
    data.push([]);
    data.push([null, text("HORAS PREVISTAS", BOLD)]);
    data.push([null, text("M.O. INTERNA", HEAD), text(`Resto ${year} · horas`, HEAD_R), text(`Resto ${year} · coste`, HEAD_R), text(`${year + 1} · horas`, HEAD_R),
        text(`${year + 1} · coste`, HEAD_R), text(`${year + 2} y resto · horas`, HEAD_R), text(`${year + 2} y resto · coste`, HEAD_R)]);
    const ranges: [number, number][] = [[f.cutoffIndex + 1, endYear], [nextFrom, nextTo], [restFrom, restTo]];
    const totals = ranges.map(() => [0, 0]);
    f.categories.forEach((cat) => {
        const cells: Cell[] = [null, text(catLabel(cat), BOLD)];
        ranges.forEach(([a, b], i) => {
            const h = sumRange(f.catHours, a, b, cat), c = sumRange(f.catCost, a, b, cat);
            totals[i][0] += h; totals[i][1] += c;
            cells.push(num(h, HOURS), num(c, MONEY));
        });
        data.push(cells);
    });
    data.push([null, text("SUBTOTAL", TOTAL), ...totals.flatMap(([h, c]) => [num(h, HOURS, TOTAL), num(c, MONEY, TOTAL)])]);
    return data;
}

function chafaMonthly(d: FrpData, f: FrpForecast): Row[] {
    const year = d.cutoff.getFullYear();
    const months = Array.from({ length: 24 }, (_, i) => year * 12 + i);
    const monthHead = (): Cell[] => months.map((i) => text(`${MONTHS[i % 12]}-${Math.floor(i / 12)}`, HEAD_R));
    const future = (i: number): boolean => i > f.cutoffIndex;
    const data: Row[] = headerBlock(d.header);
    data.push([null, text("COSTES", HEAD), text("", HEAD), ...monthHead()]);
    const costRow = (label: string, value: (i: number) => number, style: Style = {}): Row =>
        [null, text("Previsión de coste mensual", GREY), text(label, style.fontWeight ? style : BOLD), ...months.map((i) => num(future(i) ? value(i) : null, MONEY, style))];
    const line = (l: Line) => (i: number): number => f.cost.get(i)?.[l] ?? 0;
    data.push(costRow("Material", line("material")));
    data.push(costRow("Gastos", line("expense")));
    data.push(costRow("Subcontratistas", line("subcontract")));
    data.push(costRow("M.O. Interna", line("labour")));
    f.categories.forEach((cat) => data.push(costRow(catLabel(cat), (i) => f.catCost.get(i)?.[cat] ?? 0, {})));
    data.push(costRow("TOTAL COSTE", (i) => { const c = f.cost.get(i); return c ? c.material + c.expense + c.subcontract + c.labour : 0; }, TOTAL));
    data.push([]);
    data.push([null, text("HORAS", HEAD), text("GRUPO", HEAD), ...monthHead()]);
    f.categories.forEach((cat) => data.push([null, null, text(catLabel(cat), BOLD), ...months.map((i) => num(future(i) ? f.catHours.get(i)?.[cat] ?? 0 : null, HOURS))]));
    data.push([]);
    data.push([null, text("FACTURACIÓN", BOLD), text("Pendiente: hitos de facturación / SAP", GREY)]);
    return data;
}

function chafaRest(d: FrpData, f: FrpForecast): Row[] {
    const first = d.cutoff.getFullYear() + 2;
    const lastYear = Math.max(Math.floor(f.lastIndex / 12), first + REST_YEARS - 1);
    const years = Array.from({ length: lastYear - first + 1 }, (_, i) => first + i);
    const yearSum = <K extends string>(map: Map<number, Record<K, number>>, y: number, k: K): number => sumRange(map, y * 12, y * 12 + 11, k);
    const data: Row[] = headerBlock(d.header);
    data.push([null, text("COSTES AÑO", HEAD), text("", HEAD), ...years.map((y) => text(String(y), HEAD_R))]);
    const row = (label: string, value: (y: number) => number, style: Style = {}): Row =>
        [null, text("Previsión de coste resto de años", GREY), text(label, style.fontWeight ? style : BOLD), ...years.map((y) => num(value(y), MONEY, style))];
    data.push(row("Material", (y) => yearSum(f.cost, y, "material")));
    data.push(row("Gastos", (y) => yearSum(f.cost, y, "expense")));
    data.push(row("Subcontratistas", (y) => yearSum(f.cost, y, "subcontract")));
    data.push(row("M.O. Interna", (y) => yearSum(f.cost, y, "labour")));
    f.categories.forEach((cat) => data.push(row(catLabel(cat), (y) => yearSum(f.catCost, y, cat))));
    data.push(row("TOTAL COSTE", (y) => (["material", "expense", "subcontract", "labour"] as Line[]).reduce((s, l) => s + yearSum(f.cost, y, l), 0), TOTAL));
    data.push([]);
    data.push([null, text("HORAS AÑO", HEAD), text("GRUPO", HEAD), ...years.map((y) => text(String(y), HEAD_R))]);
    f.categories.forEach((cat) => data.push([null, null, text(catLabel(cat), BOLD), ...years.map((y) => num(yearSum(f.catHours, y, cat), HOURS))]));
    data.push([]);
    data.push([null, text("FACTURACIÓN", BOLD), text("Pendiente: hitos de facturación / SAP", GREY)]);
    return data;
}

function notes(d: FrpData): Row[] {
    const now = new Date();
    return [
        [text("Cómo se ha generado", { fontWeight: "bold", fontSize: 13 })],
        [text(`Generado desde Project Operations el ${dayText(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}.`)],
        [text(d.current
            ? `Coste real: foto EVM elegida al exportar (corte ${dayText(d.current.cutoff)}), saldo inicial migrado + reales de Project Operations, por tipo (mano de obra, material, gastos).`
            : "No hay foto EVM activa: el coste real queda vacío.")],
        [text(d.previous ? `Último mes = foto del corte − foto anterior (corte ${dayText(d.previous.cutoff)}).` : "Sin foto anterior: «Acumulado anterior» vacío y «Último mes» = acumulado.")],
        ...(d.current && d.previous && Math.abs(d.current.costs.total - d.previous.costs.total) < 0.005
            ? [[text("⚠ La foto elegida no tiene coste real nuevo respecto a la anterior: el último mes sale vacío. Si los reales llegan hasta un mes anterior, exporta con ese corte para que la previsión empiece en el mes siguiente.", { fontWeight: "bold" })]]
            : []),
        [text("Material acumulado: el saldo migrado del MPP incluye en material los gastos y subcontratistas que en Project eran recursos de material.")],
        [text("Previsión: plan actual del proyecto (asignaciones de mano de obra y líneas de estimación de material y gastos, medida coste) en los meses posteriores al corte.")],
        [text("Categorías IS / IJ / OP: sufijo del nombre del miembro del equipo, como en la previsión económica.")],
        [text("Subcontratistas y facturación: todavía no disponibles (subcontratistas van como material o gasto; la facturación vendrá de los hitos de facturación o de SAP).")],
    ];
}

const widths = (first: number, label: number, count: number, size = 15): { width: number }[] =>
    [{ width: first }, { width: label }, ...Array.from({ length: count }, () => ({ width: size }))];

export async function exportFrp(d: FrpData, fileName: string): Promise<void> {
    const f = buildForecast(d.rows, d.cutoff);
    const a = chafo(d, f), b = chafaMonthly(d, f), c = chafaRest(d, f), n = notes(d);
    await writeXlsxFile([a, b, c, n], {
        sheets: ["CHAFO", "CHAFA + 1 año (mensualizado)", "CHAFA resto", "Notas"],
        columns: [widths(2, 34, 8, 18), widths(2, 26, 25, 12), widths(2, 32, 14, 13), [{ width: 140 }]],
        fileName,
    });
}

// ---------- Data from Dataverse ----------

const formatted = (e: Entity, field: string): string => (e[field + FORMATTED] as string | undefined) ?? "—";
const asDate = (v: unknown): Date | null => {
    if (typeof v !== "string" || v === "") return null;
    const p = new Date(v);
    return isNaN(p.getTime()) ? null : new Date(p.getFullYear(), p.getMonth(), p.getDate());
};
const amount = (v: unknown): number => Number(v ?? 0) || 0;

export interface FrpSnapshotOption { id: string; cutoff: Date }

async function listSnapshotEntities(webAPI: ComponentFramework.WebApi, projectId: string): Promise<Entity[]> {
    try {
        const page = await webAPI.retrieveMultipleRecords("axz_evmsnapshot",
            `?$select=${SNAPSHOT_SELECT}&$filter=_axz_projectid_value eq ${projectId} and statecode eq 0&$orderby=axz_periodstart desc&$top=${SNAPSHOT_LIMIT}`);
        return page.entities;
    } catch {
        return [];
    }
}

/** Active EVM snapshots of the project, newest first: the cutoffs the user can pick for the FRP. */
export async function listFrpSnapshots(webAPI: ComponentFramework.WebApi, projectId: string): Promise<FrpSnapshotOption[]> {
    const rows = await listSnapshotEntities(webAPI, projectId);
    const options: FrpSnapshotOption[] = [];
    rows.forEach((e) => {
        const cutoff = asDate(e.axz_cutoffdate) ?? asDate(e.axz_periodstart);
        const id = String(e.axz_evmsnapshotid ?? "");
        if (cutoff !== null && id !== "") options.push({ id, cutoff });
    });
    return options;
}

export async function loadFrpData(webAPI: ComponentFramework.WebApi, projectId: string, rows: EstimateRow[], snapshotId?: string): Promise<FrpData> {
    let project: Entity;
    try {
        project = await webAPI.retrieveRecord("msdyn_project", projectId, `?$select=${PROJECT_SELECT}`);
    } catch {
        project = await webAPI.retrieveRecord("msdyn_project", projectId, `?$select=${PROJECT_SELECT_MIN}`);
    }
    const header: FrpHeader = {
        project: (project.msdyn_subject as string | undefined) ?? "—",
        company: formatted(project, "_axz_companyid_value"),
        sector: formatted(project, "_axz_sectorid_value"),
        domain: formatted(project, "_axz_domainid_value"),
        subdomain: formatted(project, "_axz_subdomainid_value"),
        manager: formatted(project, "_msdyn_projectmanager_value"),
        start: asDate(project.msdyn_scheduledstart),
        finish: asDate(project.msdyn_finish),
    };
    const snaps = await listSnapshotEntities(webAPI, projectId);
    const toSnap = (e: Entity | undefined): FrpSnapshot | null => {
        if (!e) return null;
        const cutoff = asDate(e.axz_cutoffdate) ?? asDate(e.axz_periodstart);
        if (cutoff === null) return null;
        return {
            id: String(e.axz_evmsnapshotid ?? ""),
            cutoff,
            costs: { labour: amount(e.axz_aclabor), material: amount(e.axz_acmaterial), expense: amount(e.axz_acexpense), total: amount(e.axz_ac) },
        };
    };
    // The chosen snapshot (or the latest) is the cutoff; the previous one gives «Último mes».
    let position = snapshotId ? snaps.findIndex((e) => String(e.axz_evmsnapshotid ?? "").toLowerCase() === snapshotId.toLowerCase()) : 0;
    if (position < 0) position = 0;
    const current = toSnap(snaps[position]);
    const previous = toSnap(snaps[position + 1]);
    // Without a snapshot the cutoff is the end of last month: everything from this month on is forecast.
    const today = new Date();
    const cutoff = current?.cutoff ?? new Date(today.getFullYear(), today.getMonth(), 0);
    return { header, current, previous, cutoff, rows };
}
