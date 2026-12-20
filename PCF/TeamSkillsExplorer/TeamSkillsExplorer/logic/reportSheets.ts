import { ExcelCell, ExcelSheet } from "../excel";
import { GetString, fill, resourceTypeLabel } from "../components/util";
import { ReportModel, formatDay, formatPeriod, skillLabels, skillSituation, workloadFigures } from "./report";

const LIST_SEPARATOR = "; ";

function round(value: number | null): number | null {
    return value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100;
}

function directorySheet(model: ReportModel, getString: GetString): ExcelSheet {
    const separator = getString("MetaSeparator");
    const noLevel = getString("TeamMapPanelNoLevel");
    const header = [
        getString("ColName"), getString("ColRoles"), getString("ColCategory"), getString("ColUnit"), getString("ColType"),
        getString("ColWorkloadPct"), getString("ColCapacityHours"), getString("ColLoadHours"), getString("ColSkillCount"), getString("ColSkills"),
    ];
    const rows = model.people.map((person): ExcelCell[] => {
        const figures = workloadFigures(person);
        return [
            person.name,
            person.roles.map((role) => role.name).join(LIST_SEPARATOR),
            person.category ?? getString("NoCategory"),
            person.unitName ?? getString("NoUnit"),
            resourceTypeLabel(person.resourceType, getString),
            figures.percent,
            round(figures.capacity),
            round(figures.load),
            person.skills.length,
            skillLabels(person, separator, noLevel).join(LIST_SEPARATOR),
        ];
    });
    return { name: getString("TabDirectory"), header, rows };
}

function matrixSheet(model: ReportModel, getString: GetString): ExcelSheet {
    const header = [getString("ColName"), getString("ColCategory"), getString("ColRoles"), ...model.columns.map((skill) => skill.name)];
    const dash = getString("Dash");
    const rows = model.matrixPeople.map((person): ExcelCell[] => {
        const assigned = model.lookup.get(person.id);
        const cells = model.columns.map((skill): ExcelCell => {
            const assignment = assigned?.get(skill.id);
            if (!assignment) return null;
            return assignment.level ? assignment.level.value : dash;
        });
        return [person.name, person.category ?? getString("NoCategory"), person.roles.map((role) => role.name).join(LIST_SEPARATOR), ...cells];
    });
    const experts = model.columns.map((skill): ExcelCell => model.experts.get(skill.id) ?? 0);
    rows.push([fill(getString("MatrixExpertsRow"), String(model.expertLevel)), null, null, ...experts]);
    return { name: getString("TabMatrix"), header, rows, boldLastRow: true };
}

function skillsSheet(model: ReportModel, getString: GetString, locale: string): ExcelSheet {
    const header = [
        getString("TeamMapColSkill"), getString("ColType"), getString("ColPeople"), getString("ColAverage"), getString("ColExpertCount"),
        getString("TeamMapColSituation"),
    ];
    const byName = [...model.stats].sort((a, b) => a.skill.name.localeCompare(b.skill.name, locale, { sensitivity: "base" }));
    const rows = byName.map((stat): ExcelCell[] => [
        stat.skill.name,
        getString(stat.skill.isCertification ? "SkillTypeCertification" : "SkillTypeSkill"),
        stat.holders.length,
        round(stat.average),
        stat.expertCount,
        skillSituation(stat.expertCount, getString),
    ]);
    return { name: getString("TeamMapKpiSkills"), header, rows };
}

function filtersSheet(model: ReportModel, getString: GetString, locale: string): ExcelSheet {
    const dash = getString("Dash");
    const rows: ExcelCell[][] = model.filterLines.map((line) => [line.label, line.value]);
    if (rows.length === 0) rows.push([getString("FiltersTitle"), getString("ExportNoFilters")]);
    rows.push(
        [getString("ExpertLevel_Display"), model.expertLevel],
        [getString("FreeCapacityThreshold_Display"), model.freeCapacityThreshold],
        [getString("ExportDate"), formatDay(locale, model.generatedAt)],
        [getString("ExportPeriod"), formatPeriod(locale, model.period, dash)],
    );
    return { name: getString("FiltersTitle"), header: [getString("ExportColFilter"), getString("ExportColValue")], rows };
}

/** Sheets of the Excel file: Directory, Skills matrix, Skills and Filters. */
export function buildSheets(model: ReportModel, getString: GetString, locale: string): ExcelSheet[] {
    return [directorySheet(model, getString), matrixSheet(model, getString), skillsSheet(model, getString, locale), filtersSheet(model, getString, locale)];
}
