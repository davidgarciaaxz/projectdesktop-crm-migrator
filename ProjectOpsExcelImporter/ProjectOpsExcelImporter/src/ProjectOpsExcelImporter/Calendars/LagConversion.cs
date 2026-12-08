using System.Globalization;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Horas laborables de un calendario del MPP (con la herencia de sus calendarios base, semanas de trabajo y excepciones, recurrentes incluidas).
/// Sirve para avanzar un retardo en el calendario del MPP y para medir cuántas horas laborables del calendario de Project Operations hay entre dos fechas.
/// </summary>
public sealed class WorkingTimeCalendars
{
    private const int MaxDays = 4000;
    private sealed record Resolved(MppCalendar Calendar, Dictionary<DateOnly, IReadOnlyList<NormalizedTimePeriod>> Exceptions);

    private readonly MppProject _project;
    private readonly CalendarImportSettings _settings;
    private readonly bool _applyWorkWeeks;
    private readonly bool _applyExceptions;
    private readonly List<string> _warnings;
    private readonly Dictionary<int, Resolved> _resolved = [];
    private readonly Dictionary<(int Uid, DateOnly Date), IReadOnlyList<NormalizedTimePeriod>> _days = [];

    public WorkingTimeCalendars(MppProject project, CalendarImportSettings settings, bool applyWorkWeeks, bool applyExceptions, List<string> warnings)
    {
        _project = project;
        _settings = settings;
        _applyWorkWeeks = applyWorkWeeks;
        _applyExceptions = applyExceptions;
        _warnings = warnings;
    }

    public bool Exists(int uid) => _project.Calendars.Any(c => c.UniqueId == uid);

    /// <summary>Fecha a la que se llega sumando (o restando, si es negativo) las horas laborables del calendario desde start; null si no se alcanza.</summary>
    public DateTime? Advance(int uid, DateTime start, double hours)
    {
        var step = hours >= 0 ? 1 : -1;
        var left = Math.Abs(hours) * 60d;
        var date = DateOnly.FromDateTime(start);
        var current = start.TimeOfDay.TotalMinutes;
        for (var i = 0; i < MaxDays; i++)
        {
            var periods = step > 0 ? Day(uid, date) : Day(uid, date).Reverse();
            foreach (var p in periods)
            {
                var edge = step > 0 ? Math.Max(p.StartMinute, current) : Math.Min(p.EndMinute, current);
                var available = step > 0 ? p.EndMinute - edge : edge - p.StartMinute;
                if (available <= 0) continue;
                if (left <= available) return date.ToDateTime(TimeOnly.MinValue).AddMinutes(step > 0 ? edge + left : edge - left);
                left -= available;
            }
            date = date.AddDays(step);
            current = step > 0 ? 0d : 1440d;
        }
        return null;
    }

    /// <summary>Horas laborables del calendario entre a y b (negativas si b es anterior a a).</summary>
    public double Hours(int uid, DateTime a, DateTime b)
    {
        if (b < a) return -Hours(uid, b, a);
        double minutes = 0;
        for (var d = a.Date; d <= b.Date; d = d.AddDays(1))
        {
            var from = d == a.Date ? a.TimeOfDay.TotalMinutes : 0d;
            var to = d == b.Date ? b.TimeOfDay.TotalMinutes : 1440d;
            foreach (var p in Day(uid, DateOnly.FromDateTime(d)))
            {
                var overlap = Math.Min(p.EndMinute, to) - Math.Max(p.StartMinute, from);
                if (overlap > 0) minutes += overlap;
            }
        }
        return minutes / 60d;
    }

    private IReadOnlyList<NormalizedTimePeriod> Day(int uid, DateOnly date)
    {
        if (_days.TryGetValue((uid, date), out var cached)) return cached;
        var resolved = Resolve(uid);
        IReadOnlyList<NormalizedTimePeriod>? periods = null;
        if (resolved.Exceptions.TryGetValue(date, out var exception)) periods = exception;
        else if (_applyWorkWeeks)
        {
            var week = resolved.Calendar.WorkWeeks.FirstOrDefault(w => w.From <= date && date <= w.To);
            if (week is not null) periods = Defined(FindDay(week.Days, date.DayOfWeek));
        }
        periods ??= BaseDay(uid, date, []);
        return _days[(uid, date)] = periods;
    }

    private IReadOnlyList<NormalizedTimePeriod> BaseDay(int uid, DateOnly date, HashSet<int> seen)
    {
        var calendar = _project.Calendars.First(c => c.UniqueId == uid);
        seen.Add(uid);
        var day = FindDay(calendar.Days, date.DayOfWeek);
        if (Defined(day) is { } defined) return defined;
        if (calendar.ParentUniqueId is { } parent && Exists(parent) && !seen.Contains(parent)) return BaseDay(parent, date, seen);
        return Parse(day?.EffectivePeriods ?? []);
    }

    private static IReadOnlyList<NormalizedTimePeriod>? Defined(MppDay? day)
    {
        if (string.Equals(day?.DefinedDayType, "Working", StringComparison.OrdinalIgnoreCase)) return Parse(day!.DefinedPeriods);
        if (string.Equals(day?.DefinedDayType, "NonWorking", StringComparison.OrdinalIgnoreCase)) return [];
        return null;
    }

    private static MppDay? FindDay(IReadOnlyList<MppDay> days, DayOfWeek dow)
        => days.FirstOrDefault(d => Enum.TryParse<DayOfWeek>(d.Day, true, out var parsed) && parsed == dow);

