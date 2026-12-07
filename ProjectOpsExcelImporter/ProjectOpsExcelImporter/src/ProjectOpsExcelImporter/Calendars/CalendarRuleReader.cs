using System.Text.Json;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Lee reglas de un calendario Dataverse (rank=2, recurrencias semanales) y extrae su estructura.
/// Reutiliza la lógica de CalendarDumpNormalizer pero enfocado en verificación de WorkWeeks.
/// </summary>
public sealed class CalendarRuleReader
{
    public sealed record RuleInfo(
        DateTime StartTime,
        DateTime EffectiveIntervalEnd,
        List<DayOfWeek> LaboralDays,
        int OffsetMinutes,
        int DurationMinutes,
        bool IsVaried,
        IReadOnlyList<(int Offset, int Duration)>? Breaks = null)
    {
        /// <summary>Pausas (timecode 2 / subcode 4) del horario interno, ordenadas por offset.</summary>
        public IReadOnlyList<(int Offset, int Duration)> BreakList => Breaks ?? [];
    }

    /// <summary>
    /// Lee reglas semanales (rank=2) de un calendario JSON (calendar-dump).
    /// Ignora solo las reglas que terminan en o antes de 2020-01-01 (regla base por defecto).
    /// Parámetro trace (opcional) para imprimir cada regla leída: "inicio..fin BYDAY offset/duration".
    /// Acepta múltiples formatos: { "Calendar": { "Rules": [...] }, "Rules": [...], "calendar_calendar_rules": [...] }
    /// </summary>
    public static List<RuleInfo> ExtractWeeklyRules(string json, TextWriter? trace = null)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        // Imprimir estructura de primer nivel si hay trace
        if (trace != null)
        {
            var keys = root.EnumerateObject().Select(p => p.Name).ToList();
            trace.WriteLine($"[CalendarRuleReader] Estructura raíz: {string.Join(", ", keys)}");
            
            // Imprimir segundo nivel (propiedades de root.Calendar si existe)
            if (root.TryGetProperty("Calendar", out var calendarObj))
            {
                var calendarKeys = calendarObj.EnumerateObject().Select(p => p.Name).ToList();
                trace.WriteLine($"[CalendarRuleReader] Estructura root.Calendar: {string.Join(", ", calendarKeys)}");
            }
        }

        // Buscar reglas en este orden de prioridad
        JsonElement rulesElement = default;
        bool found = false;

        // 1. root.Calendar.Rules (estructura GetCalendarWithInnerCalendarsAsync)
        if (!found && root.TryGetProperty("Calendar", out var calendarProp))
        {
            if (calendarProp.TryGetProperty("Rules", out rulesElement))
            {
                trace?.WriteLine($"[CalendarRuleReader] Encontradas reglas en root.Calendar.Rules");
                found = true;
            }
            // 2. root.Calendar.Calendar.calendar_calendar_rules
            else if (calendarProp.TryGetProperty("Calendar", out var innerCal) &&
                     innerCal.TryGetProperty("calendar_calendar_rules", out rulesElement))
            {
                trace?.WriteLine($"[CalendarRuleReader] Encontradas reglas en root.Calendar.Calendar.calendar_calendar_rules");
                found = true;
            }
            // 3. root.Calendar.calendar_calendar_rules
            else if (calendarProp.TryGetProperty("calendar_calendar_rules", out rulesElement))
            {
                trace?.WriteLine($"[CalendarRuleReader] Encontradas reglas en root.Calendar.calendar_calendar_rules");
                found = true;
            }
        }

        // 4. root.Rules (alternativa directa)
        if (!found && root.TryGetProperty("Rules", out rulesElement))
        {
            trace?.WriteLine($"[CalendarRuleReader] Encontradas reglas en root.Rules");
            found = true;
        }

        // 5. root.calendar_calendar_rules (alternativa plana)
        if (!found && root.TryGetProperty("calendar_calendar_rules", out rulesElement))
        {
            trace?.WriteLine($"[CalendarRuleReader] Encontradas reglas en root.calendar_calendar_rules");
            found = true;
        }

        if (!found)
        {
            throw new InvalidOperationException("No se encontraron reglas en ninguna ubicación esperada (Calendar.Rules, Rules, calendar_calendar_rules)");
        }

        var rules = new List<RuleInfo>();
        bool isFirstRule = true;

