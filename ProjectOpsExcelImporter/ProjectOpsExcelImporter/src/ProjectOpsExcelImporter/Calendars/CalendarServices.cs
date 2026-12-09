using System.Linq;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Espera el calendario propio del proyecto (generación posiblemente asíncrona) y verifica su patrón.</summary>
public sealed class ProjectCalendarResolver
{
    private static readonly TimeSpan MaxDelay = TimeSpan.FromSeconds(30);
    private readonly IProjectCalendarRepository _repository;
    private readonly CalendarImportSettings _settings;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    public ProjectCalendarResolver(IProjectCalendarRepository repository, CalendarImportSettings settings, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _repository = repository;
        _settings = settings;
        _delay = delay ?? Task.Delay;
    }

    /// <summary>Esperas antes de cada intento: inicial, x2 en cada reintento, máximo 30 s (2, 4, 8, 16, 30).</summary>
    public static IReadOnlyList<TimeSpan> BuildDelays(int attempts, int initialSeconds)
    {
        var list = new List<TimeSpan>();
        var current = TimeSpan.FromSeconds(initialSeconds);
        for (var i = 0; i < attempts; i++)
        {
            list.Add(current > MaxDelay ? MaxDelay : current);
            current = TimeSpan.FromSeconds(Math.Max(current.TotalSeconds * 2, 1));
        }
        return list;
    }

    public async Task<ProjectCalendarInfo> ResolveAsync(Guid projectId, string expectedCanonicalPattern, bool skipInitialDelay, CancellationToken cancellationToken)
    {
        var delays = BuildDelays(_settings.ProjectCalendarMaxRetries, _settings.ProjectCalendarInitialDelaySeconds);
        for (var attempt = 0; attempt < delays.Count; attempt++)
        {
            if (!(skipInitialDelay && attempt == 0))
                await _delay(delays[attempt], cancellationToken).ConfigureAwait(false);
            cancellationToken.ThrowIfCancellationRequested();

            var info = await _repository.TryGetProjectCalendarAsync(projectId, cancellationToken).ConfigureAwait(false);
            if (info is null) continue;
            if (info.WeeklyCanonicalPattern != expectedCanonicalPattern)
                throw new CalendarImportException(ImportExitCodes.ProjectCalendar, "ProjectCalendarResolution",
                    $"El calendario del proyecto ({info.CalendarId:D}) no coincide con la Calendar Template seleccionada. Esperado: {expectedCanonicalPattern}. Encontrado: {info.WeeklyCanonicalPattern}.");
            return info;
        }
        throw new CalendarImportException(ImportExitCodes.ProjectCalendar, "ProjectCalendarResolution",
            $"El calendario propio del proyecto {projectId:D} no apareció tras {delays.Count} intentos. No se aplican WorkWeeks ni excepciones.");
    }
}

public sealed class ProjectWorkWeekImporter
{
    private static readonly TimeSpan[] RetryDelays = [TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(20)];
    private readonly IProjectCalendarRepository _repository;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    public ProjectWorkWeekImporter(IProjectCalendarRepository repository, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _repository = repository;
        _delay = delay ?? Task.Delay;
    }

    /// <summary>WorkWeeks aún no aplicadas (o todas si no se sabe cuál falló), con nombre y rango de fechas.</summary>
    private static string DescribePending(IReadOnlyList<NormalizedWorkWeek> workWeeks, CalendarImportState state)
    {
        var pending = workWeeks.Where(w => !state.AppliedWorkWeekKeys.Contains(w.Key)).ToList();
        if (pending.Count == 0) pending = workWeeks.ToList();
        return string.Join("; ", pending.Select(w => $"'{w.Name}' ({w.From:yyyy-MM-dd}..{w.To:yyyy-MM-dd})"));
    }

    private static string Summarize(string? text)
    {
        var line = (text ?? string.Empty).Split('\n', 2)[0].Trim();
        if (string.IsNullOrWhiteSpace(line)) return "(sin detalle del servicio)";
        return line.Length > 200 ? line[..200] + "..." : line;
    }

