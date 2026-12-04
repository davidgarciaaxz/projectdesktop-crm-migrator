namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Filtra WorkWeeks según la fecha de inicio del proyecto MPP.</summary>
public static class WorkWeekFilterService
{
    public sealed record FilterResult(
        IReadOnlyList<NormalizedWorkWeek> Filtered,
        int TotalCount,
        int DiscardedCount,
        int TrimmedCount);

    /// <summary>
    /// Filtra WorkWeeks según la fecha de inicio del proyecto:
    /// - WorkWeek cuyo fin < inicio del proyecto → descartar
    /// - WorkWeek que empieza antes del inicio y termina en o después → recortar
    /// - WorkWeek que empieza en o después del inicio → mantener
    /// </summary>
    public static FilterResult Filter(IReadOnlyList<NormalizedWorkWeek> workWeeks, DateOnly? projectStartDate, List<string> warnings)
    {
        if (!projectStartDate.HasValue)
        {
            // Sin fecha de inicio, mantener todas las WorkWeeks
            return new FilterResult(workWeeks, workWeeks.Count, 0, 0);
        }

        var start = projectStartDate.Value;
        var filtered = new List<NormalizedWorkWeek>();
        int discardedCount = 0;
        int trimmedCount = 0;

        foreach (var ww in workWeeks)
        {
            if (ww.To < start)
            {
                // WorkWeek completamente anterior al inicio → descartar
                warnings.Add($"[Info] WorkWeek '{ww.Name}' ({ww.From:yyyy-MM-dd}..{ww.To:yyyy-MM-dd}) descartada: anterior al inicio del proyecto ({start:yyyy-MM-dd}).");
                discardedCount++;
                continue;
            }

            if (ww.From < start && ww.To >= start)
            {
                // WorkWeek que cruza el inicio → recortar
                var trimmed = new NormalizedWorkWeek(ww.Name, start, ww.To, ww.Days);
                warnings.Add($"[Info] WorkWeek '{ww.Name}' recortada: inicio ({ww.From:yyyy-MM-dd}) antes del proyecto, ajustado a {start:yyyy-MM-dd}.");
                filtered.Add(trimmed);
                trimmedCount++;
                continue;
            }

            // WorkWeek que empieza en o después del inicio → mantener
            filtered.Add(ww);
        }

        return new FilterResult(filtered, workWeeks.Count, discardedCount, trimmedCount);
    }
}