        if (rulesElement.ValueKind == JsonValueKind.Array)
        {
            var allRules = rulesElement.EnumerateArray().ToList();

            // Filtrar: solo rank=2 (recurrencias semanales) que terminen DESPUÉS de 2020-01-01
            var validRules = allRules
                .Where(r => r.TryGetProperty("rank", out var rankEl) && rankEl.GetInt32() == 2)
                .Where(r => r.TryGetProperty("effectiveintervalend", out var endEl) && 
                           DateTime.Parse(endEl.GetString() ?? "") > new DateTime(2020, 1, 1))
                .OrderBy(r => r.TryGetProperty("starttime", out var startEl) ? 
                             DateTime.Parse(startEl.GetString() ?? DateTime.MinValue.ToString()) :
                             DateTime.MinValue)
                .ToList();

            trace?.WriteLine($"[CalendarRuleReader] Procesadas {validRules.Count} reglas rank=2 (post-2020-01-01)");

            foreach (var rule in validRules)
            {
                var (success, ruleInfo, errorMsg) = TryExtractRule(rule, trace, isFirstRule);
                isFirstRule = false;

                if (success && ruleInfo != null)
                {
                    rules.Add(ruleInfo);
                    
                    // Imprimir trace si se proporciona
                    if (trace != null)
                    {
                        var startDate = ruleInfo.StartTime.ToString("yyyy-MM-dd");
                        var endDate = ruleInfo.EffectiveIntervalEnd.ToString("yyyy-MM-dd");
                        var days = string.Join(",", ruleInfo.LaboralDays.OrderBy(d => (int)d).Select(d => CalendarCodes.Code(d)));
                        trace.WriteLine($"  [{startDate}..{endDate}] BYDAY={days} offset={ruleInfo.OffsetMinutes} duration={ruleInfo.DurationMinutes}");
                    }
                }
                else
                {
                    // Mostrar motivo concreto del fallo
                    if (rule.TryGetProperty("starttime", out var startEl) && rule.TryGetProperty("effectiveintervalend", out var endEl))
                    {
                        var startStr = startEl.GetString() ?? "?";
                        var endStr = endEl.GetString() ?? "?";
                        trace?.WriteLine($"[WARNING] Regla no procesada [{startStr}..{endStr}]: {errorMsg}");
                    }
                }
            }
        }

