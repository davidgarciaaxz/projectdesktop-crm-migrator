import { Button, Checkbox, Combobox, Option, Select } from "@fluentui/react-components";
import * as React from "react";
import { Person, TeamData } from "../data/model";
import { FilterState, NO_CATEGORY_KEY, NO_UNIT_KEY, countGroup, hasActiveFilters } from "../logic/filters";
import { palette } from "./palette";
import { GetString, fill, resourceTypeLabel } from "./util";

export interface FilterCounts {
    roles: Map<string, number>;
    categories: Map<string, number>;
    unit: Map<string, number>;
    types: Map<string, number>;
}

/** Counters of the panel options (shared by the tabs that show the panel). */
export function buildFilterCounts(people: Person[], filters: FilterState, search: string): FilterCounts {
    return {
        roles: countGroup(people, filters, search, "roles"),
        categories: countGroup(people, filters, search, "categories"),
        unit: countGroup(people, filters, search, "unit"),
        types: countGroup(people, filters, search, "types"),
    };
}

export interface FilterPanelProps {
    data: TeamData;
    filters: FilterState;
    counts: FilterCounts;
    getString: GetString;
    onChange: (filters: FilterState) => void;
}

const styles: Record<string, React.CSSProperties> = {
    panel: {
        display: "flex", flexDirection: "column", gap: "14px", padding: "12px", boxSizing: "border-box", backgroundColor: palette.card,
        border: `1px solid ${palette.border}`, borderRadius: "8px", color: palette.text, minWidth: 0,
    },
    group: { display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 },
    groupTitle: { margin: 0, fontSize: "13px", fontWeight: 600, color: palette.navy },
    scroll: { display: "flex", flexDirection: "column", maxHeight: "200px", overflowY: "auto" },
    chips: { display: "flex", flexWrap: "wrap", gap: "6px" },
    chip: {
        display: "inline-flex", alignItems: "center", gap: "6px", padding: "2px 4px 2px 10px", fontSize: "12px", borderRadius: "12px",
        backgroundColor: palette.soft, color: palette.navy, border: `1px solid ${palette.teal}`,
    },
    chipSelect: {
        maxWidth: "120px", padding: "0 2px", fontSize: "12px", color: palette.navy, backgroundColor: palette.card,
        border: `1px solid ${palette.teal}`, borderRadius: "4px",
    },
    chipRemove: {
        width: "18px", height: "18px", padding: 0, lineHeight: "16px", fontSize: "12px", cursor: "pointer", color: palette.navy,
        backgroundColor: "transparent", border: "none", borderRadius: "9px",
    },
    muted: { fontSize: "12px", color: palette.textMuted },
};

function toggle<T>(list: T[], item: T): T[] {
    return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
}

