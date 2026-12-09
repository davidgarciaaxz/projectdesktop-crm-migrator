using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Servicio para aplicar TimeSlices (tramos de trabajo) a un calendario de proyecto
/// mediante llamadas a msdyn_SaveCalendar UseV2.
/// </summary>
public sealed class WorkWeekTimeSliceApplier
{
    private readonly DataverseClient _client;
    private readonly CalendarImportSettings _settings;

    public WorkWeekTimeSliceApplier(DataverseClient client, CalendarImportSettings settings)
    {
        _client = client;
        _settings = settings;
    }

    /// <summary>
    /// Limpia las reglas semanales (rank 0) del calendario del proyecto y aplica nuevos tramos.
    /// </summary>
    public async Task<ApplyWorkWeeksResult> ApplyAsync(
        Guid projectId,
        Guid projectCalendarId,
        IReadOnlyList<TimeSlice> slices,
        int timeZoneCode,
        CancellationToken cancellationToken)
    {
        var result = new ApplyWorkWeeksResult();

        // Paso 1: Leer las reglas semanales actuales
        var existingRules = await LoadWeeklyRulesAsync(projectCalendarId, cancellationToken).ConfigureAwait(false);
        result.ExistingRulesCount = existingRules.Count;

        // Paso 2: Limpiar reglas semanales (rank 0)
        foreach (var rule in existingRules)
        {
            await DeleteWeeklyRuleAsync(projectId, projectCalendarId, rule, cancellationToken).ConfigureAwait(false);
            result.DeletedRulesCount++;
        }

        // Paso 3: Aplicar cada tramo
        foreach (var slice in slices)
        {
            var calendarEventInfo = BuildCalendarEventInfo(slice, timeZoneCode);
            var json = System.Text.Json.JsonSerializer.Serialize(calendarEventInfo, JsonDefaults.Options);
            await ApplyTimeSliceAsync(projectCalendarId, json, slice, cancellationToken).ConfigureAwait(false);
            result.AppliedSlicesCount++;
        }

        // Paso 4: Verificar que se aplicaron correctamente
        var verifyRules = await LoadWeeklyRulesAsync(projectCalendarId, cancellationToken, e => result.ReadError = ApplyWorkWeeksResult.DescribeException(e)).ConfigureAwait(false);
        result.VerifiedRulesCount = verifyRules.Count;

        if (result.AppliedSlicesCount != verifyRules.Count)
        {
            result.VerificationFailed = true;
            result.VerificationMessage = $"Se aplicaron {result.AppliedSlicesCount} tramos pero Dataverse contiene {verifyRules.Count} reglas. " +
                "Es posible que V2 haya fusionado algunas reglas o haya reescrito su estructura."
                + (result.ReadError is null ? string.Empty : $" Error al leer las reglas para verificar: {result.ReadError}");
        }

        return result;
    }

    /// <summary>
    /// Lee todas las reglas semanales (FREQ=WEEKLY) del calendario (rank 0 = semana permanente).
    /// </summary>
    private async Task<List<JsonNode>> LoadWeeklyRulesAsync(Guid calendarId, CancellationToken ct, Action<Exception>? onError = null)
    {
        var rules = new List<JsonNode>();
        try
        {
            var query = $"calendars({calendarId:D})?$expand=calendar_calendar_rules($filter=msft_rank eq 0 and startswith(pattern, 'FREQ=WEEKLY'))";
            var response = await _client.GetAsync(query, ct).ConfigureAwait(false);
            var rulesArray = response["calendar_calendar_rules"];
            if (rulesArray is JsonArray arr)
            {
                foreach (var rule in arr)
                    rules.Add(rule!);
            }
        }
        catch (Exception ex)
        {
            // Si falla la lectura, continuamos (podría no haber reglas); el error se informa para el diagnóstico.
            onError?.Invoke(ex);
        }
        return rules;
    }

