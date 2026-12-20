import * as React from "react";
import { FluentProvider, Theme } from "@fluentui/react-components";
import { Person } from "../data/model";
import { expertTone } from "../logic/matrix";
import { PRINT_MATRIX_BLOCK, ReportModel, formatDay, skillSituation, workloadFigures } from "../logic/report";
import { SkillStat, formatAverage } from "../logic/teamMap";
import { EXPERT_TONES, palette } from "./palette";
import { GetString, fill, resourceTypeLabel, toneColors } from "./util";

export interface PrintSections {
    teamMap: boolean;
    matrix: boolean;
    directory: boolean;
}

export interface PrintReportProps {
    model: ReportModel;
    sections: PrintSections;
    theme: Theme;
    locale: string;
    getString: GetString;
    rootRef: React.Ref<HTMLDivElement>;
}

const MAX_SKILLS_IN_DIRECTORY = 8;
const NAME_COLUMN_MM = 30;
const SKILL_COLUMN_MM = 12;

const cell: React.CSSProperties = { border: `1px solid ${palette.border}`, padding: "2px 4px", textAlign: "left", verticalAlign: "top" };
const headCell: React.CSSProperties = { ...cell, backgroundColor: palette.headerBg, fontWeight: 600 };
const sectionTitle: React.CSSProperties = { margin: "0 0 10px", fontSize: "18px", fontWeight: 700, color: palette.navy };
const blockTitle: React.CSSProperties = { margin: "10px 0 6px", fontSize: "14px", fontWeight: 600, color: palette.tealText };
const note: React.CSSProperties = { margin: "0 0 8px", fontSize: "12px", color: palette.textMuted };
const fullWidth: React.CSSProperties = { width: "100%" };

interface SimpleTableProps {
    head: string[];
    /** Width of each column (any CSS width); the last one takes the rest when omitted. */
    widths: (string | undefined)[];
    rows: React.ReactNode[][];
    /** Indexes of the columns whose content is centred. */
    centered?: number[];
}

const SimpleTable: React.FC<SimpleTableProps> = ({ head, widths, rows, centered = [] }) => (
    <table style={fullWidth}>
        <colgroup>{widths.map((width, index) => <col key={index} style={width ? { width } : undefined} />)}</colgroup>
        <thead>
            <tr>{head.map((label, index) => <th key={index} style={{ ...headCell, textAlign: centered.includes(index) ? "center" : "left" }}>{label}</th>)}</tr>
        </thead>
        <tbody>
            {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                    {row.map((content, index) => <td key={index} style={{ ...cell, textAlign: centered.includes(index) ? "center" : "left" }}>{content}</td>)}
                </tr>
            ))}
        </tbody>
    </table>
);

function skillName(stat: SkillStat): string {
    return stat.skill.isCertification ? `★ ${stat.skill.name}` : stat.skill.name;
}

function workloadText(person: Person, getString: GetString): string {
    const workload = person.workload;
    if (workload.status === "error") return getString("WorkloadUnavailable");
    if (workload.status !== "ready") return getString("Dash");
    return workload.percent === null ? getString("WorkloadNoCapacity") : `${workload.percent} %`;
}

