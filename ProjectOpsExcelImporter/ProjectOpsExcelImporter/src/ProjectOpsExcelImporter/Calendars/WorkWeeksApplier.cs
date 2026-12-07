using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Aplica WorkWeeks a un calendario de proyecto usando el modelo de Fase 1 (CalendarSnapshot, ExpectedCalendarBuilder, SaveCalendarPayloadBuilder).
/// Integra con Dataverse mediante el cliente HTTP existente y soporta verificación, idempotencia y dry-run.
/// </summary>
public sealed class WorkWeeksApplier
{
    private readonly DataverseClient _client;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _output;
    private readonly bool _verbose;

    public WorkWeeksApplier(DataverseClient client, CalendarImportSettings settings, TextWriter output, bool verbose = false)
    {
        _client = client;
        _settings = settings;
        _output = output;
        _verbose = verbose;
    }

    /// <summary>
    /// Aplica las WorkWeeks (tramos) al calendario del proyecto.
    /// Retorna un ApplyWorkWeeksResult con contadores y estado de verificación.
    /// </summary>
    public async Task<ApplyWorkWeeksResult> ApplyAsync(
        Guid projectId,
        Guid projectCalendarId,
        NormalizedCalendar baseCalendar,
        IReadOnlyList<NormalizedWorkWeek> workWeeks,
        DateOnly projectStartDate,
        DateOnly projectEndDate,
        int timeZoneCode,
        WorkWeeksApplyState state,
        Action saveState,
        CancellationToken cancellationToken)
    {
        var result = new ApplyWorkWeeksResult();

        if (_verbose)
            _output.WriteLine($"[Trace] WorkWeeksApplier.ApplyAsync: projectId={projectId:D}, calendarId={projectCalendarId:D}, {workWeeks.Count} WorkWeeks, dryRun={_client.IsDryRun}");

        // Paso 1: Generar snapshot esperado a partir del horario base y WorkWeeks
        var expectedSnapshot = ExpectedCalendarBuilder.Build(
            projectStartDate,
            projectEndDate,
            baseCalendar,
            workWeeks,
            timeZoneCode);

        if (_verbose)
            _output.WriteLine($"[Trace] Expected snapshot: {expectedSnapshot.Slices.Count} slices");

        // Paso 1b: Extraer SOLO los slices de WorkWeeks (no el horario base intercalado)
        // V2 parte el base solo, así que solo enviamos las WorkWeeks
        var workWeekSlices = ExpectedCalendarBuilder.ExtractWorkWeekSlices(expectedSnapshot, workWeeks);
        if (_verbose)
            _output.WriteLine($"[Trace] WorkWeek slices to send: {workWeekSlices.Count}");

        // Paso 1c: Leer calendario real para detectar WorkWeeks ya aplicadas (Reused)
        List<CalendarRuleReader.RuleInfo> actualRules = new();
        try
        {
            // Usar GetCalendarWithInnerCalendarsAsync que expande recursivamente los inner calendars
            var calendarJson = await _client.GetCalendarWithInnerCalendarsAsync(projectCalendarId, cancellationToken).ConfigureAwait(false);
            var traceWriter = _verbose ? _output : null;
            actualRules = CalendarRuleReader.ExtractWeeklyRules(calendarJson.ToJsonString(), traceWriter);
            if (_verbose)
                _output.WriteLine($"[Trace] Actual calendar has {actualRules.Count} weekly rules");
        }
        catch (Exception ex)
        {
            if (_client.IsDryRun)
            {
                // En dry-run: mostrar warning y continuar
                _output.WriteLine($"[WARNING] No se pudo leer calendario actual para Reused detection: {ex.Message}");
                if (_verbose)
                    _output.WriteLine($"[Warn] Proceceré sin Reused detection en este dry-run");
            }
            else
            {
                // En real: parar la etapa con error
                result.VerificationMessage = $"Error crítico: no se pudo leer calendario para Reused detection: {ex.Message}";
                result.VerificationFailed = true;
                _output.WriteLine($"⚠️  {result.VerificationMessage}");
                return result;
            }
        }

        // Paso 2: Generar payloads SOLO para los slices de WorkWeeks
        // Los slices sin días laborables se omiten (no se pueden representar en la API)
        var payloads = new List<(CalendarSlice Slice, SaveCalendarPayload Payload, string Display)>();
        foreach (var slice in workWeekSlices)
        {
            try
            {
                var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, projectCalendarId, timeZoneCode);
                payloads.Add((slice, payload, payload.ToDisplayString()));
            }
            catch (InvalidOperationException ex) when (ex.Message.Contains("no tiene ningún día laborable"))
            {
                // Slice sin días laborables: se omite con un aviso
                if (_verbose)
                    _output.WriteLine($"[Warn] {ex.Message}; se omite este slice");
                // Marcar como "aplicado" para evitar reintentarlo
                state.AppliedSliceKeys?.Add(GenerateSliceKey(slice));
            }
        }

