import { palette } from "./palette";

export interface PrintOptions {
    windowTitle: string;
    generatedAt: Date;
}

/** Width in px of the report content: fits the 277 mm printable width of an A4 landscape page (about 1047 px at 96 dpi). */
export const PRINT_WIDTH_PX = 1000;
const FALLBACK_MS = 800;

const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
html, body { margin: 0; padding: 0; background: #fff; overflow-x: hidden; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
[data-noprint] { display: none !important; }
#program-report { width: ${PRINT_WIDTH_PX}px; margin: 0 auto; background: #fff; font-family: "Segoe UI", system-ui, sans-serif; }
#program-report [data-print-section] { break-before: page; page-break-before: always; }
#program-report [data-print-section]:first-child { break-before: auto; page-break-before: auto; }
#program-report tr, #program-report svg { break-inside: avoid; page-break-inside: avoid; }
#program-report thead { display: table-header-group; }
.program-report-header { padding: 0 0 8px; margin: 0 0 12px; border-bottom: 2px solid ${palette.teal}; }
.program-report-header h1 { margin: 2px 0 0; font-size: 22px; font-weight: 700; color: ${palette.navy}; }
.program-report-header p { margin: 4px 0 0; font-size: 13px; color: ${palette.textMuted}; }
.program-report-footer { margin: 16px 0 0; padding-top: 6px; border-top: 1px solid ${palette.border}; font-size: 11px; color: ${palette.textMuted}; }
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

    let printed = false;
    const run = (): void => {
        if (printed || win.closed) return;
        printed = true;
        win.focus();
        win.print();
    };
    win.addEventListener("load", run);
    win.setTimeout(run, FALLBACK_MS);
    return true;
}
