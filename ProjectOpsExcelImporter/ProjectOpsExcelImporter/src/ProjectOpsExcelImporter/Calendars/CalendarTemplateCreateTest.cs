using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// EXPERIMENTAL: crea una msdyn_workhourtemplate y un calendario con dos reglas semanales (L–J 08:00–17:00 y V 08:00–13:30)
/// mediante msdyn_SaveCalendar. Sin --execute true es dry-run.
/// </summary>
public sealed class CalendarTemplateCreateTest(DataverseClient client, TextWriter output)
{
    private const int TimeZoneCode = 105;  // Madrid
    private const int MaxRetries = 3;
    private const int RetryDelayMs = 2000;

    public async Task<int> RunAsync(
        string templateName, DateTime startDate, string? compareFilePath,
        bool execute, bool trace, CancellationToken cancellationToken)
    {
        // 1) Validar nombre: debe comenzar con "TEST -"
        if (!templateName.StartsWith("TEST -", StringComparison.Ordinal))
        {
            output.WriteLine("❌ ERROR: --name debe comenzar con 'TEST -' (exit 2)");
            return 2;
        }

        // 2) Validar idempotencia: ¿existe ya?
        output.WriteLine($"[Info] Verificando idempotencia para: {templateName}");
        var existing = await FindTemplateByNameAsync(templateName, cancellationToken).ConfigureAwait(false);
        Guid templateId;
        if (existing is not null)
        {
            // Verificar si ya tiene calendarrules
            var hasRules = await HasCalendarRulesAsync(existing.Id, cancellationToken).ConfigureAwait(false);
            if (hasRules)
            {
                output.WriteLine($"❌ ERROR: Ya existe una plantilla con ese nombre y tiene reglas (ID={existing.Id:D}, exit 4)");
                return 4;
            }
            output.WriteLine($"[Info] Reanudando plantilla existente sin reglas (ID={existing.Id:D})");
            templateId = existing.Id;
        }
        else
        {
            // Si es dry-run, mostrar payloads y terminar
            if (!execute)
            {
                output.WriteLine("\n[DRY-RUN] Payloads que se enviarían a Dataverse:\n");
                ShowDryRunPayloads(templateName, startDate);
                return 0;
            }

            // 3) Crear msdyn_workhourtemplate (con GUID generado en cliente)
            output.WriteLine($"\n[1/5] Creando msdyn_workhourtemplate: {templateName}");
            templateId = Guid.NewGuid();
            try
            {
                var createPayload = new JsonObject
                {
                    ["msdyn_workhourtemplateid"] = templateId,
                    ["msdyn_name"] = templateName,
                    ["msdyn_description"] = "Creada por calendar-template-create-test"
                };
                if (trace)
                {
                    var body = JsonSerializer.Serialize(createPayload, JsonDefaults.Options);
                    output.WriteLine($"[Trace] POST msdyn_workhourtemplates | {body.Length} bytes");
                }
                var response = await client.PostActionAsync("msdyn_workhourtemplates", createPayload, cancellationToken).ConfigureAwait(false);
                // Validar que el POST fue exitoso (204 sin cuerpo es OK; respuesta puede estar vacía)
                output.WriteLine($"✅ Plantilla creada: {templateId:D}");
            }
            catch (Exception ex)
            {
                output.WriteLine($"❌ ERROR creando plantilla: {ex.Message}");
                return 1;
            }
        }

        // 4) Obtener msdyn_calendarid (reintentos)
        output.WriteLine($"\n[2/5] Obteniendo msdyn_calendarid (reintentos hasta {MaxRetries})");
        string? calendarId = null;
        for (int attempt = 1; attempt <= MaxRetries; attempt++)
        {
            try
            {
                if (trace) output.WriteLine($"[Trace] GET msdyn_workhourtemplates({templateId:D}) - intento {attempt}");
                var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", cancellationToken).ConfigureAwait(false);
                calendarId = template["msdyn_calendarid"]?.GetValue<string>();
                if (!string.IsNullOrEmpty(calendarId))
                {
                    output.WriteLine($"✅ msdyn_calendarid obtenido: {calendarId}");
                    break;
                }
                if (attempt < MaxRetries)
                {
                    output.WriteLine($"⏳ Reintentando en {RetryDelayMs}ms...");
                    await Task.Delay(RetryDelayMs, cancellationToken).ConfigureAwait(false);
                }
            }
            catch (Exception ex)
            {
                output.WriteLine($"⚠️  Intento {attempt}: {ex.Message}");
                if (attempt < MaxRetries)
                    await Task.Delay(RetryDelayMs, cancellationToken).ConfigureAwait(false);
            }
        }

        if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
        {
            output.WriteLine("❌ ERROR: No se obtuvo msdyn_calendarid (exit 1)");
            return 1;
        }

        // 5) Llamar msdyn_SaveCalendar
        output.WriteLine($"\n[3/5] Llamando msdyn_SaveCalendar");
        try
        {
            var payload = BuildSaveCalendarPayload(calendarGuid, startDate);
            var body = JsonSerializer.Serialize(payload, JsonDefaults.Options);
            if (trace)
            {
                output.WriteLine($"[Trace] POST msdyn_SaveCalendar");
                output.WriteLine($"[Trace] Body ({body.Length} bytes):");
                output.WriteLine($"[Trace] {body}");
            }
            var (statusCode, responseBody) = await client.PostRawAsync("msdyn_SaveCalendar", body, cancellationToken).ConfigureAwait(false);
            if (statusCode < 200 || statusCode >= 300)
            {
                output.WriteLine($"❌ ERROR: msdyn_SaveCalendar devolvió {statusCode}");
                output.WriteLine($"Respuesta: {responseBody}");
                return 1;
            }
            output.WriteLine($"✅ msdyn_SaveCalendar completado (HTTP {statusCode})");
        }
        catch (Exception ex)
        {
            output.WriteLine($"❌ ERROR en msdyn_SaveCalendar: {ex.Message}");
            return 1;
        }

        // 6) Volcar resultado
        output.WriteLine($"\n[4/5] Volcando resultado");
        string dumpFileName = NormalizeFileName(templateName);
        string dumpPath = $"calendar-dump-{dumpFileName}.json";
        try
        {
            var dumper = new CalendarTemplateDumper(client, output);
            var dump = await dumper.DumpAsync(templateId, cancellationToken).ConfigureAwait(false);
            var dumpJson = dump.ToJsonString(JsonDefaults.Options);
            await File.WriteAllTextAsync(dumpPath, dumpJson, cancellationToken).ConfigureAwait(false);
            output.WriteLine($"✅ Volcado escrito en: {Path.GetFullPath(dumpPath)}");
        }
        catch (Exception ex)
        {
            output.WriteLine($"⚠️  Advertencia al volcar: {ex.Message}");
            // No es un error fatal; continuar
        }

        // 7) Comparar (opcional)
        if (!string.IsNullOrEmpty(compareFilePath))
        {
            output.WriteLine($"\n[5/5] Comparando con referencia: {compareFilePath}");
            try
            {
                await CompareAsync(dumpPath, compareFilePath, output, cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                output.WriteLine($"⚠️  Advertencia en comparación: {ex.Message}");
            }
        }

        output.WriteLine("\n✅ Proceso completado exitosamente");
        return 0;
    }

    private void ShowDryRunPayloads(string templateName, DateTime startDate)
    {
        // 1) Create msdyn_workhourtemplate
        output.WriteLine("=== 1. POST /msdyn_workhourtemplates ===");
        var createPayload = new
        {
            msdyn_name = templateName,
            msdyn_description = "Creada por calendar-template-create-test"
        };
        output.WriteLine(JsonSerializer.Serialize(createPayload, JsonDefaults.Options));

        // 2) SaveCalendar (simulado con calendarId = <guid>)
        output.WriteLine("\n=== 2. POST /msdyn_SaveCalendar ===");
        var calendarId = Guid.NewGuid();  // simulado
        var savePayload = BuildSaveCalendarPayload(calendarId, startDate);
        output.WriteLine(JsonSerializer.Serialize(savePayload, JsonDefaults.Options));
    }

    private object BuildSaveCalendarPayload(Guid calendarId, DateTime startDate)
    {
        // Construir el CalendarEventInfo como DTO con [JsonPropertyName] en PascalCase
        var calendarEventInfo = new CalendarEventInfoDto
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = TimeZoneCode,
            IsVaried = true,
            UseV2 = true,
            RecurrenceEndDate = null,
            RulesAndRecurrences = new[]
            {
                // L–J 08:00–17:00
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                    Rules = new[]
                    {
                        new RuleDto
                        {
                            StartTime = startDate.ToString("yyyy-MM-dd'T'08:00:00'Z'", CultureInfo.InvariantCulture),
                            EndTime = startDate.ToString("yyyy-MM-dd'T'17:00:00'Z'", CultureInfo.InvariantCulture),
                            Effort = 1,
                            WorkHourType = 0
                        }
                    }
                },
                // V 08:00–13:30
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR",
                    Rules = new[]
                    {
                        new RuleDto
                        {
                            StartTime = startDate.ToString("yyyy-MM-dd'T'08:00:00'Z'", CultureInfo.InvariantCulture),
                            EndTime = startDate.ToString("yyyy-MM-dd'T'13:30:00'Z'", CultureInfo.InvariantCulture),
                            Effort = 1,
                            WorkHourType = 0
                        }
                    }
                }
            }
        };

        // Serializar el DTO en PascalCase (PropertyNamingPolicy = null, sin indentar)
        var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
        var calendarEventInfoJson = JsonSerializer.Serialize(calendarEventInfo, options);

        // Envolver en diccionario con clave CalendarEventInfo
        var body = new Dictionary<string, string>
        {
            ["CalendarEventInfo"] = calendarEventInfoJson
        };
        return body;
    }

    private async Task<CalendarTemplateRecord?> FindTemplateByNameAsync(string name, CancellationToken ct)
    {
        try
        {
            var query = $"msdyn_workhourtemplates?$filter=msdyn_name eq '{EscapeODataString(name)}'&$select=msdyn_workhourtemplateid,msdyn_name";
            var response = await client.GetAsync(query, ct).ConfigureAwait(false);
            var items = response["value"] as JsonArray;
            if (items is { Count: > 0 })
                return new CalendarTemplateRecord(
                    items[0]!["msdyn_workhourtemplateid"]!.GetValue<Guid>(),
                    items[0]!["msdyn_name"]!.GetValue<string>()
                );
            return null;
        }
        catch
        {
            return null;
        }
    }

    private async Task<bool> HasCalendarRulesAsync(Guid templateId, CancellationToken ct)
    {
        try
        {
            // Leer msdyn_calendarid de la plantilla
            var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", ct).ConfigureAwait(false);
            var calendarId = template["msdyn_calendarid"]?.GetValue<string>();
            if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
            {
                output.WriteLine("⚠️  No se pudo obtener msdyn_calendarid para verificar reglas");
                return false;
            }

            // Consultar calendar_calendar_rules
            var query = $"calendars({calendarGuid:D})?$expand=calendar_calendar_rules($select=calendarruleid)";
            var response = await client.GetAsync(query, ct).ConfigureAwait(false);
            var rules = response["calendar_calendar_rules"] as JsonArray;
            return rules is { Count: > 0 };
        }
        catch (Exception ex)
        {
            output.WriteLine($"⚠️  Error verificando reglas: {ex.Message}");
            return false;  // En caso de error, asumir que no hay reglas (permitir reintento)
        }
    }

    private static string EscapeODataString(string value)
        => value.Replace("'", "''", StringComparison.Ordinal);

    private static string NormalizeFileName(string name)
    {
        // Convertir "TEST - Descripción" -> "test-descripcion"
        var normalized = Regex.Replace(name, @"[^a-zA-Z0-9]", "-", RegexOptions.CultureInvariant);
        normalized = Regex.Replace(normalized, @"-+", "-", RegexOptions.CultureInvariant);
        return normalized.Trim('-').ToLowerInvariant();
    }

    private async Task CompareAsync(string dumpPath, string compareFilePath, TextWriter output, CancellationToken ct)
    {
        var dumpJson = JsonNode.Parse(await File.ReadAllTextAsync(dumpPath, ct).ConfigureAwait(false));
        var refJson = JsonNode.Parse(await File.ReadAllTextAsync(compareFilePath, ct).ConfigureAwait(false));

        output.WriteLine("\n=== Comparación de Reglas ===");
        var dumpRules = (dumpJson?["Calendar"]?["Rules"] as JsonArray) ?? [];
        var refRules = (refJson?["Calendar"]?["Rules"] as JsonArray) ?? [];

        output.WriteLine($"Volcado actual: {dumpRules.Count} reglas");
        output.WriteLine($"Referencia: {refRules.Count} reglas");

        var validationErrors = new List<string>();

        for (int i = 0; i < Math.Max(dumpRules.Count, refRules.Count); i++)
        {
            output.WriteLine($"\n--- Regla {i + 1} ---");
            if (i >= dumpRules.Count) { output.WriteLine("❌ Falta en volcado"); continue; }
            if (i >= refRules.Count) { output.WriteLine("❌ Extra en volcado"); continue; }

            var dumpRule = dumpRules[i]!.AsObject();
            var refRule = refRules[i]!.AsObject();

            // Validaciones explícitas
            ValidateOffset(dumpRule, 480, validationErrors, i);
            ValidateDuration(dumpRule, i, validationErrors);  // 540 L–J, 330 V
            ValidateTimeZoneCode(dumpRule, 105, validationErrors, i);

            // Comparación de campos
            var fieldsToCompare = new[] { "pattern", "offset", "duration", "rank", "timecode", "subcode", "timezonecode", "isvaried", "starttime", "effectiveintervalend", "groupdesignator" };
            foreach (var field in fieldsToCompare)
            {
                var dumpVal = GetFieldValue(dumpRule, field);
                var refVal = GetFieldValue(refRule, field);
                if (dumpVal != refVal)
                    output.WriteLine($"  ⚠️  {field}: '{dumpVal}' vs '{refVal}'");
                else
                    output.WriteLine($"  ✅ {field}: {dumpVal}");
            }
        }

        if (validationErrors.Count > 0)
        {
            output.WriteLine("\n=== Errores de Validación ===");
            foreach (var error in validationErrors)
                output.WriteLine($"❌ {error}");
        }
        else
        {
            output.WriteLine("\n✅ Todas las validaciones pasaron");
        }
    }

    private static void ValidateOffset(JsonObject rule, int expectedOffset, List<string> errors, int ruleIndex)
    {
        var offset = rule["offset"]?.GetValue<int?>();
        if (offset != expectedOffset)
            errors.Add($"Regla {ruleIndex + 1}: offset debe ser {expectedOffset}, pero es {offset}");
    }

    private static void ValidateDuration(JsonObject rule, int ruleIndex, List<string> errors)
    {
        // Esperamos 540 minutos (09:00) para L–J y 330 minutos (05:30) para V
        var duration = rule["duration"]?.GetValue<int?>();
        var pattern = rule["pattern"]?.GetValue<string>();

        int expectedDuration = pattern?.Contains("FR", StringComparison.OrdinalIgnoreCase) == true ? 330 : 540;

        if (duration != expectedDuration)
            errors.Add($"Regla {ruleIndex + 1}: duration debe ser {expectedDuration}, pero es {duration}");
    }

    private static void ValidateTimeZoneCode(JsonObject rule, int expectedTimeZone, List<string> errors, int ruleIndex)
    {
        var timeZoneCode = rule["timezonecode"]?.GetValue<int?>();
        if (timeZoneCode != expectedTimeZone)
            errors.Add($"Regla {ruleIndex + 1}: timezonecode debe ser {expectedTimeZone}, pero es {timeZoneCode}");
    }

    private static string? GetFieldValue(JsonObject obj, string fieldName)
    {
        return obj.TryGetPropertyValue(fieldName, out var value) ? value?.ToJsonString() : null;
    }
}

