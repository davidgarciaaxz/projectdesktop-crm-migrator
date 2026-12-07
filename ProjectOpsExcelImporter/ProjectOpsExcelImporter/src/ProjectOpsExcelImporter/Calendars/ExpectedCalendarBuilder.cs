namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Construye el snapshot esperado de un calendario de proyecto a partir del horario base y las WorkWeeks.
/// Imita exactamente el comportamiento de la UI de Dataverse (Work Hour Control V2).
/// </summary>
public static class ExpectedCalendarBuilder
{
    /// <summary>
    /// Genera el snapshot esperado de un calendario dado:
    /// 1. El horario base normalizado del calendario MPP (plantilla)
    /// 2. Las WorkWeeks filtradas y ordenadas cronológicamente
    /// 3. Las fechas de vigencia y días laborales
    /// 
    /// Estrategia (igual que TimeSliceService):
    /// - Base desde inicio hasta primera WorkWeek
    /// - WorkWeeks intercaladas con Base
    /// - Base desde última WorkWeek hasta fin
    /// 
    /// La API V2 parte automáticamente las reglas base cuando hay WorkWeeks que se superponen.
    /// </summary>
    public static CalendarSnapshot Build(
        DateOnly projectStartDate,
        DateOnly projectEndDate,
        NormalizedCalendar baseCalendar,
        IReadOnlyList<NormalizedWorkWeek> filteredWorkWeeks,
        int timeZoneCode = 105)
    {
        var slices = new List<CalendarSlice>();

        if (filteredWorkWeeks.Count == 0)
        {
            // Sin WorkWeeks, un único slice con el horario base
            slices.Add(CreateSliceFromNormalizedCalendar(
                projectStartDate,
                projectEndDate.AddDays(1),
                baseCalendar,
                timeZoneCode));
            return new CalendarSnapshot(slices, DateTime.UtcNow, "Base calendar only");
        }

        // 1. Base desde inicio hasta justo antes de la primera WorkWeek
        var firstWorkWeek = filteredWorkWeeks[0];
        if (projectStartDate < firstWorkWeek.From)
        {
            slices.Add(CreateSliceFromNormalizedCalendar(
                projectStartDate,
                firstWorkWeek.From,  // Fin exclusivo = primer día de WorkWeek
                baseCalendar,
                timeZoneCode));
        }

        // 2. WorkWeeks intercaladas con Base
        for (int i = 0; i < filteredWorkWeeks.Count; i++)
        {
            var ww = filteredWorkWeeks[i];

            // Crear slice para esta WorkWeek
            slices.Add(CreateSliceFromWorkWeek(
                ww,
                timeZoneCode));

            // Si hay siguiente WorkWeek, intercalar Base si hay hueco
            if (i < filteredWorkWeeks.Count - 1)
            {
                var nextWw = filteredWorkWeeks[i + 1];
                var gapStart = ww.To.AddDays(1);
                var gapEnd = nextWw.From;

                if (gapStart < gapEnd)
                {
                    slices.Add(CreateSliceFromNormalizedCalendar(
                        gapStart,
                        gapEnd,
                        baseCalendar,
                        timeZoneCode));
                }
            }
        }

        // 3. Base desde fin de última WorkWeek hasta fin del proyecto
        var lastWorkWeek = filteredWorkWeeks[filteredWorkWeeks.Count - 1];
        var baseAfterLastWw = lastWorkWeek.To.AddDays(1);

        if (baseAfterLastWw <= projectEndDate)
        {
            slices.Add(CreateSliceFromNormalizedCalendar(
                baseAfterLastWw,
                projectEndDate.AddDays(1),  // Fin exclusivo
                baseCalendar,
                timeZoneCode));
        }

        return new CalendarSnapshot(slices, DateTime.UtcNow, $"Base + {filteredWorkWeeks.Count} WorkWeeks");
    }