export const FilterPanel: React.FC<FilterPanelProps> = ({ data, filters, counts, getString, onChange }) => {
    const [query, setQuery] = React.useState("");
    // Condition whose level selector receives the focus once it is rendered (the one that has just been added).
    const [focusSkillId, setFocusSkillId] = React.useState<string | null>(null);
    const levelSelects = React.useRef(new Map<string, HTMLSelectElement>());

    React.useEffect(() => {
        const select = focusSkillId === null ? undefined : levelSelects.current.get(focusSkillId);
        if (!select) return;
        // Deferred so the focus is not taken back by the combobox that has just closed.
        window.setTimeout(() => select.focus(), 0);
        setFocusSkillId(null);
    }, [focusSkillId, filters.skills]);

    const levelLabel = (value: number): string => {
        const option = data.levels.find((level) => level.value === value);
        return option ? `${value} · ${option.name}` : String(value);
    };
    const skillName = (skillId: string): string => data.skills.find((skill) => skill.id === skillId)?.name ?? "";
    /** Levels offered by a condition: the real ones plus its current value when it no longer exists in the rating values. */
    const levelValues = (current: number | null): number[] => {
        const values = data.levels.map((level) => level.value);
        return current !== null && !values.includes(current) ? [...values, current].sort((a, b) => a - b) : values;
    };
    const changeLevel = (skillId: string, minLevel: number | null): void => {
        onChange({ ...filters, skills: filters.skills.map((item) => (item.skillId === skillId ? { ...item, minLevel } : item)) });
    };

    const chosen = new Set(filters.skills.map((condition) => condition.skillId));
    const needle = query.trim().toLowerCase();
    const skillOptions = data.skills.filter((skill) => !chosen.has(skill.id) && skill.name.toLowerCase().includes(needle));
    const count = (map: Map<string, number>, key: string): number => map.get(key) ?? 0;
    const clearFilters = (): void => onChange({ ...filters, roles: [], skills: [], categories: [], unit: "", types: [], onlyFreeCapacity: false });

    const checkboxes = (
        items: { key: string; label: string }[],
        selected: string[],
        map: Map<string, number>,
        apply: (next: string[]) => void,
    ): React.ReactNode => (
        <div style={styles.scroll}>
            {items.map((item) => (
                <Checkbox
                    key={item.key}
                    label={`${item.label} (${count(map, item.key)})`}
                    checked={selected.includes(item.key)}
                    onChange={() => apply(toggle(selected, item.key))}
                />
            ))}
        </div>
    );

    const categoryItems = [
        ...data.categories.map((code) => ({ key: code, label: code })),
        { key: NO_CATEGORY_KEY, label: getString("NoCategory") },
    ];
    const typeItems = data.resourceTypes.map((type) => ({ key: String(type), label: resourceTypeLabel(type, getString) }));

    return (
        <aside style={styles.panel} aria-label={getString("FiltersTitle")}>
            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterRole")}</h3>
                {data.roles.length === 0 ? <span style={styles.muted}>{getString("NoRolesAvailable")}</span> : checkboxes(
                    data.roles.map((role) => ({ key: role.id, label: role.name })),
                    filters.roles,
                    counts.roles,
                    (next) => onChange({ ...filters, roles: next }),
                )}
            </div>

            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterSkills")}</h3>
                {filters.skills.length > 0 ? (
                    <div style={styles.chips}>
                        {filters.skills.map((condition) => {
                            const name = skillName(condition.skillId);
                            const label = fill(getString("RemoveCondition"), name);
                            return (
                                <span key={condition.skillId} style={styles.chip}>
                                    {name}
                                    <select
                                        ref={(element) => {
                                            if (element) levelSelects.current.set(condition.skillId, element);
                                            else levelSelects.current.delete(condition.skillId);
                                        }}
                                        style={styles.chipSelect}
                                        aria-label={fill(getString("ConditionLevelLabel"), name)}
                                        title={fill(getString("ConditionLevelLabel"), name)}
                                        value={condition.minLevel === null ? "" : String(condition.minLevel)}
                                        onChange={(event) => changeLevel(condition.skillId, event.target.value === "" ? null : Number(event.target.value))}
                                    >
                                        <option value="">{getString("AnyLevel")}</option>
                                        {levelValues(condition.minLevel).map((value) => <option key={value} value={String(value)}>{levelLabel(value)}</option>)}
                                    </select>
                                    <button
                                        type="button"
                                        style={styles.chipRemove}
                                        aria-label={label}
                                        title={label}
                                        onClick={() => onChange({
                                            ...filters,
                                            skills: filters.skills.filter((item) => item.skillId !== condition.skillId),
                                        })}
                                    >
                                        {"✕"}
                                    </button>
                                </span>
                            );
                        })}
                    </div>
                ) : null}
                {data.skills.length === 0 ? <span style={styles.muted}>{getString("NoSkillsAvailable")}</span> : (
                    (
                        <Combobox
                            aria-label={getString("AddSkill")}
                            placeholder={getString("AddSkill")}
                            value={query}
                            selectedOptions={[]}
                            onChange={(event) => setQuery(event.target.value)}
                            onOpenChange={(_, change) => {
                                if (!change.open) setQuery("");
                            }}
                            onOptionSelect={(_, selection) => {
                                if (selection.optionValue) {
                                    onChange({ ...filters, skills: [...filters.skills, { skillId: selection.optionValue, minLevel: null }] });
                                    setFocusSkillId(selection.optionValue);
                                }
                                setQuery("");
                            }}
                        >
                            {skillOptions.length === 0 ? (
                                <Option value="" text="" disabled>{getString("NoSkillMatch")}</Option>
                            ) : skillOptions.map((skill) => <Option key={skill.id} value={skill.id} text={skill.name}>{skill.name}</Option>)}
                        </Combobox>
                    )
                )}
            </div>

            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterCategory")}</h3>
                {checkboxes(categoryItems, filters.categories, counts.categories, (next) => onChange({ ...filters, categories: next }))}
            </div>

            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterUnit")}</h3>
                <Select
                    aria-label={getString("FilterUnit")}
                    value={filters.unit}
                    onChange={(_, selection) => onChange({ ...filters, unit: selection.value })}
                >
                    <option value="">{getString("AllUnits")}</option>
                    {data.units.map((unit) => <option key={unit.id} value={unit.id}>{`${unit.name} (${count(counts.unit, unit.id)})`}</option>)}
                    <option value={NO_UNIT_KEY}>{`${getString("NoUnit")} (${count(counts.unit, NO_UNIT_KEY)})`}</option>
                </Select>
            </div>

            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterType")}</h3>
                {checkboxes(
                    typeItems,
                    filters.types.map(String),
                    counts.types,
                    (next) => onChange({ ...filters, types: next.map(Number) }),
                )}
            </div>

            <div style={styles.group}>
                <h3 style={styles.groupTitle}>{getString("FilterWorkload")}</h3>
                <div title={fill(getString("FilterFreeCapacityTip"), String(filters.freeCapacityThreshold))}>
                    <Checkbox
                        label={fill(getString("FilterFreeCapacity"), String(filters.freeCapacityThreshold))}
                        checked={filters.onlyFreeCapacity}
                        onChange={() => onChange({ ...filters, onlyFreeCapacity: !filters.onlyFreeCapacity })}
                    />
                </div>
            </div>

            <Button appearance="secondary" disabled={!hasActiveFilters(filters)} onClick={clearFilters}>
                {getString("ClearFilters")}
            </Button>
        </aside>
    );
};
