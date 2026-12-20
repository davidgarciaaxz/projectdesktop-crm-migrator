import {
    Button, Checkbox, Input, MessageBar, MessageBarBody, Popover, PopoverSurface, PopoverTrigger,
} from "@fluentui/react-components";
import * as React from "react";
import { Skill, TeamData } from "../data/model";
import { FilterState, hasActiveFilters, matchesFilters } from "../logic/filters";
import {
    MatrixMode, MatrixPrefs, buildColumns, buildLookup, buildRows, countExperts, distinctLevels, expertLabel, expertTone, parseMatrixPrefs,
    sanitizeColumns,
} from "../logic/matrix";
import { FilterPanel, buildFilterCounts } from "./FilterPanel";
import { EXPERT_TONES, NO_LEVEL_TONE, palette } from "./palette";
import { GetString, fill, readStored, toneColors, writeStored } from "./util";

export interface MatrixTabProps {
    data: TeamData;
    filters: FilterState;
    search: string;
    getString: GetString;
    locale: string;
    /** Minimum rating value that counts a person as an expert. */
    expertLevel: number;
    /** Narrow container: the filter panel is folded and opened from the top bar. */
    narrow: boolean;
    filtersOpen: boolean;
    /** Allocated height of the control, used to limit the height of the table (0 = unknown). */
    height: number;
    onFiltersChange: (filters: FilterState) => void;
    onClearSearch: () => void;
    onOpen: (id: string) => void;
}

const MATRIX_KEY = "axz_tse_matrix";
const NAME_WIDTH = 200;
const CATEGORY_WIDTH = 84;
const CELL_WIDTH = 36;
const HEADER_HEIGHT = 150;
const HEADER_TEXT_MAX = 118;
const RISK_BACKGROUND = "#FDE7E9";
const RISK_BORDER = "#A4262C";
const EDGE = `1px solid ${palette.border}`;

