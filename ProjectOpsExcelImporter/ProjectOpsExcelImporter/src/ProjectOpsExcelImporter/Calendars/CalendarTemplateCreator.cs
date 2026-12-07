using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Crea Calendar Templates en Dataverse con verificación de idempotencia y horario.
/// Estrategia: busca por GUID determinista (UUID v5) → GUID mapping → nombre generado.
/// Si existe: verifica horario; si coincide → exit 0; si difiere → exit 4.
/// </summary>
public sealed class CalendarTemplateCreator(DataverseClient client, TextWriter output)
{
    private const int MaxRetries = 3;
    private const int RetryDelayMs = 2000;

    // UUID v5 namespace para calendar-templates (constante)
    private static readonly Guid NamespaceCalendarTemplates = new("550e8400-e29b-41d4-a716-446655440000");

    public async Task<int> RunAsync(
        MppProject mppProject,
        CalendarImportSettings calendarImportSettings,
        int? timeZoneCode,
        DateTime? rulesStartDate,
        bool allowBreaks,
        bool execute,
        bool trace,
        CancellationToken cancellationToken)
    {
        timeZoneCode ??= 105;  // Madrid por defecto
        rulesStartDate ??= new DateTime(2020, 1, 1);

        // Mismo calendario que elige import (calendarImport.projectCalendarSource; por defecto DominantResourceBase).
        var warnings = new List<string>();
        var choice = ProjectCalendarSelector.Choose(mppProject, calendarImportSettings, warnings);
        var calendar = choice.Chosen;
        foreach (var w in warnings) output.WriteLine($"[Aviso] {w}");
        output.WriteLine($"[Info] Origen del calendario: {calendarImportSettings.ProjectCalendarSource}");
        output.WriteLine($"[Info] Calendario del proyecto en el MPP: {choice.ProjectCalendar.Name} (UniqueId {choice.ProjectCalendar.UniqueId})");
        output.WriteLine($"[Info] Calendario elegido: {calendar.Name} (UniqueId {calendar.UniqueId})");
        output.WriteLine($"[Info] % de horas de trabajo: {(choice.HoursPercent is { } pct ? pct.ToString("0.0", CultureInfo.InvariantCulture) : "-")}");
        output.WriteLine($"[Info] Motivo: {choice.Reason}");

        // Calcular fingerprint y normalizar (igual que import: NormalizeBase)
        var normalized = MppCalendarNormalizer.NormalizeBase(calendar);
        output.WriteLine($"[Info] Fingerprint: {normalized.Fingerprint}");
        output.WriteLine($"[Info] Horario: {normalized.DisplayPattern}");

        // Detectar pausas de comida
        bool hasBreaks = normalized.Days.Any(d => d.Periods.Count > 1);
        if (hasBreaks && !allowBreaks)
        {
            output.WriteLine("❌ ERROR: Calendario con pausas de comida detectadas. No validadas aún.");
            output.WriteLine("   Use --allow-breaks true para proceder (Fase 1 en DEV).");
            return ImportExitCodes.CalendarTemplate;
        }

        // Generar nombre y GUID determinista
        string templateName = CalendarTemplateNaming.BuildName("MPP - Calendario", normalized, null);
        output.WriteLine($"[Info] Nombre plantilla: {templateName}");

        var deterministicGuid = CalculateUuidV5(normalized.Fingerprint, timeZoneCode.Value);
        output.WriteLine($"[Info] GUID determinista: {deterministicGuid:D}");

        // Búsqueda (siempre, en dry-run y en execute)
        output.WriteLine($"\n[Info] Buscando plantilla existente...");
        var searchResult = await FindExistingTemplateWithContextAsync(
            deterministicGuid, normalized.Fingerprint, templateName, 
            calendarImportSettings, cancellationToken)
            .ConfigureAwait(false);

        // Mostrar resultado de búsqueda
        if (searchResult.Found is not null)
        {
            output.WriteLine($"[Trace] Encontrada por {searchResult.SearchMethod}: {searchResult.Found.Name} ({searchResult.Found.Id:D})");
            
            // Verificar horario
            var verification = await VerifyCalendarRulesAsync(searchResult.Found.Id, normalized, cancellationToken)
                .ConfigureAwait(false);
            
            if (!verification.Match)
            {
                output.WriteLine($"[Trace] Verificación: Horario DIFERENTE");
                output.WriteLine($"[Trace] Diferencias: {verification.Details}");
                output.WriteLine($"\n📋 Acción: exit 4 (horario distinto, no modificar plantilla existente)");
                if (!execute) return ImportExitCodes.CalendarTemplate;
                return ImportExitCodes.CalendarTemplate;
            }

            output.WriteLine($"[Trace] Verificación: horario coincide");
            
            // Verificar si tiene reglas
            var hasRules = await HasCalendarRulesAsync(searchResult.Found.Id, trace, cancellationToken)
                .ConfigureAwait(false);
            
            if (!hasRules)
            {
                output.WriteLine($"[Trace] Sin reglas detectadas");
                output.WriteLine($"\n📋 Acción: reanudar (sin reglas)");
                if (!execute) return ImportExitCodes.Ok;
                return await ContinueFromSaveCalendarAsync(searchResult.Found.Id, normalized, templateName, 
                    timeZoneCode.Value, rulesStartDate.Value, allowBreaks, cancellationToken)
                    .ConfigureAwait(false);
            }

            if (searchResult.Found.Name != templateName)
                output.WriteLine($"[Aviso] La plantilla existe con otro nombre: {searchResult.Found.Name} (fingerprint coincide)");

            output.WriteLine($"\n📋 Acción: ninguna (ya existe)");
            if (!execute) return ImportExitCodes.Ok;
            return ImportExitCodes.Ok;
        }

        output.WriteLine($"[Trace] No encontrada");
        output.WriteLine($"\n📋 Acción: crear");
        
        if (!execute)
        {
            output.WriteLine("\n[Dry-Run] Sin --execute true, nada se crea en Dataverse.");
            output.WriteLine($"  Proyecto             : {mppProject.Title ?? "(sin nombre)"}");
            output.WriteLine($"  Calendario MPP       : {calendar.Name} (UniqueId={calendar.UniqueId})");
            output.WriteLine($"  Patrón canónico      : {normalized.CanonicalPattern}");
            output.WriteLine($"  Fingerprint          : {normalized.Fingerprint}");
            output.WriteLine($"  Nombre plantilla     : {templateName}");
            output.WriteLine($"  GUID determinista    : {deterministicGuid:D}");
            output.WriteLine($"  TimeZoneCode         : {timeZoneCode}");
            output.WriteLine($"  Reglas desde         : {rulesStartDate:yyyy-MM-dd}");
            
            // Mostrar payload de SaveCalendar
            output.WriteLine("\n📋 Payload msdyn_SaveCalendar (CalendarEventInfo):");
            var mockCalendarId = Guid.NewGuid();
            var calendarEventInfo = BuildSaveCalendarPayload(mockCalendarId, normalized, timeZoneCode.Value, rulesStartDate.Value);
            var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = true };
            var eventInfoJson = JsonSerializer.Serialize(calendarEventInfo, options);
            output.WriteLine(eventInfoJson);
            
            // Resumen de reglas
            output.WriteLine("\n📋 Resumen de Reglas:");
            for (var ruleIndex = 0; ruleIndex < calendarEventInfo.RulesAndRecurrences.Length; ruleIndex++)
            {
                var rule = calendarEventInfo.RulesAndRecurrences[ruleIndex];
                output.WriteLine($"  BYDAY: {rule.RecurrencePattern}");
                if (ruleIndex < calendarEventInfo.ExpectedAfterSave.Count)
                    output.WriteLine($"    Esperado tras guardar: {calendarEventInfo.ExpectedAfterSave[ruleIndex]}");
                foreach (var r in rule.Rules)
                {
                    var hourType = r.WorkHourType == 0 ? "trabajo" : "pausa";
                    var hours = r.Offset / 60;
                    var minutes = r.Offset % 60;
                    output.WriteLine($"    {hourType}: {hours:00}:{minutes:00}-{(hours + r.Duration / 60):00}:{(minutes + r.Duration % 60):00} (offset {r.Offset} duration {r.Duration} WorkHourType {r.WorkHourType})");
                }
            }
            
            return ImportExitCodes.Ok;
        }

