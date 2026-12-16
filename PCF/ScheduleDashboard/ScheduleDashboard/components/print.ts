import { palette } from "./palette";

export interface PrintHeader {
    title: string;
    windowTitle: string;
    details: string[];
    generatedAt: Date;
    /** Text of the "and N more" line, used when the lists are cut to fit the page. */
    more: (hidden: number) => string;
}

// A4 landscape with 10 mm margins gives a printable area of 277 x 190 mm (96 dpi).
const PAGE_WIDTH_PX = Math.floor((277 * 96) / 25.4);
const PAGE_HEIGHT_PX = Math.floor((190 * 96) / 25.4);
const MIN_SCALE = 0.4;
const SAFETY = 0.97;
/** 12 px table text x 0.9 = 10.8 px, about 8 pt on paper. The report is laid out at this zoom and only shrinks as a last resort. */
const PRINT_SCALE = 0.9;
/** Layout width of the report: at PRINT_SCALE it fills the printable width. */
export const PRINT_LAYOUT_WIDTH_PX = Math.floor((PAGE_WIDTH_PX * SAFETY) / PRINT_SCALE);
/** Horizontal space between the report edge and the timeline SVG: border and padding of the box in Dashboard (1 + 12, twice). */
const PRINT_BOX_INSET_PX = 26;
/** Width in pixels of the timeline SVG in the report, so that it is drawn 1:1 and its text matches the tables. */
export const PRINT_SVG_WIDTH_PX = PRINT_LAYOUT_WIDTH_PX - PRINT_BOX_INSET_PX;
/** Rows kept in the timeline and in the task table when the report does not fit in one page at PRINT_SCALE. */
const FALLBACK_ROWS = 10;
const FALLBACK_MS = 800;