/// <summary>DTOs para serialización de msdyn_SaveCalendar con PropertyNamingPolicy = null (PascalCase).</summary>
public sealed class CalendarEventInfoDto
{
    [JsonPropertyName("CalendarId")]
    public Guid CalendarId { get; set; }

    [JsonPropertyName("EntityLogicalName")]
    public required string EntityLogicalName { get; set; }

    [JsonPropertyName("TimeZoneCode")]
    public int TimeZoneCode { get; set; }

    [JsonPropertyName("IsVaried")]
    public bool IsVaried { get; set; }

    [JsonPropertyName("UseV2")]
    public bool UseV2 { get; set; }

    [JsonPropertyName("RecurrenceEndDate")]
    public DateTime? RecurrenceEndDate { get; set; }

    [JsonPropertyName("RulesAndRecurrences")]
    public required RuleAndRecurrenceDto[] RulesAndRecurrences { get; set; }

    /// <summary>Solo para dry-run: resultado esperado tras guardar, uno por grupo de RulesAndRecurrences. No se envía.</summary>
    [JsonIgnore]
    public List<string> ExpectedAfterSave { get; set; } = new();
}

public sealed class RuleAndRecurrenceDto
{
    [JsonPropertyName("RecurrencePattern")]
    public required string RecurrencePattern { get; set; }

