using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;

namespace EvmSchemaSetup;

/// <summary>Central table of labels (key -> English, Spanish). English (1033) is the base language; Spanish (3082) only if installed.</summary>
internal static class Labels
{
    private const int English = 1033;
    private const int Spanish = 3082;

    private static readonly Dictionary<string, (string En, string Es)> Texts = new()
    {
        ["entity.name"] = ("EVM Opening Balance", "Saldo inicial EVM"),
        ["entity.collection"] = ("EVM Opening Balances", "Saldos iniciales EVM"),
        ["entity.description"] = ("Actual cost (AC) opening balance per task at the cutoff date, for projects migrated from MPP",
            "Coste real (AC) de partida por tarea a la fecha de corte, para proyectos migrados desde MPP"),
        ["axz_name"] = ("Name", "Nombre"),
        ["axz_projectid"] = ("Project", "Proyecto"),
        ["axz_projecttaskid"] = ("Task", "Tarea"),
        ["axz_mpptaskuniqueid"] = ("MPP Unique ID", "Id. único MPP"),
        ["axz_outlinenumber"] = ("Outline Number", "Número de esquema"),
        ["axz_taskname"] = ("Task Name", "Nombre de tarea"),
        ["axz_actualcost"] = ("Actual Cost", "Coste real total"),
        ["axz_actuallaborcost"] = ("Actual Labor Cost", "Coste real mano de obra"),
        ["axz_actualmaterialcost"] = ("Actual Material Cost", "Coste real material"),
        ["axz_actualfixedcost"] = ("Actual Fixed Cost", "Coste real fijo"),
        ["axz_actualwork"] = ("Actual Work (h)", "Trabajo real (h)"),
        ["axz_percentcomplete"] = ("% Complete at Cutoff", "% completado al corte"),
        ["axz_cutoffdate"] = ("Cutoff Date", "Fecha de corte"),
        ["axz_source"] = ("Source", "Origen"),
        ["axz_source.first"] = ("MPP Migration", "Migración MPP"),
        ["axz_source.second"] = ("Manual Adjustment", "Ajuste manual"),
        ["axz_sourcefile"] = ("Source File", "Fichero origen"),
        ["key.project_task"] = ("Project and MPP Task", "Proyecto y tarea MPP"),
        ["axz_evmopeningdate"] = ("EVM Opening Date", "Fecha inicio EVM"),
        ["axz_evmignoreactualsuntil"] = ("Ignore Actuals Until", "Ignorar actuals hasta"),
        ["axz_evmopeningactualcost"] = ("EVM Opening AC (Control)", "Saldo inicial AC (control)"),
        ["axz_acopening"] = ("AC opening balance", "AC saldo inicial"),
        ["axz_acopening.desc"] = ("Part of the actual cost (AC) that comes from the migrated opening balance (axz_evmopeningbalance).",
            "Parte del coste real (AC) que procede del saldo inicial migrado (axz_evmopeningbalance)."),
        ["axz_acprojectops"] = ("AC Project Operations actuals", "AC actuals de Project Operations"),
        ["axz_acprojectops.desc"] = ("Part of the actual cost (AC) that comes from Project Operations actuals.",
            "Parte del coste real (AC) que procede de los actuals de Project Operations."),
        ["snapshot.axz_source"] = ("Calculation source", "Origen del cálculo"),
        ["snapshot.axz_source.desc"] = ("Whether the snapshot was created from the form button or by an automated flow.",
            "Indica si el snapshot se creó con el botón del formulario o con un flujo automático."),
        ["snapshot.axz_source.first"] = ("Manual", "Manual"),
        ["snapshot.axz_source.second"] = ("Automatic", "Automático"),
        ["closing.entity.name"] = ("EVM Monthly Closing", "Cierre mensual EVM"),
        ["closing.entity.collection"] = ("EVM Monthly Closings", "Cierres mensuales EVM"),
        ["closing.entity.description"] = ("Monthly EVM closing dates maintained by the PMO and used by the closing flow",
            "Fechas de cierre mensual EVM mantenidas por la PMO y usadas por el flujo de cierre"),
        ["closing.key.reportingmonth"] = ("Reporting month", "Mes de reporte"),
        ["closing.axz_reportingmonth"] = ("Reporting month", "Mes de reporte"),
        ["closing.axz_closingdate"] = ("Closing date", "Fecha de cierre"),
        ["closing.axz_cutoffdate"] = ("Cutoff date", "Fecha de corte"),
        ["closing.axz_status"] = ("Status", "Estado"),
        ["closing.axz_status.pending"] = ("Pending", "Pendiente"),
        ["closing.axz_status.inprogress"] = ("In progress", "En curso"),
        ["closing.axz_status.completed"] = ("Completed", "Completado"),
        ["closing.axz_status.completederrors"] = ("Completed with errors", "Completado con errores"),
        ["closing.axz_executedon"] = ("Executed on", "Ejecutado el"),
        ["closing.axz_projectcount"] = ("Projects", "Proyectos"),
        ["closing.axz_okcount"] = ("OK", "Correctos"),
        ["closing.axz_skippedcount"] = ("Skipped", "Saltados"),
        ["closing.axz_errorcount"] = ("Errors", "Con error"),
        ["closing.axz_log"] = ("Log", "Registro")
    };

    public static bool SpanishEnabled { get; private set; }

    public static void Init(IOrganizationService service)
    {
        RetrieveProvisionedLanguagesResponse response = (RetrieveProvisionedLanguagesResponse)service.Execute(new RetrieveProvisionedLanguagesRequest());
        SpanishEnabled = response.RetrieveProvisionedLanguages.Contains(Spanish);
        Console.WriteLine(SpanishEnabled
            ? $"IDIOMAS: {English} (inglés) + {Spanish} (español)"
            : $"IDIOMAS: {English} (inglés); el idioma {Spanish} (español) no está instalado");
    }

    /// <summary>Builds a label with 1033 and, if installed, 3082.</summary>
    public static Label Make(string key)
    {
        (string en, string es) = Texts[key];
        Label label = new(en, English);
        if (SpanishEnabled) label.LocalizedLabels.Add(new LocalizedLabel(es, Spanish));
        return label;
    }

    /// <summary>True if the current label lacks any of the expected texts (1033 and, if enabled, 3082).</summary>
    public static bool Differs(Label? current, string key)
    {
        (string en, string es) = Texts[key];
        if (!Matches(current, English, en)) return true;
        return SpanishEnabled && !Matches(current, Spanish, es);
    }

    private static bool Matches(Label? current, int language, string expected)
    {
        string? actual = current?.LocalizedLabels.FirstOrDefault(l => l.LanguageCode == language)?.Label;
        return string.Equals(actual, expected, StringComparison.Ordinal);
    }
}
