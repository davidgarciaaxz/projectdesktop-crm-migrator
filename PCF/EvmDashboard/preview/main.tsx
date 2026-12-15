import { webLightTheme } from "@fluentui/react-components";
import * as React from "react";
import * as ReactDOM from "react-dom";
import { Dashboard } from "../EvmDashboard/components/Dashboard";
import strings from "./strings.json";

const F = "@OData.Community.Display.V1.FormattedValue";
const projectId = "11111111-1111-1111-1111-111111111111";
const baselineId = "22222222-2222-2222-2222-222222222222";
const latestId = "33333333-3333-3333-3333-333333333310";

function snap(id: string, month: string, cutoff: string, values: Record<string, number>, source: number, sourceLabel: string): Record<string, unknown> {
    return {
        axz_evmsnapshotid: id,
        axz_periodstart: `${month}-01`,
        axz_cutoffdate: cutoff,
        axz_source: source,
        [`axz_source${F}`]: sourceLabel,
        [`_axz_projectbaselineid_value${F}`]: "LB-03 Aprobada",
        ...values,
    };
}

const snapshots = [
    snap(latestId, "2026-10", "2026-10-31", {
        axz_bac: 2400000, axz_pv: 2376000, axz_ev: 2330160, axz_ac: 2280000,
        axz_acopening: 420000, axz_acprojectops: 1860000,
        axz_spi: 0.981, axz_cpi: 1.022, axz_eac: 2348336, axz_etc: 68336, axz_vac: 51664, axz_tcpi: 0.582,
        axz_percentcomplete: 97.09,
        axz_bachours: 10000, axz_pvhours: 9800, axz_evhours: 9709, axz_achours: 10252,
        axz_spihours: 0.991, axz_cpihours: 0.947,
    }, 913640000, "Manual"),
    snap("33333333-3333-3333-3333-333333333309", "2026-09", "2026-09-30", {
        axz_bac: 2400000, axz_pv: 2100000, axz_ev: 2121000, axz_ac: 2020000,
        axz_spi: 1.01, axz_cpi: 1.05, axz_eac: 2285714, axz_percentcomplete: 88.38,
        axz_bachours: 10000, axz_achours: 9100, axz_pvhours: 9000, axz_evhours: 8800, axz_spihours: 0.978, axz_cpihours: 0.967,
    }, 913640001, "Automático"),
    snap("33333333-3333-3333-3333-333333333308", "2026-08", "2026-08-31", {
        axz_bac: 2400000, axz_pv: 1800000, axz_ev: 1872000, axz_ac: 1733333,
        axz_spi: 1.04, axz_cpi: 1.08, axz_percentcomplete: 78,
        axz_bachours: 10000, axz_achours: 8000,
    }, 913640001, "Automático"),
    snap("33333333-3333-3333-3333-333333333307", "2026-07", "2026-07-31", {
        axz_bac: 2400000, axz_pv: 1500000, axz_ev: 1590000, axz_ac: 1432432,
        axz_spi: 1.06, axz_cpi: 1.11, axz_percentcomplete: 66.25,
        axz_bachours: 10000, axz_achours: 6900,
    }, 913640000, "Manual"),
    snap("33333333-3333-3333-3333-333333333306", "2026-06", "2026-06-30", {
        axz_bac: 2400000, axz_pv: 1200000, axz_ev: 1224000, axz_ac: 1064348,
        axz_spi: 1.02, axz_cpi: 1.15, axz_percentcomplete: 51,
        axz_bachours: 10000, axz_achours: 5400,
    }, 913640001, "Automático"),
];

const lines = [
    { axz_wbs: "1.2", axz_name: "Diseño e integración", axz_bac: 800000, axz_pv: 790000, axz_ev: 706000, axz_ac: 790000, axz_cv: -84000, axz_sv: -84000, axz_percentcomplete: 88, axz_bachours: 3200, axz_pvhours: 3100, axz_evhours: 2800, axz_achours: 3400, _axz_projecttaskbaselineid_value: baselineId },
    { axz_wbs: "2.1", axz_name: "Fabricación del conjunto", axz_bac: 900000, axz_pv: 860000, axz_ev: 798000, axz_ac: 760000, axz_cv: 38000, axz_sv: -62000, axz_percentcomplete: 89, axz_bachours: 4100, axz_pvhours: 4000, axz_evhours: 3900, axz_achours: 4050, _axz_projecttaskbaselineid_value: baselineId },
    { axz_wbs: "3.4", axz_name: "Pruebas de aceptación", axz_bac: 700000, axz_pv: 726000, axz_ev: 826160, axz_ac: 730000, axz_cv: 96160, axz_sv: 100160, axz_percentcomplete: 100, axz_bachours: 2700, axz_pvhours: 2700, axz_evhours: 3009, axz_achours: 2802, _axz_projecttaskbaselineid_value: baselineId },
    { axz_wbs: "", axz_name: "Coste sin tarea de línea base", axz_bac: 0, axz_pv: 0, axz_ev: 0, axz_ac: 18500, axz_percentcomplete: null },
];