        // Paso 3: Mostrar tabla de tramos y payloads en verbose
        if (_verbose)
            PrintSliceSummary(workWeekSlices, payloads);

        // Paso 4: Aplicar cada slice
        var appliedKeys = new HashSet<string>(state.AppliedSliceKeys ?? new HashSet<string>());

        foreach (var (slice, payload, _) in payloads)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var sliceKey = GenerateSliceKey(slice);

                // Punto 5: Detectar Reused comparando con calendario real
                // (también en dry-run, porque es solo lectura)
                if (SliceAlreadyExists(slice, actualRules))
                {
                    result.ReusedCount++;
                    if (_verbose)
                        _output.WriteLine($"[Trace] Reused (actual calendar): {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd}");
                    continue;
                }

                // Punto 5b: Fallback a appliedKeys del state si lectura de calendario falló
                if (appliedKeys.Contains(sliceKey))
                {
                    result.ReusedCount++;
                    if (_verbose)
                        _output.WriteLine($"[Trace] Reused (state): {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd}");
                    continue;
                }

                try
                {
                    // Enviar payload a msdyn_SaveCalendar UseV2
                    // Doble serialización: CalendarEventInfo como STRING JSON (formato Dataverse)
                    var bodyJson = SaveCalendarPayloadBuilder.SerializeForDataverse(payload);

                    if (_verbose)
                    {
                        _output.WriteLine($"[Trace] Sending msdyn_SaveCalendar for {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd}:");
                        _output.WriteLine($"[Trace] Body: {bodyJson}");
                    }

                    var (statusCode, responseBody) = await _client.PostRawAsync("msdyn_SaveCalendar", bodyJson, cancellationToken).ConfigureAwait(false);

                    if (statusCode is < 200 or >= 300)
                    {
                        result.SendError = $"Error enviando msdyn_SaveCalendar para {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd}: HTTP {statusCode}";
                        result.ResponseError = responseBody;
                        result.VerificationFailed = true;
                        if (_verbose)
                        {
                            _output.WriteLine($"[Error] {result.SendError}");
                            _output.WriteLine($"[Error] Response: {responseBody}");
                        }
                        continue;
                    }

                    result.AppliedSlicesCount++;
                    appliedKeys.Add(sliceKey);
                    state.AppliedSliceKeys = appliedKeys;
                    
                    if (!_client.IsDryRun)
                        saveState();  // Guardar solo si no es dry-run

                    if (_verbose)
                    {
                        if (_client.IsDryRun)
                            _output.WriteLine($"[Trace] Simulado (dry-run): {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd}");
                        else
                            _output.WriteLine($"[Trace] Applied: {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd} (HTTP {statusCode})");
                    }
                }
                catch (Exception ex)
                {
                    result.VerificationMessage = $"Excepción aplicando {slice.StartTime:yyyy-MM-dd}: {ex.Message}";
                    result.VerificationFailed = true;
                    if (_verbose)
                        _output.WriteLine($"[Error] {result.VerificationMessage}");
                }
            }

        // En dry-run: mostrar mensaje
        if (_client.IsDryRun)
        {
            // Contar solo los que se crearían (sin Reused)
            var wouldCreateCount = result.AppliedSlicesCount;
            _output.WriteLine($"DRY-RUN: {wouldCreateCount} payloads generados, 0 enviados");
        }

        // Paso 5: Verificación post-aplicación (solo si no hubo errores en envío)
        // Solo para slices creados (no Reused), comparar con reglas actuales
        if (!_client.IsDryRun && !result.VerificationFailed && result.AppliedSlicesCount > 0)
        {
            try
            {
                // Releer calendario para verificar que se aplicaron correctamente
                var updatedCalendarJson = await _client.GetCalendarWithInnerCalendarsAsync(projectCalendarId, cancellationToken).ConfigureAwait(false);
                var updatedRules = CalendarRuleReader.ExtractWeeklyRules(updatedCalendarJson.ToJsonString());

                // Comparar cada slice enviado con la regla actual
                var verificationPassed = true;
                var verificationMessage = "";

                foreach (var (slice, _, _) in payloads)
                {
                    // Saltamos slices que ya estaban (Reused)
                    if (SliceAlreadyExists(slice, actualRules))
                        continue;

                    // Buscar la regla correspondiente en las actuales
                    if (!SliceAlreadyExists(slice, updatedRules))
                    {
                        verificationPassed = false;
                        var sliceStart = slice.StartTime.ToString("yyyy-MM-dd");
                        var sliceEnd = slice.EffectiveIntervalEnd.ToString("yyyy-MM-dd");
                        var days = string.Join(",", slice.LaboralDays.OrderBy(d => (int)d).Select(d => CalendarCodes.Code(d)));
                        verificationMessage = $"Slice no encontrado tras aplicación: {sliceStart}..{sliceEnd} ({days})";
                        break;
                    }
                }

                result.VerificationFailed = !verificationPassed;
                result.VerificationMessage = verificationMessage;

                if (!verificationPassed)
                    _output.WriteLine($"⚠️  Verificación falló: {verificationMessage}");
                else if (_verbose)
                    _output.WriteLine($"✓ Verificación OK: todos los slices creados coinciden con el calendario");
            }
            catch (Exception ex)
            {
                result.VerificationMessage = $"Excepción durante verificación: {ex.Message}";
                result.VerificationFailed = true;
                _output.WriteLine($"⚠️  {result.VerificationMessage}");
            }
        }
        else if (_client.IsDryRun)
        {
            _output.WriteLine("DRY-RUN: verificación omitida");
        }

        result.ExistingRulesCount = expectedSnapshot.Slices.Count;  // Count de reference
        return result;
    }

    /// <summary>
    /// Lee el calendario del proyecto y lo normaliza para comparación.
    /// </summary>
    private async Task<CalendarSnapshot> ReadAndNormalizeCalendarAsync(Guid calendarId, CancellationToken ct)
    {
        var query = $"calendars({calendarId:D})?$expand=calendar_calendar_rules";
        var response = await _client.GetAsync(query, ct).ConfigureAwait(false);
        var json = response.ToJsonString();
        return CalendarDumpNormalizer.FromJson(json);
    }

    /// <summary>
    /// Verifica que la estructura del calendario real coincida con la esperada.
    /// </summary>
    private (bool Passed, string Message) VerifyCalendarStructure(CalendarSnapshot expected, CalendarSnapshot actual)
    {
        // Comparación estructural: ignorar GUID, timestamps, versiones
        // Las excepciones (rank=1) se aplican después y no entran en esta comparación
        var expectedRank2 = expected.Slices;
        var actualRank2 = actual.Slices;

        if (expectedRank2.Count != actualRank2.Count)
            return (false, $"Conteo de slices: esperado {expectedRank2.Count}, encontrado {actualRank2.Count}");

        for (int i = 0; i < expectedRank2.Count; i++)
        {
            var exp = expectedRank2[i];
            var act = actualRank2[i];

            if (exp.StartTime != act.StartTime || exp.EffectiveIntervalEnd != act.EffectiveIntervalEnd)
                return (false, $"Slice {i}: fechas diferente: {exp.StartTime}..{exp.EffectiveIntervalEnd} vs {act.StartTime}..{act.EffectiveIntervalEnd}");

            if (!exp.LaboralDays.OrderBy(d => (int)d).SequenceEqual(act.LaboralDays.OrderBy(d => (int)d)))
                return (false, $"Slice {i}: días laborales diferente");

            if (exp.ScheduleKey != act.ScheduleKey)
                return (false, $"Slice {i}: horarios diferente");
        }

        return (true, "Todos los slices coinciden");
    }

    /// <summary>
    /// Genera una clave estable para un slice (sin GUID).
    /// </summary>
    private string GenerateSliceKey(CalendarSlice slice)
    {
        var days = string.Join(";", 
            slice.HoursByDay.OrderBy(kvp => (int)kvp.Key)
                .Select(kvp => $"{CalendarCodes.Code(kvp.Key)}={string.Join(",", kvp.Value.Select(b => $"{b.OffsetMinutes}+{b.DurationMinutes}+{(int)b.Type}"))}"));
        return $"{slice.StartTime:yyyy-MM-dd}|{slice.EffectiveIntervalEnd:yyyy-MM-dd}|{days}";
    }

    /// <summary>
    /// Verifica si un slice ya existe en las reglas actuales del calendario, POR GRUPO DE DÍAS (los mismos grupos que genera el payload).
    /// Para cada grupo debe haber una regla rank 2 con el mismo inicio, el mismo fin exclusivo, exactamente esos días y el horario tal como lo guarda
    /// Dataverse tras SaveCalendar (SaveCalendarPayloadBuilder.PlanGroup): trabajo offset = inicio del primer tramo, duration = fin del último − inicio,
    /// y pausas (timecode 2 / subcode 4) con su offset/duration.
    /// </summary>
    private bool SliceAlreadyExists(CalendarSlice slice, List<CalendarRuleReader.RuleInfo> actualRules)
    {
        try
        {
            var sliceStartDate = DateOnly.FromDateTime(slice.StartTime);
            var sliceEndDate = DateOnly.FromDateTime(slice.EffectiveIntervalEnd);
            if (!ExpectedCalendarBuilder.TryGetIsVariedAndGroups(slice, out _, out var groups, out var error))
            {
                if (_verbose) _output.WriteLine($"[DEBUG] Slice {sliceStartDate}..{sliceEndDate}: {error}");
                return false;
            }

            foreach (var group in groups)
            {
                var plan = SaveCalendarPayloadBuilder.PlanGroup(group);
                if (plan is null) return false;
                var expectedDays = group.Days.OrderBy(d => (int)d).ToList();
                var expectedOffset = plan.WorkStart;
                var expectedDuration = plan.StoredEnd - plan.WorkStart;
                var expectedBreaks = plan.Breaks.Select(x => (Offset: x.Start, Duration: x.End - x.Start)).OrderBy(x => x.Offset).ToList();
                var daysText = string.Join(",", expectedDays.Select(d => CalendarCodes.Code(d)));
                if (_verbose)
                    _output.WriteLine($"[DEBUG] Esperado [{sliceStartDate}..{sliceEndDate}] BYDAY={daysText}: {SaveCalendarPayloadBuilder.ExpectedAfterSave(plan)}");

                var found = false;
                foreach (var rule in actualRules)
                {
                    if (DateOnly.FromDateTime(rule.StartTime) != sliceStartDate || DateOnly.FromDateTime(rule.EffectiveIntervalEnd) != sliceEndDate) continue;
                    var ruleDays = rule.LaboralDays.OrderBy(d => (int)d).ToList();
                    if (!expectedDays.SequenceEqual(ruleDays))
                    {
                        if (_verbose)
                            _output.WriteLine($"[DEBUG]   Encontrado: días mismatch (esperado {daysText}, encontrado {string.Join(",", ruleDays.Select(d => CalendarCodes.Code(d)))})");
                        continue;
                    }
                    if (rule.OffsetMinutes != expectedOffset || rule.DurationMinutes != expectedDuration || !rule.BreakList.SequenceEqual(expectedBreaks))
                    {
                        if (_verbose)
                            _output.WriteLine($"[DEBUG]   Encontrado BYDAY={daysText}: horario mismatch (esperado {expectedOffset}/{expectedDuration} pausas [{string.Join(", ", expectedBreaks.Select(x => $"{x.Offset}/{x.Duration}"))}], " +
                                              $"encontrado {rule.OffsetMinutes}/{rule.DurationMinutes} pausas [{string.Join(", ", rule.BreakList.Select(x => $"{x.Offset}/{x.Duration}"))}])");
                        continue;
                    }
                    found = true;
                    if (_verbose) _output.WriteLine($"[DEBUG]   Encontrado BYDAY={daysText} {rule.OffsetMinutes}/{rule.DurationMinutes} → Reused");
                    break;
                }

                if (!found)
                {
                    if (_verbose) _output.WriteLine($"[DEBUG] Grupo BYDAY={daysText} no encontrado en actualRules (total={actualRules.Count})");
                    return false;
                }
            }

            return true;
        }
        catch (Exception ex)
        {
            if (_verbose)
                _output.WriteLine($"[DEBUG] Excepción en SliceAlreadyExists: {ex.Message}");
            return false;
        }
    }

    /// <summary>
    /// Imprime una tabla de resumen de slices y payloads.
    /// </summary>
    private void PrintSliceSummary(IReadOnlyList<CalendarSlice> slices, List<(CalendarSlice, SaveCalendarPayload, string)> payloads)
    {
        _output.WriteLine();
        _output.WriteLine("╔══════════════════════════════════════════════════════════════════════════════════════╗");
        _output.WriteLine("║                    SLICES DE CALENDARIO - RESUMENES Y PAYLOADS                       ║");
        _output.WriteLine("╚══════════════════════════════════════════════════════════════════════════════════════╝");
        _output.WriteLine();

        // Tabla de slices
        _output.WriteLine($"{"#",-3} {"Desde",-12} {"Hasta",-12} {"Días",-20} {"Horario",-30} {"Estado",-12}");
        _output.WriteLine(new string('─', 89));

        for (int i = 0; i < payloads.Count; i++)
        {
            var (slice, payload, _) = payloads[i];
            
            // Extraer BYDAY del payload (que es lo que realmente se envía)
            // El payload tiene RulesAndRecurrences con patrones BYDAY
            var daysFromPayload = new HashSet<DayOfWeek>();
            foreach (var rar in payload.CalendarEventInfo.RulesAndRecurrences)
            {
                // Parsear BYDAY del patrón (ej. "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR")
                var byDayPart = ExtractByDayFromPattern(rar.RecurrencePattern);
                var days = ParseByDay(byDayPart);
                foreach (var day in days)
                    daysFromPayload.Add(day);
            }

            var dayChars = daysFromPayload.Count > 0 
                ? string.Join(",", daysFromPayload.OrderBy(d => (int)d).Select(d => CalendarCodes.Code(d)))
                : string.Join(",", slice.LaboralDays.OrderBy(d => (int)d).Select(d => CalendarCodes.Code(d)));

            var timeStr = string.Join("; ", 
                slice.HoursByDay
                    .OrderBy(kvp => (int)kvp.Key)
                    .SelectMany(kvp => kvp.Value)
                    .Distinct()
                    .Select(b => $"{FormatTime(b.OffsetMinutes)}-{FormatTime(b.OffsetMinutes + b.DurationMinutes)}"));

            var untilDate = slice.EffectiveIntervalEnd.Date == DateTime.MaxValue.Date 
                ? "sin fin" 
                : slice.EffectiveIntervalEnd.ToString("yyyy-MM-dd");

            _output.WriteLine($"{i + 1,-3} {slice.StartTime:yyyy-MM-dd}  {untilDate,-12} {dayChars,-20} {timeStr,-30} {"Listo",-12}");
        }

        _output.WriteLine();

        // Payloads
        if (payloads.Count > 0)
        {
            _output.WriteLine("═══════════════════════════════════════════════════════════════════════════════════════");
            _output.WriteLine("PAYLOADS - msdyn_SaveCalendar UseV2");
            _output.WriteLine("═══════════════════════════════════════════════════════════════════════════════════════");
            _output.WriteLine();

            for (int i = 0; i < payloads.Count; i++)
            {
                var (slice, payload, display) = payloads[i];
                var bodyJson = SaveCalendarPayloadBuilder.SerializeForDataverse(payload);
                _output.WriteLine($"[Payload {i + 1}/{payloads.Count}] {display}");
                _output.WriteLine(bodyJson);
                _output.WriteLine();
            }
        }

        _output.WriteLine();
    }

    private static string ExtractByDayFromPattern(string rrule)
    {
        var parts = rrule.Split(';');
        foreach (var part in parts)
        {
            if (part.StartsWith("BYDAY="))
                return part.Substring(6);
        }
        return "";
    }

    private static List<DayOfWeek> ParseByDay(string byDay)
    {
        var days = new List<DayOfWeek>();
        if (string.IsNullOrEmpty(byDay))
            return days;

        var codes = byDay.Split(',');
        var codeMap = new Dictionary<string, DayOfWeek>(StringComparer.OrdinalIgnoreCase)
        {
            { "MO", DayOfWeek.Monday },
            { "TU", DayOfWeek.Tuesday },
            { "WE", DayOfWeek.Wednesday },
            { "TH", DayOfWeek.Thursday },
            { "FR", DayOfWeek.Friday },
            { "SA", DayOfWeek.Saturday },
            { "SU", DayOfWeek.Sunday },
            { "MON", DayOfWeek.Monday },
            { "TUE", DayOfWeek.Tuesday },
            { "WED", DayOfWeek.Wednesday },
            { "THU", DayOfWeek.Thursday },
            { "FRI", DayOfWeek.Friday },
            { "SAT", DayOfWeek.Saturday },
            { "SUN", DayOfWeek.Sunday }
        };

        foreach (var code in codes)
        {
            if (codeMap.TryGetValue(code.Trim(), out var day))
                days.Add(day);
        }
        return days;
    }

    private string FormatTime(int minutes) => $"{minutes / 60:00}:{minutes % 60:00}";
}

/// <summary>
/// Estado persistente para reanudación sin duplicación.
/// </summary>
public sealed class WorkWeeksApplyState
{
    public HashSet<string> AppliedSliceKeys { get; set; } = new();
}