    /// <summary>
    /// Aplica WorkWeeks usando la implementación moderna de Fase 1b (orquestación completa con verificación).
    /// Requiere el contexto completo: horario base, todas las WorkWeeks filtradas, y fechas del proyecto.
    /// </summary>
    public async Task ApplyAsync(
        Guid projectId,
        Guid projectCalendarId,
        NormalizedCalendar baseCalendar,
        DateOnly projectStartDate,
        DateOnly projectEndDate,
        IReadOnlyList<NormalizedWorkWeek> workWeeks,
        int timeZoneCode,
        CalendarImportState state,
        StageCounters counters,
        TextWriter output,
        bool verbose,
        Action saveState,
        CancellationToken cancellationToken)
    {
        counters.Found = workWeeks.Count;

        try
        {
            // Con verificación fallida se reintenta (5, 10 y 20 s). Cada llamada relee y reutiliza lo ya aplicado (AppliedWorkWeekKeys), sin duplicar.
            ApplyWorkWeeksResult result;
            var retry = 0;
            while (true)
            {
                result = await _repository.ApplyWorkWeeksAsync(
                    projectId,
                    projectCalendarId,
                    baseCalendar,
                    projectStartDate,
                    projectEndDate,
                    workWeeks,
                    state.AppliedWorkWeekKeys,  // Pasar keys de WorkWeeks que ya fueron aplicadas
                    timeZoneCode,
                    output,
                    verbose,
                    saveState,
                    cancellationToken).ConfigureAwait(false);
                if (!result.VerificationFailed || retry >= RetryDelays.Length) break;

                output.WriteLine($"      Retry       : {DescribePending(workWeeks, state)} attempt {retry + 1}/{RetryDelays.Length} after {Summarize(result.VerificationMessage)}");
                await _delay(RetryDelays[retry], cancellationToken).ConfigureAwait(false);
                cancellationToken.ThrowIfCancellationRequested();
                retry++;
            }

            // Mapear resultado de ApplyWorkWeeksResult a counters
            counters.Created = result.AppliedSlicesCount;
            counters.Reused = result.ReusedCount;
            counters.Failed = result.VerificationFailed ? 1 : 0;

            if (result.VerificationFailed)
                throw new CalendarImportException(ImportExitCodes.WorkWeeks, "WorkWeeks",
                    $"Verificación fallida en WorkWeek {DescribePending(workWeeks, state)} tras {retry} reintentos: {result.VerificationMessage}");

            // Actualizar state con WorkWeeks aplicadas
            foreach (var ww in workWeeks)
                state.AppliedWorkWeekKeys.Add(ww.Key);
            state.WorkWeeksApplied = state.AppliedWorkWeekKeys.Count;
            saveState();
        }
        catch (CalendarImportException) { throw; }
        catch (Exception ex)
        {
            counters.Failed++;
            throw new CalendarImportException(ImportExitCodes.WorkWeeks, "WorkWeeks", $"Error aplicando WorkWeeks: {ex.Message}", ex);
        }
    }

    /// <summary>
    /// Implementación anterior: aplica cada WorkWeek individualmente (sin orquestación).
    /// Se mantiene para compatibilidad; se recomienda usar la firma extendida que toma baseCalendar.
    /// </summary>
    [Obsolete("Use ApplyAsync with baseCalendar parameter for Fase 1b orquestration")]
    public async Task ApplyAsync(Guid projectCalendarId, IReadOnlyList<NormalizedWorkWeek> workWeeks, CalendarImportState state,
        StageCounters counters, Action saveState, CancellationToken cancellationToken)
    {
        counters.Found = workWeeks.Count;
        foreach (var ww in workWeeks.OrderBy(w => w.From))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (state.AppliedWorkWeekKeys.Contains(ww.Key)) { counters.Reused++; continue; }
            ApplyResult result;
            try { result = await _repository.EnsureWorkWeekAsync(projectCalendarId, ww, cancellationToken).ConfigureAwait(false); }
            catch (Exception ex) when (ex is not OperationCanceledException and not CalendarImportException)
            { counters.Failed++; throw new CalendarImportException(ImportExitCodes.WorkWeeks, "WorkWeeks", $"Error aplicando WorkWeek {ww.From:yyyy-MM-dd}..{ww.To:yyyy-MM-dd}: {ex.Message}", ex); }

            if (result.Outcome == ApplyOutcome.Conflict)
            {
                counters.Failed++;
                throw new CalendarImportException(ImportExitCodes.WorkWeeks, "WorkWeeks",
                    $"Conflicto en WorkWeek {ww.From:yyyy-MM-dd}..{ww.To:yyyy-MM-dd}: {result.ConflictMessage}");
            }
            if (result.Outcome == ApplyOutcome.Created) counters.Created++; else counters.Reused++;
            state.AppliedWorkWeekKeys.Add(ww.Key);
            state.WorkWeeksApplied = state.AppliedWorkWeekKeys.Count;
            saveState();
        }
    }
}

