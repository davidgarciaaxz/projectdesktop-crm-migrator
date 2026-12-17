using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [PM progress] (--progresspm true): escribe el PercentComplete del MPP (0-100) en el campo personalizado axz_pmpercentcomplete de msdyn_projecttask
// y las fechas reales del MPP en axz_actualstart (ActualStart) y axz_actualfinish (ActualFinish, solo con 100 %), sin vaciar fechas existentes.
// No toca msdyn_progress ni ningún campo de avance estándar y no crea reales. Va por la API de planificación (msdyn_PssUpdateV2 en un OperationSet).
// Las fechas van en la misma entidad que el % para que el plugin PreOperation de Dataverse (que rellena las vacías) las respete.

/// <summary>ActualStart / ActualFinish son las fechas a enviar (null = no enviar ese campo).</summary>
public sealed record PlannedPmProgress(
    PlannedTask Task, decimal? Mpp, decimal Value, DateOnly? ActualStart = null, DateOnly? ActualFinish = null, bool WorkFallback = false);

/// <summary>Valores actuales en Dataverse de una tarea (null = vacío).</summary>
public sealed record PmProgressCurrent(decimal? Percent, DateOnly? ActualStart, DateOnly? ActualFinish);

/// <summary>Cambios a enviar de una tarea; Percent / ActualStart / ActualFinish null = no se envía ese campo.</summary>
public sealed record PmProgressUpdate(Guid TaskId, decimal? Percent, DateOnly? ActualStart, DateOnly? ActualFinish);

public sealed record PmProgressSummary(
    bool Skipped, int WithProgress, int Complete, int Updated, int Equal, int PercentUpdated = 0, int StartUpdated = 0, int FinishUpdated = 0, int WorkFallback = 0);

public interface IPmProgressService
{
    /// <summary>False si el campo axz_pmpercentcomplete no existe en msdyn_projecttask en este entorno.</summary>
    Task<bool> FieldExistsAsync(CancellationToken cancellationToken);
    /// <summary>False si axz_actualstart o axz_actualfinish no existen en msdyn_projecttask en este entorno (entonces solo se escribe el %).</summary>
    Task<bool> DateFieldsExistAsync(CancellationToken cancellationToken);
    /// <summary>Valores actuales por tarea del proyecto (el % y, si <paramref name="includeDates"/>, las fechas reales; null si están vacíos).</summary>
    Task<IReadOnlyDictionary<Guid, PmProgressCurrent>> ReadValuesAsync(Guid projectId, bool includeDates, CancellationToken cancellationToken);
    /// <summary>Fija los campos con msdyn_PssUpdateV2 (un OperationSet) y espera a que las tareas los reflejen o a que el servicio informe de un error.</summary>
    Task UpdateValuesAsync(Guid projectId, IReadOnlyList<PmProgressUpdate> updates, CancellationToken cancellationToken);
}

public static class PmProgressPlanner
{
    public const string Field = "axz_pmpercentcomplete";
    public const string StartField = "axz_actualstart";
    public const string FinishField = "axz_actualfinish";

    /// <summary>Escala 0-100 con 2 decimales (MidpointRounding.AwayFromZero), limitado a 0-100.</summary>
    public static decimal Clamp(decimal percent) => Math.Min(100m, Math.Max(0m, Math.Round(percent, 2, MidpointRounding.AwayFromZero)));

    /// <summary>
    /// Una entrada por tarea importada (hojas y resúmenes). Las partes de Split llevan el % de la tarea original (su padre); los puentes de Bridge no se escriben.
    /// Un % ausente en el MPP se escribe como 0. Fechas: ActualStart si existe; ActualFinish solo si existe y el % es 100; si no, null (no se envía).
    /// </summary>
    public static List<PlannedPmProgress> Build(MppProject project, TaskPlan plan, PmProgressSourceKind progressSource = PmProgressSourceKind.Duration)
    {
        var byUid = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var list = new List<PlannedPmProgress>();
        foreach (var t in plan.Tasks)
        {
            if (t.Source.LinkLimitBridge is not null) continue;
            var isPart = t.Source.DurationLimitSplit?.StartsWith("part", StringComparison.Ordinal) == true;
            var source = isPart && byUid.TryGetValue(t.Source.ParentUniqueId, out var original) ? original : t.Source;
            var useWork = progressSource == PmProgressSourceKind.Work;
            var fallback = useWork && source.PercentWorkComplete is null;
            var mpp = useWork && !fallback ? source.PercentWorkComplete : source.PercentComplete;
            var value = Clamp(mpp ?? 0m);
            // axz_actualfinish solo con 100 % por duración (PercentComplete), con independencia del origen elegido para el %.
            var finished = Clamp(source.PercentComplete ?? 0m) >= 100m;
            list.Add(new PlannedPmProgress(t, mpp, value, source.ActualStart, finished ? source.ActualFinish : null, fallback));
        }
        return list;
    }
}