    /// <summary>
    /// Extrae SOLO los slices de WorkWeeks (no el horario base intercalado).
    /// Usados para enviar payloads a Dataverse: V2 parte el base solo.
    /// </summary>
    public static IReadOnlyList<CalendarSlice> ExtractWorkWeekSlices(
        CalendarSnapshot snapshot,
        IReadOnlyList<NormalizedWorkWeek> filteredWorkWeeks)
    {
        if (filteredWorkWeeks.Count == 0) return [];

        var workWeekRanges = filteredWorkWeeks
            .Select(ww => (ww.From, ww.To))
            .ToHashSet();

        var result = new List<CalendarSlice>();
        foreach (var slice in snapshot.Slices)
        {
            var sliceStart = DateOnly.FromDateTime(slice.StartTime);
            var sliceEnd = DateOnly.FromDateTime(slice.EffectiveIntervalEnd).AddDays(-1);  // EffectiveIntervalEnd es EXCLUSIVO

            // Verificar si este slice corresponde a alguna WorkWeek
            if (workWeekRanges.Any(ww => ww.From == sliceStart && ww.To == sliceEnd))
            {
                result.Add(slice);
            }
        }

        return result;
    }

    /// <summary>
    /// Crea un CalendarSlice a partir de un NormalizedCalendar (horario base).
    /// </summary>
    private static CalendarSlice CreateSliceFromNormalizedCalendar(
        DateOnly startDate,
        DateOnly endDate,
        NormalizedCalendar calendar,
        int timeZoneCode)
    {
        var hoursByDay = new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>();
        var laboralDays = new List<DayOfWeek>();

        foreach (var day in calendar.Days)
        {
            if (day.Kind != DayScheduleKind.Inherit && day.Kind != DayScheduleKind.NonWorking)
            {
                // Es un día laborable con horario explícito
                laboralDays.Add(day.Day);

                var blocks = day.Periods
                    .Select(period => new TimeBlock(
                        period.StartMinute,
                        period.EndMinute - period.StartMinute,
                        WorkHourType.Work))
                    .ToList();

                hoursByDay[day.Day] = blocks;
            }
            else if (day.Kind == DayScheduleKind.Inherit)
            {
                // Hereda el horario del horario base (mismo horario para los días laborables)
                // Si es un día que ya está en la lista de laborales, se mantiene
                if (!laboralDays.Contains(day.Day))
                    laboralDays.Add(day.Day);
            }
            // Si Kind == NonWorking, no se añade a laboralDays
        }

        return new CalendarSlice(
            startDate.ToDateTime(TimeOnly.MinValue),
            endDate.ToDateTime(TimeOnly.Parse("23:59:00")),
            laboralDays.OrderBy(d => (int)d).ToList(),
            hoursByDay,
            timeZoneCode);
    }

    /// <summary>
    /// Crea un CalendarSlice a partir de una NormalizedWorkWeek.
    /// </summary>
    private static CalendarSlice CreateSliceFromWorkWeek(
        NormalizedWorkWeek workWeek,
        int timeZoneCode)
    {
        var hoursByDay = new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>();
        var laboralDays = new List<DayOfWeek>();

        foreach (var day in workWeek.Days)
        {
            if (day.Kind != DayScheduleKind.NonWorking)
            {
                laboralDays.Add(day.Day);

                if (day.Kind == DayScheduleKind.Working)
                {
                    var blocks = day.Periods
                        .Select(period => new TimeBlock(
                            period.StartMinute,
                            period.EndMinute - period.StartMinute,
                            WorkHourType.Work))
                        .ToList();

                    hoursByDay[day.Day] = blocks;
                }
            }
        }

        // effectiveintervalend = fin EXCLUSIVO = último día del tramo + 1 a T23:59:00Z
        var effectiveEnd = workWeek.To.AddDays(1).ToDateTime(TimeOnly.Parse("23:59:00"));

        return new CalendarSlice(
            workWeek.From.ToDateTime(TimeOnly.MinValue),
            effectiveEnd,
            laboralDays.OrderBy(d => (int)d).ToList(),
            hoursByDay,
            timeZoneCode);
    }