const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
html, body { margin: 0; padding: 0; background: #fff; overflow-x: hidden; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
[data-noprint] { display: none !important; }
[data-link] { color: inherit !important; text-decoration: none !important; }
[data-print-only] { display: block !important; }
#schedule-report { box-sizing: border-box; margin: 0 auto; background: #fff; }
#schedule-report > :not(.schedule-report-header) { min-height: 0 !important; height: auto !important; max-width: none !important; width: 100% !important; overflow: visible !important; }
#schedule-report svg[data-print-fit] { max-width: none !important; }
#schedule-report table th, #schedule-report table td { padding-top: 3px !important; padding-bottom: 3px !important; }
#schedule-report .schedule-report-clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; white-space: normal; overflow-wrap: anywhere; }
section, section div, table, tr, [role="row"], svg { break-inside: avoid; page-break-inside: avoid; }
.schedule-report-header { padding: 0 0 8px; margin: 0 0 8px; border-bottom: 2px solid ${palette.teal}; font-family: "Segoe UI", system-ui, sans-serif; }
.schedule-report-header h1 { margin: 0; font-size: 22px; font-weight: 700; color: ${palette.navy}; }
.schedule-report-header p { margin: 4px 0 0; font-size: 13px; color: ${palette.textMuted}; }
`;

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

/** Lets the Task cell wrap onto at most two lines (the second one is cut with an ellipsis). */
function wrapTaskCells(clone: HTMLElement): void {
    clone.querySelectorAll("td[data-link]").forEach((cell) => {
        const wrapper = cell.ownerDocument.createElement("div");
        wrapper.className = "schedule-report-clamp";
        wrapper.append(...Array.from(cell.childNodes));
        cell.appendChild(wrapper);
    });
}

/** Sets the "and N more" line after `anchor`, creating it when the table or chart did not have one. */
function setMore(anchor: Element, text: string): void {
    const next = anchor.nextElementSibling;
    let line = next?.tagName === "P" ? next : null;
    if (!line) {
        line = anchor.ownerDocument.createElement("p");
        line.setAttribute("style", `margin: 6px 0 0; color: ${palette.textMuted}; font-size: 12px;`);
        anchor.after(line);
    }
    line.textContent = text;
}

/** Keeps only the first FALLBACK_ROWS rows of the milestone chart and of the task table. */
function trimRows(clone: HTMLElement, more: (hidden: number) => string): void {
    const chart = clone.querySelector("svg[data-print-rows]");
    const chartRows = chart ? Array.from(chart.querySelectorAll(":scope > g[role=\"link\"]")) : [];
    if (chart?.parentElement && chartRows.length > FALLBACK_ROWS) {
        const height = FALLBACK_ROWS * Number(chart.getAttribute("data-print-row-h"));
        chartRows.slice(FALLBACK_ROWS).forEach((row) => row.remove());
        chart.setAttribute("height", String(height));
        chart.setAttribute("viewBox", `0 0 ${chart.getAttribute("width") ?? ""} ${height}`);
        setMore(chart.parentElement, more(Number(chart.getAttribute("data-print-rows")) - FALLBACK_ROWS));
    }
    const box = clone.querySelector("[data-print-tasks]");
    const table = box?.querySelector("table") ?? null;
    const taskRows = box ? Array.from(box.querySelectorAll("tbody tr")) : [];
    if (box && table && taskRows.length > FALLBACK_ROWS) {
        taskRows.slice(FALLBACK_ROWS).forEach((row) => row.remove());
        setMore(table, more(Number(box.getAttribute("data-print-tasks")) - FALLBACK_ROWS));
    }
}

/**
 * Lays the report out at PRINT_SCALE. If it does not fit in one page in height, it first keeps FALLBACK_ROWS rows of each list,
 * and only then lowers the zoom (the content is then narrower than the sheet, but the text stays consistent).
 */
function fitToPage(page: HTMLElement, clone: HTMLElement, more: (hidden: number) => string): void {
    const maxHeight = PAGE_HEIGHT_PX * SAFETY;
    page.style.width = `${PRINT_LAYOUT_WIDTH_PX}px`;
    if (page.offsetHeight * PRINT_SCALE > maxHeight) trimRows(clone, more);
    const needed = page.offsetHeight;
    const scale = needed * PRINT_SCALE > maxHeight ? Math.max(MIN_SCALE, maxHeight / needed) : PRINT_SCALE;
    page.style.setProperty("zoom", scale.toFixed(3));
}

/** Opens a new window with a printable one-page copy of `root`. Returns false when the pop-up is blocked. */
export function openPrintReport(root: HTMLElement, header: PrintHeader): boolean {
    const source = root.ownerDocument;
    const win = (source.defaultView ?? window).open("", "_blank");
    if (!win) return false;

    const doc = win.document;
    doc.open();
    doc.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body></body></html>");
    doc.close();
    doc.title = `${header.windowTitle} - ${fileStamp(header.generatedAt)}`.replace(/[\\/:*?"<>|]/g, "-");
    copyStyles(source, doc);
    const printStyle = doc.createElement("style");
    printStyle.textContent = PRINT_CSS;
    doc.head.appendChild(printStyle);

    const clone = doc.importNode(root, true);
    clone.querySelectorAll("[data-noprint]").forEach((element) => element.remove());
    wrapTaskCells(clone);

    const top = doc.createElement("header");
    top.className = "schedule-report-header";
    const title = doc.createElement("h1");
    title.textContent = header.title;
    const details = doc.createElement("p");
    details.textContent = header.details.join(" · ");
    top.append(title, details);

    const page = doc.createElement("div");
    page.id = "schedule-report";
    page.append(top, clone);
    doc.body.appendChild(page);

    let printed = false;
    const run = (): void => {
        if (printed || win.closed) return;
        printed = true;
        fitToPage(page, clone, header.more);
        win.focus();
        win.print();
    };
    win.addEventListener("load", run);
    win.setTimeout(run, FALLBACK_MS);
    return true;
}