/// <summary>Escribe el % de avance y las fechas reales del MPP (idempotente: solo envía las tareas cuyo % difiere en más de 0,01 o cuya fecha a enviar difiere de la de PO).</summary>
public sealed class ProjectPmProgressImporter
{
    private const decimal Tolerance = 0.01m;
    private readonly IPmProgressService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;

    public ProjectPmProgressImporter(IPmProgressService service, CalendarImportSettings settings, TextWriter output)
    {
        _service = service;
        _settings = settings;
        _out = output;
    }

    public async Task<PmProgressSummary> RunAsync(Guid projectId, MppProject project, bool dryRun, CancellationToken ct)
    {
        if (!await _service.FieldExistsAsync(ct).ConfigureAwait(false))
        {
            Line("WARNING", $"The field {PmProgressPlanner.Field} does not exist on msdyn_projecttask in this environment; the PM progress stage is skipped (the import is not affected).");
            return new PmProgressSummary(true, 0, 0, 0, 0);
        }

        var plan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var items = PmProgressPlanner.Build(project, plan, _settings.PmProgressSource);
        var withDates = await _service.DateFieldsExistAsync(ct).ConfigureAwait(false);
        if (!withDates)
        {
            Line("WARNING", $"The field {PmProgressPlanner.StartField} or {PmProgressPlanner.FinishField} does not exist on msdyn_projecttask in this environment; only {PmProgressPlanner.Field} is written (no actual dates).");
            items = items.Select(i => i with { ActualStart = null, ActualFinish = null }).ToList();
        }
        var current = await _service.ReadValuesAsync(projectId, withDates, ct).ConfigureAwait(false);

        var results = new Dictionary<Guid, string>();
        var changes = new Dictionary<Guid, PmProgressUpdate>();
        var pending = new List<PlannedPmProgress>();
        foreach (var i in items)
        {
            if (!current.TryGetValue(i.Task.TaskId, out var now)) { results[i.Task.TaskId] = "Skipped (the task does not exist yet in Dataverse)"; continue; }
            var percentChanges = now.Percent is not { } v || Math.Abs(v - i.Value) > Tolerance;
            var startChanges = i.ActualStart is { } s && s != now.ActualStart;
            var finishChanges = i.ActualFinish is { } f && f != now.ActualFinish;
            if (!percentChanges && !startChanges && !finishChanges) { results[i.Task.TaskId] = "Reused"; continue; }
            changes[i.Task.TaskId] = new PmProgressUpdate(i.Task.TaskId, percentChanges ? i.Value : null, startChanges ? i.ActualStart : null, finishChanges ? i.ActualFinish : null);
            pending.Add(i);
        }

        var updated = 0;
        foreach (var batch in pending.Chunk(_settings.TaskBatchSize))
        {
            if (!dryRun) await _service.UpdateValuesAsync(projectId, batch.Select(i => changes[i.Task.TaskId]).ToList(), ct).ConfigureAwait(false);
            foreach (var i in batch) results[i.Task.TaskId] = dryRun ? "Would update" : "Updated";
            updated += batch.Length;
            Line("Updated", $"{updated}/{pending.Count}" + (dryRun ? " (dry-run: nothing sent)" : string.Empty));
        }

        _out.WriteLine();
        foreach (var i in items)
            _out.WriteLine($"      {i.Task.Source.UniqueId,-9} {Trim(i.Task.Source.Name),-50} MPP {(i.Mpp is { } m ? m.ToString("0.##", CultureInfo.InvariantCulture) : "-"),6} %  sent {i.Value.ToString("0.00", CultureInfo.InvariantCulture),7}  start {Date(i.ActualStart)} finish {Date(i.ActualFinish)}  {results[i.Task.TaskId]}");

        var equal = results.Values.Count(r => r == "Reused");
        var sent = changes.Values.Where(c => results[c.TaskId] is "Updated" or "Would update").ToList();
        var summary = new PmProgressSummary(false, items.Count(i => i.Value > 0), items.Count(i => i.Value >= 100m), updated, equal,
            sent.Count(c => c.Percent is not null), sent.Count(c => c.ActualStart is not null), sent.Count(c => c.ActualFinish is not null),
            items.Count(i => i.WorkFallback));
        _out.WriteLine();
        _out.WriteLine("[PM progress summary]");
        Line("Source", _settings.PmProgressSource == PmProgressSourceKind.Work ? "work" : "duration");
        if (summary.WorkFallback > 0) Line("Work % missing", $"{summary.WorkFallback} task(s) without PercentWorkComplete: PercentComplete used");
        Line("Tasks", $"{items.Count} (bridges are not written)");
        Line("With % > 0", summary.WithProgress.ToString());
        Line("At 100 %", summary.Complete.ToString());
        Line(dryRun ? "Would update" : "Updated", summary.Updated.ToString());
        Line("  % updated", summary.PercentUpdated.ToString());
        Line("  Actual start updated", summary.StartUpdated.ToString());
        Line("  Actual finish updated", summary.FinishUpdated.ToString());
        Line("Equal (reused)", summary.Equal.ToString());
        var skipped = results.Values.Count(r => r.StartsWith("Skipped", StringComparison.Ordinal));
        if (skipped > 0) Line("Skipped", $"{skipped} (the task does not exist yet in Dataverse)");
        Line("Note", $"{PmProgressPlanner.Field}, {PmProgressPlanner.StartField} and {PmProgressPlanner.FinishField} only (dates are never cleared); msdyn_progress and the standard progress fields are not touched; no actuals are created.");
        return summary;
    }

    private static string Date(DateOnly? d) => d is { } v ? v.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "-";
    private static string Trim(string? name) => (name ?? string.Empty).Length <= 50 ? name ?? string.Empty : name![..47] + "...";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-22}: {value}");
}

