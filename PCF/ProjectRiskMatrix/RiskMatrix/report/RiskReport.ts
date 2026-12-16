import { RiskItem, Severity } from "../models/Risk";
import { getSeverity, sortRisksForRegister } from "../utils/RiskCalculator";

type ClassifiedSeverity = Exclude<Severity, "Unclassified">;

interface SeverityPalette {
    main: string;
    muted: string;
    text: string;
    bg: string;
}

const palette: Record<Severity, SeverityPalette> = {
    Low: { main: "#107c10", muted: "#c3e2c3", text: "#0b5a0b", bg: "#dff6dd" },
    Medium: { main: "#986f0b", muted: "#e5dbc2", text: "#5c4306", bg: "#fff4ce" },
    High: { main: "#ca5010", muted: "#f2d3c3", text: "#7c2d08", bg: "#fed9cc" },
    Critical: { main: "#c50f1f", muted: "#f0c3c7", text: "#8a0a16", bg: "#fde7e9" },
    Unclassified: { main: "#605e5c", muted: "#f3f2f1", text: "#323130", bg: "#f3f2f1" },
};

const kpiOrder: ClassifiedSeverity[] = ["Critical", "High", "Medium", "Low"];
const levels = [1, 2, 3, 4, 5];

const reportStyles = `
@page { size: A4 landscape; margin: 10mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: "Segoe UI", Calibri, Arial, sans-serif; font-size: 10pt; color: #242424; margin: 0; }
h1 { font-size: 18pt; margin: 0; }
h2 { font-size: 12pt; margin: 14px 0 6px; }
.header { align-items: flex-end; border-bottom: 2px solid #0f6cbd; display: flex; justify-content: space-between; padding-bottom: 6px; }
.header .meta { color: #616161; text-align: right; }
.header .meta strong { color: #242424; font-size: 12pt; }
.kpis { display: flex; gap: 10px; margin-top: 12px; }
.kpi { border: 1px solid #e1e1e1; border-left-width: 5px; border-radius: 6px; flex: 1; padding: 6px 10px; }
.kpi strong { display: block; font-size: 18pt; line-height: 1.1; }
.kpi span { color: #616161; font-size: 9pt; }
.matrix { border-collapse: separate; border-spacing: 3px; margin-top: 4px; table-layout: fixed; width: 100%; }
.matrix th.axis { width: 34mm; }
.matrix th { color: #424242; font-size: 8pt; font-weight: 600; padding: 2px 6px; text-align: center; }
.matrix th.row-head { text-align: left; white-space: nowrap; }
.matrix td { border-radius: 4px; height: 14mm; text-align: center; vertical-align: middle; }
.matrix td strong { display: block; font-size: 11pt; }
.matrix td span { font-size: 8pt; overflow-wrap: anywhere; }
.matrix td.empty { font-size: 8pt; opacity: 0.8; }
.axis { color: #424242; font-size: 9pt; font-weight: 600; }
.legend { display: flex; gap: 14px; margin-top: 8px; font-size: 9pt; }
.legend i { border-radius: 3px; display: inline-block; height: 10px; margin-right: 4px; width: 10px; }
.register { page-break-before: always; }
table.risks { border-collapse: collapse; width: 100%; }
table.risks thead { display: table-header-group; }
table.risks tr { break-inside: avoid; page-break-inside: avoid; }
table.risks th { background: #f3f2f1; border: 1px solid #c8c6c4; font-size: 9pt; padding: 4px 6px; text-align: left; }
table.risks td { border: 1px solid #e1e1e1; font-size: 9pt; padding: 4px 6px; vertical-align: top; }
.alert { background: #fde7e9; border: 1px solid #c50f1f; border-radius: 10px; color: #c50f1f; font-size: 9pt; font-weight: 700; margin-left: 8px; padding: 2px 8px; }
.long { overflow-wrap: anywhere; white-space: pre-wrap; }
.num { text-align: center; white-space: nowrap; }
.pill { border-radius: 10px; display: inline-block; font-size: 8pt; font-weight: 600; padding: 2px 8px; }
.empty-report { color: #616161; font-size: 11pt; margin-top: 24px; }
.footer { border-top: 1px solid #e1e1e1; color: #616161; display: flex; font-size: 8pt; justify-content: space-between; margin-top: 14px; padding-top: 4px; }
`;

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function pad(value: number): string {
    return value < 10 ? `0${value}` : `${value}`;
}

