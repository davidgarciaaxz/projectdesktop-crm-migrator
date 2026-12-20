import * as React from "react";
import { Person } from "../data/model";
import { palette } from "./palette";
import { SkillChip } from "./SkillChip";
import { WorkloadBar } from "./WorkloadBar";
import { workloadPercent } from "../logic/workloadView";
import { GetString, resourceTypeLabel } from "./util";

export interface PersonTableProps {
    /** People in the default order (used until a column is chosen). */
    people: Person[];
    conditionSkillIds: Set<string>;
    getString: GetString;
    locale: string;
    /** Occupancy % from which the workload bar turns amber. */
    freeCapacityThreshold: number;
    onOpen: (id: string) => void;
}

type SortKey = "name" | "roles" | "category" | "unit" | "type" | "count" | "workload";

interface SortState {
    key: SortKey;
    descending: boolean;
}

const COLUMNS: { key: SortKey; label: string }[] = [
    { key: "name", label: "ColName" },
    { key: "roles", label: "ColRoles" },
    { key: "category", label: "ColCategory" },
    { key: "unit", label: "ColUnit" },
    { key: "type", label: "ColType" },
    { key: "count", label: "ColSkillCount" },
    { key: "workload", label: "ColWorkload" },
];

const SUMMARY_CHIPS = 5;

const styles: Record<string, React.CSSProperties> = {
    wrap: { overflowX: "auto", backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "13px", color: palette.text },
    th: { textAlign: "left", padding: "0", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`, whiteSpace: "nowrap" },
    thPlain: {
        textAlign: "left", padding: "8px 10px", backgroundColor: palette.headerBg, borderBottom: `1px solid ${palette.border}`,
        fontWeight: 600,
    },
    sortButton: {
        width: "100%", padding: "8px 10px", textAlign: "left", font: "inherit", fontWeight: 600, cursor: "pointer", color: palette.navy,
        backgroundColor: "transparent", border: "none",
    },
    row: { cursor: "pointer" },
    td: { padding: "6px 10px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top" },
    tdClip: {
        padding: "6px 10px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top", maxWidth: "200px", overflow: "hidden",
        textOverflow: "ellipsis", whiteSpace: "nowrap",
    },
    tdWorkload: { padding: "6px 10px", borderBottom: `1px solid ${palette.border}`, verticalAlign: "top", whiteSpace: "nowrap" },
    chips: { display: "flex", flexWrap: "wrap", gap: "4px" },
};

function sortValue(person: Person, key: SortKey): string | number {
    switch (key) {
        case "name": return person.name;
        case "roles": return person.roles.map((role) => role.name).join(", ");
        case "category": return person.category ?? "";
        case "unit": return person.unitName ?? "";
        case "type": return person.resourceType;
        case "count": return person.skills.length;
        case "workload": return workloadPercent(person) ?? -1;
    }
}

export const PersonTable: React.FC<PersonTableProps> = ({ people, conditionSkillIds, getString, locale, freeCapacityThreshold, onOpen }) => {
    const [sort, setSort] = React.useState<SortState | null>(null);

    const rows = React.useMemo(() => {
        if (!sort) return people;
        const direction = sort.descending ? -1 : 1;
        return [...people].sort((a, b) => {
            const left = sortValue(a, sort.key);
            const right = sortValue(b, sort.key);
            // People without a percentage (calculating, not available, no capacity) always go last.
            if (sort.key === "workload" && (left === -1) !== (right === -1)) return left === -1 ? 1 : -1;
            const order = typeof left === "number" && typeof right === "number"
                ? left - right
                : String(left).localeCompare(String(right), locale, { sensitivity: "base" });
            return order * direction || a.name.localeCompare(b.name, locale, { sensitivity: "base" });
        });
    }, [people, sort, locale]);

    const chooseSort = (key: SortKey): void => {
        setSort((current) => (current?.key === key ? { key, descending: !current.descending } : { key, descending: false }));
    };
    const ariaSort = (key: SortKey): "ascending" | "descending" | "none" => {
        if (sort?.key !== key) return "none";
        return sort.descending ? "descending" : "ascending";
    };
    const arrow = (key: SortKey): string => {
        if (sort?.key !== key) return "";
        return sort.descending ? " ▼" : " ▲";
    };

    return (
        <div style={styles.wrap}>
            <table style={styles.table}>
                <thead>
                    <tr>
                        {COLUMNS.map((column) => (
                            <th key={column.key} style={styles.th} aria-sort={ariaSort(column.key)} scope="col">
                                <button type="button" style={styles.sortButton} onClick={() => chooseSort(column.key)}>
                                    {`${getString(column.label)}${arrow(column.key)}`}
                                </button>
                            </th>
                        ))}
                        <th style={styles.thPlain} scope="col">{getString("ColSkills")}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((person) => {
                        const ordered = [
                            ...person.skills.filter((skill) => conditionSkillIds.has(skill.skillId)),
                            ...person.skills.filter((skill) => !conditionSkillIds.has(skill.skillId)),
                        ];
                        const roles = person.roles.map((role) => role.name).join(", ");
                        const unit = person.unitName ?? getString("NoUnit");
                        return (
                            <tr
                                key={person.id}
                                style={styles.row}
                                tabIndex={0}
                                onClick={() => onOpen(person.id)}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") onOpen(person.id);
                                }}
                            >
                                <td style={styles.td}>{person.name}</td>
                                <td style={styles.tdClip} title={roles}>{roles}</td>
                                <td style={styles.td}>{person.category ?? getString("NoCategory")}</td>
                                <td style={styles.tdClip} title={unit}>{unit}</td>
                                <td style={styles.td}>{resourceTypeLabel(person.resourceType, getString)}</td>
                                <td style={styles.td}>{person.skills.length}</td>
                                <td style={styles.tdWorkload}>
                                    <WorkloadBar
                                        workload={person.workload}
                                        threshold={freeCapacityThreshold}
                                        getString={getString}
                                        locale={locale}
                                        compact
                                    />
                                </td>
                                <td style={styles.td}>
                                    <div style={styles.chips}>
                                        {ordered.slice(0, Math.max(SUMMARY_CHIPS, conditionSkillIds.size)).map((skill) => (
                                            <SkillChip
                                                key={skill.skillId}
                                                skill={skill}
                                                highlighted={conditionSkillIds.has(skill.skillId)}
                                                getString={getString}
                                            />
                                        ))}
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};
