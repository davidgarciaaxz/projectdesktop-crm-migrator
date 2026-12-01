import * as React from "react";
import {
    Button,
    Input,
    Select,
    ToggleButton,
    makeStyles,
    tokens,
} from "@fluentui/react-components";
import {
    ArrowDownloadRegular,
    BoardRegular,
    DismissRegular,
    SearchRegular,
    TextBulletListLtrRegular,
} from "@fluentui/react-icons";
import { IFilterState, IKpiResourceSummary, ViewMode } from "../models/KanbanModels";

interface KanbanToolbarProps {
    filters: IFilterState;
    resources: IKpiResourceSummary[];
    viewMode: ViewMode;
    viewChangeDisabled: boolean;
    exportDisabled: boolean;
    getString: (key: string) => string;
    onUpdateFilters: (filters: Partial<IFilterState>) => void;
    onClearFilters: () => void;
    onChangeViewMode: (mode: ViewMode) => void;
    onExport: () => void;
    onCreateTask: () => void;
}

const useStyles = makeStyles({
    root: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: tokens.spacingHorizontalS,
        paddingBlock: tokens.spacingVerticalXS,
    },
    searchInput: {
        minWidth: "220px",
        maxWidth: "320px",
        flex: 1,
    },
    resourceSelect: {
        minWidth: "200px",
    },
    actions: {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacingHorizontalS,
        marginInlineStart: "auto",
    },
});

export const KanbanToolbar: React.FC<KanbanToolbarProps> = ({
    filters,
    resources,
    viewMode,
    viewChangeDisabled,
    exportDisabled,
    getString,
    onUpdateFilters,
    onClearFilters,
    onChangeViewMode,
    onExport,
    onCreateTask,
}) => {
    const styles = useStyles();

    const hasActiveFilters =
        Boolean(filters.search) ||
        Boolean(filters.resourceId) ||
        filters.alertMode !== "all";

    return (
        <div className={styles.root}>
            <Input
                className={styles.searchInput}
                contentBefore={<SearchRegular />}
                placeholder={getString("Search_Placeholder")}
                value={filters.search}
                onChange={(_, data) => onUpdateFilters({ search: data.value })}
                aria-label={getString("Search_Placeholder")}
            />

            <Select
                className={styles.resourceSelect}
                value={filters.resourceId}
                onChange={(_, data) => onUpdateFilters({ resourceId: data.value })}
                aria-label={getString("All_Resources")}
            >
                <option value="">{`-- ${getString("All_Resources")} --`}</option>
                {resources.map((res) => (
                    <option key={res.id} value={res.id}>
                        {res.name} ({res.count})
                    </option>
                ))}
            </Select>

            {hasActiveFilters && (
                <Button
                    appearance="subtle"
                    icon={<DismissRegular />}
                    onClick={onClearFilters}
                    title={getString("Clear_Filters")}
                    aria-label={getString("Clear_Filters")}
                >
                    {getString("Clear_Filters")}
                </Button>
            )}

            <div className={styles.actions}>
                <ToggleButton
                    size="small"
                    icon={<BoardRegular />}
                    checked={viewMode === "kanban"}
                    disabled={viewChangeDisabled}
                    onClick={() => onChangeViewMode("kanban")}
                >
                    {getString("View_Kanban")}
                </ToggleButton>
                <ToggleButton
                    size="small"
                    icon={<TextBulletListLtrRegular />}
                    checked={viewMode === "list"}
                    disabled={viewChangeDisabled}
                    onClick={() => onChangeViewMode("list")}
                >
                    {getString("View_List")}
                </ToggleButton>
                <Button
                    size="small"
                    icon={<ArrowDownloadRegular />}
                    disabled={exportDisabled}
                    onClick={onExport}
                >
                    {getString("Export_Excel")}
                </Button>
            </div>
        </div>
    );
};