public sealed class DataversePmProgressService : IPmProgressService
{
    private readonly DataverseClient _client;
    private readonly CalendarImportSettings _settings;

    public DataversePmProgressService(DataverseClient client, CalendarImportSettings settings)
    {
        _client = client;
        _settings = settings;
    }

    public Task<bool> FieldExistsAsync(CancellationToken ct) => AttributeExistsAsync(PmProgressPlanner.Field, ct);

    public async Task<bool> DateFieldsExistAsync(CancellationToken ct)
        => await AttributeExistsAsync(PmProgressPlanner.StartField, ct).ConfigureAwait(false) && await AttributeExistsAsync(PmProgressPlanner.FinishField, ct).ConfigureAwait(false);

    private async Task<bool> AttributeExistsAsync(string field, CancellationToken ct)
    {
        try
        {
            await _client.GetAsync($"EntityDefinitions(LogicalName='msdyn_projecttask')/Attributes(LogicalName='{field}')?$select=LogicalName", ct).ConfigureAwait(false);
            return true;
        }
        catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound) { return false; }
    }

    public async Task<IReadOnlyDictionary<Guid, PmProgressCurrent>> ReadValuesAsync(Guid projectId, bool includeDates, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var select = $"msdyn_projecttaskid,{PmProgressPlanner.Field}" + (includeDates ? $",{PmProgressPlanner.StartField},{PmProgressPlanner.FinishField}" : string.Empty);
        var response = await _client.GetAsync($"msdyn_projecttasks?$select={select}&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var values = new Dictionary<Guid, PmProgressCurrent>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id))
                values[id] = new PmProgressCurrent(ToDecimal(item![PmProgressPlanner.Field]), includeDates ? ToDate(item[PmProgressPlanner.StartField]) : null,
                    includeDates ? ToDate(item[PmProgressPlanner.FinishField]) : null);
        return values;
    }

    public Task UpdateValuesAsync(Guid projectId, IReadOnlyList<PmProgressUpdate> updates, CancellationToken ct)
        => PssBusyRetry.RunAsync(_ => UpdateValuesOnceAsync(projectId, updates, ct), "PM progress", null, null, ct);

    private async Task UpdateValuesOnceAsync(Guid projectId, IReadOnlyList<PmProgressUpdate> updates, CancellationToken ct)
    {
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = $"Importación MPP: % de avance PM de {updates.Count} tareas"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(operationSetId, $"% avance PM de {updates.Count} tareas");
        var array = new JsonArray();
        foreach (var u in updates)
        {
            var entity = new JsonObject
            {
                ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
                ["msdyn_projecttaskid"] = u.TaskId.ToString("D")
            };
            if (u.Percent is { } percent) entity[PmProgressPlanner.Field] = percent;
            if (u.ActualStart is { } start) entity[PmProgressPlanner.StartField] = start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            if (u.ActualFinish is { } finish) entity[PmProgressPlanner.FinishField] = finish.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            array.Add(entity);
        }
        await _client.PostActionAsync("msdyn_PssUpdateV2", new JsonObject { ["EntityCollection"] = array, ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);

        var deadline = DateTime.UtcNow.AddSeconds(_settings.OperationSetTimeoutSeconds);
        while (true)
        {
            var stored = await ReadValuesAsync(projectId, updates.Any(u => u.ActualStart is not null || u.ActualFinish is not null), ct).ConfigureAwait(false);
            if (updates.All(u => stored.TryGetValue(u.TaskId, out var c)
                && (u.Percent is not { } p || c.Percent is { } x && Math.Abs(x - p) <= 0.01m)
                && (u.ActualStart is not { } s || c.ActualStart == s)
                && (u.ActualFinish is not { } f || c.ActualFinish == f))) return;
            var set = await _client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            var status = PssOperationSets.Observe(operationSetId, set);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await _client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                throw new InvalidOperationException($"El servicio de planificación rechazó el % de avance PM (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
            }
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"Las tareas no tomaron el % de avance PM enviado en {_settings.OperationSetTimeoutSeconds} s (OperationSet {operationSetId:D}, estado {PssOperationSets.StatusName(status)}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    /// <summary>Columna Fecha (solo fecha): se toman los 10 primeros caracteres "yyyy-MM-dd", sin conversión de zona horaria.</summary>
    private static DateOnly? ToDate(JsonNode? node)
        => node is JsonValue v && v.TryGetValue<string>(out var text) ? MppProjectReader.ParseDatePart(text) : null;

    private static decimal? ToDecimal(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : null) : null;
}
