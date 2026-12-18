using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Proa;

internal sealed record ProaWorkerOptions(bool Watch, int IntervalSeconds, Guid? Id, bool Verbose);

/// <summary>proa-worker: processes the Dataverse queue axz_proaimport (status Pending) with the same logic as proa-import.</summary>
internal static class ProaWorkerCommand
{
    private const string EntitySet = "axz_proaimports";
    private const string PayloadFileName = "proa-payload.json";
    private const int StatusPending = 309520000;
    private const int StatusImporting = 309520001;
    private const int StatusFailed = 309520002;
    private const int StatusCompleted = 2;
    private const int MaxLogLength = 1_000_000;
    private static readonly TimeSpan FlushInterval = TimeSpan.FromSeconds(5);

    private enum Outcome { Skipped, Succeeded, Failed }

    private sealed record QueueItem(Guid Id, string Name, string? ETag);

    public static async Task<int> RunAsync(AppSettings settings, ProaWorkerOptions options, CancellationToken ct)
    {
        settings.ValidateForImport();
        using var client = new DataverseClient(settings);
        var lastExit = 0;
        try
        {
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                QueueItem? next;
                try
                {
                    next = options.Id is { } requestedId
                        ? await GetRequestedAsync(client, requestedId, ct).ConfigureAwait(false)
                        : await FindNextPendingAsync(client, ct).ConfigureAwait(false);
                }
                catch (Exception ex) when (options.Watch && options.Id is null && ex is not OperationCanceledException)
                {
                    Console.Error.WriteLine($"[proa-worker] ERROR al buscar peticiones: {ex.Message}");
                    await Task.Delay(TimeSpan.FromSeconds(options.IntervalSeconds), ct).ConfigureAwait(false);
                    continue;
                }

                if (next is null)
                {
                    Console.WriteLine(options.Id is { } id
                        ? $"[proa-worker] La petición {id:D} no existe o no está en Pending."
                        : "[proa-worker] No hay peticiones pendientes.");
                    if (!options.Watch || options.Id is not null) return lastExit;
                    await Task.Delay(TimeSpan.FromSeconds(options.IntervalSeconds), ct).ConfigureAwait(false);
                    continue;
                }

                var outcome = await ProcessAsync(client, settings, options, next, ct).ConfigureAwait(false);
                if (outcome != Outcome.Skipped) lastExit = outcome == Outcome.Succeeded ? 0 : 1;
                if (options.Id is not null || (!options.Watch && outcome != Outcome.Skipped)) return lastExit;
            }
        }
        catch (OperationCanceledException)
        {
            Console.WriteLine("[proa-worker] Cancelado por el operador.");
            return lastExit;
        }
    }

    private static async Task<QueueItem?> FindNextPendingAsync(DataverseClient client, CancellationToken ct)
    {
        var url = $"{EntitySet}?$select=axz_proaimportid,axz_name&$filter=statuscode eq {StatusPending}&$orderby=createdon asc&$top=1";
        var response = await client.GetAsync(url, ct).ConfigureAwait(false);
        return response["value"] is JsonArray { Count: > 0 } rows && rows[0] is JsonObject row ? ToItem(row) : null;
    }

    private static async Task<QueueItem?> GetRequestedAsync(DataverseClient client, Guid id, CancellationToken ct)
    {
        JsonObject row;
        try { row = await client.GetAsync($"{EntitySet}({id:D})?$select=axz_proaimportid,axz_name,statuscode", ct).ConfigureAwait(false); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound) { return null; }
        return row["statuscode"]?.GetValue<int>() == StatusPending ? ToItem(row) : null;
    }

    private static QueueItem ToItem(JsonObject row)
        => new(Guid.Parse(row["axz_proaimportid"]!.GetValue<string>()), row["axz_name"]?.GetValue<string>() ?? string.Empty, row["@odata.etag"]?.GetValue<string>());

    private static string UtcNow() => DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static string Stamp() => DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture);

    private static async Task<Outcome> ProcessAsync(DataverseClient client, AppSettings settings, ProaWorkerOptions options, QueueItem item, CancellationToken ct)
    {
        var recordUrl = $"{EntitySet}({item.Id:D})";
        var processedBy = "proa-worker@" + Environment.MachineName;

        // Claim: If-Match with the etag that was read; a 412 means another process took the request first.
        var claim = new JsonObject
        {
            ["statuscode"] = StatusImporting,
            ["axz_startedon"] = UtcNow(),
            ["axz_processedby"] = processedBy,
            ["axz_errormessage"] = null,
            ["axz_completedon"] = null,
            ["axz_log"] = string.Empty
        };
        try { await client.PatchAsync(recordUrl, claim, ct, item.ETag).ConfigureAwait(false); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.PreconditionFailed)
        {
            Console.WriteLine($"[proa-worker] {Stamp()} '{item.Name}' ({item.Id:D}) ya lo ha tomado otro proceso; se omite.");
            return Outcome.Skipped;
        }

        var watch = Stopwatch.StartNew();
        Console.WriteLine($"[proa-worker] {Stamp()} Inicio '{item.Name}' ({item.Id:D})");
        var tracker = new ProgressTracker(client, recordUrl, options.Verbose, ct);
        try
        {
            tracker.Log($"Petición '{item.Name}' tomada por {processedBy}");
            var payload = await ReadPayloadAsync(client, item.Id, ct).ConfigureAwait(false);
            var calendar = settings.CalendarImport;
            var importOptions = new ProaImportOptions(options.Verbose, calendar.ImportTasks, calendar.ImportDependencies);
            var result = await ProaImporter.RunAsync(
                payload, client, calendar, importOptions, tracker.Log, ct, options.Verbose ? Console.Out : null, tracker.OnProgress).ConfigureAwait(false);

            // (a) link the project to the request, (b) drop the payload notes, (c) final data, (d) close the record.
            var link = new JsonObject { ["axz_proaimportid@odata.bind"] = $"/{EntitySet}({item.Id:D})" };
            await client.PatchAsync($"msdyn_projects({result.ProjectId:D})", link, ct).ConfigureAwait(false);
            await DeletePayloadNotesAsync(client, item.Id, ct).ConfigureAwait(false);

            var dependenciesTotal = result.DependenciesSent + result.DependenciesExisting;
            foreach (var line in ProaImporter.SummaryLines(result)) tracker.Log(line);
            var done = new JsonObject
            {
                ["axz_projectid@odata.bind"] = $"/msdyn_projects({result.ProjectId:D})",
                ["axz_taskcount"] = result.TasksTotal,
                ["axz_dependencycount"] = dependenciesTotal,
                ["axz_warningcount"] = result.Warnings.Count,
                ["axz_completedon"] = UtcNow(),
                ["axz_log"] = tracker.Text,
                ["axz_state"] = ProgressTracker.StateJson("done", result.TasksTotal, dependenciesTotal)
            };
            await client.PatchAsync(recordUrl, done, ct).ConfigureAwait(false);
            await client.PatchAsync(recordUrl, new JsonObject { ["statecode"] = 1, ["statuscode"] = StatusCompleted }, ct).ConfigureAwait(false);

            Console.WriteLine(
                $"[proa-worker] {Stamp()} Fin OK '{item.Name}': proyecto {result.ProjectId:D}, {result.TasksTotal} tareas, {dependenciesTotal} dependencias, "
                + $"{result.Warnings.Count} avisos ({watch.Elapsed:hh\\:mm\\:ss})");
            return Outcome.Succeeded;
        }
        catch (Exception ex)
        {
            var message = ex is OperationCanceledException ? "Cancelado por el operador" : ex.Message;
            tracker.Append($"ERROR: {message}");      // the full original text (including a Dataverse response) always goes to axz_log
            var userMessage = ex is not ProaValidationException && DataverseCallText(ex) is { } dataverseText ? ProaUserMessages.FromDataverseError(dataverseText) : message;
            var failure = new JsonObject
            {
                ["statecode"] = 0,
                ["statuscode"] = StatusFailed,
                ["axz_errormessage"] = ProaUserMessages.Truncate(userMessage),
                ["axz_completedon"] = UtcNow(),
                ["axz_log"] = tracker.Text
            };
            // The payload note is kept so the request can be retried from the PCF (the import is idempotent). CancellationToken.None: it may be cancelled.
            try { await client.PatchAsync(recordUrl, failure, CancellationToken.None).ConfigureAwait(false); }
            catch (Exception inner)
            {
                Console.Error.WriteLine($"[proa-worker] ERROR: no se pudo marcar '{item.Name}' ({item.Id:D}) como Failed: {inner.Message}");
            }
            Console.Error.WriteLine($"[proa-worker] {Stamp()} Fin con ERROR '{item.Name}' ({item.Id:D}): {message}");
            return Outcome.Failed;
        }
    }

    /// <summary>Text of the exception (or of an inner one) that comes from a Dataverse call, or null if it does not.</summary>
    private static string? DataverseCallText(Exception ex)
    {
        for (var current = ex; current is not null; current = current.InnerException)
            if (current is HttpRequestException || current.Message.StartsWith("Dataverse devolvió", StringComparison.Ordinal)) return current.Message;
        return null;
    }

    private static string NotesUrl(Guid id, string select, string order)
        => $"annotations?$select={select}&$filter=_objectid_value eq {id:D} and filename eq '{PayloadFileName}'{order}";

    private static async Task<ProaPayload> ReadPayloadAsync(DataverseClient client, Guid id, CancellationToken ct)
    {
        var response = await client.GetAsync(NotesUrl(id, "annotationid,documentbody", "&$orderby=createdon desc"), ct).ConfigureAwait(false);
        var body = response["value"] is JsonArray { Count: > 0 } notes && notes[0] is JsonObject note ? note["documentbody"]?.GetValue<string>() : null;
        if (string.IsNullOrWhiteSpace(body)) throw new InvalidOperationException($"La petición no tiene la nota adjunta '{PayloadFileName}' (o está vacía).");
        try { return ProaPayloadReader.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(body))); }
        catch (FormatException) { throw new InvalidOperationException($"La nota '{PayloadFileName}' no contiene base64 válido."); }
        catch (InvalidDataException ex) { throw new InvalidOperationException($"La nota '{PayloadFileName}' no se puede leer como JSON PROA: {ex.Message}", ex); }
    }

    private static async Task DeletePayloadNotesAsync(DataverseClient client, Guid id, CancellationToken ct)
    {
        var response = await client.GetAsync(NotesUrl(id, "annotationid", string.Empty), ct).ConfigureAwait(false);
        if (response["value"] is not JsonArray notes) return;
        foreach (var note in notes)
        {
            var noteId = note?["annotationid"]?.GetValue<string>();
            if (noteId is not null) await client.DeleteAsync($"annotations({noteId})", ct).ConfigureAwait(false);
        }
    }

    /// <summary>Accumulates the log ("HH:mm:ss " prefix) and writes axz_log/axz_state at most every 5 s, and always when a phase finishes.</summary>
    private sealed class ProgressTracker(DataverseClient client, string recordUrl, bool verbose, CancellationToken ct)
    {
        private readonly StringBuilder _log = new();
        private DateTime _lastFlush = DateTime.UtcNow;
        private ProaProgress _progress = new("project", 0, 0, false);

        public string Text => _log.Length > MaxLogLength
            ? "(…log truncado…)\n" + _log.ToString(_log.Length - MaxLogLength, MaxLogLength)
            : _log.ToString();

        public static string StateJson(string phase, int tasksDone, int dependenciesDone)
            => new JsonObject { ["phase"] = phase, ["tasksDone"] = tasksDone, ["dependenciesDone"] = dependenciesDone }.ToJsonString();

        public void Append(string line) => _log.Append(DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture)).Append(' ').Append(line).Append('\n');

        public void Log(string line)
        {
            Append(line);
            if (verbose) Console.WriteLine(line);
            Flush(false);
        }

        public void OnProgress(ProaProgress progress)
        {
            _progress = progress;
            Flush(progress.PhaseCompleted);
        }

        // Progress is best effort: a failed write must not abort the import. Sync over async is fine here (console app, no sync context).
        private void Flush(bool force)
        {
            if (!force && DateTime.UtcNow - _lastFlush < FlushInterval) return;
            _lastFlush = DateTime.UtcNow;
            var body = new JsonObject
            {
                ["axz_log"] = Text,
                ["axz_state"] = StateJson(_progress.Phase, _progress.TasksDone, _progress.DependenciesDone)
            };
            try { client.PatchAsync(recordUrl, body, ct).GetAwaiter().GetResult(); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                if (verbose) Console.Error.WriteLine($"[proa-worker] aviso: no se pudo escribir el progreso: {ex.Message}");
            }
        }
    }
}
