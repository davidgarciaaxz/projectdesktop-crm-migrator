using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// OperationSets de la Project Scheduling API: registro en el state, espera (con el estado por nombre en la traza), espera de los pendientes al reanudar
/// y reintento ante E_DUPLICATE_ID. El cliente y el state se enganchan una vez por ejecución (Configure / Attach), igual que DataverseClient.Trace.
/// </summary>
internal static class PssOperationSets
{
    public const int Open = 192350000;
    public const int Pending = 192350001;
    public const int Abandoned = 192350002;
    public const int Completed = 192350003;
    public const int Failed = 192350004;

    private static readonly Dictionary<Guid, int?> LastTraced = [];
    private static DataverseClient? _client;
    private static ImportState? _state;
    private static Action? _save;

    public static void Configure(DataverseClient client) => _client = client;

    public static void Attach(ImportState state, Action save)
    {
        _state = state;
        _save = save;
        LastTraced.Clear();
    }

    public static string StatusName(int? code) => code switch
    {
        Open => "Open",
        Pending => "Pending",
        Abandoned => "Abandoned",
        Completed => "Completed",
        Failed => "Failed",
        null => "unknown",
        _ => $"status {code}"
    };

    /// <summary>Guarda en el state el OperationSet recién creado (estado Open hasta que se observe otro).</summary>
    public static void Register(Guid operationSetId, string description)
    {
        if (_state is null) return;
        _state.OperationSets ??= [];
        if (_state.OperationSets.All(r => r.OperationSetId != operationSetId))
            _state.OperationSets.Add(new OperationSetRecord
            {
                OperationSetId = operationSetId, Description = description, StatusCode = Open, Status = StatusName(Open),
                LaunchedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
            });
        _save?.Invoke();
    }

    /// <summary>Lee msdyn_status de un OperationSet ya consultado, lo muestra por nombre en la traza si cambió y lo actualiza en el state.</summary>
    public static int? Observe(Guid operationSetId, JsonNode? operationSet)
    {
        int? code = operationSet?["msdyn_status"] is JsonValue v && v.TryGetValue<int>(out var c) ? c : null;
        if (DataverseClient.Trace is { } trace && (!LastTraced.TryGetValue(operationSetId, out var last) || last != code))
            trace.WriteLine($"      OperationSet {operationSetId:D}: {StatusName(code)} ({code?.ToString() ?? "-"})");
        LastTraced[operationSetId] = code;
        var record = _state?.OperationSets?.FirstOrDefault(r => r.OperationSetId == operationSetId);
        if (record is not null && record.StatusCode != code)
        {
            record.StatusCode = code;
            record.Status = StatusName(code);
            record.UpdatedAt = DateTimeOffset.UtcNow;
            _save?.Invoke();
        }
        return code;
    }