    /// <summary>
    /// Borra una regla semanal con msdyn_DeleteCalendar.
    /// </summary>
    private async Task DeleteWeeklyRuleAsync(Guid projectId, Guid calendarId, JsonNode rule, CancellationToken ct)
    {
        var ruleId = rule["calendarruleid"]?.GetValue<string>();
        var innerCalendarId = rule["_innercalendarid_value"]?.GetValue<string>();

        if (string.IsNullOrEmpty(ruleId) || string.IsNullOrEmpty(innerCalendarId)) return;

        var body = new
        {
            EntityLogicalName = "msdyn_project",
            CalendarId = calendarId.ToString("D"),
            InnerCalendarId = innerCalendarId,
            IsVaried = true,
            UseV2 = true
        };

        var jsonBody = System.Text.Json.JsonSerializer.Serialize(body);
        var (status, response) = await _client.PostRawAsync("msdyn_DeleteCalendar", jsonBody, ct).ConfigureAwait(false);
        
        if (status is < 200 or >= 300)
            throw new InvalidOperationException($"msdyn_DeleteCalendar devolvió {status} para regla {ruleId}. Respuesta: {response}");
    }

    /// <summary>
    /// Aplica un tramo mediante msdyn_SaveCalendar UseV2.
    /// </summary>
    private async Task ApplyTimeSliceAsync(Guid calendarId, string calendarEventInfoJson, TimeSlice slice, CancellationToken ct)
    {
        var body = new { CalendarEventInfo = calendarEventInfoJson };
        var bodyJson = System.Text.Json.JsonSerializer.Serialize(body);

        var (status, response) = await _client.PostRawAsync("msdyn_SaveCalendar", bodyJson, ct).ConfigureAwait(false);

        if (status is < 200 or >= 300)
            throw new InvalidOperationException($"msdyn_SaveCalendar devolvió {status} para {slice.Display}. Respuesta: {response}");
    }

    /// <summary>
    /// Construye el payload de CalendarEventInfo para un tramo de tiempo.
    /// </summary>
    private static object BuildCalendarEventInfo(TimeSlice slice, int timeZoneCode)
    {
        // Días laborables del tramo (excluyendo días no laborables)
        var workingDays = slice.Days
            .Where(d => d.Kind != DayScheduleKind.NonWorking)
            .Select(d => CalendarCodes.Code(d.Day))
            .ToList();

        // Recurrencia semanal
        var recurrencePattern = $"FREQ=WEEKLY;INTERVAL=1;BYDAY={string.Join(",", workingDays)}";

        // Reglas y pausas
        var rulesAndRecurrences = BuildRulesAndRecurrences(slice);

        // RecurrenceEndDate: último día del tramo con hora T23:59:00Z
        // Si la hora es <= 08:00:00, Dataverse termina el día ANTERIOR, así que añadimos un día
        var recurrenceEndDate = slice.EndDate.HasValue
            ? $"{slice.EndDate.Value.AddDays(1):yyyy-MM-dd}T00:00:00Z"  // ajuste: +1 día
            : null;

        return new
        {
            CalendarId = slice.StartDate.ToString(),  // placeholder, se reemplaza en el llamador
            EntityLogicalName = "msdyn_project",
            TimeZoneCode = timeZoneCode,
            IsVaried = rulesAndRecurrences.Count > 1,
            UseV2 = true,
            RecurrencePattern = recurrencePattern,
            RecurrenceEndDate = recurrenceEndDate,
            RulesAndRecurrences = rulesAndRecurrences
        };
    }

    /// <summary>
    /// Construye la lista de reglas y pausas para los periodos de trabajo del tramo.
    /// </summary>
    private static List<object> BuildRulesAndRecurrences(TimeSlice slice)
    {
        var rulesAndRecurrences = new List<object>();

        // Agrupar días por horario
        var hourlyGroups = new Dictionary<string, List<DayOfWeek>>();
        foreach (var day in slice.Days.Where(d => d.Kind == DayScheduleKind.Working))
        {
            var hourKey = string.Join("|", day.Periods);
            if (!hourlyGroups.ContainsKey(hourKey))
                hourlyGroups[hourKey] = new List<DayOfWeek>();
            hourlyGroups[hourKey].Add(day.Day);
        }

        // Por cada grupo de días con el mismo horario, crear un elemento de RulesAndRecurrences
        foreach (var (hourKey, daysInGroup) in hourlyGroups)
        {
            var periods = slice.Days.First(d => d.Day == daysInGroup[0] && d.Kind == DayScheduleKind.Working).Periods;
            var rules = BuildRules(slice.StartDate, periods);

            rulesAndRecurrences.Add(new
            {
                Rules = rules
            });
        }

        return rulesAndRecurrences;
    }