public sealed class ProjectCalendarExceptionImporter
{
    private const int SaveEvery = 20;
    private readonly IProjectCalendarRepository _repository;
    private readonly TextWriter? _out;
    private readonly bool _verbose;

    public ProjectCalendarExceptionImporter(IProjectCalendarRepository repository, TextWriter? output = null, bool verbose = false)
    {
        _repository = repository;
        _out = output;
        _verbose = verbose;
    }

    private static string FormatTime(int minutes)
    {
        var hours = minutes / 60;
        var mins = minutes % 60;
        return $"{hours:00}:{mins:00}";
    }

    public async Task ApplyAsync(Guid projectCalendarId, IReadOnlyList<NormalizedCalendarException> exceptions, CalendarImportState state,
        StageCounters counters, Action saveState, CancellationToken cancellationToken)
    {
        counters.Found = exceptions.Count;
        var sinceSave = 0;
        foreach (var ex in exceptions.OrderBy(e => e.From).ThenBy(e => e.To))
        {
            cancellationToken.ThrowIfCancellationRequested();
            
            // Construir información de traza
            var typeStr = ex.Working ? "laborable" : "no laborable";
            var horarioStr = ex.Periods.Count > 0
                ? string.Join("; ", ex.Periods.Select(p => $"{FormatTime(p.StartMinute)}-{FormatTime(p.EndMinute)}"))
                : "(sin horario)";
            
            if (state.AppliedExceptionKeys.Contains(ex.Key))
            {
                if (_verbose)
                    _out?.WriteLine($"  {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}, tipo {typeStr}, horario {horarioStr}, resultado Reused (ya en state)");
                counters.Reused++;
                continue;
            }
            
            ApplyResult result;
            try { result = await _repository.EnsureExceptionAsync(projectCalendarId, ex, cancellationToken).ConfigureAwait(false); }
            catch (Exception e) when (e is not OperationCanceledException and not CalendarImportException)
            {
                if (_verbose)
                    _out?.WriteLine($"  {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}, tipo {typeStr}, horario {horarioStr}, resultado Failed (error: {e.Message})");
                counters.Failed++;
                saveState();
                throw new CalendarImportException(ImportExitCodes.CalendarExceptions, "CalendarExceptions", $"Error aplicando excepción {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}: {e.Message}", e);
            }
            if (result.Outcome == ApplyOutcome.Conflict)
            {
                if (_verbose)
                    _out?.WriteLine($"  {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}, tipo {typeStr}, horario {horarioStr}, resultado Failed (conflicto: {result.ConflictMessage})");
                counters.Failed++;
                saveState();
                throw new CalendarImportException(ImportExitCodes.CalendarExceptions, "CalendarExceptions",
                    $"Conflicto en excepción {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}: {result.ConflictMessage}");
            }
            
            var outcome = result.Outcome == ApplyOutcome.Created ? "Created" : "Reused";
            if (_verbose)
                _out?.WriteLine($"  {ex.From:yyyy-MM-dd}..{ex.To:yyyy-MM-dd}, tipo {typeStr}, horario {horarioStr}, resultado {outcome}");
            
            if (result.Outcome == ApplyOutcome.Created) counters.Created++; else counters.Reused++;
            state.AppliedExceptionKeys.Add(ex.Key);
            state.ExceptionsApplied = state.AppliedExceptionKeys.Count;
            if (++sinceSave >= SaveEvery) { saveState(); sinceSave = 0; }
        }
        saveState();
    }
}
