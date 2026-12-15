import { palette } from "./palette";

export interface PrintHeader {
    title: string;
    windowTitle: string;
    generatedAt: Date;
    details: string[];
}

// A4 landscape with 10 mm margins gives a printable area of 277 x 190 mm (96 dpi).
const PAGE_WIDTH_PX = Math.floor((277 * 96) / 25.4);
const PAGE_HEIGHT_PX = Math.floor((190 * 96) / 25.4);
const DESIGN_WIDTH_PX = 1280;
const MIN_SCALE = 0.4;
const SAFETY = 0.97;
const FALLBACK_MS = 800;

const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
html, body { margin: 0; padding: 0; background: #fff; overflow-x: hidden; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
[data-noprint] { display: none !important; }
#evm-report { width: ${DESIGN_WIDTH_PX}px; margin: 0 auto; background: #fff; }
#evm-report > :not(.evm-report-header) { min-height: 0 !important; }
[data-print-split] { grid-template-columns: minmax(0, 1.25fr) minmax(280px, 0.9fr) !important; }
section, section div, table, tr, [role="row"], svg { break-inside: avoid; page-break-inside: avoid; }
.evm-report-header { padding: 0 0 8px; margin: 0 0 8px; border-bottom: 2px solid ${palette.teal}; font-family: "Segoe UI", system-ui, sans-serif; }
.evm-report-header h1 { margin: 0; font-size: 22px; font-weight: 700; color: ${palette.navy}; }
.evm-report-header p { margin: 4px 0 0; font-size: 13px; color: ${palette.textMuted}; }
`;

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

/** Removes the dashboard's own "Project · Contract · Review date" line, which the report header already repeats. */
function removeDetailsLine(root: HTMLElement, details: string[]): void {
    const expected = details.join(" · ").trim();
    if (!expected) return;
    for (const element of Array.from(root.querySelectorAll("[data-print-hide]"))) element.remove();
    const match = Array.from(root.querySelectorAll("*")).find(
        (element) => element.childElementCount === 0 && (element.textContent ?? "").replace(/\s+/g, " ").trim() === expected,
    );
    match?.remove();
}

function fitToPage(page: HTMLElement): void {
    const height = page.offsetHeight;
    const byWidth = PAGE_WIDTH_PX / DESIGN_WIDTH_PX;
    const byHeight = height > 0 ? PAGE_HEIGHT_PX / height : 1;
    const scale = Math.max(MIN_SCALE, Math.min(1, byWidth, byHeight) * SAFETY);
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
    removeDetailsLine(clone, header.details);

    const top = doc.createElement("header");
    top.className = "evm-report-header";
    const title = doc.createElement("h1");
    title.textContent = header.title;
    const details = doc.createElement("p");
    details.textContent = header.details.join(" · ");
    top.append(title, details);

    const page = doc.createElement("div");
    page.id = "evm-report";
    page.append(top, clone);
    doc.body.appendChild(page);

    let printed = false;
    const run = (): void => {
        if (printed || win.closed) return;
        printed = true;
        fitToPage(page);
        win.focus();
        win.print();
    };
    win.addEventListener("load", run);
    win.setTimeout(run, FALLBACK_MS);
    return true;
}
