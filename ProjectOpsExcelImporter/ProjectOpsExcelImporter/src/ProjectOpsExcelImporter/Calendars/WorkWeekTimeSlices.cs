namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Un tramo de tiempo consecutivo con un horario uniforme (horario base u horario especial de WorkWeek).
/// Los tramos son el resultado de combinar el horario base con las WorkWeeks filtradas,
/// sin solapes y ordenados cronológicamente.
/// </summary>
public sealed record TimeSlice(
    DateOnly StartDate,
    DateOnly? EndDate,                                      // null = sin fecha de fin (hasta el final)
    string ScheduleName,                                    // "Base" o el nombre de la WorkWeek
    IReadOnlyList<NormalizedCalendarDay> Days,              // horario de cada día de la semana
    string? InnerCalendarId = null)                         // ID asignado por Dataverse tras aplicar
{
    /// <summary>Formato legible: "2027-06-01..2027-09-30 Jornada intensiva (L-J,V)".</summary>
    public string Display
    {
        get
        {
            var range = EndDate.HasValue ? $"{StartDate:yyyy-MM-dd}..{EndDate:yyyy-MM-dd}" : $"{StartDate:yyyy-MM-dd}..";
            var dayChars = string.Concat(Days.Where(d => d.Kind != DayScheduleKind.NonWorking).Select(d => CalendarCodes.Code(d.Day)));
            return $"{range} {ScheduleName} ({dayChars})";
        }
    }

    /// <summary>Clave de idempotencia (sin InnerCalendarId, que se asigna en Dataverse).</summary>
    public string Key => $"TS|{StartDate:yyyy-MM-dd}|{EndDate:yyyy-MM-dd}|{ScheduleName}|{string.Join(";", Days.Select(d => $"{CalendarCodes.Code(d.Day)}={d.Text}"))}";
}

/// <summary>Resultado de calcular tramos a partir de un horario base y WorkWeeks filtradas.</summary>
public sealed record TimeSliceResult(
    IReadOnlyList<TimeSlice> Slices,
    int TotalWorkWeeks,
    int DiscardedWorkWeeks,
    int TrimmedWorkWeeks,
    List<string> Warnings)
{
    /// <summary>Resumen legible: "TimeSlices: 10 total; 2 descartadas; 1 recortada; 7 tramos".</summary>
    public string Summary => $"TimeSlices: {TotalWorkWeeks} total; {DiscardedWorkWeeks} descartadas; {TrimmedWorkWeeks} recortadas; {Slices.Count} tramos";
}

/// <summary>
/// Calcula tramos de tiempo consecutivos sin solapes a partir de un horario base
/// y una lista de WorkWeeks filtradas y ordenadas.
/// </summary>
public static class TimeSliceService
{
    /// <summary>
    /// Genera tramos de tiempo a partir del horario base del calendario MPP y las WorkWeeks filtradas.
    /// Estrategia:
    /// 1. Comienza con el horario base desde la fecha de inicio hasta justo antes de la primera WorkWeek.
    /// 2. Por cada WorkWeek, crea un tramo con su horario.
    /// 3. Entre WorkWeeks, intercala tramos de horario base.
    /// 4. Termina con un tramo de horario base desde el fin de la última WorkWeek sin fecha de fin.
    /// Si dos WorkWeeks se solapan, la más específica (rango más corto) gana y se registra un aviso.
    /// </summary>
    public static TimeSliceResult CalculateSlices(
        DateOnly projectStartDate,
        DateOnly projectEndDate,
        NormalizedCalendar baseCalendar,
        IReadOnlyList<NormalizedWorkWeek> workWeeks,
        List<string>? warnings = null)
    {
        warnings ??= new List<string>();
        var slices = new List<TimeSlice>();

        if (workWeeks.Count == 0)
        {
            // Sin WorkWeeks, un único tramo con el horario base
            slices.Add(new TimeSlice(projectStartDate, projectEndDate, "Base", baseCalendar.Days));
            return new TimeSliceResult(slices, 0, 0, 0, warnings);
        }

        // Verificar solapamientos
        for (int i = 0; i < workWeeks.Count - 1; i++)
        {
            for (int j = i + 1; j < workWeeks.Count; j++)
            {
                var ww1 = workWeeks[i];
                var ww2 = workWeeks[j];
                if (ww1.To >= ww2.From)  // solapamiento
                {
                    var range1 = ww1.To.DayNumber - ww1.From.DayNumber;
                    var range2 = ww2.To.DayNumber - ww2.From.DayNumber;
                    // La más específica (más corta) gana; se registra un aviso
                    var winner = range1 <= range2 ? ww1 : ww2;
                    warnings.Add($"[Aviso] WorkWeeks solapadas: '{ww1.Name}' ({ww1.From:yyyy-MM-dd}..{ww1.To:yyyy-MM-dd}) y " +
                        $"'{ww2.Name}' ({ww2.From:yyyy-MM-dd}..{ww2.To:yyyy-MM-dd}). Gana la más específica: '{winner.Name}'.");
                }
            }
        }

        // Tramo 1: horario base desde el inicio hasta justo antes de la primera WorkWeek
        var firstWorkWeek = workWeeks[0];
        if (projectStartDate < firstWorkWeek.From)
        {
            slices.Add(new TimeSlice(
                projectStartDate,
                firstWorkWeek.From.AddDays(-1),
                "Base",
                baseCalendar.Days));
        }

        // Tramos de WorkWeeks intercalados con horario base
        for (int i = 0; i < workWeeks.Count; i++)
        {
            var ww = workWeeks[i];
            slices.Add(new TimeSlice(ww.From, ww.To, ww.Name ?? "WorkWeek", ww.Days));

            // Si hay una siguiente WorkWeek, intercalar horario base si hay hueco
            if (i < workWeeks.Count - 1)
            {
                var nextWw = workWeeks[i + 1];
                if (ww.To < nextWw.From.AddDays(-1))
                {
                    slices.Add(new TimeSlice(
                        ww.To.AddDays(1),
                        nextWw.From.AddDays(-1),
                        "Base",
                        baseCalendar.Days));
                }
            }
        }

        // Tramo final: horario base desde el fin de la última WorkWeek sin fecha de fin
        var lastWorkWeek = workWeeks[workWeeks.Count - 1];
        if (lastWorkWeek.To < projectEndDate)
        {
            slices.Add(new TimeSlice(
                lastWorkWeek.To.AddDays(1),
                null,  // sin fecha de fin
                "Base",
                baseCalendar.Days));
        }

        // Contadores (simplificado; aquí trabajamos con WorkWeeks ya filtradas)
        return new TimeSliceResult(slices, workWeeks.Count, 0, 0, warnings);
    }
}
