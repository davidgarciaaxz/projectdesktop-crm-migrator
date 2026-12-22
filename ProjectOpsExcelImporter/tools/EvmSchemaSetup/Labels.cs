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
        ["axz_etcplan"] = ("ETC (plan)", "ETC (plan)"),
        ["axz_etcplan.desc"] = ("Remaining cost of the current plan after the cutoff (planned labor of the assignments + material/expense estimate lines).",
            "Coste pendiente del plan vigente tras el corte (mano de obra planificada de las asignaciones + líneas de estimación de material/gasto)."),
        ["axz_eacplan"] = ("EAC (plan)", "EAC (plan)"),
        ["axz_eacplan.desc"] = ("Estimate at completion = AC + ETC (plan). Main EAC agreed with the PMO.",
            "Estimación a la conclusión = AC + ETC (plan). EAC principal acordado con la PMO."),
        ["axz_vacplan"] = ("VAC (plan)", "VAC (plan)"),
        ["axz_vacplan.desc"] = ("BAC − EAC (plan). Positive = saving, negative = overrun.",
            "BAC − EAC (plan). Positivo = ahorro, negativo = sobrecoste."),
        ["axz_vaccpi"] = ("VAC (by performance)", "VAC (por desempeño)"),
        ["axz_vaccpi.desc"] = ("BAC − BAC/CPI: variance at completion if the current cost efficiency continues.",
            "BAC − BAC/CPI: desviación a la conclusión si se mantiene la eficiencia de coste actual."),
        ["axz_esmonths"] = ("ES (months)", "ES (meses)"),
        ["axz_esmonths.desc"] = ("Earned Schedule in months: up to which month of the baseline (PV) the earned value reaches, fractional.",
            "Earned Schedule en meses: hasta qué mes de la línea base (PV) llega el valor ganado, con decimales."),
        ["axz_atmonths"] = ("AT (months)", "AT (meses)"),
        ["axz_atmonths.desc"] = ("Actual time in months from the first month with PV to the cutoff (cutoff month prorated).",
            "Tiempo transcurrido en meses desde el primer mes con PV hasta el corte (mes de corte prorrateado)."),
        ["axz_svtmonths"] = ("SV_t (months)", "SV_t (meses)"),
        ["axz_svtmonths.desc"] = ("ES − AT. Negative = delay in months.",
            "ES − AT. Negativo = retraso en meses."),
        ["axz_pdmonths"] = ("PD (months)", "PD (meses)"),
        ["axz_pdmonths.desc"] = ("Planned duration of the baseline in months (first to last month with PV).",
            "Duración planificada de la línea base en meses (del primer al último mes con PV)."),
        ["axz_eactmonths"] = ("EAC_t (months)", "EAC_t (meses)"),
        ["axz_eactmonths.desc"] = ("Expected duration in months up to the last month with planned cost in the current plan.",
            "Duración prevista en meses hasta el último mes con coste planificado en el plan vigente."),
        ["axz_vactmonths"] = ("VAC_t (months)", "VAC_t (meses)"),
        ["axz_vactmonths.desc"] = ("PD − EAC_t. Negative = finishing later than the baseline.",
            "PD − EAC_t. Negativo = se termina más tarde que la línea base."),
        ["axz_eactesmonths"] = ("EAC_t by ES (months)", "EAC_t por ES (meses)"),
        ["axz_eactesmonths.desc"] = ("PD / SPI(t): expected duration if the current schedule efficiency continues.",
            "PD / SPI(t): duración prevista si se mantiene la eficiencia de plazo actual."),
        ["axz_vactesmonths"] = ("VAC_t by ES (months)", "VAC_t por ES (meses)"),
        ["axz_vactesmonths.desc"] = ("PD − EAC_t by ES. Negative = later than the baseline.",
            "PD − EAC_t por ES. Negativo = más tarde que la línea base."),
        ["axz_scd"] = ("SCD (baseline end)", "SCD (fin línea base)"),
        ["axz_scd.desc"] = ("Scheduled completion date: last month with PV in the baseline.",
            "Fecha de fin planificada: último mes con PV en la línea base."),
        ["axz_eact"] = ("EAC_t (forecast end)", "EAC_t (fin previsto)"),
        ["axz_eact.desc"] = ("Forecast end: last month with planned cost in the current plan.",
            "Fin previsto: último mes con coste planificado en el plan vigente."),
        ["axz_forecastjson"] = ("Forecast (JSON)", "Previsión (JSON)"),
        ["axz_forecastjson.desc"] = ("Monthly forecast after the cutoff (planned cost and expected EV) used by the EVM dashboard S-curve.",
            "Previsión mensual tras el corte (coste planificado y EV previsto) que usa la curva S del panel EVM."),
        ["eacmethod.plan"] = ("AC + ETC (plan)", "AC + ETC (plan)"),
        ["snapshot.axz_source"] = ("Calculation source", "Origen del cálculo"),
        ["snapshot.axz_source.desc"] = ("Whether the snapshot was created from the form button or by an automated flow.",
            "Indica si el snapshot se creó con el botón del formulario o con un flujo automático."),
        ["snapshot.axz_source.first"] = ("Manual", "Manual"),
        ["snapshot.axz_source.second"] = ("Automatic", "Automático"),
        ["closing.entity.name"] = ("EVM Monthly Closing", "Cierre mensual EVM"),
        ["closing.entity.collection"] = ("EVM Monthly Closings", "Cierres mensuales EVM"),
        ["closing.entity.description"] = ("Monthly EVM closing calendar: one row per reporting month with the date the closing flow runs, the cutoff date and the execution result.",
            "Calendario de cierres mensuales EVM: una fila por mes de reporte con la fecha en que se ejecuta el flujo de cierre, la fecha de corte y el resultado de la ejecución."),
        ["closing.axz_name.desc"] = ("Reporting month in yyyy-MM format.", "Mes de reporte en formato aaaa-MM."),
        ["closing.axz_reportingmonth.desc"] = ("First day of the reporting month. Only one closing per month.",
            "Primer día del mes de reporte. Solo un cierre por mes."),
        ["closing.axz_closingdate.desc"] = ("Date on which the monthly closing flow calculates and saves the EVM snapshots.",
            "Fecha en la que el flujo de cierre mensual calcula y guarda los snapshots EVM."),
        ["closing.axz_cutoffdate.desc"] = ("Cutoff date for the EVM calculation (planned value and actuals up to this date). Usually the last day of the reporting month.",
            "Fecha de corte del cálculo EVM (valor planificado y costes reales hasta esta fecha). Normalmente el último día del mes de reporte."),
        ["closing.axz_status.desc"] = ("Closing status: Pending (the flow will run it on the closing date), In progress, Completed or Completed with errors. Set back to Pending to run it again.",
            "Estado del cierre: Pendiente (el flujo lo ejecutará en la fecha de cierre), En curso, Completado o Completado con errores. Volver a Pendiente para repetirlo."),
        ["closing.axz_executedon.desc"] = ("Date and time when the flow started the closing.", "Fecha y hora en que el flujo inició el cierre."),
        ["closing.axz_projectcount.desc"] = ("Number of active projects processed.", "Número de proyectos activos procesados."),
        ["closing.axz_okcount.desc"] = ("Projects whose EVM snapshot was saved.", "Proyectos cuyo snapshot EVM se guardó."),
        ["closing.axz_skippedcount.desc"] = ("Projects skipped because they have no current baseline.", "Proyectos saltados por no tener línea base vigente."),
        ["closing.axz_errorcount.desc"] = ("Projects whose calculation failed.", "Proyectos cuyo cálculo falló."),
        ["closing.axz_log.desc"] = ("Projects skipped or with errors and the reason, one per line.", "Proyectos saltados o con error y el motivo, uno por línea."),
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
        ["closing.axz_log"] = ("Log", "Registro"),
        ["project.axz_contractprice"] = ("Contract price", "Precio contractual"),
        ["project.axz_contractprice.desc"] = ("Contract sale price of the project. Used by the EVM dashboard to calculate the margin at completion (contract price minus EAC).",
            "Precio de venta del contrato del proyecto. El panel EVM lo usa para calcular el margen a cierre (precio contractual menos EAC)."),
        ["project.axz_reserve"] = ("Reserve", "Reserva"),
        ["project.axz_reserve.desc"] = ("Contingency or management reserve of the project, not included in the baseline (BAC). Shown in the EVM dashboard.",
            "Reserva de contingencia o de gestión del proyecto, no incluida en la línea base (BAC). Se muestra en el panel EVM."),
        ["project.axz_contractnumber"] = ("Contract number", "Número de contrato"),
        ["project.axz_contractnumber.desc"] = ("Customer contract reference shown in the project summary header.",
            "Referencia del contrato con el cliente que aparece en la cabecera del resumen del proyecto."),
        ["project.axz_contractsigndate"] = ("Contract signing date", "Fecha de firma del contrato"),
        ["project.axz_contractsigndate.desc"] = ("Date the customer contract was signed.", "Fecha en que se firmó el contrato con el cliente."),
        ["risk.axz_isshowstopper"] = ("Showstopper", "Bloqueante (showstopper)"),
        ["risk.axz_isshowstopper.desc"] = ("Marks a risk that blocks the project and must be escalated to the steering committee. Shown as Showstopper in the EVM dashboard.",
            "Marca un riesgo que bloquea el proyecto y debe escalarse al comité. Se muestra como Showstopper en el panel EVM."),
        ["risk.axz_isshowstopper.yes"] = ("Yes", "Sí"),
        ["risk.axz_isshowstopper.no"] = ("No", "No"),
        ["task.axz_contractualdate"] = ("Contractual date", "Fecha contractual"),
        ["task.axz_contractualdate.desc"] = ("Contractual due date of the milestone, compared with the baseline and current finish dates in the EVM dashboard.",
            "Fecha contractual de vencimiento del hito, que el panel EVM compara con la fecha de línea base y la fecha de fin actual.")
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
