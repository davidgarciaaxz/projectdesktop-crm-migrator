using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Modelo normalizado de un horario dentro de un tramo.
/// Independiente de GUID, versiones y fechas de creación de Dataverse.
/// </summary>
public sealed record TimeBlock(
    int OffsetMinutes,          // Minutos desde medianoche (480 = 08:00)
    int DurationMinutes,        // Minutos de duración (540 = 9h)
    WorkHourType Type = WorkHourType.Work)   // 0=trabajo, 1=pausa
{
    public override string ToString() => 
        Type == WorkHourType.Work 
            ? $"{FormatTime(OffsetMinutes)}-{FormatTime(OffsetMinutes + DurationMinutes)}"
            : $"[PAUSA {FormatTime(OffsetMinutes)}-{FormatTime(OffsetMinutes + DurationMinutes)}]";

    private static string FormatTime(int minutes) => $"{minutes / 60:00}:{minutes % 60:00}";
}

/// <summary>Tipo de bloque: 0=trabajo, 1=pausa.</summary>
public enum WorkHourType
{
    Work = 0,
    Break = 1
}

/// <summary>
/// Horario de un día específico dentro de un tramo.
/// </summary>
public sealed record DayTimeBlock(
    DayOfWeek Day,
    IReadOnlyList<TimeBlock> Blocks)
{
    /// <summary>Clave para comparación: "MON:08:00-17:00" o "MON:08:00-12:00|[PAUSA 12:00-13:00]|13:00-17:00".</summary>
    public string Key => $"{CalendarCodes.Code(Day)}:{string.Join("|", Blocks)}";

    public override string ToString() => Key;
}

/// <summary>
/// Un tramo temporal dentro de un calendario con días, horarios y vigencia.
/// Normalizado: sin GUID de InnerCalendar, sin versiones ni timestamps.
/// </summary>
public sealed record CalendarSlice(
    DateTime StartTime,                             // Fecha de inicio del tramo
    DateTime EffectiveIntervalEnd,                  // Fecha de fin del tramo (exclusiva)
    IReadOnlyList<DayOfWeek> LaboralDays,          // Días laborales (MON-FRI, etc.)
    Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>> HoursByDay,  // Horario por día
    int TimeZoneCode = 105,
    int Rank = 2)  // 2 = recurrencia semanal
{
    /// <summary>Clave para idempotencia: identifica uniquely un tramo sin GUID.</summary>
    public string Key => 
        $"{StartTime:yyyy-MM-ddTHH:mm:ss}|{EffectiveIntervalEnd:yyyy-MM-ddTHH:mm:ss}|" +
        $"{string.Join(",", LaboralDays.OrderBy(d => (int)d).Select(CalendarCodes.Code))}|" +
        $"{string.Join(";", HoursByDay.OrderBy(kvp => (int)kvp.Key).Select(kvp => $"{CalendarCodes.Code(kvp.Key)}={string.Join("|", kvp.Value)}"))}";

    /// <summary>Determinante si dos slices son equivalentes por horario, ignorando fechas.</summary>
    public string ScheduleKey =>
        $"{string.Join(",", LaboralDays.OrderBy(d => (int)d).Select(CalendarCodes.Code))}|" +
        $"{string.Join(";", HoursByDay.OrderBy(kvp => (int)kvp.Key).Select(kvp => $"{CalendarCodes.Code(kvp.Key)}={string.Join("|", kvp.Value)}"))}";
}

/// <summary>
/// Snapshot normalizado de un calendario de proyecto.
/// Contiene solo los datos estructurales, sin GUID, versiones ni fechas de creación.
/// </summary>
public sealed record CalendarSnapshot(
    IReadOnlyList<CalendarSlice> Slices,  // Ordenado cronológicamente
    DateTime LastModified,
    string SourceDescription = "")
{
    /// <summary>Clave para comparación completa entre snapshots.</summary>
    public string Key => string.Join("|", Slices.Select(s => s.Key));

    /// <summary>Comparación de estructura sin datar exactas (útil para verificación post-aplicación).</summary>
    public bool StructurallyEquivalent(CalendarSnapshot other, out List<string> differences)
    {
        differences = new List<string>();

        if (Slices.Count != other.Slices.Count)
        {
            differences.Add($"Número de slices diferente: {Slices.Count} vs {other.Slices.Count}");
            return false;
        }

        for (int i = 0; i < Slices.Count; i++)
        {
            var actual = Slices[i];
            var expected = other.Slices[i];

            if (actual.StartTime != expected.StartTime)
                differences.Add($"Slice {i}: StartTime diferente: {actual.StartTime} vs {expected.StartTime}");

            if (actual.EffectiveIntervalEnd != expected.EffectiveIntervalEnd)
                differences.Add($"Slice {i}: EffectiveIntervalEnd diferente: {actual.EffectiveIntervalEnd} vs {expected.EffectiveIntervalEnd}");

            if (!actual.LaboralDays.OrderBy(d => (int)d).SequenceEqual(expected.LaboralDays.OrderBy(d => (int)d)))
                differences.Add($"Slice {i}: LaboralDays diferente: {string.Join(",", actual.LaboralDays)} vs {string.Join(",", expected.LaboralDays)}");

            if (actual.ScheduleKey != expected.ScheduleKey)
                differences.Add($"Slice {i}: Horario diferente:\n  Actual  : {actual.ScheduleKey}\n  Esperado: {expected.ScheduleKey}");
        }

        return differences.Count == 0;
    }

    /// <summary>Muestra un resumen legible de los slices.</summary>
    public string ToDisplayString()
    {
        var lines = new System.Text.StringBuilder();
        lines.AppendLine("╔════════════════════════════════════════════════════════════════╗");
        lines.AppendLine("║          CALENDAR SNAPSHOT - SLICES ESPERADOS                  ║");
        lines.AppendLine("╠════════════════════════════════════════════════════════════════╣");

        foreach (var slice in Slices)
        {
            var dayStr = string.Join(",", slice.LaboralDays.OrderBy(d => (int)d).Select(CalendarCodes.Code));
            var hourStr = string.Join(" | ", 
                slice.HoursByDay
                    .OrderBy(kvp => (int)kvp.Key)
                    .Select(kvp => $"{CalendarCodes.Code(kvp.Key)}:{string.Join("|", kvp.Value)}"));

            lines.AppendLine($"║ {slice.StartTime:yyyy-MM-dd} → {slice.EffectiveIntervalEnd:yyyy-MM-dd} │ {dayStr,-10} │ {hourStr,-30} ║");
        }

        lines.AppendLine("╚════════════════════════════════════════════════════════════════╝");
        return lines.ToString();
    }
}

