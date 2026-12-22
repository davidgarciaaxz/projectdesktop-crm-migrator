/**
 * Batch analysis of PROA XML files with the SAME code as the ProaImport PCF (../../ProaImport/proa/*).
 * For each XML it writes the payload the PCF would attach as "proa-payload.json" plus the analysis, and finally resumen-analisis.csv.
 *
 * Usage: npm run proa-batch -- --in <folder with *.xml> --out <folder> --template <payload created by the PCF>
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { webcrypto } from "node:crypto";
import { JSDOM } from "jsdom";
import { analyzeXml, sha256Hex } from "../../ProaImport/proa/analyzer";
import { buildPayloadText } from "../../ProaImport/proa/payload";
import { createInitialForm } from "../../ProaImport/proa/projectForm";
import { LinkLimits } from "../../ProaImport/proa/limits";
import { ProaAnalysis, ProaForm, ProaModel, ProjectForm, ProjectOptions } from "../../ProaImport/proa/types";

// The analyzer uses the browser DOMParser (and Element.children / textContent): jsdom provides the same behaviour in Node.
const globals = globalThis as unknown as Record<string, unknown>;
globals.DOMParser = new JSDOM("").window.DOMParser;
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

const PROJECT_PREFIX = "PRUEBA ";
const MAX_BLOCK_TEXT = 600;
const CSV_COLUMNS = [
    "Fichero",
    "Nombre",
    "Tareas",
    "Resumenes",
    "Hojas",
    "Hitos",
    "Niveles",
    "Vinculos",
    "VinculosFinales",
    "Sustituidos",
    "Duplicados",
    "Ciclos",
    "ExcesoLimite",
    "MaxVincTarea",
    "Avisos",
    "Bloqueos",
    "Bloqueado",
    "TextoBloqueos",
    "PayloadKB",
    "Error",
];

type Row = Record<string, string | number>;

interface TemplateData {
    startDate: string;
    projectManager: ProjectForm["projectManager"];
    technicalLead: ProjectForm["technicalLead"];
    workHourTemplate: ProjectForm["workHourTemplate"];
    portfolio: ProjectForm["portfolio"];
    options: ProjectOptions;
}

function stripBom(text: string): string {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseArgs(argv: string[]): Record<string, string> {
    const result: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        if (!key.startsWith("--") || i + 1 >= argv.length) throw new Error(`Invalid arguments near '${key}'. Expected --in, --out and --template.`);
        result[key.slice(2)] = argv[++i];
    }
    ["in", "out", "template"].forEach((k) => {
        if (!result[k]) throw new Error(`Missing --${k}.`);
    });
    return result;
}

function ref(id: string | undefined, name: string | undefined): { id: string; fullName: string; login: string; email: string } | null {
    return id ? { id, fullName: name ?? "", login: "", email: "" } : null;
}

/** Only the data of the Project step are taken from the template: start date, calendar, users, portfolio and options. */
function readTemplate(file: string): TemplateData {
    const parsed = JSON.parse(stripBom(fs.readFileSync(file, "utf8"))) as { project?: Partial<ProaForm> };
    const p = parsed.project;
    if (!p) throw new Error("The template has no 'project' section: it is not a proa-payload.json.");
    const missing = [
        ["startDate", p.startDate],
        ["projectManagerId", p.projectManagerId],
        ["workHourTemplateId", p.workHourTemplateId],
    ].filter(([, value]) => !value);
    if (missing.length) throw new Error(`The template lacks: ${missing.map(([k]) => k).join(", ")}.`);
    const options: ProjectOptions = { milestones: true, notesToDescription: true, summaryLinks: "import", ...(p.options ?? {}) };
    const manager = ref(p.projectManagerId, p.projectManagerName);
    const lead = ref(p.technicalLeadId, p.technicalLeadName);
    const calendar = p.workHourTemplateId ? { id: p.workHourTemplateId, name: p.workHourTemplateName ?? "" } : null;
    const portfolio = p.portfolioId ? { id: p.portfolioId, name: p.portfolioName ?? "" } : null;
    return { startDate: p.startDate ?? "", projectManager: manager, technicalLead: lead, workHourTemplate: calendar, portfolio, options };
}

/** Same form the user would have filled in the PCF: defaults from the XML plus the Project step data of the template. */
function buildForm(model: ProaModel, tpl: TemplateData): ProjectForm {
    return {
        ...createInitialForm(model),
        name: `${PROJECT_PREFIX}${model.projName}`,
        code: "",
        startDate: tpl.startDate,
        projectManager: tpl.projectManager,
        technicalLead: tpl.technicalLead,
        workHourTemplate: tpl.workHourTemplate,
        portfolio: tpl.portfolio,
        options: { ...tpl.options },
    };
}

function describe(values: string[]): string {
    return values.length ? `(${values.join(", ")})` : "";
}

/** Everything that blocks the creation in the PCF (ConfirmStep: model.hasErr, limits errors) or stops the analysis. */
function collectBlocks(analysis: ProaAnalysis, limits: LinkLimits | null): string[] {
    const blocks = analysis.msgs.filter((m) => m.level === "err").map((m) => `${m.code}${describe(m.params)}`);
    analysis.model?.checks
        .filter((c) => c.status === "err")
        .forEach((c) => blocks.push(`${c.id}: ${c.detailKey}${describe(c.params)}`));
    limits?.errors.forEach((e) => {
        const reason = e.reason ? ` [${e.reason.key}${describe(e.reason.params)}]` : "";
        blocks.push(`Limit ${e.rule}${describe(e.params)}${reason}`);
    });
    return blocks;
}

