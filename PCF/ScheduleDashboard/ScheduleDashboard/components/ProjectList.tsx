import * as React from "react";
import { Input, makeStyles, tokens } from "@fluentui/react-components";
import { palette } from "./palette";

export interface ProjectItem {
    id: string;
    name: string;
    /** Finish date as formatted by the platform for the view column; empty when the view does not include it. */
    finish: string;
}

export interface ProjectListLabels {
    title: string;
    search: string;
    empty: string;
    noMatches: string;
    loadingMore: string;
    endOf: (finish: string) => string;
    dash: string;
}

interface ProjectListProps {
    projects: ProjectItem[];
    selectedId: string | null;
    loadingMore: boolean;
    labels: ProjectListLabels;
    onSelect: (id: string) => void;
}

const useStyles = makeStyles({
    column: {
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        flex: "0 0 320px",
        width: "320px",
        minHeight: 0,
        height: "100%",
        padding: "12px",
        backgroundColor: palette.card,
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderRightColor: palette.border,
    },
    title: { margin: "0 0 8px", color: palette.tealText, fontSize: "11px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" },
    list: { flex: "1 1 auto", minHeight: 0, overflowY: "auto", margin: "8px 0 0", padding: 0, listStyleType: "none" },
    item: {
        display: "block",
        width: "100%",
        boxSizing: "border-box",
        padding: "8px 10px",
        textAlign: "left",
        font: "inherit",
        color: palette.text,
        backgroundColor: "transparent",
        border: "none",
        borderLeftWidth: "3px",
        borderLeftStyle: "solid",
        borderLeftColor: "transparent",
        borderRadius: "4px",
        cursor: "pointer",
        ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    },
    selected: { backgroundColor: palette.soft, borderLeftColor: palette.teal, ":hover": { backgroundColor: palette.soft } },
    name: { display: "block", fontSize: "13px", fontWeight: 600, overflowWrap: "anywhere" },
    finish: { display: "block", marginTop: "2px", color: palette.textMuted, fontSize: "11px" },
    empty: { color: palette.textMuted, fontSize: "13px", margin: "12px 0 0" },
});

/** Lower case without accents, so "Gestión" matches "gestion". */
function normalize(value: string): string {
    return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export const ProjectList: React.FC<ProjectListProps> = ({ projects, selectedId, loadingMore, labels, onSelect }) => {
    const styles = useStyles();
    const [query, setQuery] = React.useState("");

    // Select the first project at start, or when the selected one is no longer in the view.
    React.useEffect(() => {
        if (projects.length > 0 && !projects.some((project) => project.id === selectedId)) onSelect(projects[0].id);
    }, [projects, selectedId]);

    const filtered = React.useMemo(() => {
        const needle = normalize(query.trim());
        return needle === "" ? projects : projects.filter((project) => normalize(project.name).includes(needle));
    }, [projects, query]);

    return (
        <div className={styles.column}>
            <h2 className={styles.title}>{labels.title}{loadingMore ? ` · ${labels.loadingMore}` : ""}</h2>
            <Input
                value={query}
                placeholder={labels.search}
                aria-label={labels.search}
                onChange={(_, data) => setQuery(data.value)}
            />
            {filtered.length === 0 ? <p className={styles.empty}>{projects.length === 0 ? labels.empty : labels.noMatches}</p> : (
                <ul className={styles.list}>
                    {filtered.map((project) => {
                        const selected = project.id === selectedId;
                        return (
                            <li key={project.id}>
                                <button
                                    type="button"
                                    className={selected ? `${styles.item} ${styles.selected}` : styles.item}
                                    aria-current={selected ? "true" : undefined}
                                    onClick={() => onSelect(project.id)}
                                >
                                    <span className={styles.name}>{project.name || labels.dash}</span>
                                    <span className={styles.finish}>{labels.endOf(project.finish || labels.dash)}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};
