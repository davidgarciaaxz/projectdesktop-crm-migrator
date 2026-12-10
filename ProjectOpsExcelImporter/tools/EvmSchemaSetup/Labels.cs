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
        ["axz_evmopeningactualcost"] = ("EVM Opening AC (Control)", "Saldo inicial AC (control)")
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