    public static async Task WaitForRecordOrFailureAsync(DataverseClient client, Guid operationSetId, string entitySet, Guid recordId, int timeoutSeconds, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        DateTime? completedSince = null;
        while (true)
        {
            if (await client.RecordExistsAsync(entitySet, recordId, ct).ConfigureAwait(false)) return;
            var operationSet = await client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            var status = Observe(operationSetId, operationSet);
            if (Guid.TryParse(operationSet["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                throw new InvalidOperationException($"El servicio de planificación rechazó el lote (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
            }
            if (status is Failed or Abandoned)
                throw new InvalidOperationException($"El OperationSet {operationSetId:D} terminó en estado {StatusName(status)} sin registro de error y el registro {entitySet}({recordId:D}) no existe.");
            if (status == Completed)
            {
                // Terminado pero el registro no se ve: pequeña gracia por si la lectura va retrasada; no se espera todo el timeout.
                completedSince ??= DateTime.UtcNow;
                if (DateTime.UtcNow - completedSince > TimeSpan.FromSeconds(30))
                    throw new InvalidOperationException($"El OperationSet {operationSetId:D} está Completed pero el registro {entitySet}({recordId:D}) no existe.");
            }
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"El registro {entitySet}({recordId:D}) no apareció en {timeoutSeconds} s y el OperationSet {operationSetId:D} no informa de ningún error (estado {StatusName(status)}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    /// <summary>Espera a que el OperationSet termine en Completed; si acaba en Failed o Abandoned, o no termina en el timeout, lanza la excepción.</summary>
    public static async Task WaitForCompletedAsync(DataverseClient client, Guid operationSetId, int timeoutSeconds, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        while (true)
        {
            var operationSet = await client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status", ct).ConfigureAwait(false);
            var status = Observe(operationSetId, operationSet);
            if (status == Completed) return;
            if (status is Failed or Abandoned)
                throw new InvalidOperationException($"El OperationSet {operationSetId:D} terminó en estado {StatusName(status)}.");
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"El OperationSet {operationSetId:D} no llegó a Completed en {timeoutSeconds} s (estado {StatusName(status)}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Al reanudar, antes de leer lo existente: espera a que los OperationSets del state que siguen Pending terminen (Completed, Failed o Abandoned).
    /// Si siguen Pending tras el timeout, para sin lanzar nada nuevo.
    /// </summary>
    public static async Task WaitForPendingAsync(ImportState state, int timeoutSeconds, TextWriter output, string stage, int exitCode, CancellationToken ct)
    {
        if (_client is not { } client || state.OperationSets is not { Count: > 0 } records) return;
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        var announced = false;
        while (true)
        {
            // Open (nunca ejecutado) o sin estado: se vuelve a leer; solo Pending bloquea.
            foreach (var r in records.Where(r => r.StatusCode is null or Open or Pending).ToList())
            {
                try
                {
                    var set = await client.GetAsync($"msdyn_operationsets({r.OperationSetId:D})?$select=msdyn_status", ct).ConfigureAwait(false);
                    Observe(r.OperationSetId, set);
                }
                catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
                {
                    r.StatusCode = -1;
                    r.Status = "NotFound";
                    r.UpdatedAt = DateTimeOffset.UtcNow;
                    _save?.Invoke();
                }
            }
            var pending = records.Where(r => r.StatusCode == Pending).ToList();
            if (pending.Count == 0) return;
            if (!announced)
            {
                output.WriteLine($"      Pending OperationSets   : {pending.Count} from a previous run; waiting for them to finish before reading what exists (up to {timeoutSeconds} s)");
                announced = true;
            }
            if (DateTime.UtcNow >= deadline)
                throw new CalendarImportException(exitCode, stage,
                    $"{pending.Count} OperationSet(s) siguen Pending tras {timeoutSeconds} s ({string.Join(", ", pending.Select(p => p.OperationSetId.ToString("D")))}); " +
                    "no se ha lanzado nada nuevo. Reanuda con el mismo --state cuando terminen o aumenta CalendarImport.OperationSetTimeoutSeconds.");
            await Task.Delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
        }
    }

    public static bool IsTaskNotFound(Exception ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
            if (e.Message.Contains("E_TASKNOTFOUND", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    public static bool IsDuplicateId(Exception ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
            if (e.Message.Contains("E_DUPLICATE_ID", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    /// <summary>
    /// Envía un lote; si falla con E_DUPLICATE_ID vuelve a leer lo existente, quita del lote lo que ya existe y reintenta una sola vez
    /// (si el reintento falla, el error se propaga).
    /// </summary>
    public static async Task SendWithDuplicateRetryAsync<T>(IReadOnlyList<T> batch, Func<IReadOnlyList<T>, Task> send, Func<Task<IReadOnlySet<Guid>>> readExisting,
        Func<T, Guid> idOf, Action<string> report, TextWriter? output = null, Func<TimeSpan, CancellationToken, Task>? delay = null,
        CancellationToken ct = default, string label = "Batch")
    {
        // Si el proyecto está ocupado con otro recálculo, se repite el bloque entero (send crea un OperationSet nuevo en cada llamada).
        Task SendBusyAware(IReadOnlyList<T> part) => PssBusyRetry.RunAsync(_ => send(part), label, output, delay, ct);
        try { await SendBusyAware(batch).ConfigureAwait(false); }
        catch (Exception ex) when (IsDuplicateId(ex))
        {
            var existing = await readExisting().ConfigureAwait(false);
            var remaining = batch.Where(x => !existing.Contains(idOf(x))).ToList();
            report($"E_DUPLICATE_ID: {batch.Count - remaining.Count} of {batch.Count} already exist in Dataverse; retrying once with {remaining.Count}.");
            if (remaining.Count == 0) return;
            await SendBusyAware(remaining).ConfigureAwait(false);
        }
    }
}
