import { palette } from "./palette";

export interface PrintOptions {
    windowTitle: string;
    generatedAt: Date;
}

/** Width in px of the report content (about the 277 mm printable width of an A4 landscape page at 96 dpi). */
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
#tse-report, #tse-report div, #tse-report section {
    height: auto !important; max-height: none !important; overflow: visible !important; position: static !important;
}
#tse-report {
    display: block !important; width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important;
    background: #fff; color: ${palette.text}; font-family: "Segoe UI", system-ui, sans-serif;
}
#tse-report [data-print-section] { display: block; break-before: page; page-break-before: always; }
#tse-report [data-print-section]:first-child { break-before: auto; page-break-before: auto; }
#tse-report table { border-collapse: collapse; table-layout: fixed; font-size: 8.5pt; margin: 0 0 14px; }
#tse-report thead { display: table-header-group; }
#tse-report tr { break-inside: avoid; page-break-inside: avoid; }
#tse-report th, #tse-report td { overflow: hidden; overflow-wrap: anywhere; word-wrap: break-word; min-width: 0; }
#tse-report h1, #tse-report h2, #tse-report h3 { break-after: avoid; page-break-after: avoid; }
.tse-report-header { padding: 0 0 8px; margin: 0 0 12px; border-bottom: 2px solid ${palette.teal}; }
.tse-report-header h1 { margin: 2px 0 0; font-size: 22px; font-weight: 700; color: ${palette.navy}; }
.tse-report-header p { margin: 4px 0 0; font-size: 13px; color: ${palette.textMuted}; }
`;

/** Local date and time as ddMMyyyyHHmm, e.g. 151220261402. */
function fileStamp(date: Date): string {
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
    clone.id = "tse-report";
    doc.body.appendChild(clone);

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
