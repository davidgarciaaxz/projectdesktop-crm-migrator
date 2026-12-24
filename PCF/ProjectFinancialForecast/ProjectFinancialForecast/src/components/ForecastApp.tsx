import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, FluentProvider, MessageBar, MessageBarBody,
    Select, Spinner, Text, Theme, tokens,
} from "@fluentui/react-components";
import {
    ArrowClockwise16Regular, ArrowDownload16Regular, ArrowTrendingLines20Regular, Box20Regular, CalendarLtr20Regular, DocumentTable16Regular,
    DocumentTable20Regular, Filter20Regular,
    Info16Regular, PeopleTeam20Regular, Tag20Regular,
} from "@fluentui/react-icons";
import { loadEstimateRows, loadLabourRows } from "../dataService";
import {
    EstimateRow, ForecastSettings, GroupField, KindFilter, Measure, ThenField, buildKpis, buildPivot, createFormatters, filterRows,
    format, loadSettings, normalizeSettings, saveSettings, showsHours,
} from "../model";
import { ExportLabels, exportForecastToExcel } from "../exportExcel";
import { FrpSnapshotOption, exportFrp, listFrpSnapshots, loadFrpData } from "../exportFrp";
import { ForecastChart } from "./ForecastChart";
import { PivotTable } from "./PivotTable";

export interface ForecastAppProps {
    projectId: string;
    webAPI: ComponentFramework.WebApi;
    getString: (key: string) => string;
    locale: string;
    theme: Theme;
    width: number;
}

const HOW_SECTIONS: { icon: React.ComponentType<{ style?: React.CSSProperties }>; titleKey: string; textKey: string }[] = [
    { icon: Box20Regular, titleKey: "howMaterialsTitle", textKey: "howMaterials" },
    { icon: PeopleTeam20Regular, titleKey: "howLabourTitle", textKey: "howLabour" },
    { icon: Tag20Regular, titleKey: "howCategoryTitle", textKey: "howCategory" },
    { icon: CalendarLtr20Regular, titleKey: "howPeriodsTitle", textKey: "howPeriods" },
    { icon: ArrowTrendingLines20Regular, titleKey: "howCumulativeTitle", textKey: "howCumulative" },
    { icon: Filter20Regular, titleKey: "howExcludedTitle", textKey: "howExcluded" },
    { icon: DocumentTable20Regular, titleKey: "howFrpTitle", textKey: "howFrp" },
];

const HOW_FORMULA_STYLE: React.CSSProperties = {
    display: "inline-block",
    marginTop: "4px",
    padding: "6px 10px",
    background: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
};

const card: React.CSSProperties = {
    flex: "1 1 180px",
    padding: "10px 14px",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: 6,
    background: tokens.colorNeutralBackground1,
};

const KpiCard: React.FC<{ label: string; value: string; detail?: string }> = ({ label, value, detail }) => (
    <div style={card}>
        <Text size={200} style={{ display: "block", color: tokens.colorNeutralForeground3 }}>{label}</Text>
        <Text size={500} weight="semibold" style={{ display: "block" }}>{value}</Text>
        {detail !== undefined && <Text size={200} style={{ display: "block", color: tokens.colorNeutralForeground3 }}>{detail}</Text>}
    </div>
);

