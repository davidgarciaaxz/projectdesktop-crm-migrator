import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import * as React from "react";
import { TeamData } from "../data/model";
import { FilterState, hasActiveFilters, matchesFilters, sortPeople } from "../logic/filters";
import { FilterPanel, buildFilterCounts } from "./FilterPanel";
import { PersonCard } from "./PersonCard";
import { PersonTable } from "./PersonTable";
import { palette } from "./palette";
import { GetString, fill } from "./util";

export type DirectoryView = "cards" | "list";

export interface DirectoryTabProps {
    data: TeamData;
    filters: FilterState;
    search: string;
    view: DirectoryView;
    getString: GetString;
    locale: string;
    /** Narrow container: the filter panel is folded and opened from the top bar. */
    narrow: boolean;
    filtersOpen: boolean;
    onFiltersChange: (filters: FilterState) => void;
    onClearSearch: () => void;
    onOpen: (id: string) => void;
}

const styles: Record<string, React.CSSProperties> = {
    root: { display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 },
    layout: { display: "flex", gap: "12px", alignItems: "flex-start", minWidth: 0 },
    side: { flex: "0 0 260px", width: "260px", minWidth: 0 },
    sideNarrow: { width: "100%" },
    main: { flex: "1 1 auto", display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 },
    header: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "12px", color: palette.text },
    count: { margin: 0, fontSize: "14px", fontWeight: 600, color: palette.navy },
    excluded: { fontSize: "12px", color: palette.textMuted },
    grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "10px" },
    empty: {
        display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "10px", padding: "16px", color: palette.text,
        backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px",
    },
};

export const DirectoryTab: React.FC<DirectoryTabProps> = ({
    data, filters, search, view, getString, locale, narrow, filtersOpen, onFiltersChange, onClearSearch, onOpen,
}) => {
    const visible = React.useMemo(
        () => sortPeople(data.people.filter((person) => matchesFilters(person, filters, search)), filters, locale),
        [data.people, filters, search, locale],
    );
    const counts = React.useMemo(() => buildFilterCounts(data.people, filters, search), [data.people, filters, search]);
    const conditionSkillIds = React.useMemo(() => new Set(filters.skills.map((condition) => condition.skillId)), [filters.skills]);

    const clearAll = (): void => {
        onFiltersChange({ ...filters, roles: [], skills: [], categories: [], unit: "", types: [], onlyFreeCapacity: false });
        onClearSearch();
    };
    const showPanel = !narrow || filtersOpen;
    const countText = fill(getString(visible.length === 1 ? "ResourceCountOne" : "ResourceCountMany"), String(visible.length));
    const excludedText = fill(getString(data.genericExcluded === 1 ? "GenericExcludedOne" : "GenericExcludedMany"), String(data.genericExcluded));
    const hasFilterOrSearch = hasActiveFilters(filters) || search.trim() !== "";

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
                        {visible.length === 0 ? (
                            <div style={styles.empty}>
                                <span>{getString("NoMatch")}</span>
                                {hasFilterOrSearch ? <Button appearance="primary" onClick={clearAll}>{getString("ClearFilters")}</Button> : null}
                            </div>
                        ) : view === "cards" ? (
                            <div style={styles.grid}>
                                {visible.map((person) => (
                                    <PersonCard
                                        key={person.id}
                                        person={person}
                                        conditionSkillIds={conditionSkillIds}
                                        getString={getString}
                                        locale={locale}
                                        freeCapacityThreshold={filters.freeCapacityThreshold}
                                        onOpen={onOpen}
                                    />
                                ))}
                            </div>
                        ) : (
                            <PersonTable
                                people={visible}
                                conditionSkillIds={conditionSkillIds}
                                getString={getString}
                                locale={locale}
                                freeCapacityThreshold={filters.freeCapacityThreshold}
                                onOpen={onOpen}
                            />
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