const TeamMapSection: React.FC<{ model: ReportModel; getString: GetString; locale: string }> = ({ model, getString, locale }) => {
    const { kpis } = model;
    const dash = getString("Dash");
    let workloadValue = dash;
    let workloadNote = "";
    if (kpis.workloadStatus === "ready" && kpis.workload !== null) {
        workloadValue = `${kpis.workload} %`;
        workloadNote = fill(getString(kpis.workloadAbove === 1 ? "TeamMapKpiAboveOne" : "TeamMapKpiAboveMany"), String(kpis.workloadAbove));
    } else if (kpis.workloadStatus === "none") {
        workloadNote = getString("WorkloadNoCapacity");
    } else if (kpis.workloadStatus === "error") {
        workloadNote = getString("WorkloadUnavailable");
    }
    const genericNote = kpis.genericExcluded > 0
        ? fill(getString(kpis.genericExcluded === 1 ? "GenericExcludedOne" : "GenericExcludedMany"), String(kpis.genericExcluded))
        : "";
    const kpiRows: React.ReactNode[][] = [
        [getString("TeamMapKpiResources"), String(kpis.resources), genericNote],
        [getString("TeamMapKpiRoles"), String(kpis.roles), ""],
        [getString("TeamMapKpiSkills"), String(kpis.skills), fill(getString("TeamMapKpiCatalogue"), String(kpis.catalogue))],
        [getString("TeamMapKpiAtRisk"), String(kpis.atRisk), fill(getString("TeamMapKpiAtRiskHint"), String(model.expertLevel))],
        [getString("WorkloadLabel"), workloadValue, workloadNote],
    ];
    const roleRows = model.roleBars.map((bar): React.ReactNode[] => [bar.name, String(bar.count)]);
    const riskRows = model.riskRows.map((stat): React.ReactNode[] => [
        skillName(stat),
        stat.holders.filter((holder) => holder.expert).map((holder) => holder.person.name).join(", ") || dash,
        skillSituation(stat.expertCount, getString),
    ]);
    const skillRows = model.heldSkills.map((stat): React.ReactNode[] => [
        skillName(stat),
        String(stat.holders.length),
        stat.average === null ? dash : formatAverage(stat.average, locale),
        String(stat.expertCount),
    ]);
    return (
        <section data-print-section="">
            <h2 style={sectionTitle}>{getString("TabTeamMap")}</h2>
            <SimpleTable head={[getString("ExportColIndicator"), getString("ExportColValue"), ""]} widths={["30%", "15%", undefined]} rows={kpiRows} />
            <h3 style={blockTitle}>{getString("TeamMapPeopleByRole")}</h3>
            <SimpleTable head={[getString("ColRoles"), getString("ColPeople")]} widths={[undefined, "15%"]} rows={roleRows} centered={[1]} />
            <h3 style={blockTitle}>{getString("TeamMapKpiAtRisk")}</h3>
            {riskRows.length === 0
                ? <p style={note}>{getString("TeamMapAtRiskEmpty")}</p>
                : (
                    <SimpleTable
                        head={[getString("TeamMapColSkill"), getString("TeamMapColExperts"), getString("TeamMapColSituation")]}
                        widths={["35%", undefined, "15%"]}
                        rows={riskRows}
                    />
                )}
            <h3 style={blockTitle}>{getString("TeamMapSkillsTitle")}</h3>
            <SimpleTable
                head={[getString("TeamMapColSkill"), getString("ColPeople"), getString("ColAverage"), getString("ColExpertCount")]}
                widths={[undefined, "12%", "12%", "12%"]}
                rows={skillRows}
                centered={[1, 2, 3]}
            />
        </section>
    );
};