function formatStamp(date: Date): string {
    const day = pad(date.getDate());
    const month = pad(date.getMonth() + 1);
    return `${day}${month}${date.getFullYear()}${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function buildKpis(risks: RiskItem[], getString: (key: string) => string): string {
    return kpiOrder.map((severity) => {
        const count = risks.filter((risk) => risk.severity === severity).length;
        const color = palette[severity].main;
        return `<div class="kpi" style="border-left-color:${color}"><strong>${count}</strong>`
            + `<span>${escapeHtml(getString(`Kpi_${severity}`))}</span></div>`;
    }).join("");
}

function buildMatrix(risks: RiskItem[], getString: (key: string) => string): string {
    const head = levels.map((impact) => `<th>${impact} · ${escapeHtml(getString(`Band_${impact}`))}</th>`).join("");
    const rows = [...levels].reverse().map((probability) => {
        const cells = levels.map((impact) => {
            const colors = palette[getSeverity(probability * impact)];
            const cellRisks = risks.filter((risk) => risk.probabilityBand === probability && risk.impactLevel === impact);
            if (cellRisks.length === 0) {
                return `<td class="empty" style="background:${colors.muted};color:${colors.text}">${probability * impact}</td>`;
            }
            const refs = cellRisks.map((risk) => escapeHtml(risk.displayId)).join(", ");
            return `<td style="background:${colors.main};color:#fff"><strong>${cellRisks.length}</strong><span>${refs}</span></td>`;
        }).join("");
        const label = `${probability} · ${escapeHtml(getString(`Band_${probability}`))}`;
        return `<tr><th class="row-head">${label}</th>${cells}</tr>`;
    }).join("");
    const probabilityTitle = escapeHtml(getString("Probability"));
    const impactTitle = escapeHtml(getString("Impact"));
    return `<table class="matrix"><thead><tr><th class="axis">${probabilityTitle} \\ ${impactTitle}</th>${head}</tr></thead>`
        + `<tbody>${rows}</tbody></table>`;
}

function buildLegend(getString: (key: string) => string): string {
    const items = kpiOrder.map((severity) => {
        const label = escapeHtml(getString(`Severity_${severity}`));
        return `<span><i style="background:${palette[severity].main}"></i>${label}</span>`;
    }).join("");
    return `<div class="legend"><strong>${escapeHtml(getString("Severity"))}:</strong>${items}</div>`;
}

function buildRow(risk: RiskItem, getString: (key: string) => string): string {
    const colors = palette[risk.severity];
    const probability = risk.probability === null ? "—" : `${risk.probability}`;
    const score = risk.score === null ? "—" : `${risk.score}`;
    const pill = `<span class="pill" style="background:${colors.bg};color:${colors.text}">`
        + `${escapeHtml(getString(`Severity_${risk.severity}`))}</span>`;
    return `<tr><td class="num">${escapeHtml(risk.displayId)}</td>`
        + `<td class="long">${escapeHtml(risk.subject)}</td>`
        + `<td class="num">${probability}</td>`
        + `<td class="num">${escapeHtml(risk.impactLabel)}</td>`
        + `<td class="num">${score}</td>`
        + `<td class="num">${pill}</td>`
        + `<td class="num">${risk.isShowstopper === true ? escapeHtml(getString("Report_Yes")) : "—"}</td>`
        + `<td>${escapeHtml(risk.ownerName ?? "—")}</td>`
        + `<td class="long">${escapeHtml(risk.mitigationPlan ?? "")}</td>`
        + `<td class="long">${escapeHtml(risk.contingencyPlan ?? "")}</td></tr>`;
}

function buildTable(risks: RiskItem[], getString: (key: string) => string): string {
    const headers = [
        getString("Report_Col_Ref"),
        getString("Report_Col_Risk"),
        getString("Report_Col_Probability"),
        getString("Impact"),
        getString("Score"),
        getString("Severity"),
        getString("Report_Col_Showstopper"),
        getString("Report_Col_Owner"),
        getString("Mitigation_Plan"),
        getString("Contingency_Plan"),
    ].map((text) => `<th>${escapeHtml(text)}</th>`).join("");
    const body = sortRisksForRegister(risks).map((risk) => buildRow(risk, getString)).join("");
    return `<table class="risks"><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table>`;
}

interface XrmLike {
    Page?: { data?: { entity?: { getPrimaryAttributeValue?: () => string } } };
}

function readXrmRecordName(source: Window): string {
    try {
        const xrm = (source as unknown as { Xrm?: XrmLike }).Xrm;
        const name = xrm?.Page?.data?.entity?.getPrimaryAttributeValue?.();
        return typeof name === "string" ? name.trim() : "";
    } catch {
        return "";
    }
}

function resolveProjectName(risks: RiskItem[], contextRecordName?: string): string {
    const fromLookup = risks[0]?.projectName?.trim();
    if (fromLookup) {
        return fromLookup;
    }
    const fromXrm = readXrmRecordName(window);
    if (fromXrm) {
        return fromXrm;
    }
    const fromParentXrm = readXrmRecordName(window.parent);
    if (fromParentXrm) {
        return fromParentXrm;
    }
    const fromContext = contextRecordName?.trim();
    if (fromContext !== undefined && fromContext !== "") {
        return fromContext;
    }
    return "Project";
}

function getPageDocument(): Document | null {
    try {
        return window.parent.document;
    } catch {
        return null;
    }
}

function buildReportHtml(
    risks: RiskItem[],
    getString: (key: string) => string,
    title: string,
    generatedAt: Date,
    projectDisplayName: string,
): string {
    const projectName = escapeHtml(projectDisplayName);
    const classified = risks.filter((risk) => risk.severity !== "Unclassified");
    const countLabel = `${risks.length} ${getString(risks.length === 1 ? "Risk_Singular" : "Risk_Plural")}`;
    const showstopperCount = risks.filter((risk) => risk.isShowstopper === true).length;
    const showstopperLabel = escapeHtml(getString("Report_Showstoppers"));
    const showstopperAlert = showstopperCount > 0
        ? ` <span class="alert">${showstopperLabel}: ${showstopperCount}</span>`
        : "";
    const header = `<div class="header"><h1>${escapeHtml(getString("Report_Title"))}</h1>`
        + `<div class="meta"><strong>${projectName}</strong>${showstopperAlert}<br>`
        + `${escapeHtml(getString("Report_Generated"))}: ${escapeHtml(generatedAt.toLocaleString())}</div></div>`;
    const footer = `<div class="footer"><span>${escapeHtml(getString("Report_Footer"))}</span><span>${escapeHtml(countLabel)}</span></div>`;
    let content: string;
    if (risks.length === 0) {
        content = `<p class="empty-report">${escapeHtml(getString("Report_No_Risks"))}</p>`;
    } else {
        content = `<div class="kpis">${buildKpis(classified, getString)}</div>`
            + `<h2>${escapeHtml(getString("Matrix_Title"))}</h2>${buildMatrix(classified, getString)}${buildLegend(getString)}`
            + `<div class="register"><h2>${escapeHtml(getString("Register_Title"))}</h2>${buildTable(risks, getString)}</div>`;
    }
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>`
        + `<style>${reportStyles}</style></head><body>${header}${content}${footer}</body></html>`;
}

