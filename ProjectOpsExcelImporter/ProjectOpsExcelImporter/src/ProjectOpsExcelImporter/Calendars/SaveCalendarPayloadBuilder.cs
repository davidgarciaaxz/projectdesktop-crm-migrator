using System.Text.Json;
using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Construye los payloads para msdyn_SaveCalendar UseV2 que se enviarán a Dataverse.
/// Un payload por slice (imitando la UI de Work Hour Control V2).
/// </summary>
public static class SaveCalendarPayloadBuilder
{
    /// <summary>
    /// JsonSerializerOptions para Dataverse: PropertyNamingPolicy = null (mantiene PascalCase).
    /// Reutiliza la misma estrategia que create-calendar-template.
    /// </summary>
    private static readonly JsonSerializerOptions DataverseOptions = new()
    {
        PropertyNamingPolicy = null,
        WriteIndented = false,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
    /// <summary>
    /// Construye un payload SaveCalendar para un slice (Fase 1b).
    /// </summary>
    public static SaveCalendarPayload BuildPayload(
        CalendarSlice slice,
        Guid projectCalendarId,
        int projectTimeZoneCode = 105)
    {
        // Detectar IsVaried y agrupar días por horario
        if (!ExpectedCalendarBuilder.TryGetIsVariedAndGroups(slice, out var isVaried, out var dayGroups, out var error))
            throw new InvalidOperationException($"Error preparando payload: {error}");

        // Construir CalendarEventInfo
        // Horas en formato UTC con Z (hora local + Z; TimeZoneCode 105 lo interpreta)
        var startTimeUtc = slice.StartTime.ToString("yyyy-MM-ddTHH:mm:00Z");
        
        // RecurrenceEndDate = último día INCLUIDO a T23:59:00Z 
        // EffectiveIntervalEnd del fixture es EXCLUSIVO (ej. 2027-10-01T00:00:00Z)
        // Queremos el último segundo del último día incluido (ej. 2027-09-30T23:59:00Z)
        // Fórmula: (EffectiveIntervalEnd - 1 día) a las 23:59:00Z
        var recurrenceEndDate = slice.EffectiveIntervalEnd.AddDays(-1).ToString("yyyy-MM-ddT23:59:00Z");

        var calendarEventInfo = new CalendarEventInfo
        {
            CalendarId = projectCalendarId,
            EntityLogicalName = "msdyn_project",
            TimeZoneCode = projectTimeZoneCode,
            UseV2 = true,
            IsVaried = isVaried,
            StartTime = startTimeUtc,
            RecurrenceEndDate = recurrenceEndDate,
            RulesAndRecurrences = new List<RuleAndRecurrence>()
        };

        // Un RulesAndRecurrence por grupo de días con el mismo horario
        foreach (var group in dayGroups)
        {
            var ruleGroup = new RuleAndRecurrence
            {
                RecurrencePattern = group.BYDAYPattern,
                Rules = new List<WorkHourRule>()
            };

            // Crear reglas de horario (WorkHourType 0 = trabajo, 1 = pausa)
            var rules = new List<WorkHourRule>();

            // Dataverse SUMA la duración de las pausas al bloque de trabajo: la regla de trabajo se envía sin ellas
            var plan = PlanGroup(group);
            if (plan is null) continue;
            string Stamp(int minute) => slice.StartTime.AddMinutes(minute).ToString("yyyy-MM-ddTHH:mm:00Z");

            rules.Add(new WorkHourRule { StartTime = Stamp(plan.WorkStart), EndTime = Stamp(plan.WorkEnd), Effort = 1, WorkHourType = 0 });
            foreach (var (breakStart, breakEnd) in plan.Breaks)
                rules.Add(new WorkHourRule { StartTime = Stamp(breakStart), EndTime = Stamp(breakEnd), Effort = 1, WorkHourType = 1 });

            ruleGroup.Rules = rules;
            ruleGroup.ExpectedAfterSave = ExpectedAfterSave(plan);
            calendarEventInfo.RulesAndRecurrences.Add(ruleGroup);
        }

        return new SaveCalendarPayload
        {
            EntityLogicalName = "msdyn_project",
            CalendarId = projectCalendarId,
            TimeZoneCode = projectTimeZoneCode,
            UseV2 = true,
            IsVaried = isVaried,
            CalendarEventInfo = calendarEventInfo
        };
    }

    /// <summary>
    /// Plan de un día con pausas. WorkEnd = fin del último tramo − suma de pausas (Dataverse alarga el trabajo con la duración de las pausas);
    /// StoredEnd = fin del último tramo, que es como queda guardado el trabajo tras SaveCalendar (igual que la UI).
    /// Las pausas son las explícitas o, si no hay, los huecos entre tramos de trabajo.
    /// </summary>
    public sealed record DayRulePlan(int WorkStart, int WorkEnd, int StoredEnd, IReadOnlyList<(int Start, int End)> Breaks);

    public static DayRulePlan PlanDay(IReadOnlyList<(int Start, int End)> work, IReadOnlyList<(int Start, int End)> explicitBreaks)
    {
        var ordered = work.OrderBy(w => w.Start).ToList();
        var breaks = explicitBreaks.Count > 0 ? explicitBreaks.OrderBy(b => b.Start).ToList() : new List<(int Start, int End)>();
        if (breaks.Count == 0)
        {
            for (var i = 1; i < ordered.Count; i++)
            {
                if (ordered[i].Start > ordered[i - 1].End) breaks.Add((ordered[i - 1].End, ordered[i].Start));
            }
        }

        var lastEnd = ordered.Max(w => w.End);
        return new DayRulePlan(ordered[0].Start, lastEnd - breaks.Sum(b => b.End - b.Start), lastEnd, breaks);
    }

    /// <summary>Plan del grupo de días (null si no tiene bloques de trabajo). Lo usan el payload y la comprobación de WorkWeeks: una sola lógica.</summary>
    public static DayRulePlan? PlanGroup(DayGroup group)
    {
        var work = group.Hours.Where(b => b.Type == WorkHourType.Work).Select(b => (b.OffsetMinutes, b.OffsetMinutes + b.DurationMinutes)).ToList();
        var explicitBreaks = group.Hours.Where(b => b.Type == WorkHourType.Break).Select(b => (b.OffsetMinutes, b.OffsetMinutes + b.DurationMinutes)).ToList();
        return work.Count == 0 ? null : PlanDay(work, explicitBreaks);
    }

    /// <summary>Resultado esperado tras guardar, p. ej. "trabajo 09:00-19:00 (540/600), pausa 13:00-15:00 (780/120)".</summary>
    public static string ExpectedAfterSave(DayRulePlan plan)
    {
        static string Hm(int minute) => $"{minute / 60:00}:{minute % 60:00}";
        var text = $"trabajo {Hm(plan.WorkStart)}-{Hm(plan.StoredEnd)} ({plan.WorkStart}/{plan.StoredEnd - plan.WorkStart})";
        foreach (var (start, end) in plan.Breaks) text += $", pausa {Hm(start)}-{Hm(end)} ({start}/{end - start})";
        return text;
    }

    /// <summary>
    /// Serializa el payload para Dataverse msdyn_SaveCalendar.
    /// Doble serialización: CalendarEventInfo va como STRING en PascalCase (igual que create-calendar-template).
    /// </summary>
    public static string SerializeForDataverse(SaveCalendarPayload payload)
    {
        // 1. Serializar CalendarEventInfo a JSON string (con PascalCase)
        var calendarEventInfoJson = JsonSerializer.Serialize(payload.CalendarEventInfo, DataverseOptions);
        
        // 2. Envolver en body exterior: { CalendarEventInfo = "..." } (doble serialización)
        var body = new { CalendarEventInfo = calendarEventInfoJson };
        return JsonSerializer.Serialize(body, DataverseOptions);
    }

    /// <summary>
    /// Genera un resumen legible de los payloads que se enviarían (para dry-run).
    /// </summary>
    public static string ToDisplayString(IEnumerable<SaveCalendarPayload> payloads)
    {
        var lines = new System.Text.StringBuilder();
        lines.AppendLine("╔════════════════════════════════════════════════════════════════╗");
        lines.AppendLine("║          PAYLOADS - msdyn_SaveCalendar UseV2                   ║");
        lines.AppendLine("╠════════════════════════════════════════════════════════════════╣");

        int index = 1;
        foreach (var payload in payloads)
        {
            lines.AppendLine($"║ Payload {index}: {payload.CalendarId:D}");
            lines.AppendLine($"║   EntityLogicalName: {payload.EntityLogicalName}");
            lines.AppendLine($"║   TimeZoneCode: {payload.TimeZoneCode}");
            lines.AppendLine($"║   UseV2: {payload.UseV2}");
            lines.AppendLine($"║   IsVaried: {payload.IsVaried}");
            lines.AppendLine($"║   StartTime: {payload.CalendarEventInfo.StartTime}");
            lines.AppendLine($"║   RecurrenceEndDate: {payload.CalendarEventInfo.RecurrenceEndDate}");
            lines.AppendLine($"║   RulesAndRecurrences: {payload.CalendarEventInfo.RulesAndRecurrences.Count} grupo(s)");

            foreach (var rar in payload.CalendarEventInfo.RulesAndRecurrences)
            {
                lines.AppendLine($"║     - Pattern: {rar.RecurrencePattern}");
                lines.AppendLine($"║       Rules: {rar.Rules.Count}");
                if (rar.ExpectedAfterSave != null) lines.AppendLine($"║       Esperado tras guardar: {rar.ExpectedAfterSave}");
                foreach (var rule in rar.Rules)
                {
                    var typeStr = rule.WorkHourType == 0 ? "WORK" : "BREAK";
                    lines.AppendLine($"║         {rule.StartTime}-{rule.EndTime} ({typeStr}, Effort={rule.Effort})");
                }
            }

            index++;
        }

        lines.AppendLine("╚════════════════════════════════════════════════════════════════╝");
        return lines.ToString();
    }
}

/// <summary>
/// Payload completo para msdyn_SaveCalendar (en PascalCase, como lo espera Dataverse V2).
/// </summary>
public sealed class SaveCalendarPayload
{
    [JsonPropertyName("EntityLogicalName")]
    public string EntityLogicalName { get; set; } = "";