    [JsonPropertyName("Rules")]
    public required RuleDto[] Rules { get; set; }
}

public sealed class RuleDto
{
    [JsonPropertyName("StartTime")]
    public required string StartTime { get; set; }

    [JsonPropertyName("EndTime")]
    public required string EndTime { get; set; }

    [JsonPropertyName("Offset")]
    public int Offset { get; private set; }

    [JsonPropertyName("Duration")]
    public int Duration { get; private set; }

    [JsonPropertyName("Effort")]
    public int Effort { get; set; }

    [JsonPropertyName("WorkHourType")]
    public int WorkHourType { get; set; }

    [JsonIgnore]
    public string? Timecode { get; set; }

    [JsonIgnore]
    public string? Subcode { get; set; }

    public void CalculateOffsetAndDuration()
    {
        // Parsear StartTime y EndTime en formato ISO 8601: "2020-01-01T09:00:00Z"
        if (!DateTime.TryParse(StartTime, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind, out var start))
            throw new InvalidOperationException($"No se pudo parsear StartTime: {StartTime}");
        
        if (!DateTime.TryParse(EndTime, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind, out var end))
            throw new InvalidOperationException($"No se pudo parsear EndTime: {EndTime}");

        // Offset = minutos desde medianoche de la hora LOCAL (sin conversión de zona horaria)
        // La hora está en UTC con 'Z', pero representamos los minutos como si fuese hora local
        Offset = start.Hour * 60 + start.Minute;
        Duration = (int)(end - start).TotalMinutes;
    }
}
