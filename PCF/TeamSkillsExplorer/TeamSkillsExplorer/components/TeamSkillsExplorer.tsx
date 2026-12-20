import {
    Button, FluentProvider, Input, MessageBar, MessageBarActions, MessageBarBody, Spinner, Tab, TabList, Theme,
} from "@fluentui/react-components";
import * as React from "react";
import { PersonWorkload, TeamData } from "../data/model";
import { loadTeamData } from "../data/loadData";
import { EMPTY_FILTERS, FilterState, parseFilters, sanitizeFilters } from "../logic/filters";
import { DirectoryTab, DirectoryView } from "./DirectoryTab";
import { HelpPanel, HelpSection } from "./HelpPanel";
import { MatrixTab } from "./MatrixTab";
import { TeamMapTab } from "./TeamMapTab";
import { loadOccupancy } from "../workload/occupancy";
import { exportFileName, downloadWorkbook } from "../excel";
import { ReportModel, buildReport } from "../logic/report";
import { buildSheets } from "../logic/reportSheets";
import { palette } from "./palette";
import { PrintDialog } from "./PrintDialog";
import { PrintReport, PrintSections } from "./PrintReport";
import { PRINT_WIDTH_PX, openPrintReport } from "./print";
import { fill, readStored, writeStored } from "./util";

export interface TeamSkillsExplorerProps {
    resourceIds: string[];
    datasetReady: boolean;
    categoryCodes: string;
    /** Minimum rating value that counts a person as an expert in a skill. */
    expertLevel: number;
    /** Occupancy % below which a person has free capacity. */
    freeCapacityThreshold: number;
    webAPI: ComponentFramework.WebApi;
    navigation: ComponentFramework.Navigation;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    width: number;
    height: number;
}

type TabKey = "teamMap" | "directory" | "matrix";

const TABS: { key: TabKey; label: string }[] = [
    { key: "teamMap", label: "TabTeamMap" },
    { key: "directory", label: "TabDirectory" },
    { key: "matrix", label: "TabMatrix" },
];

const TAB_KEY = "axz_tse_tab";
const VIEW_KEY = "axz_tse_view";
const FILTERS_KEY = "axz_tse_filters";
const NARROW_WIDTH = 760;

// Help content: number of bullets of each section (titles and texts live in the resx files).
const HELP_GENERAL = { prefix: "HelpGeneral", bullets: [2, 5, 2, 1, 5, 5] };
const HELP_STRUCTURE: Record<TabKey, { prefix: string; bullets: number[] }> = {
    teamMap: { prefix: "HelpTeamMap", bullets: [2, 5, 3, 4, 3] },
    directory: { prefix: "HelpDirectory", bullets: [6, 3, 3, 3] },
    matrix: { prefix: "HelpMatrix", bullets: [2, 3, 2, 2] },
};

type LoadState =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; data: TeamData };

type OccupancyState =
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; byPerson: Map<string, PersonWorkload> };

function isTabKey(value: unknown): value is TabKey {
    return TABS.some((tab) => tab.key === value);
}

const styles: Record<string, React.CSSProperties> = {
    root: {
        display: "flex", flexDirection: "column", gap: "10px", boxSizing: "border-box", padding: "12px", overflow: "auto",
        color: palette.text, backgroundColor: palette.paper,
    },
    center: { display: "flex", justifyContent: "center", padding: "32px" },
    bar: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "8px" },
    tools: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" },
    search: { minWidth: "240px" },
    helpMark: {
        display: "inline-flex", alignItems: "center", justifyContent: "center", width: "18px", height: "18px", marginRight: "6px",
        borderRadius: "9px", fontSize: "12px", fontWeight: 600, backgroundColor: palette.tealText, color: palette.card,
    },
    panel: { minWidth: 0 },
    printHost: { position: "fixed", top: 0, left: "-10000px", width: `${PRINT_WIDTH_PX}px` },
};

const ALL_SECTIONS: PrintSections = { teamMap: true, matrix: true, directory: true };

interface PrintJob {
    model: ReportModel;
    sections: PrintSections;
}