export const ForecastApp: React.FC<ForecastAppProps> = (props) => {
    const { projectId, locale, theme, width } = props;
    const latest = React.useRef(props);
    latest.current = props;
    const t = props.getString;

    const [settings, setSettings] = React.useState<ForecastSettings>(loadSettings);
    const [rows, setRows] = React.useState<EstimateRow[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [labourError, setLabourError] = React.useState<string | null>(null);
    const [reloadKey, setReloadKey] = React.useState(0);
    const [helpOpen, setHelpOpen] = React.useState(false);
    const [exportError, setExportError] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (projectId === "") return undefined;
        let cancelled = false;
        setLoading(true);
        setError(null);
        setLabourError(null);
        const load = async (): Promise<void> => {
            try {
                const noTask = latest.current.getString("noTask");
                const labourPromise = loadLabourRows(projectId, noTask).then(
                    (labour) => ({ labour, failure: null as string | null }),
                    (e: unknown) => ({ labour: [] as EstimateRow[], failure: e instanceof Error ? e.message : String(e) })
                );
                const [estimates, labourResult] = await Promise.all([loadEstimateRows(latest.current.webAPI, projectId, noTask), labourPromise]);
                if (!cancelled) {
                    setRows([...estimates, ...labourResult.labour]);
                    setLabourError(labourResult.failure);
                }
            } catch (e: unknown) {
                if (!cancelled) setError(e instanceof Error ? e.message : String(e));
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [projectId, reloadKey]);

    const update = (patch: Partial<ForecastSettings>): void => {
        const next = normalizeSettings({ ...settings, ...patch });
        setSettings(next);
        saveSettings(next);
    };

    const fmt = React.useMemo(() => createFormatters(locale), [locale]);
    const filtered = React.useMemo(() => filterRows(rows, settings), [rows, settings]);
    const pivot = React.useMemo(
        () => buildPivot(filtered, settings.groupBy, settings.thenBy, latest.current.getString),
        [filtered, settings.groupBy, settings.thenBy, locale]
    );
    const kpis = React.useMemo(() => buildKpis(filtered, pivot), [filtered, pivot]);

    const fieldKeys: Record<GroupField, string> = { product: "fieldProduct", task: "fieldTask", kind: "fieldType", category: "fieldCategory" };
    const fieldLabel = (field: GroupField): string => t(fieldKeys[field]);
    const groupFields: GroupField[] = ["product", "task", "kind", "category"];
    const withHours = showsHours(settings.groupBy, settings.thenBy);
    const monthNames = t("monthsLong").split(",");

    const handleExport = async (): Promise<void> => {
        setExportError(null);
        try {
            const kindKeys: Record<KindFilter, string> = { all: "kindAll", Material: "kindMaterial", Expense: "kindExpense", Labour: "kindLabour" };
            const labels: ExportLabels = {
                title: t("controlName"),
                measure: t("measure"),
                type: t("typeLabel"),
                generated: t("generatedOn"),
                sheetForecast: t("sheetForecast"),
                sheetDetail: t("sheetDetail"),
                colType: t("fieldType"),
                colProduct: t("fieldProduct"),
                colTask: t("fieldTask"),
                colDate: t("colDate"),
                colQuantity: t("colQuantity"),
                colUnitPrice: t("colUnitPrice"),
                colAmount: t("colAmount"),
                total: t("total"),
                measureValue: t(settings.measure === "cost" ? "measureCost" : "measureSales"),
                typeValue: t(kindKeys[settings.kind]),
                groupByLabel: fieldLabel(settings.groupBy),
                thenByLabel: settings.thenBy === "none" ? "" : fieldLabel(settings.thenBy),
                kindMaterial: t("kindMaterial"),
                kindExpense: t("kindExpense"),
                kindLabour: t("kindLabour"),
                categoryNone: t("categoryNone"),
                colHours: t("colHours"),
            };
            const now = new Date();
            const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
            await exportForecastToExcel({
                rows: filtered,
                groupBy: settings.groupBy,
                thenBy: settings.thenBy,
                measure: settings.measure,
                labels,
                fileName: `PrevisionEconomica_${stamp}.xlsx`,
            });
        } catch (e: unknown) {
            setExportError(e instanceof Error ? e.message : String(e));
        }
    };

    // A.14: FRP workbook (CHAFO, CHAFA + 1 año, CHAFA resto) from the latest EVM snapshot and the plan after its cutoff.
    const [frpBusy, setFrpBusy] = React.useState(false);
    const [frpOpen, setFrpOpen] = React.useState(false);
    const [frpOptions, setFrpOptions] = React.useState<FrpSnapshotOption[] | null>(null);
    const [frpChoice, setFrpChoice] = React.useState("");
    // The dialog lists the EVM snapshots so the user can pick the cutoff (the latest by default).
    const openFrp = async (): Promise<void> => {
        setExportError(null);
        setFrpOptions(null);
        setFrpOpen(true);
        try {
            const options = await listFrpSnapshots(latest.current.webAPI, projectId);
            setFrpOptions(options);
            setFrpChoice(options.length > 0 ? options[0].id : "");
        } catch (e: unknown) {
            setFrpOptions([]);
            setExportError(e instanceof Error ? e.message : String(e));
        }
    };
    const handleExportFrp = async (): Promise<void> => {
        setExportError(null);
        setFrpBusy(true);
        try {
            const data = await loadFrpData(latest.current.webAPI, projectId, rows, frpChoice === "" ? undefined : frpChoice);
            const now = new Date();
            const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
            const safeName = data.header.project.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "Proyecto";
            await exportFrp(data, `FRP ${safeName} ${stamp}.xlsx`);
        } catch (e: unknown) {
            setExportError(e instanceof Error ? e.message : String(e));
        } finally {
            setFrpBusy(false);
            setFrpOpen(false);
        }
    };

    const renderBody = (): React.ReactNode => {
        if (projectId === "") return <MessageBar intent="info"><MessageBarBody>{t("saveProject")}</MessageBarBody></MessageBar>;
        if (loading) return <Spinner label={t("loading")} />;
        if (error !== null) return <MessageBar intent="error"><MessageBarBody>{format(t("errorMessage"), error)}</MessageBarBody></MessageBar>;
        if (rows.length === 0) return <MessageBar intent="info"><MessageBarBody>{t("noData")}</MessageBarBody></MessageBar>;
        if (filtered.length === 0) return <MessageBar intent="info"><MessageBarBody>{t("noDataFiltered")}</MessageBarBody></MessageBar>;
        const top = kpis.topMonthIndex;
        const topName = top === null ? "—" : `${monthNames[top % 12]} ${Math.floor(top / 12)}`;
        const period = kpis.from && kpis.to ? `${fmt.date(kpis.from)} – ${fmt.date(kpis.to)}` : "—";
        return (
            <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                    <KpiCard label={t(settings.measure === "cost" ? "kpiTotalCost" : "kpiTotalSales")} value={fmt.money0(kpis.total)} />
                    <KpiCard label={t("kpiLines")} value={String(kpis.lines)} />
                    <KpiCard label={t("kpiTopMonth")} value={topName} detail={fmt.money0(kpis.topMonthValue)} />
                    <KpiCard label={t("kpiPeriod")} value={period} />
                </div>
                {kpis.total === 0 && <MessageBar intent="info"><MessageBarBody>{t("noAmount")}</MessageBarBody></MessageBar>}
                {kpis.total !== 0 && <Text weight="semibold" size={400}>{t("chartTitle")}</Text>}
                {kpis.total !== 0 && (
                    <ForecastChart
                        pivot={pivot}
                        width={width - 24}
                        fmt={fmt}
                        t={t}
                        resetZoomLabel={t("resetZoom")}
                        zoomRangeLabel={t("zoomRange")}
                        zoomHintLabel={t("zoomHint")}
                    />
                )}
                {kpis.total !== 0 && <Text weight="semibold" size={400}>{t("tableTitle")}</Text>}
                {kpis.total !== 0 && <PivotTable pivot={pivot} fmt={fmt} t={t} showHours={withHours} />}
            </>
        );
    };

    return (
        <FluentProvider theme={theme} style={{ background: "transparent", width: width > 0 ? width : "100%" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: 12, boxSizing: "border-box" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                    <Field label={t("groupBy")}>
                        <Select value={settings.groupBy} onChange={(_e, d) => update({ groupBy: d.value as GroupField })}>
                            {groupFields.map((f) => <option key={f} value={f}>{fieldLabel(f)}</option>)}
                        </Select>
                    </Field>
                    <Field label={t("thenBy")}>
                        <Select value={settings.thenBy} onChange={(_e, d) => update({ thenBy: d.value as ThenField })}>
                            <option value="none">{t("none")}</option>
                            {groupFields.filter((f) => f !== settings.groupBy).map((f) => <option key={f} value={f}>{fieldLabel(f)}</option>)}
                        </Select>
                    </Field>
                    <Field label={t("measure")}>
                        <Select value={settings.measure} onChange={(_e, d) => update({ measure: d.value as Measure })}>
                            <option value="cost">{t("measureCost")}</option>
                            <option value="sales">{t("measureSales")}</option>
                        </Select>
                    </Field>
                    <Field label={t("typeLabel")}>
                        <Select value={settings.kind} onChange={(_e, d) => update({ kind: d.value as KindFilter })}>
                            <option value="all">{t("kindAll")}</option>
                            <option value="Material">{t("kindMaterial")}</option>
                            <option value="Expense">{t("kindExpense")}</option>
                            <option value="Labour">{t("kindLabour")}</option>
                        </Select>
                    </Field>
                    <Button icon={<ArrowClockwise16Regular />} disabled={loading || projectId === ""} onClick={() => setReloadKey((k) => k + 1)}>
                        {t("refresh")}
                    </Button>
                    <Button
                        appearance="secondary"
                        icon={<ArrowDownload16Regular />}
                        disabled={loading || projectId === "" || filtered.length === 0}
                        onClick={() => { void handleExport(); }}
                    >
                        {t("exportExcel")}
                    </Button>
                    <Button
                        appearance="secondary"
                        icon={frpBusy ? <Spinner size="extra-tiny" /> : <DocumentTable16Regular />}
                        title={t("exportFrpHint")}
                        disabled={loading || frpBusy || projectId === "" || rows.length === 0}
                        onClick={() => { void openFrp(); }}
                    >
                        {t("exportFrp")}
                    </Button>
                    <Dialog open={frpOpen} onOpenChange={(_e, d) => { if (!frpBusy) setFrpOpen(d.open); }}>
                        <DialogSurface style={{ maxWidth: "460px" }}>
                            <DialogBody>
                                <DialogTitle>{t("frpDialogTitle")}</DialogTitle>
                                <DialogContent>
                                    {frpOptions === null ? <Spinner size="small" /> : frpOptions.length === 0 ? (
                                        <Text>{t("frpNoSnapshots")}</Text>
                                    ) : (
                                        <Field label={t("frpCutoffLabel")} hint={t("frpCutoffHint")}>
                                            <Select value={frpChoice} onChange={(_e, d) => setFrpChoice(d.value)}>
                                                {frpOptions.map((option) => (
                                                    <option key={option.id} value={option.id}>{fmt.date(option.cutoff)}</option>
                                                ))}
                                            </Select>
                                        </Field>
                                    )}
                                </DialogContent>
                                <DialogActions>
                                    <Button appearance="secondary" disabled={frpBusy} onClick={() => setFrpOpen(false)}>{t("close")}</Button>
                                    <Button
                                        appearance="primary"
                                        icon={frpBusy ? <Spinner size="extra-tiny" /> : <DocumentTable16Regular />}
                                        disabled={frpBusy || frpOptions === null}
                                        onClick={() => { void handleExportFrp(); }}
                                    >
                                        {t("exportFrp")}
                                    </Button>
                                </DialogActions>
                            </DialogBody>
                        </DialogSurface>
                    </Dialog>
                    <Button appearance="secondary" icon={<Info16Regular />} onClick={() => setHelpOpen(true)}>
                        {t("howCalculated")}
                    </Button>
                    <Dialog open={helpOpen} onOpenChange={(_e, d) => setHelpOpen(d.open)}>
                        <DialogSurface style={{ maxWidth: "640px" }}>
                            <DialogBody>
                                <DialogTitle>{t("howCalculatedTitle")}</DialogTitle>
                                <DialogContent>
                                    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL }}>
                                        {HOW_SECTIONS.map(({ icon: SectionIcon, titleKey, textKey }) => (
                                            <div key={titleKey} style={{ display: "flex", alignItems: "flex-start", gap: tokens.spacingHorizontalM }}>
                                                <SectionIcon style={{ flexShrink: 0, color: tokens.colorBrandForeground1 }} />
                                                <div>
                                                    <Text weight="semibold" size={400} style={{ display: "block" }}>{t(titleKey)}</Text>
                                                    {titleKey === "howLabourTitle" && (
                                                        <Text weight="semibold" style={HOW_FORMULA_STYLE}>{t("howLabourFormula")}</Text>
                                                    )}
                                                    <Text size={300} style={{ display: "block", marginTop: "2px", color: tokens.colorNeutralForeground2 }}>
                                                        {t(textKey)}
                                                    </Text>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </DialogContent>
                                <DialogActions>
                                    <Button appearance="secondary" onClick={() => setHelpOpen(false)}>{t("close")}</Button>
                                </DialogActions>
                            </DialogBody>
                        </DialogSurface>
                    </Dialog>
                </div>
                {labourError !== null && !loading && error === null && projectId !== "" && (
                    <MessageBar intent="warning"><MessageBarBody>{`${t("labourLoadError")} ${labourError}`}</MessageBarBody></MessageBar>
                )}
                {exportError !== null && (
                    <MessageBar intent="error"><MessageBarBody>{`${t("exportError")} ${exportError}`}</MessageBarBody></MessageBar>
                )}
                {renderBody()}
            </div>
        </FluentProvider>
    );
};
