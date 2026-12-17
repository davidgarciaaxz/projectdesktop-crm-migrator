import * as React from "react";
import { Badge, Button, Input, makeStyles, Text, ToggleButton, tokens } from "@fluentui/react-components";
import { buildReview, ReviewLinkRef, ReviewTask, ReviewWarning } from "../proa/review";
import { ProaModel, Translate } from "../proa/types";

export interface ITaskReviewProps {
    t: Translate;
    model: ProaModel;
    onClose: () => void;
}

type FilterId = "all" | "summary" | "milestone" | "warnings" | "notes";

const MAX_ROWS = 1500;
const NARROW_WIDTH = 900;
const INDENT_PX = 16;

const FILTERS: { id: FilterId; key: string }[] = [
    { id: "all", key: "Review_FilterAll" },
    { id: "summary", key: "Review_FilterSummary" },
    { id: "milestone", key: "Review_FilterMilestone" },
    { id: "warnings", key: "Review_FilterWarnings" },
    { id: "notes", key: "Review_FilterNotes" },
];

const WARNING_KEY: Record<ReviewWarning, string> = {
    manyPreds: "Review_WarnManyPreds",
    summaryLink: "Review_WarnSummaryLink",
    lag: "Review_WarnLag",
};

const useStyles = makeStyles({
    root: {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalS,
        width: "100%",
        padding: tokens.spacingVerticalM,
        border: `1px solid ${tokens.colorNeutralStroke2}`,
        borderRadius: tokens.borderRadiusMedium,
        boxSizing: "border-box",
    },
    bar: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalS },
    search: { minWidth: "220px" },
    body: { display: "flex", gap: tokens.spacingHorizontalM, alignItems: "flex-start" },
    bodyNarrow: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM },
    tableWrap: { flex: 1, minWidth: 0, width: "100%", maxHeight: "520px", overflow: "auto" },
    table: { width: "100%", borderCollapse: "collapse", fontSize: tokens.fontSizeBase200 },
    th: {
        position: "sticky",
        top: 0,
        zIndex: 1,
        textAlign: "left",
        padding: "4px 8px",
        backgroundColor: tokens.colorNeutralBackground3,
        borderBottom: `1px solid ${tokens.colorNeutralStroke1}`,
        fontWeight: tokens.fontWeightSemibold,
        whiteSpace: "nowrap",
    },
    td: {
        padding: "3px 8px",
        borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
        verticalAlign: "middle",
    },
    row: { cursor: "pointer", ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover } },
    selected: { backgroundColor: tokens.colorNeutralBackground1Selected },
    bold: { fontWeight: tokens.fontWeightSemibold },
    toggle: {
        display: "inline-block",
        width: "16px",
        cursor: "pointer",
        background: "none",
        border: "none",
        padding: 0,
        color: tokens.colorNeutralForeground2,
    },
    spacer: { display: "inline-block", width: "16px" },
    warnings: { display: "flex", flexWrap: "wrap", gap: "4px" },
    detail: {
        width: "340px",
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacingVerticalS,
        padding: tokens.spacingVerticalM,
        border: `1px solid ${tokens.colorNeutralStroke2}`,
        borderRadius: tokens.borderRadiusMedium,
        backgroundColor: tokens.colorNeutralBackground2,
        boxSizing: "border-box",
    },
    detailNarrow: { width: "100%" },
    linkList: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" },
    linkButton: {
        background: "none",
        border: "none",
        padding: "2px 0",
        textAlign: "left",
        cursor: "pointer",
        color: tokens.colorBrandForeground1,
        fontSize: tokens.fontSizeBase200,
        fontFamily: "inherit",
        ":hover": { textDecoration: "underline" },
    },
    notes: {
        whiteSpace: "pre-wrap",
        maxHeight: "200px",
        overflow: "auto",
        fontSize: tokens.fontSizeBase200,
        padding: tokens.spacingVerticalXS,
        backgroundColor: tokens.colorNeutralBackground1,
        border: `1px solid ${tokens.colorNeutralStroke2}`,
        borderRadius: tokens.borderRadiusSmall,
    },
    empty: { padding: tokens.spacingVerticalM, textAlign: "center" },
});

