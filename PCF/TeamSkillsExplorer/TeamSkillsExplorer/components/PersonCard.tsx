import * as React from "react";
import { Person } from "../data/model";
import { palette } from "./palette";
import { SkillChip } from "./SkillChip";
import { WorkloadBar } from "./WorkloadBar";
import { GetString, fill, initials, resourceTypeLabel } from "./util";

export interface PersonCardProps {
    person: Person;
    /** Skill ids used by the skill conditions: shown first and highlighted. */
    conditionSkillIds: Set<string>;
    getString: GetString;
    locale: string;
    /** Occupancy % from which the workload bar turns amber. */
    freeCapacityThreshold: number;
    onOpen: (id: string) => void;
}

const MAX_CHIPS = 12;

const styles: Record<string, React.CSSProperties> = {
    card: {
        display: "flex", flexDirection: "column", gap: "8px", padding: "12px", boxSizing: "border-box", cursor: "pointer",
        backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px", color: palette.text, minWidth: 0,
    },
    head: { display: "flex", alignItems: "center", gap: "10px", minWidth: 0 },
    avatar: {
        flex: "0 0 auto", width: "36px", height: "36px", borderRadius: "18px", display: "flex", alignItems: "center",
        justifyContent: "center", backgroundColor: palette.navy, color: palette.card, fontSize: "13px", fontWeight: 600,
    },
    name: { margin: 0, fontSize: "14px", fontWeight: 600, color: palette.navy, overflowWrap: "anywhere" },
    headText: { flex: "1 1 auto", minWidth: 0 },
    meta: { margin: 0, fontSize: "12px", color: palette.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    type: { fontSize: "11px", color: palette.textMuted },
    chips: { display: "flex", flexWrap: "wrap", gap: "4px" },
    workload: {
        display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", paddingTop: "6px", fontSize: "12px", color: palette.textMuted,
        borderTop: `1px dashed ${palette.border}`,
    },
};

export const PersonCard: React.FC<PersonCardProps> = ({ person, conditionSkillIds, getString, locale, freeCapacityThreshold, onOpen }) => {
    const separator = getString("MetaSeparator");
    const roles = person.roles.length > 0 ? person.roles.map((role) => role.name).join(", ") : getString("NoRoles");
    const meta = [person.category, person.unitName].filter((part): part is string => !!part).join(separator);
    const ordered = [
        ...person.skills.filter((skill) => conditionSkillIds.has(skill.skillId)),
        ...person.skills.filter((skill) => !conditionSkillIds.has(skill.skillId)),
    ];
    const visible = ordered.slice(0, Math.max(MAX_CHIPS, conditionSkillIds.size));
    const hidden = ordered.length - visible.length;
    return (
        <div
            role="button"
            tabIndex={0}
            style={styles.card}
            aria-label={person.name}
            onClick={() => onOpen(person.id)}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpen(person.id);
                }
            }}
        >
            <div style={styles.head}>
                <div style={styles.avatar} aria-hidden="true">{initials(person.name)}</div>
                <div style={styles.headText}>
                    <h4 style={styles.name}>{person.name}</h4>
                    <p style={styles.meta} title={roles}>{roles}</p>
                    {meta ? <p style={styles.meta} title={meta}>{meta}</p> : null}
                    <span style={styles.type}>{resourceTypeLabel(person.resourceType, getString)}</span>
                </div>
            </div>
            <div style={styles.chips}>
                {visible.map((skill) => (
                    <SkillChip key={skill.skillId} skill={skill} highlighted={conditionSkillIds.has(skill.skillId)} getString={getString} />
                ))}
                {hidden > 0 ? <span style={styles.type}>{fill(getString("MoreSkills"), String(hidden))}</span> : null}
            </div>
            <div style={styles.workload}>
                <span>{getString("WorkloadLabel")}</span>
                <WorkloadBar workload={person.workload} threshold={freeCapacityThreshold} getString={getString} locale={locale} />
            </div>
        </div>
    );
};