    [JsonPropertyName("CalendarId")]
    public Guid CalendarId { get; set; }

    [JsonPropertyName("TimeZoneCode")]
    public int TimeZoneCode { get; set; }

    [JsonPropertyName("UseV2")]
    public bool UseV2 { get; set; }

    [JsonPropertyName("IsVaried")]
    public bool IsVaried { get; set; }

    [JsonPropertyName("CalendarEventInfo")]
    public CalendarEventInfo CalendarEventInfo { get; set; } = new();

    /// <summary>Genera un resumen legible del payload (para dry-run).</summary>
    public string ToDisplayString()
    {
        var sb = new System.Text.StringBuilder();
        sb.Append($"SaveCalendar(");
        sb.Append($"start={CalendarEventInfo.StartTime}, ");
        sb.Append($"end={CalendarEventInfo.RecurrenceEndDate}, ");
        sb.Append($"IsVaried={IsVaried}, ");
        sb.Append($"groups={CalendarEventInfo.RulesAndRecurrences.Count})");
        foreach (var rar in CalendarEventInfo.RulesAndRecurrences.Where(r => r.ExpectedAfterSave != null))
            sb.Append($" [{rar.RecurrencePattern} => esperado tras guardar: {rar.ExpectedAfterSave}]");
        return sb.ToString();
    }
}

/// <summary>
/// Información del calendario dentro del payload (rrule + reglas de horario).
/// Incluye ALL propiedades necesarias para Dataverse (CalendarId, EntityLogicalName, etc.)
/// </summary>
public sealed class CalendarEventInfo
{
    [JsonPropertyName("CalendarId")]
    public Guid CalendarId { get; set; }