        return rules;
    }

    /// <summary>
    /// Extrae una RuleInfo desde una regla JSON (rank=2).
    /// Retorna (success, ruleInfo, errorMessage).
    /// </summary>
    private static (bool success, RuleInfo? ruleInfo, string errorMessage) TryExtractRule(
        JsonElement rule,
        TextWriter? trace = null,
        bool isFirst = false)
    {
        try
        {
            // Parsear fechas
            if (!rule.TryGetProperty("starttime", out var startTimeEl))
                return (false, null, "starttime no existe");
            var startTimeStr = startTimeEl.GetString();
            if (!DateTime.TryParse(startTimeStr, out var startTime))
                return (false, null, $"fecha inicio no válida: {startTimeStr}");

            if (!rule.TryGetProperty("effectiveintervalend", out var effectiveEndEl))
                return (false, null, "effectiveintervalend no existe");
            var effectiveEndStr = effectiveEndEl.GetString();
            if (!DateTime.TryParse(effectiveEndStr, out var effectiveEnd))
                return (false, null, $"fecha fin no válida: {effectiveEndStr}");

            var isVaried = rule.TryGetProperty("isvaried", out var variedEl) && variedEl.GetBoolean();

            // Parsear pattern y BYDAY
            if (!rule.TryGetProperty("pattern", out var patternEl))
                return (false, null, "pattern no existe");
            var patternStr = patternEl.GetString() ?? "";
            if (string.IsNullOrEmpty(patternStr))
                return (false, null, "pattern está vacío");

            var byDayPart = ExtractByDay(patternStr);
            if (!TryParseBYDAY(byDayPart, out var laboralDays))
                return (false, null, $"pattern sin BYDAY válido: {patternStr}");

            // Leer InnerCalendar para obtener offset/duration (timecode=0)
            JsonElement innerCalProp = default;
            bool innerCalFound = false;

            if (rule.TryGetProperty("InnerCalendar", out innerCalProp))
            {
                innerCalFound = true;
            }
            else if (rule.TryGetProperty("calendarid_calendar_calendar", out innerCalProp))
            {
                innerCalFound = true;
            }

            if (!innerCalFound)
                return (false, null, "no existe propiedad InnerCalendar");

            // Imprimir propiedades de la PRIMERA regla y su InnerCalendar si hay trace
            if (trace != null && isFirst)
            {
                var ruleKeys = rule.EnumerateObject().Select(p => $"{p.Name}({GetJsonTypeName(p.Value)})").ToList();
                trace.WriteLine($"[CalendarRuleReader] PRIMERA REGLA propiedades: {string.Join(", ", ruleKeys)}");

                var innerCalKeys = innerCalProp.EnumerateObject().Select(p => $"{p.Name}({GetJsonTypeName(p.Value)})").ToList();
                trace.WriteLine($"[CalendarRuleReader] InnerCalendar propiedades: {string.Join(", ", innerCalKeys)}");
            }

            var (hourSuccess, offsetMinutes, durationMinutes, hourError, breaks) = TryExtractHours(innerCalProp, trace, isFirst);
            if (!hourSuccess)
                return (false, null, hourError ?? "error al leer offset/duration");

            var ruleInfo = new RuleInfo(
                startTime,
                effectiveEnd,
                laboralDays,
                offsetMinutes,
                durationMinutes,
                isVaried,
                breaks);

            return (true, ruleInfo, "");
        }
        catch (Exception ex)
        {
            return (false, null, $"excepción: {ex.Message}");
        }
    }

    /// <summary>Retorna nombre legible del tipo JSON.</summary>
    private static string GetJsonTypeName(JsonElement el) => el.ValueKind switch
    {
        JsonValueKind.Object => "object",
        JsonValueKind.Array => "array",
        JsonValueKind.String => "string",
        JsonValueKind.Number => "number",
        JsonValueKind.True or JsonValueKind.False => "boolean",
        JsonValueKind.Null => "null",
        _ => "unknown"
    };

    /// <summary>
    /// Extrae BYDAY de un patrón RRULE (soporta 2 y 3 letras).
    /// </summary>
    private static string ExtractByDay(string rrule)
    {
        var parts = rrule.Split(';');
        foreach (var part in parts)
        {
            if (part.StartsWith("BYDAY="))
                return part.Substring(6);
        }
        return "";
    }

    /// <summary>
    /// Parsea BYDAY="MO,TU,WE,TH,FR" o "MON,TUE,WED,THU,FRI".
    /// </summary>
    private static bool TryParseBYDAY(string byDay, out List<DayOfWeek> days)
    {
        days = new List<DayOfWeek>();

        if (string.IsNullOrEmpty(byDay))
            return false;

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
            if (!codeMap.TryGetValue(code.Trim(), out var day))
                return false;
            days.Add(day);
        }

        return days.Count > 0;
    }

    /// <summary>
    /// Extrae offset y duration (en minutos) de un InnerCalendar (timecode=0).
    /// Busca recursivamente en: InnerCalendar.Rules, InnerCalendar.calendar_calendar_rules, etc.
    /// Asume un único horario por slice (sin jornada partida).
    /// Retorna (success, offsetMinutes, durationMinutes, errorMessage).
    /// </summary>
    private static (bool success, int offsetMinutes, int durationMinutes, string? errorMessage, List<(int Offset, int Duration)> breaks) TryExtractHours(
        JsonElement innerCal,
        TextWriter? trace = null,
        bool isFirst = false)
    {
        try
        {
            JsonElement innerRulesEl = default;
            bool found = false;

            // 1. Buscar en innerCal.Rules (estructura GetCalendarWithInnerCalendarsAsync)
            if (innerCal.TryGetProperty("Rules", out innerRulesEl))
            {
                found = true;
            }
            // 2. Buscar en innerCal.calendar_calendar_rules
            else if (innerCal.TryGetProperty("calendar_calendar_rules", out innerRulesEl))
            {
                found = true;
            }
            // 3. Buscar en innerCal.Calendar.calendar_calendar_rules (anidado)
            else if (innerCal.TryGetProperty("Calendar", out var calProp) &&
                     calProp.TryGetProperty("calendar_calendar_rules", out innerRulesEl))
            {
                found = true;
            }
            // 4. Buscar en innerCal.Calendar.Rules (anidado GetCalendarWithInnerCalendarsAsync)
            else if (innerCal.TryGetProperty("Calendar", out calProp) &&
                     calProp.TryGetProperty("Rules", out innerRulesEl))
            {
                found = true;
            }

            if (!found)
                return (false, 0, 0, "InnerCalendar sin Rules", []);

            if (innerRulesEl.ValueKind != JsonValueKind.Array)
                return (false, 0, 0, $"Rules no es array, es {GetJsonTypeName(innerRulesEl)}", []);

            // Reglas internas (rank=0, fechas null): timecode 0 = trabajo; timecode 2 / subcode 4 = pausa. Se leen todas, sin filtrar.
            var breaks = new List<(int Offset, int Duration)>();
            int? workOffset = null, workDuration = null;
            foreach (var innerRule in innerRulesEl.EnumerateArray())
            {
                if (!innerRule.TryGetProperty("timecode", out var tcEl) || tcEl.ValueKind != JsonValueKind.Number) continue;
                var timeCode = tcEl.GetInt32();
                if (timeCode != 0 && timeCode != 2) continue;
                if (timeCode == 2 && innerRule.TryGetProperty("subcode", out var scEl) && scEl.ValueKind == JsonValueKind.Number && scEl.GetInt32() != 4) continue;

                if (!innerRule.TryGetProperty("offset", out var offsetEl))
                    return (false, 0, 0, $"regla con timecode={timeCode} sin offset", []);
                if (!innerRule.TryGetProperty("duration", out var durationEl))
                    return (false, 0, 0, $"regla con timecode={timeCode} sin duration", []);
                if (offsetEl.ValueKind != JsonValueKind.Number || durationEl.ValueKind != JsonValueKind.Number)
                    return (false, 0, 0, $"offset/duration no son números válidos (offset={offsetEl}, duration={durationEl})", []);

                if (timeCode == 0)
                {
                    if (workOffset is null)
                    {
                        workOffset = offsetEl.GetInt32();
                        workDuration = durationEl.GetInt32();
                    }
                }
                else breaks.Add((offsetEl.GetInt32(), durationEl.GetInt32()));
            }

            if (workOffset is null) return (false, 0, 0, "ninguna regla interna con timecode 0", []);
            return (true, workOffset.Value, workDuration!.Value, null, breaks.OrderBy(x => x.Offset).ToList());
        }
        catch (Exception ex)
        {
            return (false, 0, 0, $"excepción: {ex.Message}", []);
        }
    }
}