function normalize(text: string): string {
    return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function typeKey(task: ReviewTask): string {
    if (task.summary) return "Review_TypeSummary";
    return task.milestone ? "Review_TypeMilestone" : "Review_TypeTask";
}

function matchesFilter(task: ReviewTask, filter: FilterId): boolean {
    switch (filter) {
        case "summary":
            return task.summary;
        case "milestone":
            return task.milestone;
        case "warnings":
            return task.warnings.length > 0;
        case "notes":
            return task.hasNotes;
        default:
            return true;
    }
}

const NotesDot: React.FC = () => (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <circle cx="5" cy="5" r="4" fill={tokens.colorBrandForeground1} />
    </svg>
);

export const TaskReview: React.FC<ITaskReviewProps> = ({ t, model, onClose }) => {
    const styles = useStyles();
    const locale = t("Review_Locale");
    const review = React.useMemo(() => buildReview(model), [model]);
    const searchIndex = React.useMemo(() => {
        const map = new Map<string, string>();
        review.rows.forEach((r) => map.set(r.uid, normalize(`${r.wbs} ${r.name}`)));
        return map;
    }, [review]);
    const counts = React.useMemo(() => {
        const result: Record<FilterId, number> = { all: 0, summary: 0, milestone: 0, warnings: 0, notes: 0 };
        review.rows.forEach((r) => {
            (Object.keys(result) as FilterId[]).forEach((id) => {
                if (matchesFilter(r, id)) result[id]++;
            });
        });
        return result;
    }, [review]);

    const [query, setQuery] = React.useState("");
    const [filter, setFilter] = React.useState<FilterId>("all");
    const [open, setOpen] = React.useState<Set<string>>(() => new Set(review.rows.filter((r) => r.level === 1).map((r) => r.uid)));
    const [selectedUid, setSelectedUid] = React.useState<string | null>(null);
    const [scrollUid, setScrollUid] = React.useState<string | null>(null);
    const [width, setWidth] = React.useState<number>(NARROW_WIDTH);
    const rootRef = React.useRef<HTMLDivElement>(null);
    const rowRefs = React.useRef(new Map<string, HTMLTableRowElement>());

    React.useEffect(() => {
        const el = rootRef.current;
        if (!el) return undefined;
        setWidth(el.clientWidth);
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver((entries) => {
            if (entries.length) setWidth(entries[0].contentRect.width);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const text = normalize(query.trim());
    const treeMode = filter === "all" && text === "";

    const visible = React.useMemo(() => {
        if (!treeMode) {
            return review.rows.filter((r) => matchesFilter(r, filter) && (text === "" || (searchIndex.get(r.uid) ?? "").includes(text)));
        }
        const shown = new Set<string>();
        const result: ReviewTask[] = [];
        review.rows.forEach((r) => {
            const show = r.parentUid === null || (shown.has(r.parentUid) && open.has(r.parentUid));
            if (!show) return;
            shown.add(r.uid);
            result.push(r);
        });
        return result;
    }, [review, treeMode, filter, text, open, searchIndex]);

    React.useEffect(() => {
        if (!scrollUid) return;
        rowRefs.current.get(scrollUid)?.scrollIntoView({ block: "nearest" });
        setScrollUid(null);
    }, [scrollUid, visible]);

    const fmt = (n: number, decimals = 0): string =>
        n.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

    const toggleNode = (uid: string): void =>
        setOpen((prev) => {
            const next = new Set(prev);
            if (!next.delete(uid)) next.add(uid);
            return next;
        });

    const setAll = (expand: boolean): void => {
        setFilter("all");
        setQuery("");
        setOpen(expand ? new Set(review.rows.filter((r) => r.summary).map((r) => r.uid)) : new Set());
    };

    const selectTask = (uid: string): void => {
        const target = review.byUid.get(uid);
        if (!target) return;
        setSelectedUid(uid);
        if (treeMode) {
            setOpen((prev) => {
                const next = new Set(prev);
                let parent = target.parentUid;
                while (parent !== null) {
                    next.add(parent);
                    parent = review.byUid.get(parent)?.parentUid ?? null;
                }
                return next;
            });
        }
        setScrollUid(uid);
    };

    const selected = selectedUid ? review.byUid.get(selectedUid) : undefined;
    const shownRows = visible.length > MAX_ROWS ? visible.slice(0, MAX_ROWS) : visible;
    const narrow = width < NARROW_WIDTH;

    const renderRow = (r: ReviewTask): React.ReactNode => {
        const indent = treeMode ? (r.level - 1) * INDENT_PX : 0;
        const isOpen = open.has(r.uid);
        return (
            <tr
                key={r.uid}
                ref={(el) => {
                    if (el) rowRefs.current.set(r.uid, el);
                    else rowRefs.current.delete(r.uid);
                }}
                className={`${styles.row} ${selectedUid === r.uid ? styles.selected : ""}`}
                onClick={() => setSelectedUid(r.uid)}
            >
                <td className={styles.td}>{r.wbs}</td>
                <td className={`${styles.td} ${r.summary ? styles.bold : ""}`}>
                    <span style={{ paddingLeft: indent }}>
                        {treeMode &&
                            (r.summary ? (
                                <button
                                    type="button"
                                    className={styles.toggle}
                                    aria-expanded={isOpen}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggleNode(r.uid);
                                    }}
                                >
                                    {isOpen ? "▾" : "▸"}
                                </button>
                            ) : (
                                <span className={styles.spacer} />
                            ))}
                        {r.milestone ? "◆ " : ""}
                        {r.name}
                    </span>
                </td>
                <td className={styles.td}>{t(typeKey(r))}</td>
                <td className={styles.td}>{r.predCount ? fmt(r.predCount) : ""}</td>
                <td className={styles.td}>{r.hasNotes ? <NotesDot /> : null}</td>
                <td className={styles.td}>
                    <div className={styles.warnings}>
                        {r.warnings.map((w) => (
                            <Badge key={w} size="small" appearance="tint" color="warning">
                                {t(WARNING_KEY[w])}
                            </Badge>
                        ))}
                    </div>
                </td>
            </tr>
        );
    };

    const renderLinks = (title: string, links: ReviewLinkRef[]): React.ReactNode => (
        <div>
            <Text weight="semibold" size={200}>
                {title}
            </Text>
            <ul className={styles.linkList}>
                {links.map((l, i) => (
                    <li key={`${l.uid}-${i}`}>
                        <button type="button" className={styles.linkButton} onClick={() => selectTask(l.uid)}>
                            {`${l.wbs} ${l.name}`}
                            {l.lagHours !== 0 ? ` (${l.lagHours > 0 ? "+" : ""}${fmt(l.lagHours, 1)} h)` : ""}
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );

    const renderDetail = (): React.ReactNode => (
        <div className={`${styles.detail} ${narrow ? styles.detailNarrow : ""}`}>
            {selected ? (
                <>
                    <Text weight="semibold" size={400}>{`${selected.wbs} ${selected.name}`}</Text>
                    <Text size={200}>{t("Review_DetailInfo", selected.uid, selected.level, t(typeKey(selected)))}</Text>
                    {renderLinks(t("Review_Preds", fmt(selected.preds.length)), selected.preds)}
                    {renderLinks(t("Review_Succs", fmt(selected.succs.length)), selected.succs)}
                    <div>
                        <Text weight="semibold" size={200}>
                            {t("Review_Notes")}
                        </Text>
                        <div className={styles.notes}>{selected.notes || "—"}</div>
                    </div>
                </>
            ) : (
                <Text size={200}>{t("Review_NoSelection")}</Text>
            )}
        </div>
    );

    return (
        <div ref={rootRef} className={styles.root}>
            <div className={styles.bar}>
                <Input
                    className={styles.search}
                    size="small"
                    placeholder={t("Review_Search")}
                    value={query}
                    onChange={(_e, data) => setQuery(data.value)}
                />
                {FILTERS.map((f) => (
                    <ToggleButton key={f.id} size="small" checked={filter === f.id} onClick={() => setFilter(f.id)}>
                        {t(f.key, fmt(counts[f.id]))}
                    </ToggleButton>
                ))}
                <Button size="small" onClick={() => setAll(true)}>
                    {t("Review_ExpandAll")}
                </Button>
                <Button size="small" onClick={() => setAll(false)}>
                    {t("Review_CollapseAll")}
                </Button>
                <Button size="small" onClick={onClose}>
                    {t("Review_Close")}
                </Button>
            </div>
            <div className={narrow ? styles.bodyNarrow : styles.body}>
                <div className={styles.tableWrap}>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                {["Review_ColWbs", "Review_ColTask", "Review_ColType", "Review_ColPreds", "Review_ColNotes", "Review_ColWarnings"].map(
                                    (k) => (
                                        <th key={k} className={styles.th}>
                                            {t(k)}
                                        </th>
                                    ),
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {shownRows.map(renderRow)}
                            {visible.length > MAX_ROWS && (
                                <tr>
                                    <td className={styles.td} colSpan={6}>
                                        <Text size={200}>{t("Review_Truncated", fmt(MAX_ROWS), fmt(visible.length))}</Text>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                    {visible.length === 0 && (
                        <div className={styles.empty}>
                            <Text size={200}>{t("Review_NoResults")}</Text>
                        </div>
                    )}
                </div>
                {renderDetail()}
            </div>
        </div>
    );
};