const MatrixSection: React.FC<{ model: ReportModel; getString: GetString }> = ({ model, getString }) => {
    const { columns, matrixPeople, lookup, experts } = model;
    const blocks: typeof columns[] = [];
    for (let start = 0; start < columns.length; start += PRINT_MATRIX_BLOCK) blocks.push(columns.slice(start, start + PRINT_MATRIX_BLOCK));
    const dash = getString("Dash");
    const body = columns.length === 0
        ? <p style={note}>{getString("MatrixNoColumns")}</p>
        : blocks.map((block, blockIndex) => {
            const first = blockIndex * PRINT_MATRIX_BLOCK + 1;
            const last = first + block.length - 1;
            const tableWidth = `${NAME_COLUMN_MM + block.length * SKILL_COLUMN_MM}mm`;
            return (
                <div key={blockIndex}>
                    {blocks.length > 1
                        ? <h3 style={blockTitle}>{fill(getString("PrintSkillsRange"), String(first), String(last), String(columns.length))}</h3>
                        : null}
                    <table style={{ width: tableWidth }}>
                        <colgroup>
                            <col style={{ width: `${NAME_COLUMN_MM}mm` }} />
                            {block.map((skill) => <col key={skill.id} style={{ width: `${SKILL_COLUMN_MM}mm` }} />)}
                        </colgroup>
                        <thead>
                            <tr>
                                <th style={headCell}>{getString("ColName")}</th>
                                {block.map((skill) => (
                                    <th key={skill.id} style={{ ...headCell, height: "34mm", padding: "2px", textAlign: "center", verticalAlign: "bottom" }}>
                                        <span
                                            style={{
                                                display: "inline-block", writingMode: "vertical-rl", transform: "rotate(180deg)", maxHeight: "32mm",
                                                overflow: "hidden", fontSize: "7.5pt",
                                            }}
                                        >
                                            {skill.isCertification ? `★ ${skill.name}` : skill.name}
                                        </span>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {matrixPeople.map((person) => (
                                <tr key={person.id}>
                                    <td style={cell}>{person.name}</td>
                                    {block.map((skill) => {
                                        const assignment = lookup.get(person.id)?.get(skill.id);
                                        const colors = assignment ? toneColors(assignment.level) : undefined;
                                        return (
                                            <td key={skill.id} style={{ ...cell, ...colors, padding: "2px 1px", textAlign: "center" }}>
                                                {assignment ? (assignment.level ? String(assignment.level.value) : dash) : ""}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                            <tr>
                                <td style={{ ...cell, fontWeight: 600 }}>{fill(getString("MatrixExpertsRow"), String(model.expertLevel))}</td>
                                {block.map((skill) => {
                                    const count = experts.get(skill.id) ?? 0;
                                    const style = { ...cell, ...EXPERT_TONES[expertTone(count)], fontWeight: 600, padding: "2px 1px", textAlign: "center" as const };
                                    return (
                                        <td key={skill.id} style={style}>
                                            {count}
                                        </td>
                                    );
                                })}
                            </tr>
                        </tbody>
                    </table>
                </div>
            );
        });
    return (
        <section data-print-section="">
            <h2 style={sectionTitle}>{getString("TabMatrix")}</h2>
            {body}
        </section>
    );
};

const DirectorySection: React.FC<{ model: ReportModel; getString: GetString }> = ({ model, getString }) => {
    const rows = model.people.map((person): React.ReactNode[] => {
        const shown = person.skills.slice(0, MAX_SKILLS_IN_DIRECTORY).map((skill) => (skill.level ? `${skill.name} (${skill.level.value})` : skill.name));
        const extra = person.skills.length - shown.length;
        if (extra > 0) shown.push(fill(getString("MoreSkills"), String(extra)));
        return [
            person.name,
            person.roles.map((role) => role.name).join(", "),
            person.category ?? getString("NoCategory"),
            person.unitName ?? getString("NoUnit"),
            resourceTypeLabel(person.resourceType, getString),
            workloadText(person, getString),
            String(person.skills.length),
            shown.join(", "),
        ];
    });
    return (
        <section data-print-section="">
            <h2 style={sectionTitle}>{getString("TabDirectory")}</h2>
            <SimpleTable
                head={[
                    getString("ColName"), getString("ColRoles"), getString("ColCategory"), getString("ColUnit"), getString("ColType"),
                    getString("ColWorkload"), getString("ColSkillCount"), getString("ColSkills"),
                ]}
                widths={["15%", "15%", "6%", "10%", "7%", "8%", "6%", undefined]}
                rows={rows}
                centered={[5, 6]}
            />
        </section>
    );
};

/** Print-only report: cover plus the chosen sections, each starting on its own page (A4 landscape). */
export const PrintReport: React.FC<PrintReportProps> = ({ model, sections, theme, locale, getString, rootRef }) => {
    const peopleText = fill(getString("PrintPeople"), String(model.people.length));
    return (
        <FluentProvider theme={theme} ref={rootRef}>
            <section data-print-section="">
                <header className="tse-report-header">
                    <h1>{getString("ExportTitle")}</h1>
                    <p>{fill(getString("PrintGenerated"), formatDay(locale, model.generatedAt))}</p>
                </header>
                <h2 style={blockTitle}>{getString("PrintFilters")}</h2>
                {model.filterLines.length === 0
                    ? <p style={note}>{getString("ExportNoFilters")}</p>
                    : (
                        <ul style={{ margin: "0 0 12px", paddingLeft: "18px", fontSize: "13px", lineHeight: 1.5 }}>
                            {model.filterLines.map((line) => <li key={line.label}><strong>{line.label}:</strong> {line.value}</li>)}
                        </ul>
                    )}
                <p style={{ margin: 0, fontSize: "14px", fontWeight: 600 }}>{peopleText}</p>
            </section>
            {sections.teamMap ? <TeamMapSection model={model} getString={getString} locale={locale} /> : null}
            {sections.matrix ? <MatrixSection model={model} getString={getString} /> : null}
            {sections.directory ? <DirectorySection model={model} getString={getString} /> : null}
        </FluentProvider>
    );
};
