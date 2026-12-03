using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Servicio compartido para resolver Calendar Templates con la lógica de búsqueda:
/// GUID determinista → mapping (appsettings + calendar-templates.json) → nombre generado.
/// Usado por create-calendar-template e import.
/// </summary>
public sealed class CalendarTemplateLookup(DataverseClient client)
{
    public sealed record TemplateSearchResult(
        CalendarTemplateRecord? Template,
        string SearchMethod);  // "GUID determinista", "mapping", "nombre", ""

    /// <summary>Busca plantilla con lógica de prioridad: GUID determinista → mapping → nombre.</summary>
    public async Task<TemplateSearchResult> FindTemplateAsync(
        Guid deterministicGuid, string fingerprint, string templateName,
        CalendarImportSettings settings, CancellationToken cancellationToken)
    {
        // 1. Buscar por GUID determinista
        try
        {
            var response = await client.GetAsync($"msdyn_workhourtemplates({deterministicGuid:D})?$select=msdyn_workhourtemplateid,msdyn_name", cancellationToken)
                .ConfigureAwait(false);
            var found = new CalendarTemplateRecord(deterministicGuid, response["msdyn_name"]!.GetValue<string>());
            return new TemplateSearchResult(found, "GUID determinista");
        }
        catch { }

        // 2. Buscar por GUID en mapping (calendarTemplates de appsettings)
        var mapping = settings.CalendarTemplates.FirstOrDefault(m => string.Equals(m.Fingerprint?.Trim(), fingerprint, StringComparison.OrdinalIgnoreCase));
        if (mapping?.Id is { } mappingId)
        {
            try
            {
                var response = await client.GetAsync($"msdyn_workhourtemplates({mappingId:D})?$select=msdyn_workhourtemplateid,msdyn_name", cancellationToken)
                    .ConfigureAwait(false);
                var found = new CalendarTemplateRecord(mappingId, response["msdyn_name"]!.GetValue<string>());
                return new TemplateSearchResult(found, "mapping");
            }
            catch { }
        }

        // 3. Buscar por nombre exacto
        try
        {
            var query = $"msdyn_workhourtemplates?$filter=msdyn_name eq '{EscapeODataString(templateName)}'&$select=msdyn_workhourtemplateid,msdyn_name";
            var response = await client.GetAsync(query, cancellationToken).ConfigureAwait(false);
            var items = response["value"] as JsonArray;
            if (items is { Count: > 0 })
            {
                var found = new CalendarTemplateRecord(
                    items[0]!["msdyn_workhourtemplateid"]!.GetValue<Guid>(),
                    items[0]!["msdyn_name"]!.GetValue<string>()
                );
                return new TemplateSearchResult(found, "nombre");
            }
        }
        catch { }

        return new TemplateSearchResult(null, "");
    }

    /// <summary>Verifica si una plantilla tiene reglas vigentes (uso interno para verificación).</summary>
    public async Task<bool> HasCalendarRulesAsync(Guid templateId, CancellationToken cancellationToken)
    {
        try
        {
            var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", cancellationToken).ConfigureAwait(false);
            var calendarId = template["msdyn_calendarid"]?.GetValue<string>();
            if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
                return false;

            var query = $"calendars({calendarGuid:D})?$expand=calendar_calendar_rules($select=calendarruleid)";
            var response = await client.GetAsync(query, cancellationToken).ConfigureAwait(false);
            var rules = response["calendar_calendar_rules"] as JsonArray;
            return rules is { Count: > 0 };
        }
        catch
        {
            return false;
        }
    }

    private static string EscapeODataString(string value) => value.Replace("'", "''");
}
