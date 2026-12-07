using System.Text.Json;
using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Normaliza un calendar-dump JSON de Dataverse a CalendarSnapshot.
/// Extrae solo los datos estructurales, ignorando GUID, versiones y timestamps.
/// </summary>
public static class CalendarDumpNormalizer
{
    /// <summary>
    /// Lee un calendar-dump JSON y lo convierte a CalendarSnapshot normalizado.
    /// Ignora:
    /// - GUIDs (InnerCalendar IDs)
    /// - Timestamps (createdon, modifiedon)
    /// - Versiones (eTags)
    /// - Reglas que terminan en o antes de 2020-01-01 (regla base por defecto de Dataverse)
    /// </summary>
    public static CalendarSnapshot FromJson(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        // La estructura típica es { "Calendar": { "Calendar": {..., "calendar_calendar_rules": [...] } } }
        // o directamente { "@odata.context": ..., "calendar_calendar_rules": [...] }
        
        JsonElement rulesElement;
        if (root.TryGetProperty("Calendar", out var calendarProp))
        {
            if (calendarProp.TryGetProperty("Calendar", out var innerCal) &&
                innerCal.TryGetProperty("calendar_calendar_rules", out rulesElement))
            {
                // Estructura anidada
            }
            else if (calendarProp.TryGetProperty("calendar_calendar_rules", out rulesElement))
            {
                // Estructura parcialmente anidada
            }
            else
            {
                throw new InvalidOperationException("No se encontraron calendar_calendar_rules en el dump");
            }
        }
        else if (root.TryGetProperty("calendar_calendar_rules", out rulesElement))
        {
            // Estructura plana
        }
        else
        {
            throw new InvalidOperationException("No se encontraron calendar_calendar_rules en el dump");
        }

        var slices = new List<CalendarSlice>();

        if (rulesElement.ValueKind == JsonValueKind.Array)
        {
            var rules = rulesElement.EnumerateArray().ToList();

            // Filtrar y procesar solo reglas rank=2 (recurrencias semanales) que terminen después de 2020-01-01
            var validRules = rules
                .Where(r => r.TryGetProperty("rank", out var rankEl) && rankEl.GetInt32() == 2)
                .Where(r => r.TryGetProperty("effectiveintervalend", out var endEl) && 
                           DateTime.Parse(endEl.GetString() ?? "") > new DateTime(2020, 1, 1))
                .OrderBy(r => r.TryGetProperty("starttime", out var startEl) ? 
                             DateTime.Parse(startEl.GetString() ?? DateTime.MinValue.ToString()) :
                             DateTime.MinValue)
                .ToList();

            foreach (var rule in validRules)
            {
                if (TryExtractSliceFromRule(rule, out var slice, out var error))
                {
                    slices.Add(slice);
                }
                else
                {
                    throw new InvalidOperationException($"Error extrayendo slice: {error}");
                }
            }
        }

        return new CalendarSnapshot(slices, DateTime.UtcNow, "Extracted from calendar-dump");
    }

    /// <summary>
    /// Extrae un CalendarSlice desde una regla JSON (rank=2).
    /// </summary>
    private static bool TryExtractSliceFromRule(
        JsonElement rule,
        out CalendarSlice slice,
        out string? error)
    {
        slice = null!;
        error = null;

        try
        {
            // Leer propiedades obligatorias
            var startTimeStr = rule.GetProperty("starttime").GetString();
            var effectiveEndStr = rule.GetProperty("effectiveintervalend").GetString();
            var patternStr = rule.GetProperty("pattern").GetString();
            var timeZoneCode = rule.TryGetProperty("timezonecode", out var tzEl) ? tzEl.GetInt32() : 105;

            if (!DateTime.TryParse(startTimeStr, out var startTime) ||
                !DateTime.TryParse(effectiveEndStr, out var effectiveEnd) ||
                string.IsNullOrEmpty(patternStr))
            {
                error = "Propiedades requeridas no válidas (starttime, effectiveintervalend, pattern)";
                return false;
            }

            // Parsear BYDAY del patrón RRULE
            var byDayPart = ExtractByDay(patternStr);
            if (!TryParseBYDAY(byDayPart, out var laboralDays))
            {
                error = $"No se pudo parsear BYDAY de: {patternStr}";
                return false;
            }

            // Leer InnerCalendar para obtener los horarios
            if (!rule.TryGetProperty("calendarid_calendar_calendar", out var innerCalProp) ||
                !TryExtractHoursByDay(innerCalProp, out var hoursByDay))
            {
                error = "No se pudo extraer horarios de InnerCalendar";
                return false;
            }

            slice = new CalendarSlice(
                startTime,
                effectiveEnd,
                laboralDays,
                hoursByDay,
                timeZoneCode);

            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    /// <summary>
    /// Extrae BYDAY="MO,TU,WE,TH,FR" de un patrón RRULE.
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
    /// Parsea BYDAY="MO,TU,WE,TH,FR" o "MON,TUE,WED,THU,FRI" a lista de DayOfWeek (códigos de CalendarCodes).
    /// </summary>
    private static bool TryParseBYDAY(string byDay, out List<DayOfWeek> days)
    {
        days = new List<DayOfWeek>();

        if (string.IsNullOrEmpty(byDay))
            return false;

        var codes = byDay.Split(',');
        
        // Mapeo de ambos formatos: 2 letras y 3 letras
        var codeMap = new Dictionary<string, DayOfWeek>(StringComparer.OrdinalIgnoreCase)
        {
            // Formato 2 letras (nuevo)
            { "MO", DayOfWeek.Monday },
            { "TU", DayOfWeek.Tuesday },
            { "WE", DayOfWeek.Wednesday },
            { "TH", DayOfWeek.Thursday },
            { "FR", DayOfWeek.Friday },
            { "SA", DayOfWeek.Saturday },
            { "SU", DayOfWeek.Sunday },
            // Formato 3 letras (antiguo, compatibilidad)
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
    /// Extrae los horarios (offset, duration) de un InnerCalendar.
    /// </summary>
    private static bool TryExtractHoursByDay(
        JsonElement innerCal,
        out Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>> hoursByDay)
    {
        hoursByDay = new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>();

        try
        {
            // InnerCalendar tiene calendar_calendar_rules (rank=0, los horarios)
            if (!innerCal.TryGetProperty("calendar_calendar_rules", out var innerRulesEl))
                return false;

            // Asumir que hay un único horario (simplificado; soportar jornada partida en próximo paso)
            var blocks = new List<TimeBlock>();

            if (innerRulesEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var innerRule in innerRulesEl.EnumerateArray())
                {
                    if (innerRule.TryGetProperty("offset", out var offsetEl) &&
                        innerRule.TryGetProperty("duration", out var durationEl))
                    {
                        var offset = offsetEl.GetInt32();
                        var duration = durationEl.GetInt32();
                        blocks.Add(new TimeBlock(offset, duration, WorkHourType.Work));
                    }
                }
            }

            // Por ahora, asignar el mismo horario a todos los días
            // (El formato normalizado no diferencia por día dentro de un slice)
            foreach (var day in Enum.GetValues(typeof(DayOfWeek)).Cast<DayOfWeek>())
            {
                hoursByDay[day] = blocks;
            }

            return blocks.Count > 0;
        }
        catch
        {
            return false;
        }
    }
}