const styles: Record<string, React.CSSProperties> = {
    root: { display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 },
    layout: { display: "flex", gap: "12px", alignItems: "flex-start", minWidth: 0 },
    side: { flex: "0 0 260px", width: "260px", minWidth: 0 },
    sideNarrow: { width: "100%" },
    main: { flex: "1 1 auto", display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 },
    header: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "12px", color: palette.text },
    count: { margin: 0, fontSize: "14px", fontWeight: 600, color: palette.navy },
    excluded: { fontSize: "12px", color: palette.textMuted },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" },
    group: { display: "flex", gap: "8px" },
    empty: {
        display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "10px", padding: "16px", color: palette.text,
        backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px",
    },
    scroller: { overflow: "auto", backgroundColor: palette.card, border: EDGE, borderRadius: "8px" },
    table: { borderCollapse: "separate", borderSpacing: 0, fontSize: "12px", color: palette.text },
    th: { position: "sticky", top: 0, zIndex: 2, height: `${HEADER_HEIGHT}px`, padding: 0, backgroundColor: palette.headerBg, borderBottom: EDGE },
    thSkill: { width: `${CELL_WIDTH}px`, minWidth: `${CELL_WIDTH}px`, borderRight: EDGE, verticalAlign: "bottom" },
    thFixed: {
        position: "sticky", top: 0, zIndex: 4, height: `${HEADER_HEIGHT}px`, padding: "0 8px 6px", textAlign: "left", verticalAlign: "bottom",
        backgroundColor: palette.headerBg, borderBottom: EDGE, color: palette.navy, fontWeight: 600,
    },
    headButton: {
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", gap: "2px", width: "100%",
        height: `${HEADER_HEIGHT}px`, padding: "4px 0", cursor: "pointer", color: palette.navy, backgroundColor: "transparent", border: "none",
    },
    headText: {
        writingMode: "vertical-rl", transform: "rotate(180deg)", maxHeight: `${HEADER_TEXT_MAX}px`, overflow: "hidden",
        textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "12px", fontWeight: 600,
    },
    sortMark: { fontSize: "10px", lineHeight: "12px", minHeight: "12px" },
    nameCell: {
        position: "sticky", left: 0, zIndex: 1, width: `${NAME_WIDTH}px`, minWidth: `${NAME_WIDTH}px`, maxWidth: `${NAME_WIDTH}px`, padding: 0,
        backgroundColor: palette.card, borderBottom: EDGE, borderRight: EDGE,
    },
    nameButton: {
        display: "block", width: "100%", padding: "4px 8px", textAlign: "left", cursor: "pointer", color: palette.navy, fontSize: "12px",
        fontWeight: 600, backgroundColor: "transparent", border: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    },
    categoryCell: {
        position: "sticky", left: `${NAME_WIDTH}px`, zIndex: 1, width: `${CATEGORY_WIDTH}px`, minWidth: `${CATEGORY_WIDTH}px`,
        maxWidth: `${CATEGORY_WIDTH}px`, padding: "4px 8px", backgroundColor: palette.card, borderBottom: EDGE, borderRight: EDGE,
        color: palette.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    },
    cell: {
        width: `${CELL_WIDTH}px`, minWidth: `${CELL_WIDTH}px`, height: "26px", padding: 0, textAlign: "center", cursor: "pointer",
        borderBottom: EDGE, borderRight: EDGE, fontWeight: 600,
    },
    groupLeft: {
        position: "sticky", left: 0, zIndex: 1, padding: "4px 8px", fontWeight: 600, color: palette.navy, backgroundColor: palette.soft,
        borderBottom: EDGE, whiteSpace: "nowrap",
    },
    groupRest: { backgroundColor: palette.soft, borderBottom: EDGE },
    footLabel: {
        position: "sticky", left: 0, bottom: 0, zIndex: 3, padding: "6px 8px", fontWeight: 600, color: palette.navy,
        backgroundColor: palette.headerBg, borderTop: `2px solid ${palette.navy}`, whiteSpace: "nowrap",
    },
    footCell: {
        position: "sticky", bottom: 0, zIndex: 2, textAlign: "center", fontWeight: 700, padding: "6px 0", borderTop: `2px solid ${palette.navy}`,
        borderRight: EDGE,
    },
    legend: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", fontSize: "12px", color: palette.text },
    legendTitle: { fontWeight: 600, color: palette.navy },
    legendItem: { display: "inline-flex", alignItems: "center", gap: "5px" },
    swatch: { display: "inline-block", width: "14px", height: "14px", borderRadius: "3px", border: `1px solid ${palette.border}` },
    pickerSurface: { display: "flex", flexDirection: "column", gap: "8px", width: "280px", padding: "12px" },
    pickerList: { display: "flex", flexDirection: "column", maxHeight: "260px", overflowY: "auto" },
    muted: { fontSize: "12px", color: palette.textMuted },
};

interface SkillPickerProps {
    skills: Skill[];
    /** Ids of the skills currently shown as columns. */
    shown: Set<string>;
    /** Skills of the filter conditions: always shown. */
    locked: Set<string>;
    getString: GetString;
    /** Null = all skills. */
    onChange: (columns: string[] | null) => void;
}

const SkillPicker: React.FC<SkillPickerProps> = ({ skills, shown, locked, getString, onChange }) => {
    const [query, setQuery] = React.useState("");
    const needle = query.trim().toLowerCase();
    const matching = skills.filter((skill) => skill.name.toLowerCase().includes(needle));
    const apply = (ids: Set<string>): void => onChange(ids.size >= skills.length ? null : Array.from(ids));
    const toggleSkill = (id: string): void => {
        const next = new Set(shown);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        apply(next);
    };
    const selectMatching = (): void => apply(new Set([...shown, ...matching.map((skill) => skill.id)]));
    const clearMatching = (): void => apply(new Set(Array.from(shown).filter((id) => !matching.some((skill) => skill.id === id))));

    return (
        <Popover positioning="below-start" onOpenChange={(_, change) => {
            if (!change.open) setQuery("");
        }}>
            <PopoverTrigger disableButtonEnhancement>
                <Button aria-haspopup="dialog">{`${fill(getString("MatrixSkillsButton"), String(shown.size))} ▾`}</Button>
            </PopoverTrigger>
            <PopoverSurface aria-label={getString("MatrixSkillsLabel")}>
                <div style={styles.pickerSurface}>
                    <Input
                        type="search"
                        aria-label={getString("MatrixSkillsSearch")}
                        placeholder={getString("MatrixSkillsSearch")}
                        value={query}
                        onChange={(_, change) => setQuery(change.value)}
                    />
                    <div style={styles.group}>
                        <Button size="small" onClick={selectMatching}>{getString("MatrixSelectAll")}</Button>
                        <Button size="small" onClick={clearMatching}>{getString("MatrixClear")}</Button>
                    </div>
                    <div style={styles.pickerList}>
                        {matching.length === 0 ? <span style={styles.muted}>{getString("NoSkillMatch")}</span> : matching.map((skill) => (
                            <Checkbox
                                key={skill.id}
                                label={`${skill.isCertification ? "★ " : ""}${skill.name}`}
                                checked={shown.has(skill.id) || locked.has(skill.id)}
                                disabled={locked.has(skill.id)}
                                onChange={() => toggleSkill(skill.id)}
                            />
                        ))}
                    </div>
                </div>
            </PopoverSurface>
        </Popover>
    );
};

