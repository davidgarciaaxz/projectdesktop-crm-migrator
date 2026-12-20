import * as React from "react";
import { SkillAssignment } from "../data/model";
import { palette } from "./palette";
import { GetString, skillTooltip, toneColors } from "./util";

export interface SkillChipProps {
    skill: SkillAssignment;
    /** Used by a skill condition: shown first and highlighted. */
    highlighted: boolean;
    getString: GetString;
}

const BASE: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: "4px", padding: "1px 8px", borderRadius: "10px", fontSize: "12px",
    lineHeight: "18px", whiteSpace: "nowrap", boxSizing: "border-box",
};

export const SkillChip: React.FC<SkillChipProps> = ({ skill, highlighted, getString }) => {
    const tone = toneColors(skill.level);
    const style: React.CSSProperties = {
        ...BASE,
        backgroundColor: tone.background,
        color: tone.color,
        border: highlighted ? `2px solid ${palette.navy}` : "1px solid transparent",
        fontWeight: highlighted ? 600 : 400,
    };
    const tooltip = skillTooltip(skill, getString);
    return (
        <span style={style} title={tooltip} aria-label={tooltip}>
            {skill.isCertification ? <span aria-hidden="true">{"★"}</span> : null}
            {skill.name}
        </span>
    );
};