const plan = ["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]
    .map((month) => ({ axz_periodstart: `${month}-01`, axz_totalcost: 200000 }));

const tables: Record<string, Record<string, unknown>[]> = {
    msdyn_project: [{ msdyn_subject: "I-0053 Modernización de plataforma", axz_contractnumber: "C-2024-118" }],
    axz_projectbaseline: [{ axz_projectbaselineid: baselineId, axz_name: "LB-03 Aprobada", axz_baselinenumber: 3, axz_mppbaselinenumber: 1, axz_status: 4 }],
    axz_projecttaskbaselineperiod: plan,
    axz_evmsnapshot: snapshots,
    axz_evmsnapshotline: lines,
    axz_evmthreshold: [
        { axz_name: "CPI", [`axz_metric${F}`]: "CPI", [`axz_direction${F}`]: "Mayor es mejor", axz_amberlimit: 0.98, axz_redlimit: 0.95 },
        { axz_name: "SPI", [`axz_metric${F}`]: "SPI", [`axz_direction${F}`]: "Mayor es mejor", axz_amberlimit: 0.98, axz_redlimit: 0.95 },
        { axz_name: "Avance", [`axz_metric${F}`]: "% EV", [`axz_direction${F}`]: "Mayor es mejor", axz_amberlimit: 95, axz_redlimit: 90 },
        { axz_name: "EAC", [`axz_metric${F}`]: "Desviación EAC", [`axz_direction${F}`]: "Menor es mejor", axz_amberlimit: 5, axz_redlimit: 10 },
        { axz_name: "Horas", [`axz_metric${F}`]: "Horas", [`axz_direction${F}`]: "Menor es mejor", axz_amberlimit: 100, axz_redlimit: 105 },
    ],
    msdyn_projectrisk: [
        { msdyn_projectriskid: "44444444-4444-4444-4444-444444444441", msdyn_subject: "Retraso en la aceptación del cliente", msdyn_mitigationplan: "Replanificar el hito de aceptación técnica", msdyn_riskprobability: 75, [`axz_impact${F}`]: "Alto", [`_ownerid_value${F}`]: "Ana Ruiz" },
        { msdyn_projectriskid: "44444444-4444-4444-4444-444444444442", msdyn_subject: "Sobrecoste de materiales", msdyn_mitigationplan: "Cerrar el pedido marco con el proveedor", msdyn_riskprobability: 45, axz_isshowstopper: true, [`axz_impact${F}`]: "Medio", [`_ownerid_value${F}`]: "Luis Gómez" },
    ],
};

const webAPI = {
    retrieveRecord: async (entity: string) => tables[entity]?.[0] ?? {},
    retrieveMultipleRecords: async (entity: string) => ({ entities: tables[entity] ?? [], nextLink: "" }),
} as unknown as ComponentFramework.WebApi;

const formatting = {
    formatCurrency: (value: number) => value.toLocaleString("es-ES", { style: "currency", currency: "EUR" }),
    formatDecimal: (value: number, precision = 2) => value.toLocaleString("es-ES", { minimumFractionDigits: precision, maximumFractionDigits: precision }),
    formatDateShort: (value: Date) => value.toLocaleDateString("es-ES"),
} as ComponentFramework.Formatting;

const text = strings as Record<string, string>;

ReactDOM.render(
    React.createElement(Dashboard, {
        projectId,
        entityName: "msdyn_project",
        webAPI,
        formatting,
        getString: (key: string) => text[key] ?? key,
        canSave: true,
        disabled: false,
        locale: "es-ES",
        theme: webLightTheme,
    }),
    document.getElementById("root"),
);