export const TeamSkillsExplorerView: React.FC<TeamSkillsExplorerProps> = (props) => {
    const { resourceIds, datasetReady, categoryCodes, expertLevel, freeCapacityThreshold, getString, locale, theme, width, height } = props;
    const webAPIRef = React.useRef(props.webAPI);
    webAPIRef.current = props.webAPI;
    const navigationRef = React.useRef(props.navigation);
    navigationRef.current = props.navigation;

    const [state, setState] = React.useState<LoadState>({ status: "loading" });
    const [reload, setReload] = React.useState(0);
    const [tab, setTab] = React.useState<TabKey>(() => {
        const stored = readStored(TAB_KEY);
        return isTabKey(stored) ? stored : "teamMap";
    });
    const [view, setView] = React.useState<DirectoryView>(() => (readStored(VIEW_KEY) === "list" ? "list" : "cards"));
    const [filters, setFilters] = React.useState<FilterState>(() => parseFilters(readStored(FILTERS_KEY)));
    const [search, setSearch] = React.useState("");
    const [occupancy, setOccupancy] = React.useState<OccupancyState>({ status: "loading" });
    const [helpOpen, setHelpOpen] = React.useState(false);
    const [filtersOpen, setFiltersOpen] = React.useState(false);
    const helpButtonRef = React.useRef<HTMLButtonElement>(null);
    const [printDialogOpen, setPrintDialogOpen] = React.useState(false);
    const [printSections, setPrintSections] = React.useState<PrintSections>(ALL_SECTIONS);
    const [printJob, setPrintJob] = React.useState<PrintJob | null>(null);
    const [exportError, setExportError] = React.useState<string | null>(null);
    const printRootRef = React.useRef<HTMLDivElement>(null);
    const getStringRef = React.useRef(getString);
    getStringRef.current = getString;

    React.useEffect(() => {
        if (!datasetReady) {
            setState({ status: "loading" });
            return undefined;
        }
        let cancelled = false;
        setState({ status: "loading" });
        const run = async (): Promise<void> => {
            try {
                const loaded = await loadTeamData(webAPIRef.current, resourceIds, categoryCodes, locale);
                if (!cancelled) setState({ status: "ready", data: loaded });
            } catch (error: unknown) {
                if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : String(error) });
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [datasetReady, resourceIds, categoryCodes, locale, reload]);

    const data = state.status === "ready" ? state.data : null;
    // Stored selections that no longer exist in the data are ignored.
    const effectiveFilters = React.useMemo(
        () => ({ ...(data ? sanitizeFilters(filters, data) : EMPTY_FILTERS), freeCapacityThreshold }),
        [filters, data, freeCapacityThreshold],
    );

    // The occupancy of the next 4 weeks is calculated in the background once the people are loaded.
    React.useEffect(() => {
        if (!data) return undefined;
        let cancelled = false;
        setOccupancy({ status: "loading" });
        const run = async (): Promise<void> => {
            try {
                const byPerson = await loadOccupancy(webAPIRef.current, data.people.map((person) => ({ id: person.id, calendarId: person.calendarId })));
                if (!cancelled) setOccupancy({ status: "ready", byPerson });
            } catch (error: unknown) {
                if (!cancelled) setOccupancy({ status: "error", message: error instanceof Error ? error.message : String(error) });
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [data]);

    // People with their occupancy (still "loading" until the background calculation ends).
    const viewData = React.useMemo((): TeamData | null => {
        if (!data || occupancy.status === "loading") return data;
        const workloadOf = (person: TeamData["people"][number]): PersonWorkload => (
            occupancy.status === "error"
                ? { status: "error", message: occupancy.message }
                : occupancy.byPerson.get(person.id) ?? { status: "error", message: "" }
        );
        return { ...data, people: data.people.map((person) => ({ ...person, workload: workloadOf(person) })) };
    }, [data, occupancy]);

    // The report is rendered off-screen and then copied to a print window.
    React.useEffect(() => {
        if (!printJob) return;
        const root = printRootRef.current;
        if (root && !openPrintReport(root, { windowTitle: getStringRef.current("ExportTitle"), generatedAt: printJob.model.generatedAt })) {
            setExportError(getStringRef.current("PrintBlocked"));
        }
        setPrintJob(null);
    }, [printJob]);

    // Both exports need the occupancy, so they wait for its calculation.
    const exportReady = viewData !== null && occupancy.status !== "loading";
    const createReport = (): ReportModel | null => (viewData ? buildReport({
        data: viewData, filters: effectiveFilters, search, expertLevel, locale, getString, generatedAt: new Date(),
    }) : null);

    const exportExcel = (): void => {
        const model = createReport();
        if (!model) return;
        setExportError(null);
        downloadWorkbook(exportFileName(getString("ExportTitle"), model.generatedAt), buildSheets(model, getString, locale)).catch((error: unknown) => {
            setExportError(fill(getString("ExportError"), error instanceof Error ? error.message : String(error)));
        });
    };
    const confirmPrint = (): void => {
        const model = createReport();
        setPrintDialogOpen(false);
        if (!model) return;
        setExportError(null);
        setPrintJob({ model, sections: printSections });
    };

    const selectTab = (value: unknown): void => {
        if (!isTabKey(value)) return;
        setTab(value);
        writeStored(TAB_KEY, value);
    };
    const selectView = (value: DirectoryView): void => {
        setView(value);
        writeStored(VIEW_KEY, value);
    };
    const changeFilters = (next: FilterState): void => {
        setFilters(next);
        writeStored(FILTERS_KEY, JSON.stringify(next));
    };
    const openResource = (entityId: string): void => {
        navigationRef.current.openForm({ entityName: "bookableresource", entityId }).catch(() => undefined);
    };

    // Used by the clickable parts of the team map: applies the filters and shows the directory.
    const jumpToDirectory = (next: FilterState): void => {
        changeFilters(next);
        setFiltersOpen(false);
        selectTab("directory");
    };

    const buildHelpSections =(): HelpSection[] => {
        const sectionsOf = ({ prefix, bullets }: { prefix: string; bullets: number[] }): HelpSection[] => bullets.map((count, sectionIndex) => ({
            title: getString(`${prefix}_S${sectionIndex + 1}_Title`),
            bullets: Array.from({ length: count }, (_, bulletIndex) => getString(`${prefix}_S${sectionIndex + 1}_B${bulletIndex + 1}`)),
        }));
        return [...sectionsOf(HELP_GENERAL), ...sectionsOf(HELP_STRUCTURE[tab])];
    };

    const narrow = width > 0 && width < NARROW_WIDTH;
    const rootStyle: React.CSSProperties = { ...styles.root, width: width > 0 ? `${width}px` : "100%", height: height > 0 ? `${height}px` : "100%" };

    const renderBody = (): React.ReactNode => {
        if (state.status === "error") {
            return (
                <MessageBar intent="error">
                    <MessageBarBody>{fill(getString("LoadError"), state.message)}</MessageBarBody>
                    <MessageBarActions>
                        <Button onClick={() => setReload((value) => value + 1)}>{getString("Retry")}</Button>
                    </MessageBarActions>
                </MessageBar>
            );
        }
        if (state.status === "loading") {
            return <div style={styles.center}><Spinner label={getString("Loading")} /></div>;
        }
        return (
            <>
                <div style={styles.bar}>
                    <TabList selectedValue={tab} onTabSelect={(_, selection) => selectTab(selection.value)}>
                        {TABS.map((item) => <Tab key={item.key} value={item.key}>{getString(item.label)}</Tab>)}
                    </TabList>
                    <div style={styles.tools}>
                        <Input
                            style={styles.search}
                            type="search"
                            aria-label={getString("SearchLabel")}
                            placeholder={getString("SearchPlaceholder")}
                            value={search}
                            onChange={(_, change) => setSearch(change.value)}
                        />
                        {(tab === "directory" || tab === "matrix") && narrow ? (
                            <Button appearance={filtersOpen ? "primary" : "secondary"} aria-pressed={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
                                {getString("FiltersToggle")}
                            </Button>
                        ) : null}
                        {tab === "directory" ? (
                            <div role="group" aria-label={getString("ViewLabel")} style={styles.tools}>
                                <Button appearance={view === "cards" ? "primary" : "secondary"} aria-pressed={view === "cards"} onClick={() => selectView("cards")}>
                                    {getString("ViewCards")}
                                </Button>
                                <Button appearance={view === "list" ? "primary" : "secondary"} aria-pressed={view === "list"} onClick={() => selectView("list")}>
                                    {getString("ViewList")}
                                </Button>
                            </div>
                        ) : null}
                        <Button disabled={!exportReady} title={getString(exportReady ? "ExportExcelTip" : "ExportWaiting")} onClick={exportExcel}>
                            {getString("ExportExcel")}
                        </Button>
                        <Button
                            disabled={!exportReady}
                            title={getString(exportReady ? "ExportPdfTip" : "ExportWaiting")}
                            aria-haspopup="dialog"
                            onClick={() => setPrintDialogOpen(true)}
                        >
                            {getString("ExportPdf")}
                        </Button>
                        <Button ref={helpButtonRef} aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
                            <span style={styles.helpMark} aria-hidden="true">?</span>
                            {getString("HelpButton")}
                        </Button>
                    </div>
                </div>
                {exportError !== null ? (
                    <MessageBar intent="error">
                        <MessageBarBody>{exportError}</MessageBarBody>
                        <MessageBarActions>
                            <Button onClick={() => setExportError(null)}>{getString("HelpClose")}</Button>
                        </MessageBarActions>
                    </MessageBar>
                ) : null}
                {printDialogOpen ? (
                    <PrintDialog
                        title={getString("PrintDialogTitle")}
                        intro={getString("PrintDialogIntro")}
                        hint={getString("PrintDialogHint")}
                        sectionsLabel={getString("PrintDialogSections")}
                        labels={{ teamMap: getString("TabTeamMap"), matrix: getString("TabMatrix"), directory: getString("TabDirectory") }}
                        sections={printSections}
                        confirmLabel={getString("PrintDialogConfirm")}
                        cancelLabel={getString("PrintDialogCancel")}
                        onChange={setPrintSections}
                        onConfirm={confirmPrint}
                        onCancel={() => setPrintDialogOpen(false)}
                    />
                ) : null}
                {printJob ? (
                    <div style={styles.printHost} aria-hidden="true">
                        <PrintReport
                            model={printJob.model}
                            sections={printJob.sections}
                            theme={theme}
                            locale={locale}
                            getString={getString}
                            rootRef={printRootRef}
                        />
                    </div>
                ) : null}
                {helpOpen ? (
                    <HelpPanel
                        title={getString("HelpTitle")}
                        sections={buildHelpSections()}
                        footer={getString("HelpFooter")}
                        closeLabel={getString("HelpClose")}
                        onClose={() => setHelpOpen(false)}
                        returnFocusRef={helpButtonRef}
                    />
                ) : null}
                <div style={styles.panel}>
                    {tab === "teamMap" && viewData ? (
                        <TeamMapTab
                            data={viewData}
                            filters={effectiveFilters}
                            search={search}
                            getString={getString}
                            locale={locale}
                            expertLevel={expertLevel}
                            narrow={narrow}
                            onFiltersChange={changeFilters}
                            onJump={jumpToDirectory}
                            onClearSearch={() => setSearch("")}
                            onOpen={openResource}
                        />
                    ) : tab === "directory" && viewData ? (
                        <DirectoryTab
                            data={viewData}
                            filters={effectiveFilters}
                            search={search}
                            view={view}
                            getString={getString}
                            locale={locale}
                            narrow={narrow}
                            filtersOpen={filtersOpen}
                            onFiltersChange={changeFilters}
                            onClearSearch={() => setSearch("")}
                            onOpen={openResource}
                        />
                    ) : tab === "matrix" && viewData ? (
                        <MatrixTab
                            data={viewData}
                            filters={effectiveFilters}
                            search={search}
                            getString={getString}
                            locale={locale}
                            expertLevel={expertLevel}
                            narrow={narrow}
                            filtersOpen={filtersOpen}
                            height={height}
                            onFiltersChange={changeFilters}
                            onClearSearch={() => setSearch("")}
                            onOpen={openResource}
                        />
                    ) : null}
                </div>
            </>
        );
    };

    return (
        <FluentProvider theme={theme} style={rootStyle}>
            {renderBody()}
        </FluentProvider>
    );
};