    private static IReadOnlyList<NormalizedTimePeriod> Parse(IEnumerable<string> raw)
    {
        try { return MppCalendarNormalizer.ParsePeriods(raw, "lag conversion").OrderBy(p => p.StartMinute).ToList(); }
        catch (CalendarImportException) { return []; }
    }

    private Resolved Resolve(int uid)
    {
        if (_resolved.TryGetValue(uid, out var cached)) return cached;
        var (calendar, exceptions) = MppCalendarResolver.ResolveWithInheritance(_project, uid);
        var byDate = new Dictionary<DateOnly, IReadOnlyList<NormalizedTimePeriod>>();
        if (_applyExceptions)
        {
            try
            {
                foreach (var e in MppExceptionNormalizer.Normalize(_project with { Exceptions = exceptions }, calendar, _settings, _warnings))
                {
                    var periods = e.Working ? e.Periods.OrderBy(p => p.StartMinute).ToList() : [];
                    for (var d = e.From; d <= e.To; d = d.AddDays(1)) byDate[d] = periods;
                }
            }
            catch (CalendarImportException ex)
            {
                _warnings.Add($"Lag conversion: exceptions of calendar {uid} ignored ({ex.Message})");
            }
        }
        return _resolved[uid] = new Resolved(calendar, byDate);
    }
}

/// <summary>
/// Conversión de retardos (--convert-lags). Project Operations mide el retardo en horas laborables de SU calendario del proyecto, no del calendario
/// del MPP. Se avanza el retardo del MPP en el calendario del MPP (el de la sucesora o, si no tiene, el predeterminado del proyecto) desde la fecha
/// de la predecesora, y se envía como retardo las horas laborables del calendario de Project Operations hasta esa fecha. Hipótesis (sin verificar):
/// Project Operations usa el calendario del proyecto para el retardo aunque la sucesora tenga calendario de tarea.
/// </summary>
public sealed class LagConverter
{
    /// <summary>Diferencia mínima (en horas) para cambiar el retardo.</summary>
    public const double MinimumDifferenceHours = 1d;

    private readonly WorkingTimeCalendars _mpp;
    private readonly WorkingTimeCalendars _po;
    private readonly int _poCalendarUid;
    private readonly int _defaultCalendarUid;

    public LagConverter(MppProject project, CalendarImportSettings settings, List<string> warnings)
    {
        var choice = ProjectCalendarSelector.Choose(project, settings, warnings);
        _poCalendarUid = choice.Chosen.UniqueId;
        _defaultCalendarUid = project.DefaultCalendarUniqueId ?? choice.ProjectCalendar.UniqueId;
        _mpp = new WorkingTimeCalendars(project, settings, true, true, warnings);
        _po = new WorkingTimeCalendars(project, settings, settings.ApplyWorkWeeks, settings.ApplyCalendarExceptions, warnings);
    }

    /// <summary>Retardo en segundos que se envía: el convertido, o el original si no hay fechas, no se alcanza el destino o la diferencia es menor de 1 h.</summary>
    public long Convert(MppTask predecessor, MppTask successor, string linkTypeKey, long lagSeconds)
    {
        if (lagSeconds == 0) return lagSeconds;
        var anchor = linkTypeKey is "FinishToStart" or "FinishToFinish" ? predecessor.Finish : predecessor.Start;
        if (anchor is not { } from) return lagSeconds;
        var uid = successor.CalendarUniqueId is { } own && _mpp.Exists(own) ? own : _defaultCalendarUid;
        var originalHours = lagSeconds / 3600d;
        if (_mpp.Advance(uid, from, originalHours) is not { } target) return lagSeconds;
        var newSeconds = (long)Math.Round(_po.Hours(_poCalendarUid, from, target) * 3600d, 0, MidpointRounding.AwayFromZero);
        if (Math.Abs(newSeconds - lagSeconds) / 3600d < MinimumDifferenceHours || Math.Abs(newSeconds) > int.MaxValue) return lagSeconds;
        return newSeconds;
    }
}

public static class LagConversionReport
{
    public const int MaxLines = 100;

    /// <summary>Categoría "Retardo convertido": vínculos cuyo retardo enviado difiere del original (número, retardo original y retardo enviado).</summary>
    public static void Print(IReadOnlyList<PlannedDependency> dependencies, TextWriter output)
    {
        var converted = dependencies.Where(d => d.OriginalLagSeconds is not null).ToList();
        var withLag = dependencies.Count(d => d.Source.LagValue != 0);
        output.WriteLine($"[Retardo convertido] {converted.Count} of {withLag} links with lag (difference >= {LagConverter.MinimumDifferenceHours:0} h)");
        foreach (var d in converted.Take(MaxLines))
        {
            var original = d.OriginalLagSeconds!.Value / 3600d;
            var sent = d.LagSeconds / 3600d;
            var mppLag = d.Source.LagValue.ToString(CultureInfo.InvariantCulture) + " " + d.Source.LagUnits;
            output.WriteLine($"      {d.Predecessor.Source.UniqueId} -> {d.Successor.Source.UniqueId} " +
                             $"{DependencyImportPlanner.LinkTypeDisplayText(d.LinkTypeKey)}: MPP {mppLag} = {original.ToString("0.##", CultureInfo.InvariantCulture)} h; " +
                             $"sent {sent.ToString("0.##", CultureInfo.InvariantCulture)} h ({d.LagSeconds} s)");
        }
        if (converted.Count > MaxLines) output.WriteLine($"      ... and {converted.Count - MaxLines} more");
    }
}
