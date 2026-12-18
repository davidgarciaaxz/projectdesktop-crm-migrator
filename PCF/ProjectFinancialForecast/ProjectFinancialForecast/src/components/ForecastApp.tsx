import * as React from "react";
import { Button, Field, FluentProvider, MessageBar, MessageBarBody, Select, Spinner, Text, Theme, tokens } from "@fluentui/react-components";
import { ArrowClockwise16Regular } from "@fluentui/react-icons";
import { loadEstimateRows } from "../dataService";
import {
    EstimateRow, ForecastSettings, GroupField, KindFilter, Measure, ThenField, buildKpis, buildPivot, createFormatters, filterRows,
    format, loadSettings, normalizeSettings, saveSettings,
} from "../model";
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
    const [reloadKey, setReloadKey] = React.useState(0);

    React.useEffect(() => {
        if (projectId === "") return undefined;
        let cancelled = false;
        setLoading(true);
        setError(null);
        const load = async (): Promise<void> => {
            try {
                const result = await loadEstimateRows(latest.current.webAPI, projectId, latest.current.getString("noTask"));
                if (!cancelled) setRows(result);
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

    const fieldLabel = (field: GroupField): string => t(field === "product" ? "fieldProduct" : field === "task" ? "fieldTask" : "fieldType");
    const groupFields: GroupField[] = ["product", "task", "kind"];
    const monthNames = t("monthsLong").split(",");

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
                {kpis.total !== 0 && <ForecastChart pivot={pivot} width={width - 24} fmt={fmt} t={t} />}
                {kpis.total !== 0 && <Text weight="semibold" size={400}>{t("tableTitle")}</Text>}
                {kpis.total !== 0 && <PivotTable pivot={pivot} fmt={fmt} t={t} />}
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
                        </Select>
                    </Field>
                    <Button icon={<ArrowClockwise16Regular />} disabled={loading || projectId === ""} onClick={() => setReloadKey((k) => k + 1)}>
                        {t("refresh")}
                    </Button>
                </div>
                {renderBody()}
            </div>
        </FluentProvider>
    );
};
