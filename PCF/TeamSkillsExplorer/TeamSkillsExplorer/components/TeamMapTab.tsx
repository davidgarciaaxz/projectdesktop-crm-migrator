import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import * as React from "react";
import { TeamData } from "../data/model";
import { FilterState, hasActiveFilters, matchesFilters } from "../logic/filters";
import { expertLabel } from "../logic/matrix";
import {
    buildBubbles, buildCategoryCounts, buildKpis, buildRiskRows, buildRoleBars, buildSkillStats, formatAverage, withCategory, withRole, withSkill,
} from "../logic/teamMap";
import { FilterPanel, buildFilterCounts } from "./FilterPanel";
import { SkillPanel } from "./SkillPanel";
import { EXPERT_TONES, palette } from "./palette";
import { GetString, fill } from "./util";

export interface TeamMapTabProps {
    data: TeamData;
    filters: FilterState;
    search: string;
    getString: GetString;
    locale: string;
    /** Minimum rating value that counts a person as an expert. */
    expertLevel: number;
    /** Narrow container: the filter panel goes above the content instead of beside it. */
    narrow: boolean;
    onFiltersChange: (filters: FilterState) => void;
    /** Applies the filters and opens the directory. */
    onJump: (filters: FilterState) => void;
    onClearSearch: () => void;
    onOpen: (id: string) => void;
}

const CATEGORY_COLORS = [palette.navy, palette.teal, "#7FCFCB", "#B9E3E1"];
const NO_CATEGORY_COLOR = "#C8C6C4";

const styles: Record<string, React.CSSProperties> = {
    root: { display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 },
    layout: { display: "flex", gap: "12px", alignItems: "flex-start", minWidth: 0 },
    layoutNarrow: { flexDirection: "column", alignItems: "stretch" },
    side: { flex: "0 0 260px", width: "260px", minWidth: 0 },
    sideNarrow: { width: "100%", flex: "0 0 auto" },
    main: { flex: "1 1 auto", display: "flex", flexDirection: "column", gap: "12px", minWidth: 0, width: "100%" },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" },
    kpis: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" },
    kpi: {
        display: "flex", flexDirection: "column", gap: "2px", padding: "10px 12px", minWidth: 0, backgroundColor: palette.card,
        border: `1px solid ${palette.border}`, borderRadius: "8px",
    },
    kpiLabel: { fontSize: "12px", fontWeight: 600, color: palette.textMuted },
    kpiValue: { fontSize: "28px", fontWeight: 700, lineHeight: "34px", color: palette.navy },
    kpiHint: { fontSize: "12px", color: palette.textMuted },
    twoCols: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "12px" },
    card: {
        display: "flex", flexDirection: "column", gap: "10px", padding: "12px", minWidth: 0, backgroundColor: palette.card,
        border: `1px solid ${palette.border}`, borderRadius: "8px",
    },
    cardTitle: { margin: 0, fontSize: "14px", fontWeight: 600, color: palette.navy },
    roleRow: {
        display: "grid", gridTemplateColumns: "minmax(80px, 170px) 1fr 32px", alignItems: "center", gap: "8px", width: "100%", padding: "2px 4px",
        textAlign: "left", fontSize: "12px", color: palette.text, backgroundColor: "transparent", border: "none", borderRadius: "4px",
    },
    roleLabel: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    roleTrack: { height: "14px", backgroundColor: palette.soft, borderRadius: "7px", overflow: "hidden" },
    roleFill: { height: "100%", backgroundColor: palette.teal, borderRadius: "7px" },
    roleCount: { fontWeight: 600, textAlign: "right", color: palette.navy },
    stack: { display: "flex", height: "16px", borderRadius: "8px", overflow: "hidden" },
    chips: { display: "flex", flexWrap: "wrap", gap: "6px" },
    chip: {
        display: "inline-flex", alignItems: "center", gap: "6px", padding: "3px 10px", fontSize: "12px", cursor: "pointer", color: palette.navy,
        backgroundColor: palette.soft, border: `1px solid ${palette.teal}`, borderRadius: "12px",
    },
    dot: { display: "inline-block", width: "10px", height: "10px", borderRadius: "5px" },
    bubbles: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" },
    bubble: {
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "1px", padding: "4px", boxSizing: "border-box",
        textAlign: "center", cursor: "pointer", overflow: "hidden", borderRadius: "50%",
    },
    bubbleName: { maxWidth: "100%", overflow: "hidden", fontWeight: 600, wordBreak: "break-word" },
    bubbleMeta: { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    legend: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", fontSize: "12px", color: palette.text },
    legendTitle: { fontWeight: 600, color: palette.navy },
    legendItem: { display: "inline-flex", alignItems: "center", gap: "5px" },
    swatch: { display: "inline-block", width: "14px", height: "14px", borderRadius: "3px" },
    tableScroll: { overflowX: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: "13px", color: palette.text },
    th: {
        padding: "6px 8px", textAlign: "left", fontWeight: 600, color: palette.navy, backgroundColor: palette.headerBg,
        borderBottom: `1px solid ${palette.border}`,
    },
    td: { padding: "6px 8px", borderBottom: `1px solid ${palette.border}` },
    rowButton: {
        padding: 0, cursor: "pointer", textAlign: "left", fontSize: "13px", fontWeight: 600, color: palette.navy,
        backgroundColor: "transparent", border: "none",
    },
    situation: { padding: "1px 8px", fontSize: "12px", fontWeight: 600, borderRadius: "10px", whiteSpace: "nowrap" },
    muted: { fontSize: "12px", color: palette.textMuted },
    empty: {
        display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "10px", padding: "16px", color: palette.text,
        backgroundColor: palette.card, border: `1px solid ${palette.border}`, borderRadius: "8px",
    },
};

