import { palette } from "./palette";

export interface PrintOptions {
    windowTitle: string;
    generatedAt: Date;
}

/** Width in px of the report content: fits the 277 mm printable width of an A4 landscape page (about 1047 px at 96 dpi). */
export const PRINT_WIDTH_PX = 1000;
const FALLBACK_MS = 3000;

const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
html, body {
    margin: 0 !important; padding: 0 !important; background: #fff !important;
    height: auto !important; min-height: 0 !important; max-height: none !important;
    overflow: visible !important; position: static !important; display: block !important;
}
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
[data-noprint] { display: none !important; }
/* The copied application styles may set height/overflow on wrappers: neutralise them so the page breaks apply. */
#program-report, #program-report div, #program-report section {
    height: auto !important; max-height: none !important; overflow: visible !important; position: static !important;
}
#program-report {
    display: block !important; width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important;
    background: #fff; font-family: "Segoe UI", system-ui, sans-serif;
}
#program-report [data-print-section] { display: block; break-before: page; page-break-before: always; }
#program-report [data-print-section]:first-child { break-before: auto; page-break-before: auto; }
#program-report svg { display: block; width: 100% !important; height: auto !important; max-width: 100%; break-inside: avoid; page-break-inside: avoid; }
#program-report table {
    width: 100% !important; max-width: 100% !important; table-layout: fixed !important; border-collapse: collapse;
    font-size: 9pt;
}
#program-report tr { break-inside: avoid; page-break-inside: avoid; }
#program-report thead { display: table-header-group; }
#program-report th, #program-report td { overflow: hidden; overflow-wrap: anywhere; word-wrap: break-word; min-width: 0; padding-left: 4px; padding-right: 4px; }
#program-report th:first-child, #program-report td:first-child { width: 24%; }
#program-report td[data-print-num] { white-space: nowrap; overflow-wrap: normal; word-wrap: normal; }
#program-report th, #program-report th[data-print-num] { white-space: normal; word-break: normal; overflow-wrap: anywhere; word-wrap: break-word; }
#program-report h1, #program-report h2, #program-report h3, #program-report h4,
#program-report :is(div, p, span):has(+ table), #program-report :is(div, p, span):has(+ svg), #program-report :is(div, p, span):has(+ div > table) {
    break-after: avoid; page-break-after: avoid;
}
#program-report [data-print-card], #program-report [data-print-legend] { break-inside: avoid; page-break-inside: avoid; }
#program-report td:first-child a, #program-report td:first-child span[data-print-name] {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden !important;
}
.program-report-header { padding: 0 0 8px; margin: 0 0 12px; border-bottom: 2px solid ${palette.teal}; }
.program-report-header h1 { margin: 2px 0 0; font-size: 22px; font-weight: 700; color: ${palette.navy}; }
.program-report-header p { margin: 4px 0 0; font-size: 13px; color: ${palette.textMuted}; }
.program-report-footer { margin: 16px 0 0; padding-top: 6px; border-top: 1px solid ${palette.border}; font-size: 11px; color: ${palette.textMuted}; }
`;

const MAX_NUMERIC_CHARS = 24;

/** Prepares the cloned report for print: scalable SVGs, full names in tooltips and no-wrap on short (numeric) cells. */
function prepareClone(clone: HTMLElement): void {
    clone.querySelectorAll("svg").forEach((svg) => {
        const width = parseFloat(svg.getAttribute("width") ?? "");
        const height = parseFloat(svg.getAttribute("height") ?? "");
        if (!svg.hasAttribute("viewBox") && width > 0 && height > 0) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
    });
    clone.querySelectorAll("td, th").forEach((cell) => {
        const text = (cell.textContent ?? "").trim();
        if (cell.parentElement && cell === cell.parentElement.firstElementChild) {
            const target = cell.querySelector("a") ?? cell.querySelector("div");
            if (target && text) target.setAttribute("title", target.textContent?.trim() ?? text);
        } else if (text.length <= MAX_NUMERIC_CHARS) {
            cell.setAttribute("data-print-num", "");
        }
    });
}

export function formatGenerated(locale: string, date: Date): string {
    return new Intl.DateTimeFormat(locale, {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(date);
}

/** Local date and time as ddMMyyyyHHmm, e.g. 151220261402. */
export function fileStamp(date: Date): string {
    const part = (value: number): string => String(value).padStart(2, "0");
    return `${part(date.getDate())}${part(date.getMonth() + 1)}${date.getFullYear()}${part(date.getHours())}${part(date.getMinutes())}`;
}

function copyStyles(source: Document, target: Document): void {
    for (const sheet of Array.from(source.styleSheets)) {
        try {
            // Griffel/Fluent inserts rules through the CSSOM, so the <style> text can be empty: serialise the rules.
            const style = target.createElement("style");
            style.textContent = Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n");
            target.head.appendChild(style);
        } catch {
            // Cross-origin sheet: its rules are not readable, so link it instead.
            if (!sheet.href) continue;
            const link = target.createElement("link");
            link.rel = "stylesheet";
            link.href = sheet.href;
            target.head.appendChild(link);
        }
    }
}

/** Opens a new window with a printable copy of `root` (the print-only report) and prints it. Returns false when the pop-up is blocked. */
export function openPrintReport(root: HTMLElement, options: PrintOptions): boolean {
    const source = root.ownerDocument;
    const win = (source.defaultView ?? window).open("", "_blank");
    if (!win) return false;

    const doc = win.document;
    doc.open();
    doc.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body></body></html>");
    doc.close();
    doc.title = `${options.windowTitle} - ${fileStamp(options.generatedAt)}`.replace(/[\\/:*?"<>|]/g, "-");
    copyStyles(source, doc);
    const printStyle = doc.createElement("style");
    printStyle.textContent = PRINT_CSS;
    doc.head.appendChild(printStyle);

    const clone = doc.importNode(root, true);
    clone.querySelectorAll("[data-noprint]").forEach((element) => element.remove());
    clone.id = "program-report";
    doc.body.appendChild(clone);

    prepareClone(clone);

    let printed = false;
    const run = (): void => {
        if (printed || win.closed) return;
        printed = true;
        win.addEventListener("afterprint", () => win.close());
        win.focus();
        win.print();
    };
    // Print only once the content is laid out: fonts loaded and two animation frames rendered.
    const afterLayout = (): void => {
        win.requestAnimationFrame(() => win.requestAnimationFrame(run));
    };
    const fontsReady: Promise<unknown> | undefined = (doc as { fonts?: { ready?: Promise<unknown> } }).fonts?.ready;
    if (fontsReady === undefined) afterLayout();
    else fontsReady.then(afterLayout).catch(afterLayout);
    win.setTimeout(run, FALLBACK_MS);
    return true;
}
