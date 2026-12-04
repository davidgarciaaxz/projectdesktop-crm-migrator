namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Convierte fechas entre hora local del MPP (zona horaria del proyecto) y UTC.
/// El timeZoneCode 105 corresponde a "Romance Standard Time" (Europa/Madrid).
/// </summary>
public static class TimeZoneHelper
{
    private const int MadridTimeZoneCode = 105;  // Romance Standard Time (Europe/Madrid)
    private static readonly TimeZoneInfo MadridTimeZone = TimeZoneInfo.FindSystemTimeZoneById("Romance Standard Time");

    /// <summary>
    /// Obtiene la zona horaria correspondiente al código de Dataverse.
    /// Actualmente solo soporta 105 (Madrid). Si se necesitan más códigos, se pueden añadir.
    /// </summary>
    public static TimeZoneInfo GetTimeZoneById(int timeZoneCode) => timeZoneCode switch
    {
        MadridTimeZoneCode => MadridTimeZone,
        _ => throw new NotSupportedException($"TimeZoneCode {timeZoneCode} no soportado. Actualmente solo se soporta 105 (Madrid).")
    };

    /// <summary>
    /// Convierte una fecha del MPP (hora local sin zona) a UTC según la zona horaria especificada.
    /// Las fechas del MPP son hora local sin indicación de zona, así que se interpretan en la zona
    /// del proyecto (típicamente Madrid, timeZoneCode 105).
    /// </summary>
    public static DateTime ConvertMppToUtc(DateTime mppLocalTime, int timeZoneCode)
    {
        var timeZone = GetTimeZoneById(timeZoneCode);
        // La fecha del MPP es "naive" (sin zona). La interpretamos como hora local en la zona del proyecto.
        var localTime = new DateTime(mppLocalTime.Ticks, DateTimeKind.Unspecified);
        return TimeZoneInfo.ConvertTimeToUtc(localTime, timeZone);
    }

    /// <summary>
    /// Convierte una fecha UTC a hora local de la zona especificada.
    /// Útil para mostrar horarios legibles en logs: "MPP 09:30 (08:30Z)" → la hora local es 09:30 y en UTC es 08:30.
    /// </summary>
    public static DateTime ConvertUtcToLocal(DateTime utcTime, int timeZoneCode)
    {
        if (utcTime.Kind != DateTimeKind.Utc)
            throw new ArgumentException("utcTime debe ser UTC (DateTimeKind.Utc)", nameof(utcTime));
        var timeZone = GetTimeZoneById(timeZoneCode);
        return TimeZoneInfo.ConvertTimeFromUtc(utcTime, timeZone);
    }

    /// <summary>
    /// Formatea una fecha del MPP mostrando ambas conversiones: hora local y UTC.
    /// Formato: "MPP 09:30 (08:30Z)" (si la diferencia es una hora).
    /// </summary>
    public static string FormatMppWithUtc(DateTime mppLocalTime, int timeZoneCode)
    {
        var utc = ConvertMppToUtc(mppLocalTime, timeZoneCode);
        return $"MPP {mppLocalTime:HH:mm} ({utc:HH:mm}Z)";
    }

    /// <summary>
    /// Formatea una fecha del MPP mostrando ambas conversiones: hora local y UTC.
    /// Formato: "MPP 2024-01-15 09:30 (2024-01-15 08:30Z)" (si la diferencia es una hora).
    /// </summary>
    public static string FormatMppWithUtcFull(DateTime mppLocalTime, int timeZoneCode)
    {
        var utc = ConvertMppToUtc(mppLocalTime, timeZoneCode);
        return $"MPP {mppLocalTime:yyyy-MM-dd HH:mm} ({utc:yyyy-MM-dd HH:mm}Z)";
    }
}