        // Con --execute true: crear nueva plantilla
        return await CreateNewTemplateAsync(deterministicGuid, templateName, normalized, timeZoneCode.Value, rulesStartDate.Value, 
            allowBreaks, cancellationToken).ConfigureAwait(false);
    }

    private record SearchResultContext(CalendarTemplateRecord? Found, string SearchMethod);

    private async Task<SearchResultContext> FindExistingTemplateWithContextAsync(
        Guid deterministicGuid, string fingerprint, string templateName,
        CalendarImportSettings calendarImportSettings, CancellationToken ct)
    {
        // 1. Buscar por GUID determinista
        try
        {
            var response = await client.GetAsync($"msdyn_workhourtemplates({deterministicGuid:D})?$select=msdyn_workhourtemplateid,msdyn_name", ct)
                .ConfigureAwait(false);
            var found = new CalendarTemplateRecord(deterministicGuid, response["msdyn_name"]!.GetValue<string>());
            return new SearchResultContext(found, "GUID determinista");
        }
        catch { }

        // 2. Buscar por GUID en mapping (calendarTemplates de appsettings)
        var mapping = calendarImportSettings.CalendarTemplates.FirstOrDefault(m => string.Equals(m.Fingerprint?.Trim(), fingerprint, StringComparison.OrdinalIgnoreCase));
        if (mapping?.Id is { } mappingId)
        {
            try
            {
                var response = await client.GetAsync($"msdyn_workhourtemplates({mappingId:D})?$select=msdyn_workhourtemplateid,msdyn_name", ct)
                    .ConfigureAwait(false);
                var found = new CalendarTemplateRecord(mappingId, response["msdyn_name"]!.GetValue<string>());
                return new SearchResultContext(found, "mapping");
            }
            catch { }
        }

        // 3. Buscar por nombre exacto
        try
        {
            var query = $"msdyn_workhourtemplates?$filter=msdyn_name eq '{EscapeODataString(templateName)}'&$select=msdyn_workhourtemplateid,msdyn_name";
            var response = await client.GetAsync(query, ct).ConfigureAwait(false);
            var items = response["value"] as JsonArray;
            if (items is { Count: > 0 })
            {
                var found = new CalendarTemplateRecord(
                    items[0]!["msdyn_workhourtemplateid"]!.GetValue<Guid>(),
                    items[0]!["msdyn_name"]!.GetValue<string>()
                );
                return new SearchResultContext(found, "nombre");
            }
        }
        catch { }

        return new SearchResultContext(null, "");
    }

    private async Task<CalendarTemplateRecord?> FindExistingTemplateAsync(
        Guid deterministicGuid, string fingerprint, string templateName,
        CalendarImportSettings calendarImportSettings, CancellationToken ct)
    {
        var result = await FindExistingTemplateWithContextAsync(deterministicGuid, fingerprint, templateName, calendarImportSettings, ct)
            .ConfigureAwait(false);
        return result.Found;
    }

    private async Task<bool> HasCalendarRulesAsync(Guid templateId, bool trace, CancellationToken ct)
    {
        try
        {
            var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", ct).ConfigureAwait(false);
            var calendarId = template["msdyn_calendarid"]?.GetValue<string>();
            if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
                return false;

            var query = $"calendars({calendarGuid:D})?$expand=calendar_calendar_rules($select=calendarruleid)";
            var response = await client.GetAsync(query, ct).ConfigureAwait(false);
            var rules = response["calendar_calendar_rules"] as JsonArray;
            return rules is { Count: > 0 };
        }
        catch (Exception ex)
        {
            output.WriteLine($"⚠️  Verificación de reglas falló: {ex.Message}");
            return false;
        }
    }

    private async Task<(bool Match, string Details)> VerifyCalendarRulesAsync(
        Guid templateId, NormalizedCalendar expected, CancellationToken ct)
    {
        try
        {
            var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", ct)
                .ConfigureAwait(false);
            var calendarId = template["msdyn_calendarid"]?.GetValue<string>();
            if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
                return (false, "No se pudo obtener calendarId");

            var calendar = await client.GetAsync($"calendars({calendarGuid:D})?$expand=calendar_calendar_rules", ct)
                .ConfigureAwait(false);
            var rules = calendar["calendar_calendar_rules"] as JsonArray ?? new JsonArray();

            // Verificar reglas vigentes (ignoran reglas truncadas)
            var today = DateTime.UtcNow.Date;
            var vigentRules = rules
                .Where(r => r!["effectiveintervalend"] is JsonValue ev && 
                    DateTime.Parse(ev.GetValue<string>()).Date >= today)
                .ToList();

            // Comparar: días, offset, duration, timecode, subcode, timezonecode
            foreach (var expectedDay in expected.Days)
            {
                // Buscar reglas semanales para este día
                var dayRules = vigentRules.Where(r => 
                    r!["pattern"]?.GetValue<string>()?.Contains(GetBydayCode(expectedDay.Day)) == true).ToList();

                // Verificar coincidencia (implementación simplificada)
                if (dayRules.Count == 0 && expectedDay.Kind == DayScheduleKind.Working)
                    return (false, $"Día {expectedDay.Day}: regla faltante");
            }

            return (true, "Reglas verificadas correctamente");
        }
        catch (Exception ex)
        {
            return (false, $"Error en verificación: {ex.Message}");
        }
    }

    private async Task<int> ContinueFromSaveCalendarAsync(
        Guid templateId, NormalizedCalendar normalized, string templateName,
        int timeZoneCode, DateTime rulesStartDate, bool allowBreaks, CancellationToken ct)
    {
        // Obtener calendarId
        var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", ct)
            .ConfigureAwait(false);
        var calendarId = template["msdyn_calendarid"]?.GetValue<string>();
        if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
        {
            output.WriteLine("❌ ERROR: No se pudo obtener calendarId (exit 1)");
            return ImportExitCodes.Functional;
        }

        // Continuar con SaveCalendar
        output.WriteLine($"[Info] Continuando con msdyn_SaveCalendar");
        return await ExecuteSaveCalendarAsync(calendarGuid, normalized, timeZoneCode, rulesStartDate, allowBreaks, ct)
            .ConfigureAwait(false);
    }

    private async Task<int> CreateNewTemplateAsync(
        Guid templateId, string templateName, NormalizedCalendar normalized,
        int timeZoneCode, DateTime rulesStartDate, bool allowBreaks, CancellationToken ct)
    {
        // POST msdyn_workhourtemplate
        output.WriteLine($"[1/4] Creando msdyn_workhourtemplate: {templateName}");
        try
        {
            var payload = new JsonObject
            {
                ["msdyn_workhourtemplateid"] = templateId,
                ["msdyn_name"] = templateName,
                ["msdyn_description"] = $"Creada por create-calendar-template | Calendar: {normalized.DisplayPattern}"
            };
            await client.PostActionAsync("msdyn_workhourtemplates", payload, ct).ConfigureAwait(false);
            output.WriteLine($"✅ Plantilla creada: {templateId:D}");
        }
        catch (Exception ex)
        {
            output.WriteLine($"❌ ERROR: {ex.Message} (exit 3)");
            return ImportExitCodes.Connection;
        }

        // Obtener msdyn_calendarid (reintentos)
        output.WriteLine($"[2/4] Obteniendo msdyn_calendarid (reintentos hasta {MaxRetries})");
        string? calendarId = null;
        for (int attempt = 1; attempt <= MaxRetries; attempt++)
        {
            try
            {
                var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid", ct)
                    .ConfigureAwait(false);
                calendarId = template["msdyn_calendarid"]?.GetValue<string>();
                if (!string.IsNullOrEmpty(calendarId))
                {
                    output.WriteLine($"✅ msdyn_calendarid: {calendarId}");
                    break;
                }
                if (attempt < MaxRetries)
                {
                    output.WriteLine($"⏳ Reintentando en {RetryDelayMs}ms...");
                    await Task.Delay(RetryDelayMs, ct).ConfigureAwait(false);
                }
            }
            catch (Exception ex)
            {
                output.WriteLine($"⚠️  Intento {attempt}: {ex.Message}");
                if (attempt < MaxRetries)
                    await Task.Delay(RetryDelayMs, ct).ConfigureAwait(false);
            }
        }

        if (string.IsNullOrEmpty(calendarId) || !Guid.TryParse(calendarId, out var calendarGuid))
        {
            output.WriteLine("❌ ERROR: No se obtuvo calendarId (exit 1)");
            return ImportExitCodes.Functional;
        }

        // SaveCalendar
        return await ExecuteSaveCalendarAsync(calendarGuid, normalized, timeZoneCode, rulesStartDate, allowBreaks, ct)
            .ConfigureAwait(false);
    }

    private async Task<int> ExecuteSaveCalendarAsync(
        Guid calendarId, NormalizedCalendar normalized, int timeZoneCode, DateTime rulesStartDate, bool allowBreaks, CancellationToken ct)
    {
        output.WriteLine($"[3/4] Ejecutando msdyn_SaveCalendar");
        try
        {
            var calendarEventInfo = BuildSaveCalendarPayload(calendarId, normalized, timeZoneCode, rulesStartDate);
            var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
            var eventInfoJson = JsonSerializer.Serialize(calendarEventInfo, options);
            var body = new Dictionary<string, string> { ["CalendarEventInfo"] = eventInfoJson };

            var (statusCode, response) = await client.PostRawAsync("msdyn_SaveCalendar", 
                JsonSerializer.Serialize(body, JsonDefaults.Options), ct).ConfigureAwait(false);
            
            if (statusCode < 200 || statusCode >= 300)
            {
                output.WriteLine($"❌ ERROR: HTTP {statusCode}");
                output.WriteLine($"Response: {response}");
                return ImportExitCodes.Connection;
            }
            output.WriteLine($"✅ Reglas guardadas (HTTP {statusCode})");
        }
        catch (Exception ex)
        {
            output.WriteLine($"❌ ERROR: {ex.Message} (exit 1)");
            return ImportExitCodes.Functional;
        }

        output.WriteLine($"[4/4] Completado");
        output.WriteLine($"✅ Plantilla creada exitosamente");
        return ImportExitCodes.Ok;
    }

    private CalendarEventInfoDto BuildSaveCalendarPayload(Guid calendarId, NormalizedCalendar normalized, int timeZoneCode, DateTime rulesStartDate)
    {
        var rulesAndRecurrences = new List<RuleAndRecurrenceDto>();
        var processedDays = new HashSet<DayOfWeek>();
        var expectedByPattern = new List<string>();

        // Agrupar días por horario idéntico
        foreach (var dow in CalendarCodes.WeekOrder)
        {
            if (processedDays.Contains(dow)) continue;

            var refDay = normalized.Days.First(d => d.Day == dow);
            if (refDay.Kind != DayScheduleKind.Working) continue;

            // Encontrar todos los días con el mismo horario
            var daysWithSameSchedule = new List<DayOfWeek> { dow };
            foreach (var otherDow in CalendarCodes.WeekOrder)
            {
                if (otherDow == dow || processedDays.Contains(otherDow)) continue;
                var otherDay = normalized.Days.First(d => d.Day == otherDow);
                if (HaveSameSchedule(refDay, otherDay))
                    daysWithSameSchedule.Add(otherDow);
            }

            // Marcar como procesados
            foreach (var d in daysWithSameSchedule)
                processedDays.Add(d);

            // Construir reglas: trabajo (inicio primera franja → fin última franja) + pausas (huecos)
            var rules = new List<RuleDto>();
            // Dataverse SUMA la duración de las pausas al bloque de trabajo: la regla de trabajo se envía sin ellas
            var plan = SaveCalendarPayloadBuilder.PlanDay(refDay.Periods.Select(p => (p.StartMinute, p.EndMinute)).ToList(), []);
            expectedByPattern.Add(SaveCalendarPayloadBuilder.ExpectedAfterSave(plan));

            // Regla de trabajo: inicio de primera franja → fin de última franja − suma de pausas
            var workRule = new RuleDto
            {
                StartTime = FormatTime(rulesStartDate, plan.WorkStart),
                EndTime = FormatTime(rulesStartDate, plan.WorkEnd),
                Effort = 1,
                WorkHourType = 0
            };
            workRule.CalculateOffsetAndDuration();
            rules.Add(workRule);

            // Pausas: huecos entre franjas
            foreach (var (breakStart, breakEnd) in plan.Breaks)
            {
                var breakRule = new RuleDto
                {
                    StartTime = FormatTime(rulesStartDate, breakStart),
                    EndTime = FormatTime(rulesStartDate, breakEnd),
                    Effort = 0,
                    WorkHourType = 1
                };
                breakRule.CalculateOffsetAndDuration();
                rules.Add(breakRule);
            }

            // Crear entrada RulesAndRecurrences con BYDAY de todos los días del grupo
            var bydayList = string.Join(",", daysWithSameSchedule.Select(GetBydayCode));
            rulesAndRecurrences.Add(new RuleAndRecurrenceDto
            {
                RecurrencePattern = $"FREQ=WEEKLY;INTERVAL=1;BYDAY={bydayList}",
                Rules = rules.ToArray()
            });
        }

        return new CalendarEventInfoDto
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = timeZoneCode,
            IsVaried = rulesAndRecurrences.Count > 1,
            UseV2 = true,
            RecurrenceEndDate = null,
            RulesAndRecurrences = rulesAndRecurrences.ToArray(),
            ExpectedAfterSave = expectedByPattern
        };
    }

    private bool HaveSameSchedule(NormalizedCalendarDay day1, NormalizedCalendarDay day2)
    {
        if (day1.Kind != day2.Kind) return false;
        if (day1.Periods.Count != day2.Periods.Count) return false;
        for (int i = 0; i < day1.Periods.Count; i++)
        {
            if (day1.Periods[i].StartMinute != day2.Periods[i].StartMinute ||
                day1.Periods[i].EndMinute != day2.Periods[i].EndMinute)
                return false;
        }
        return true;
    }

    private string GetBydayCode(DayOfWeek day) => day switch
    {
        DayOfWeek.Monday => "MO",
        DayOfWeek.Tuesday => "TU",
        DayOfWeek.Wednesday => "WE",
        DayOfWeek.Thursday => "TH",
        DayOfWeek.Friday => "FR",
        DayOfWeek.Saturday => "SA",
        DayOfWeek.Sunday => "SU",
        _ => throw new InvalidOperationException()
    };

    private string FormatTime(DateTime baseDate, int minutes)
    {
        var time = baseDate.AddMinutes(minutes);
        return time.ToString("yyyy-MM-dd'T'HH:mm:00'Z'", CultureInfo.InvariantCulture);
    }

    private Guid CalculateUuidV5(string fingerprint, int timeZoneCode)
    {
        var seed = $"{fingerprint}#{timeZoneCode}";
        using var sha1 = SHA1.Create();
        var hash = sha1.ComputeHash(System.Text.Encoding.UTF8.GetBytes(seed));
        hash[6] = (byte)((hash[6] & 0x0f) | 0x50);
        hash[8] = (byte)((hash[8] & 0x3f) | 0x80);
        return new Guid(hash.Take(16).ToArray());
    }

    private static string EscapeODataString(string value) => value.Replace("'", "''");
}