export function printRiskReport(risks: RiskItem[], getString: (key: string) => string, contextRecordName?: string): void {
    const generatedAt = new Date();
    const projectDisplayName = resolveProjectName(risks, contextRecordName);
    const title = `${projectDisplayName} - Risks - ${formatStamp(generatedAt)}`;
    const html = buildReportHtml(risks, getString, title, generatedAt, projectDisplayName);
    const frameId = "risk-report-print-frame";
    document.getElementById(frameId)?.remove();

    const iframe = document.createElement("iframe");
    iframe.id = frameId;
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:297mm;height:210mm;border:0;";
    document.body.appendChild(iframe);

    const frameWindow = iframe.contentWindow;
    const frameDocument = iframe.contentDocument;
    if (!frameWindow || !frameDocument) {
        iframe.remove();
        return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    frameDocument.title = title;

    const pageDocument = getPageDocument();
    const originalTitle = pageDocument ? pageDocument.title : "";
    let titleRestored = false;
    const restoreTitle = (): void => {
        if (pageDocument && !titleRestored) {
            titleRestored = true;
            pageDocument.title = originalTitle;
        }
    };
    const cleanup = (): void => {
        restoreTitle();
        iframe.remove();
    };
    frameWindow.onafterprint = cleanup;
    window.setTimeout(() => {
        if (pageDocument) {
            pageDocument.title = title;
        }
        frameWindow.focus();
        frameWindow.print();
        window.setTimeout(restoreTitle, 2000);
    }, 300);
    window.setTimeout(cleanup, 300000);
}
