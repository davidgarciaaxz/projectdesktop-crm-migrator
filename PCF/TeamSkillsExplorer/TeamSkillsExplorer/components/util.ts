import { LevelValue, SkillAssignment } from "../data/model";
import { LEVEL_TONES, NO_LEVEL_TONE } from "./palette";

export type GetString = (key: string) => string;

/** Replaces {0}, {1}... in a resx text. */
export function fill(template: string, ...values: string[]): string {
    return template.replace(/\{(\d+)\}/g, (match, index: string) => values[Number(index)] ?? match);
}

export function readStored(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

export function writeStored(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Storage can be blocked by the browser; the choice is simply not remembered.
    }
}

const CAPS = "A-Z0-9ÁÉÍÓÚÜÑ";
/** Test prefix as a separate word: all capitals with a hyphen, e.g. "ZZ-TEST" or "ZZ-TEST-". */
const PREFIX_WORD = new RegExp(`^(?=[^-]*-)[${CAPS}-]+$`);
/** Test prefix glued to the first name, e.g. "ZZ-TEST-Ana". */
const PREFIX_GLUED = new RegExp(`^(?:[${CAPS}]+-)+(?=[A-Za-zÀ-ÿ])`);

/** Initials of first name and surname; a leading test prefix such as "ZZ-TEST " is ignored (the shown name is not changed). */
export function initials(name: string): string {
    let words = name.split(/\s+/).filter((word) => word.length > 0);
    while (words.length > 1 && PREFIX_WORD.test(words[0])) words = words.slice(1);
    if (words.length > 0) {
        const glued = words[0].replace(PREFIX_GLUED, "");
        words = glued.length > 0 ? [glued, ...words.slice(1)] : words.slice(1);
    }
    const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? "");
    return letters.join("").toUpperCase();
}

/** Tone (0-4) of a level: its value over the maximum of its own rating model, in five steps. */
export function levelTone(level: LevelValue): number {
    if (level.max <= 0) return 0;
    return Math.min(4, Math.max(0, Math.ceil((level.value / level.max) * 5) - 1));
}

export function toneColors(level: LevelValue | null): { background: string; color: string } {
    return level ? LEVEL_TONES[levelTone(level)] : NO_LEVEL_TONE;
}

/** Tooltip of a skill chip: level name and value over the maximum, or "no level". */
export function skillTooltip(skill: SkillAssignment, getString: GetString): string {
    if (!skill.level) return fill(getString("SkillTooltipNoLevel"), skill.name);
    return fill(getString("SkillTooltip"), skill.name, skill.level.name, String(skill.level.value), String(skill.level.max));
}

export function resourceTypeLabel(type: number, getString: GetString): string {
    const label = getString(`ResType_${type}`);
    return label && label !== `ResType_${type}` ? label : getString("ResType_Other");
}