    /// <summary>
    /// Construye las reglas individuales (bloques de trabajo y pausas).
    /// </summary>
    private static List<object> BuildRules(DateOnly startDate, IReadOnlyList<NormalizedTimePeriod> periods)
    {
        var rules = new List<object>();
        var plan = SaveCalendarPayloadBuilder.PlanDay(periods.Select(p => (p.StartMinute, p.EndMinute)).ToList(), []);

        // Dataverse SUMA la duración de las pausas al bloque de trabajo: la regla de trabajo se envía sin ellas
        rules.Add(new
        {
            StartTime = $"{startDate:yyyy-MM-dd}T{FormatTime(plan.WorkStart)}:00Z",
            EndTime = $"{startDate:yyyy-MM-dd}T{FormatTime(plan.WorkEnd)}:00Z",
            Effort = 1,
            WorkHourType = 0  // 0 = laborable
        });

        foreach (var (breakStart, breakEnd) in plan.Breaks)
        {
            rules.Add(new
            {
                StartTime = $"{startDate:yyyy-MM-dd}T{FormatTime(breakStart)}:00Z",
                EndTime = $"{startDate:yyyy-MM-dd}T{FormatTime(breakEnd)}:00Z",
                Effort = 1,
                WorkHourType = 1  // 1 = pausa
            });
        }

        return rules;
    }

    private static string FormatTime(int minutes)
        => $"{minutes / 60:00}:{minutes % 60:00}";
}

/// <summary>
/// Resultado de aplicar tramos de trabajo a un calendario.
/// </summary>
public sealed class ApplyWorkWeeksResult
{
    public int ExistingRulesCount { get; set; }
    public int DeletedRulesCount { get; set; }
    public int AppliedSlicesCount { get; set; }  // Nuevos tramos creados
    public int ReusedCount { get; set; }  // Tramos que ya existían y fueron reutilizados
    public int VerifiedRulesCount { get; set; }
    public bool VerificationFailed { get; set; }
    public string? SendError { get; set; }  // Error al enviar a Dataverse
    public string? ResponseError { get; set; }  // Respuesta de error de Dataverse
    public string? ReadError { get; set; }  // Error al leer las reglas para verificar

    private string? _verificationMessage;

    /// <summary>Con VerificationFailed nunca queda vacío: si nadie lo informó se construye con lo disponible.</summary>
    public string? VerificationMessage
    {
        get => !VerificationFailed || !string.IsNullOrWhiteSpace(_verificationMessage) ? _verificationMessage : BuildFallbackMessage();
        set => _verificationMessage = value;
    }

    private string BuildFallbackMessage()
    {
        var parts = new List<string>();
        if (AppliedSlicesCount > 0 || VerifiedRulesCount > 0 || ExistingRulesCount > 0 || DeletedRulesCount > 0)
            parts.Add($"esperadas {AppliedSlicesCount} reglas aplicadas, leídas {VerifiedRulesCount} (previas {ExistingRulesCount}, borradas {DeletedRulesCount}, reutilizadas {ReusedCount})");
        if (!string.IsNullOrWhiteSpace(SendError)) parts.Add($"error de envío: {SendError}");
        if (!string.IsNullOrWhiteSpace(ResponseError)) parts.Add($"respuesta del servicio: {ResponseError}");
        if (!string.IsNullOrWhiteSpace(ReadError)) parts.Add($"error de lectura: {ReadError}");
        return parts.Count > 0 ? string.Join("; ", parts) : "(sin detalle del servicio)";
    }

    /// <summary>Tipo y mensaje de la excepción y de sus InnerException encadenadas, con el código HTTP si existe.</summary>
    public static string DescribeException(Exception? ex)
    {
        var parts = new List<string>();
        for (; ex is not null; ex = ex.InnerException)
        {
            var http = ex is HttpRequestException { StatusCode: { } code } ? $" [HTTP {(int)code}]" : string.Empty;
            parts.Add($"{ex.GetType().Name}{http}: {ex.Message}");
        }
        return parts.Count > 0 ? string.Join(" -> ", parts) : "(sin detalle del servicio)";
    }

    public string Summary => VerificationFailed
        ? SendError != null
            ? $"❌ Error enviando msdyn_SaveCalendar: {SendError}"
            : $"❌ Verificación fallida: {VerificationMessage}"
        : $"✓ {AppliedSlicesCount} tramos aplicados, {ReusedCount} reutilizados, {VerifiedRulesCount} reglas verificadas";
}