function checkParam(model: ProaModel, id: string, detailKey: string, index: number): number {
    const check = model.checks.find((c) => c.id === id);
    return check && check.detailKey === detailKey ? Number(check.params[index]) || 0 : 0;
}

function limitsSummary(l: LinkLimits): Record<string, unknown> {
    const { tasks, links, ...rest } = l;
    return { ...rest, taskCount: tasks.length, linkCount: links.length };
}

function csvCell(value: string | number): string {
    const text = String(value).replace(/\r?\n/g, " ");
    return /[;"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function processFile(file: string, outDir: string, tpl: TemplateData): Promise<Row> {
    const fileName = path.basename(file);
    const base = path.parse(fileName).name;
    const row: Row = Object.fromEntries(CSV_COLUMNS.map((c) => [c, ""]));
    row.Fichero = fileName;
    const text = stripBom(fs.readFileSync(file, "utf8"));
    const analysis = analyzeXml(text, fileName);
    const model = analysis.model;
    if (!model) {
        const blocks = collectBlocks(analysis, null);
        Object.assign(row, { Bloqueos: blocks.length, Bloqueado: "SI", TextoBloqueos: blocks.join(" | "), Error: blocks.join(" | ") });
        fs.writeFileSync(path.join(outDir, `analisis-${base}.json`), JSON.stringify({ file: fileName, msgs: analysis.msgs }, null, 2));
        return row;
    }

    const form = buildForm(model, tpl);
    const hash = await sha256Hex(text);
    const payload = buildPayloadText(model, fileName, form, hash, true);
    fs.writeFileSync(path.join(outDir, `proa-payload-${base}.json`), payload, "utf8");

    // Same selection as ConfirmStep: the limits depend on the "summary links" option chosen in the Project step.
    const limits = form.options.summaryLinks === "skip" ? model.limitsSkip : model.limits;
    const blocks = collectBlocks(analysis, limits);
    const warnings = model.stats.warn + analysis.msgs.filter((m) => m.level === "warn").length + limits.warnings.length;
    const blocked = model.hasErr || limits.errors.length > 0 || analysis.msgs.some((m) => m.level === "err");
    const { stats } = model;
    const full = blocks.join(" | ");
    Object.assign(row, {
        Nombre: model.projName,
        Tareas: stats.tasks,
        Resumenes: stats.summ,
        Hojas: stats.leaf,
        Hitos: stats.ms,
        Niveles: stats.levels,
        Vinculos: stats.links,
        VinculosFinales: limits.finalLinks,
        Sustituidos: limits.substituted,
        Duplicados: limits.duplicates,
        Ciclos: checkParam(model, "Links", "Check_Links_Bad", 1),
        ExcesoLimite: checkParam(model, "Max20", "Check_Max20_Warn", 0),
        MaxVincTarea: limits.maxLinksPerTask,
        Avisos: warnings,
        Bloqueos: blocks.length,
        Bloqueado: blocked ? "SI" : "NO",
        TextoBloqueos: full.length > MAX_BLOCK_TEXT ? `${full.slice(0, MAX_BLOCK_TEXT)}...` : full,
        PayloadKB: (Buffer.byteLength(payload, "utf8") / 1024).toFixed(1).replace(".", ","),
    });

    const report = {
        file: fileName,
        projectName: form.name,
        blocked,
        blocks,
        msgs: analysis.msgs,
        stats,
        checks: model.checks,
        limits: limitsSummary(model.limits),
        limitsSkip: limitsSummary(model.limitsSkip),
        limitsUsed: form.options.summaryLinks,
        limitIssues: { errors: limits.errors, warnings: limits.warnings },
    };
    fs.writeFileSync(path.join(outDir, `analisis-${base}.json`), JSON.stringify(report, null, 2), "utf8");
    return row;
}

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const outDir = path.resolve(args.out);
    fs.mkdirSync(outDir, { recursive: true });
    const tpl = readTemplate(path.resolve(args.template));
    const files = fs
        .readdirSync(path.resolve(args.in))
        .filter((f) => /\.xml$/i.test(f))
        .sort((a, b) => a.localeCompare(b));
    if (files.length === 0) throw new Error(`No *.xml files in ${args.in}.`);

    const rows: Row[] = [];
    for (const [i, name] of files.entries()) {
        let row: Row;
        try {
            row = await processFile(path.join(path.resolve(args.in), name), outDir, tpl);
        } catch (e) {
            row = Object.fromEntries(CSV_COLUMNS.map((c) => [c, ""]));
            row.Fichero = name;
            row.Error = e instanceof Error ? e.message : String(e);
        }
        rows.push(row);
        const state = row.Error ? `ERROR ${row.Error}` : row.Bloqueado === "SI" ? "BLOQUEADO" : "OK";
        console.log(`[${i + 1}/${files.length}] ${name}: ${state} (tareas ${row.Tareas}, vinculos ${row.Vinculos}, avisos ${row.Avisos})`);
    }

    const lines = [CSV_COLUMNS.join(";"), ...rows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(";"))];
    fs.writeFileSync(path.join(outDir, "resumen-analisis.csv"), `﻿${lines.join("\r\n")}\r\n`, "utf8");
    console.log(`Done. ${rows.length} files. Output: ${outDir}`);
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
