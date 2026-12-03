namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Calcula el fingerprint (SHA-256) del horario semanal base normalizado.
/// Reutiliza la lógica existente de MppCalendarNormalizer para garantizar
/// que el resultado es idéntico al usado en import.
/// </summary>
public sealed class CalendarFingerprinter
{
    public static string CalculateFingerprint(MppCalendar calendar)
    {
        var normalized = MppCalendarNormalizer.NormalizeBase(calendar);
        return normalized.Fingerprint;
    }

    public static NormalizedCalendar Normalize(MppCalendar calendar)
    {
        return MppCalendarNormalizer.NormalizeBase(calendar);
    }
}