    /// <summary>
    /// Agrupa los slices por horario equivalente (IsVaried detection).
    /// Si todos los días tienen el mismo horario, IsVaried = false.
    /// Si hay días con horarios distintos, IsVaried = true con un RulesAndRecurrences por grupo.
    /// </summary>
    public static bool TryGetIsVariedAndGroups(
        CalendarSlice slice,
        out bool isVaried,
        out List<DayGroup> dayGroups,
        out string? error)
    {
        isVaried = false;
        dayGroups = new List<DayGroup>();
        error = null;

        // Agrupar días por su horario, SOLO aquellos que tienen bloques de trabajo
        // (Los días OFF o sin bloques se excluyen del BYDAY)
        var groupsBySchedule = new Dictionary<string, List<DayOfWeek>>();

        foreach (var day in slice.HoursByDay.Keys.OrderBy(d => (int)d))
        {
            var hours = slice.HoursByDay[day];
            if (hours.Count == 0) continue;  // Saltar días sin bloques de trabajo

            var key = string.Join("|", hours);
            if (!groupsBySchedule.ContainsKey(key))
                groupsBySchedule[key] = new List<DayOfWeek>();
            groupsBySchedule[key].Add(day);
        }

        // Si no hay ningún día con horario de trabajo, no se puede crear regla
        if (groupsBySchedule.Count == 0)
        {
            error = $"Slice {slice.StartTime:yyyy-MM-dd}..{slice.EffectiveIntervalEnd:yyyy-MM-dd} no tiene ningún día laborable con horario de trabajo";
            return false;
        }

        // Si hay más de un grupo de horario, IsVaried = true
        isVaried = groupsBySchedule.Count > 1;

        // Crear DayGroups ordenados por días (para consistencia)
        foreach (var kvp in groupsBySchedule.OrderBy(kvp => kvp.Value.Min(d => (int)d)))
        {
            var hours = kvp.Key.Split('|')
                .Select(h => TimeBlockParser.Parse(h))
                .ToList();

            dayGroups.Add(new DayGroup(
                kvp.Value.OrderBy(d => (int)d).ToList(),
                hours));
        }

        return true;
    }
}

/// <summary>
/// Un grupo de días con el mismo horario (para IsVaried=true, un RulesAndRecurrences por grupo).
/// </summary>
public sealed record DayGroup(
    IReadOnlyList<DayOfWeek> Days,
    IReadOnlyList<TimeBlock> Hours)
{
    public string BYDAYPattern
    {
        get
        {
            var codes = Days.OrderBy(d => (int)d).Select(CalendarCodes.ByDayCode).ToList();
            return $"FREQ=WEEKLY;INTERVAL=1;BYDAY={string.Join(",", codes)}";
        }
    }

    public override string ToString() =>
        $"{string.Join(",", Days.Select(CalendarCodes.Code))} {string.Join("|", Hours)}";
}

/// <summary>Extensión para parsear TimeBlock desde string "HH:mm-HH:mm".</summary>
internal static class TimeBlockParser
{
    public static TimeBlock Parse(string text)
    {
        // Esperado: "08:00-17:00" o "[PAUSA 12:00-13:00]"
        if (text.StartsWith("[PAUSA ") && text.EndsWith("]"))
        {
            var time = text.Substring(7, text.Length - 8);  // "[PAUSA " + "HH:mm-HH:mm" + "]"
            var parts = time.Split('-');
            var start = ParseTime(parts[0]);
            var end = ParseTime(parts[1]);
            return new TimeBlock(start, end - start, WorkHourType.Break);
        }
        else
        {
            var parts = text.Split('-');
            var start = ParseTime(parts[0]);
            var end = ParseTime(parts[1]);
            return new TimeBlock(start, end - start, WorkHourType.Work);
        }
    }

    private static int ParseTime(string time)
    {
        var parts = time.Trim().Split(':');
        return int.Parse(parts[0]) * 60 + int.Parse(parts[1]);
    }
}