    [JsonPropertyName("EntityLogicalName")]
    public string EntityLogicalName { get; set; } = "msdyn_project";

    [JsonPropertyName("TimeZoneCode")]
    public int TimeZoneCode { get; set; }

    [JsonPropertyName("UseV2")]
    public bool UseV2 { get; set; }

    [JsonPropertyName("IsVaried")]
    public bool IsVaried { get; set; }

    [JsonPropertyName("StartTime")]
    public string StartTime { get; set; } = "";

    [JsonPropertyName("RecurrenceEndDate")]
    public string RecurrenceEndDate { get; set; } = "";

    [JsonPropertyName("RulesAndRecurrences")]
    public List<RuleAndRecurrence> RulesAndRecurrences { get; set; } = new();
}

/// <summary>
/// Un grupo de reglas con el mismo patrón de recurrencia (todos los días con el mismo horario).
/// </summary>
public sealed class RuleAndRecurrence
{
    [JsonPropertyName("RecurrencePattern")]
    public string RecurrencePattern { get; set; } = "";

    [JsonPropertyName("Rules")]
    public List<WorkHourRule> Rules { get; set; } = new();

    /// <summary>Solo para dry-run: cómo quedará guardado en Dataverse. No se envía.</summary>
    [JsonIgnore]
    public string? ExpectedAfterSave { get; set; }
}

/// <summary>
/// Una regla de horario dentro de un RuleAndRecurrence.
/// </summary>
public sealed class WorkHourRule
{
    [JsonPropertyName("StartTime")]
    public string StartTime { get; set; } = "";

    [JsonPropertyName("EndTime")]
    public string EndTime { get; set; } = "";

    [JsonPropertyName("Effort")]
    public int Effort { get; set; }

    [JsonPropertyName("WorkHourType")]
    public int WorkHourType { get; set; }
}