export const TeamMapTab: React.FC<TeamMapTabProps> = ({
    data, filters, search, getString, locale, expertLevel, narrow, onFiltersChange, onJump, onClearSearch, onOpen,
}) => {
    // The filter panel is folded by default in this tab.
    const [panelOpen, setPanelOpen] = React.useState(false);
    const [selectedSkillId, setSelectedSkillId] = React.useState<string | null>(null);

    const people = React.useMemo(() => data.people.filter((person) => matchesFilters(person, filters, search)), [data.people, filters, search]);
    const counts = React.useMemo(() => buildFilterCounts(data.people, filters, search), [data.people, filters, search]);
    const stats = React.useMemo(() => buildSkillStats(people, data.catalogue, expertLevel, locale), [people, data.catalogue, expertLevel, locale]);
    const kpis = React.useMemo(() => buildKpis(people, data, stats), [people, data, stats]);
    const roleBars = React.useMemo(() => buildRoleBars(people, getString("MatrixNoRole"), locale), [people, getString, locale]);
    const categoryCounts = React.useMemo(() => buildCategoryCounts(people, data.categories), [people, data.categories]);
    const bubbles = React.useMemo(() => buildBubbles(stats, locale), [stats, locale]);
    const riskRows = React.useMemo(() => buildRiskRows(stats, locale), [stats, locale]);

    const selected = selectedSkillId === null ? null : stats.find((stat) => stat.skill.id === selectedSkillId) ?? null;
    const usedSkillIds = React.useMemo(() => new Set(data.skills.map((skill) => skill.id)), [data.skills]);
    const dash = getString("Dash");
    const expertText = expertLabel(expertLevel, data.levels, getString("MetaSeparator"));
    const hasFilterOrSearch = hasActiveFilters(filters) || search.trim() !== "";
    const maxRole = Math.max(1, ...roleBars.map((bar) => bar.count));

    const clearAll = (): void => {
        onFiltersChange({ ...filters, roles: [], skills: [], categories: [], unit: "", types: [], onlyFreeCapacity: false });
        onClearSearch();
    };
    const closePanel = (): void => setSelectedSkillId(null);
    const showSkill = (minLevel: number | null): void => {
        if (selectedSkillId === null) return;
        closePanel();
        onJump(withSkill(filters, selectedSkillId, minLevel));
    };

    const kpiCard = (key: string, label: string, value: string, hint: string | null, risk = false): React.ReactNode => {
        const cardStyle = { ...styles.kpi, ...(risk ? { backgroundColor: EXPERT_TONES.risk.background } : {}) };
        return (
            <div key={key} style={cardStyle}>
                <span style={styles.kpiLabel}>{label}</span>
                <span style={risk ? { ...styles.kpiValue, color: EXPERT_TONES.risk.color } : styles.kpiValue}>{value}</span>
                {hint ? <span style={styles.kpiHint}>{hint}</span> : null}
            </div>
        );
    };

    const renderSummary = (): React.ReactNode => {
        const excluded = fill(getString(kpis.genericExcluded === 1 ? "GenericExcludedOne" : "GenericExcludedMany"), String(kpis.genericExcluded));
        const workloadValue = kpis.workload === null ? dash : `${kpis.workload} %`;
        const workloadHints = { loading: "WorkloadCalculating", error: "WorkloadUnavailable", none: "WorkloadNoCapacity" };
        const workloadHint = kpis.workloadStatus === "ready"
            ? fill(getString(kpis.workloadAbove === 1 ? "TeamMapKpiAboveOne" : "TeamMapKpiAboveMany"), String(kpis.workloadAbove))
            : getString(workloadHints[kpis.workloadStatus]);
        return (
            <div style={styles.kpis}>
                {kpiCard("resources", getString("TeamMapKpiResources"), String(kpis.resources), kpis.genericExcluded > 0 ? excluded : null)}
                {kpiCard("roles", getString("TeamMapKpiRoles"), String(kpis.roles), null)}
                {kpiCard("skills", getString("TeamMapKpiSkills"), String(kpis.skills), fill(getString("TeamMapKpiCatalogue"), String(kpis.catalogue)))}
                {kpiCard(
                    "risk",
                    getString("TeamMapKpiAtRisk"),
                    String(kpis.atRisk),
                    fill(getString("TeamMapKpiAtRiskHint"), String(expertLevel)),
                    kpis.atRisk > 0,
                )}
                {kpiCard("workload", getString("WorkloadLabel"), workloadValue, workloadHint)}
            </div>
        );
    };

    const renderRoles = (): React.ReactNode => (
        <section style={styles.card}>
            <h3 style={styles.cardTitle}>{getString("TeamMapPeopleByRole")}</h3>
            {roleBars.length === 0 ? <span style={styles.muted}>{getString("NoRolesAvailable")}</span> : (
                <div>
                    {roleBars.map((bar) => {
                        const content = (
                            <>
                                <span style={styles.roleLabel}>{bar.name}</span>
                                <span style={styles.roleTrack} aria-hidden="true">
                                    <span style={{ ...styles.roleFill, display: "block", width: `${(bar.count / maxRole) * 100}%` }} />
                                </span>
                                <span style={styles.roleCount}>{bar.count}</span>
                            </>
                        );
                        const roleId = bar.id;
                        if (roleId === null) return <div key="no-role" style={styles.roleRow}>{content}</div>;
                        return (
                            <button
                                key={roleId}
                                type="button"
                                style={{ ...styles.roleRow, cursor: "pointer" }}
                                title={fill(getString("TeamMapFilterTooltip"), bar.name, String(bar.count))}
                                onClick={() => onJump(withRole(filters, roleId))}
                            >
                                {content}
                            </button>
                        );
                    })}
                </div>
            )}
        </section>
    );

    const renderCategories = (): React.ReactNode => {
        const colorOf = (index: number, code: string | null): string => (code === null ? NO_CATEGORY_COLOR : CATEGORY_COLORS[index % CATEGORY_COLORS.length]);
        return (
            <section style={styles.card}>
                <h3 style={styles.cardTitle}>{getString("FilterCategory")}</h3>
                <div style={styles.stack} aria-hidden="true">
                    {categoryCounts.map((item, index) => (
                        <span key={item.key} style={{ flex: `${item.count} 1 0`, backgroundColor: colorOf(index, item.code) }} />
                    ))}
                </div>
                <div style={styles.chips}>
                    {categoryCounts.map((item, index) => {
                        const label = item.code ?? getString("NoCategory");
                        return (
                            <button
                                key={item.key}
                                type="button"
                                style={styles.chip}
                                title={fill(getString("TeamMapFilterTooltip"), label, String(item.count))}
                                onClick={() => onJump(withCategory(filters, item.key))}
                            >
                                <span style={{ ...styles.dot, backgroundColor: colorOf(index, item.code) }} aria-hidden="true" />
                                {`${label} (${item.count})`}
                            </button>
                        );
                    })}
                </div>
            </section>
        );
    };

    const renderBubbles = (): React.ReactNode => (
        <section style={styles.card}>
            <h3 style={styles.cardTitle}>{getString("TeamMapSkillsTitle")}</h3>
            {bubbles.length === 0 ? <span style={styles.muted}>{getString("NoSkillsAvailable")}</span> : (
                <div style={styles.bubbles}>
                    {bubbles.map(({ stat, size, tone }) => {
                        const count = stat.holders.length;
                        const average = stat.average === null ? dash : formatAverage(stat.average, locale);
                        const meta = fill(getString("TeamMapBubbleText"), String(count), average);
                        const tooltip = fill(getString("TeamMapBubbleTooltip"), stat.skill.name, String(count), String(stat.expertCount), String(expertLevel));
                        const colors = EXPERT_TONES[tone];
                        const bubbleStyle: React.CSSProperties = {
                            ...styles.bubble,
                            width: `${size}px`,
                            height: `${size}px`,
                            fontSize: size < 72 ? "10px" : "12px",
                            backgroundColor: colors.background,
                            color: colors.color,
                            border: `2px solid ${colors.color}`,
                        };
                        const nameStyle: React.CSSProperties = size < 80
                            ? { ...styles.bubbleName, whiteSpace: "nowrap", textOverflow: "ellipsis" }
                            : { ...styles.bubbleName, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" };
                        return (
                            <button
                                key={stat.skill.id}
                                type="button"
                                title={`${tooltip}${getString("MetaSeparator")}${meta}`}
                                aria-label={`${stat.skill.name}. ${meta}`}
                                style={bubbleStyle}
                                onClick={() => setSelectedSkillId(stat.skill.id)}
                            >
                                <span style={nameStyle}>{`${stat.skill.isCertification ? "★ " : ""}${stat.skill.name}`}</span>
                                <span style={styles.bubbleMeta}>{meta}</span>
                            </button>
                        );
                    })}
                </div>
            )}
            <div style={styles.legend}>
                <span style={styles.legendTitle}>{fill(getString("MatrixLegendExperts"), expertText)}</span>
                {(["risk", "watch", "ok"] as const).map((tone) => (
                    <span key={tone} style={styles.legendItem}>
                        <span style={{ ...styles.swatch, backgroundColor: EXPERT_TONES[tone].background, border: `1px solid ${EXPERT_TONES[tone].color}` }} />
                        {getString(tone === "risk" ? "MatrixLegendRisk" : tone === "watch" ? "MatrixLegendWatch" : "MatrixLegendOk")}
                    </span>
                ))}
                <span style={styles.legendItem}>{getString("TeamMapLegendCert")}</span>
            </div>
        </section>
    );

    const renderRisk = (): React.ReactNode => (
        <section style={styles.card}>
            <h3 style={styles.cardTitle}>{getString("TeamMapKpiAtRisk")}</h3>
            {riskRows.length === 0 ? <span style={styles.muted}>{getString("TeamMapAtRiskEmpty")}</span> : (
                <div style={styles.tableScroll}>
                    <table style={styles.table}>
                        <thead>
                            <tr>
                                <th style={styles.th} scope="col">{getString("TeamMapColSkill")}</th>
                                <th style={styles.th} scope="col">{getString("TeamMapColExperts")}</th>
                                <th style={styles.th} scope="col">{getString("TeamMapColSituation")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {riskRows.map((stat) => {
                                const experts = stat.holders.filter((holder) => holder.expert).map((holder) => holder.person.name).join(", ");
                                const tone = stat.expertCount === 0 ? EXPERT_TONES.risk : EXPERT_TONES.watch;
                                return (
                                    <tr key={stat.skill.id} style={{ cursor: "pointer" }} onClick={() => setSelectedSkillId(stat.skill.id)}>
                                        <td style={styles.td}>
                                            <button type="button" style={styles.rowButton}>
                                                {`${stat.skill.isCertification ? "★ " : ""}${stat.skill.name}`}
                                            </button>
                                        </td>
                                        <td style={styles.td}>{experts === "" ? dash : experts}</td>
                                        <td style={styles.td}>
                                            <span style={{ ...styles.situation, backgroundColor: tone.background, color: tone.color }}>
                                                {getString(stat.expertCount === 0 ? "TeamMapNoExpert" : "TeamMapSingleExpert")}
                                            </span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );

    const renderContent = (): React.ReactNode => {
        if (people.length === 0) {
            return (
                <div style={styles.empty}>
                    <span>{getString("NoMatch")}</span>
                    {hasFilterOrSearch ? <Button appearance="primary" onClick={clearAll}>{getString("ClearFilters")}</Button> : null}
                </div>
            );
        }
        return (
            <>
                {renderSummary()}
                <div style={styles.twoCols}>
                    {renderRoles()}
                    {renderCategories()}
                </div>
                {renderBubbles()}
                {renderRisk()}
            </>
        );
    };

    return (
        <div style={styles.root}>
            {!data.hasRoleData && !data.hasSkillData ? (
                <MessageBar intent="warning"><MessageBarBody>{getString("NoTeamDataWarning")}</MessageBarBody></MessageBar>
            ) : null}
            <div style={styles.toolbar}>
                <Button appearance={panelOpen ? "primary" : "secondary"} aria-pressed={panelOpen} onClick={() => setPanelOpen((open) => !open)}>
                    {getString("FiltersToggle")}
                </Button>
            </div>
            <div style={narrow ? { ...styles.layout, ...styles.layoutNarrow } : styles.layout}>
                {panelOpen ? (
                    <div style={narrow ? { ...styles.side, ...styles.sideNarrow } : styles.side}>
                        <FilterPanel data={data} filters={filters} counts={counts} getString={getString} onChange={onFiltersChange} />
                    </div>
                ) : null}
                <div style={styles.main}>{renderContent()}</div>
            </div>
            {selected ? (
                <SkillPanel
                    stat={selected}
                    expertLevel={expertLevel}
                    canFilter={usedSkillIds.has(selected.skill.id)}
                    getString={getString}
                    onClose={closePanel}
                    onShowInDirectory={() => showSkill(null)}
                    onShowExperts={() => showSkill(expertLevel)}
                    onOpenPerson={onOpen}
                />
            ) : null}
        </div>
    );
};