export const MatrixTab: React.FC<MatrixTabProps> = ({
    data, filters, search, getString, locale, expertLevel, narrow, filtersOpen, height, onFiltersChange, onClearSearch, onOpen,
}) => {
    const [prefs, setPrefs] = React.useState<MatrixPrefs>(() => parseMatrixPrefs(readStored(MATRIX_KEY)));
    const [sortSkillId, setSortSkillId] = React.useState<string | null>(null);

    const updatePrefs = (next: MatrixPrefs): void => {
        setPrefs(next);
        writeStored(MATRIX_KEY, JSON.stringify(next));
    };

    const visible = React.useMemo(() => data.people.filter((person) => matchesFilters(person, filters, search)), [data.people, filters, search]);
    const counts = React.useMemo(() => buildFilterCounts(data.people, filters, search), [data.people, filters, search]);
    const lookup = React.useMemo(() => buildLookup(data.people), [data.people]);
    const conditionIds = React.useMemo(() => filters.skills.map((condition) => condition.skillId), [filters.skills]);
    const selectedColumns = React.useMemo(() => sanitizeColumns(prefs.columns, data.skills), [prefs.columns, data.skills]);
    const columns = React.useMemo(() => buildColumns(data.skills, selectedColumns, conditionIds), [data.skills, selectedColumns, conditionIds]);
    const activeSort = sortSkillId !== null && columns.some((skill) => skill.id === sortSkillId) ? sortSkillId : null;
    const rows = React.useMemo(
        () => buildRows(visible, lookup, prefs.mode, activeSort, locale),
        [visible, lookup, prefs.mode, activeSort, locale],
    );
    const experts = React.useMemo(() => countExperts(visible, columns.map((skill) => skill.id), expertLevel), [visible, columns, expertLevel]);
    const legend = React.useMemo(() => distinctLevels(data.people), [data.people]);

    const separator = getString("MetaSeparator");
    const dash = getString("Dash");
    const expertText = expertLabel(expertLevel, data.levels, separator);
    const riskIds = new Set(prefs.highlightRisk ? columns.filter((skill) => (experts.get(skill.id) ?? 0) <= 1).map((skill) => skill.id) : []);
    const shownIds = new Set(columns.map((skill) => skill.id));
    const lockedIds = new Set(conditionIds);

    const clearAll = (): void => {
        onFiltersChange({ ...filters, roles: [], skills: [], categories: [], unit: "", types: [] });
        onClearSearch();
    };
    const modeButton = (mode: MatrixMode, labelKey: string): React.ReactNode => (
        <Button
            appearance={prefs.mode === mode ? "primary" : "secondary"}
            aria-pressed={prefs.mode === mode}
            onClick={() => updatePrefs({ ...prefs, mode })}
        >
            {getString(labelKey)}
        </Button>
    );
    const showPanel = !narrow || filtersOpen;
    const countText = fill(getString(visible.length === 1 ? "ResourceCountOne" : "ResourceCountMany"), String(visible.length));
    const excludedText = fill(getString(data.genericExcluded === 1 ? "GenericExcludedOne" : "GenericExcludedMany"), String(data.genericExcluded));
    const hasFilterOrSearch = hasActiveFilters(filters) || search.trim() !== "";
    const scrollerStyle: React.CSSProperties = { ...styles.scroller, maxHeight: height > 0 ? `${Math.max(320, height - 190)}px` : "70vh" };

    const renderTable = (): React.ReactNode => (
        <div style={scrollerStyle}>
            <table style={styles.table} aria-label={getString("TabMatrix")}>
                <thead>
                    <tr>
                        <th scope="col" style={{ ...styles.thFixed, left: 0, zIndex: 5, width: `${NAME_WIDTH}px`, minWidth: `${NAME_WIDTH}px` }}>
                            {getString("ColName")}
                        </th>
                        <th
                            scope="col"
                            style={{ ...styles.thFixed, left: `${NAME_WIDTH}px`, zIndex: 5, width: `${CATEGORY_WIDTH}px`, minWidth: `${CATEGORY_WIDTH}px` }}
                        >
                            {getString("ColCategory")}
                        </th>
                        {columns.map((skill) => {
                            const sorted = activeSort === skill.id;
                            const risk = riskIds.has(skill.id);
                            const tip = fill(getString("MatrixHeaderTooltip"), `${skill.isCertification ? "★ " : ""}${skill.name}`);
                            const thStyle: React.CSSProperties = {
                                ...styles.th, ...styles.thSkill, ...(risk ? { backgroundColor: RISK_BACKGROUND, color: RISK_BORDER } : null),
                            };
                            return (
                                <th key={skill.id} scope="col" style={thStyle} aria-sort={sorted ? "descending" : "none"}>
                                    <button
                                        type="button"
                                        style={{ ...styles.headButton, color: risk ? RISK_BORDER : palette.navy }}
                                        title={tip}
                                        aria-label={tip}
                                        onClick={() => setSortSkillId(sorted ? null : skill.id)}
                                    >
                                        <span style={styles.sortMark} aria-hidden="true">{sorted ? "▼" : ""}</span>
                                        <span style={styles.headText}>{`${skill.isCertification ? "★ " : ""}${skill.name}`}</span>
                                    </button>
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        if (row.kind === "group") {
                            const label = fill(getString("MatrixGroupHeader"), row.roleName ?? getString("MatrixNoRole"), String(row.count));
                            return (
                                <tr key={row.key}>
                                    <td colSpan={2} style={styles.groupLeft}>{label}</td>
                                    <td colSpan={columns.length} style={styles.groupRest} />
                                </tr>
                            );
                        }
                        const person = row.person;
                        const own = lookup.get(person.id);
                        return (
                            <tr key={row.key}>
                                <td style={styles.nameCell}>
                                    <button type="button" style={styles.nameButton} title={person.name} onClick={() => onOpen(person.id)}>
                                        {person.name}
                                    </button>
                                </td>
                                <td style={styles.categoryCell} title={person.category ?? undefined}>{person.category ?? dash}</td>
                                {columns.map((skill) => {
                                    const assignment = own?.get(skill.id);
                                    if (!assignment) {
                                        const risky = riskIds.has(skill.id);
                                        const emptyStyle: React.CSSProperties = risky ? { ...styles.cell, backgroundColor: RISK_BACKGROUND } : styles.cell;
                                        return <td key={skill.id} style={emptyStyle} onClick={() => onOpen(person.id)} />;
                                    }
                                    const level = assignment.level;
                                    const tone = level ? toneColors(level) : NO_LEVEL_TONE;
                                    const tip = level
                                        ? fill(getString("MatrixCellTooltip"), person.name, skill.name, level.name, String(level.value), String(level.max))
                                        : fill(getString("MatrixCellTooltipNoLevel"), person.name, skill.name);
                                    return (
                                        <td
                                            key={skill.id}
                                            style={{ ...styles.cell, backgroundColor: tone.background, color: tone.color }}
                                            title={tip}
                                            onClick={() => onOpen(person.id)}
                                        >
                                            {level ? String(level.value) : dash}
                                        </td>
                                    );
                                })}
                            </tr>
                        );
                    })}
                </tbody>
                <tfoot>
                    <tr>
                        <td colSpan={2} style={styles.footLabel}>{fill(getString("MatrixExpertsRow"), expertText)}</td>
                        {columns.map((skill) => {
                            const count = experts.get(skill.id) ?? 0;
                            const tone = EXPERT_TONES[expertTone(count)];
                            const tip = fill(getString("MatrixExpertsTooltip"), skill.name, String(count), expertText);
                            return (
                                <td key={skill.id} style={{ ...styles.footCell, backgroundColor: tone.background, color: tone.color }} title={tip}>
                                    {count}
                                </td>
                            );
                        })}
                    </tr>
                </tfoot>
            </table>
        </div>
    );

    const renderLegend = (): React.ReactNode => (
        <div style={styles.legend}>
            <span style={styles.legendTitle}>{getString("MatrixLegendLevels")}</span>
            {legend.map((entry) => (
                <span key={entry.key} style={styles.legendItem}>
                    <span style={{ ...styles.swatch, backgroundColor: toneColors(entry.level).background }} aria-hidden="true" />
                    {`${entry.value}${separator}${entry.name}`}
                </span>
            ))}
            <span style={styles.legendItem}>
                <span style={{ ...styles.swatch, backgroundColor: NO_LEVEL_TONE.background }} aria-hidden="true" />
                {getString("MatrixLegendNoLevel")}
            </span>
            <span style={styles.legendTitle}>{fill(getString("MatrixLegendExperts"), expertText)}</span>
            <span style={styles.legendItem}>
                <span style={{ ...styles.swatch, backgroundColor: EXPERT_TONES.risk.background }} aria-hidden="true" />
                {getString("MatrixLegendRisk")}
            </span>
            <span style={styles.legendItem}>
                <span style={{ ...styles.swatch, backgroundColor: EXPERT_TONES.watch.background }} aria-hidden="true" />
                {getString("MatrixLegendWatch")}
            </span>
            <span style={styles.legendItem}>
                <span style={{ ...styles.swatch, backgroundColor: EXPERT_TONES.ok.background }} aria-hidden="true" />
                {getString("MatrixLegendOk")}
            </span>
        </div>
    );

    const renderContent = (): React.ReactNode => {
        if (visible.length === 0) {
            return (
                <div style={styles.empty}>
                    <span>{getString("NoMatch")}</span>
                    {hasFilterOrSearch ? <Button appearance="primary" onClick={clearAll}>{getString("ClearFilters")}</Button> : null}
                </div>
            );
        }
        if (data.skills.length === 0) return <div style={styles.empty}>{getString("NoSkillsAvailable")}</div>;
        if (columns.length === 0) return <div style={styles.empty}>{getString("MatrixNoColumns")}</div>;
        return (
            <>
                {renderTable()}
                {renderLegend()}
            </>
        );
    };

    return (
        <div style={styles.root}>
            {!data.hasRoleData && !data.hasSkillData ? (
                <MessageBar intent="warning"><MessageBarBody>{getString("NoTeamDataWarning")}</MessageBarBody></MessageBar>
            ) : null}
            <div style={styles.layout}>
                {showPanel ? (
                    <div style={narrow ? { ...styles.side, ...styles.sideNarrow } : styles.side}>
                        <FilterPanel data={data} filters={filters} counts={counts} getString={getString} onChange={onFiltersChange} />
                    </div>
                ) : null}
                {narrow && filtersOpen ? null : (
                    <div style={styles.main}>
                        <div style={styles.header}>
                            <h2 style={styles.count} aria-live="polite">{countText}</h2>
                            {data.genericExcluded > 0 ? <span style={styles.excluded}>{excludedText}</span> : null}
                        </div>
                        <div style={styles.toolbar}>
                            <div role="group" aria-label={getString("MatrixModeLabel")} style={styles.group}>
                                {modeButton("person", "MatrixModePerson")}
                                {modeButton("role", "MatrixModeRole")}
                            </div>
                            <SkillPicker
                                skills={data.skills}
                                shown={shownIds}
                                locked={lockedIds}
                                getString={getString}
                                onChange={(next) => updatePrefs({ ...prefs, columns: next })}
                            />
                            <Checkbox
                                label={getString("MatrixHighlight")}
                                checked={prefs.highlightRisk}
                                onChange={(_, change) => updatePrefs({ ...prefs, highlightRisk: change.checked === true })}
                            />
                        </div>
                        {renderContent()}
                    </div>
                )}
            </div>
        </div>
    );
};
