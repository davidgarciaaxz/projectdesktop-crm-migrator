using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [PM progress] (--progresspm true): escribe el PercentComplete del MPP (0-100) en el campo personalizado axz_pmpercentcomplete de msdyn_projecttask.
// No toca msdyn_progress ni ningún campo de avance estándar y no crea reales. Va por la API de planificación (msdyn_PssUpdateV2 en un OperationSet).

public sealed record PlannedPmProgress(PlannedTask Task, decimal? Mpp, decimal Value);

public sealed record PmProgressSummary(bool Skipped, int WithProgress, int Complete, int Updated, int Equal);

public interface IPmProgressService
{
    /// <summary>False si el campo axz_pmpercentcomplete no existe en msdyn_projecttask en este entorno.</summary>
    Task<bool> FieldExistsAsync(CancellationToken cancellationToken);
    /// <summary>Valor actual del campo por tarea del proyecto (null si está vacío).</summary>
    Task<IReadOnlyDictionary<Guid, decimal?>> ReadValuesAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Fija el campo con msdyn_PssUpdateV2 (un OperationSet) y espera a que las tareas lo reflejen o a que el servicio informe de un error.</summary>
    Task UpdateValuesAsync(Guid projectId, IReadOnlyList<(Guid TaskId, decimal Value)> updates, CancellationToken cancellationToken);
}

public static class PmProgressPlanner
{
    public const string Field = "axz_pmpercentcomplete";

    /// <summary>Escala 0-100 con 2 decimales (MidpointRounding.AwayFromZero), limitado a 0-100.</summary>
    public static decimal Clamp(decimal percent) => Math.Min(100m, Math.Max(0m, Math.Round(percent, 2, MidpointRounding.AwayFromZero)));

    /// <summary>
    /// Una entrada por tarea importada (hojas y resúmenes). Las partes de Split llevan el % de la tarea original (su padre); los puentes de Bridge no se escriben.
    /// Un % ausente en el MPP se escribe como 0.
    /// </summary>
    public static List<PlannedPmProgress> Build(MppProject project, TaskPlan plan)
    {
        var byUid = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var list = new List<PlannedPmProgress>();
        foreach (var t in plan.Tasks)
        {
            if (t.Source.LinkLimitBridge is not null) continue;
            var isPart = t.Source.DurationLimitSplit?.StartsWith("part", StringComparison.Ordinal) == true;
            var mpp = isPart && byUid.TryGetValue(t.Source.ParentUniqueId, out var original) ? original.PercentComplete : t.Source.PercentComplete;
            list.Add(new PlannedPmProgress(t, mpp, Clamp(mpp ?? 0m)));
        }
        return list;
    }
}

/// <summary>Escribe el % de avance del MPP en axz_pmpercentcomplete (idempotente: solo envía las tareas cuyo valor difiere en más de 0,01).</summary>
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
        var items = PmProgressPlanner.Build(project, plan);
        var current = await _service.ReadValuesAsync(projectId, ct).ConfigureAwait(false);

        var results = new Dictionary<Guid, string>();
        var pending = new List<PlannedPmProgress>();
        foreach (var i in items)
        {
            if (!current.TryGetValue(i.Task.TaskId, out var now)) results[i.Task.TaskId] = "Skipped (the task does not exist yet in Dataverse)";
            else if (now is { } v && Math.Abs(v - i.Value) <= Tolerance) results[i.Task.TaskId] = "Reused";
            else pending.Add(i);
        }

        var updated = 0;
        foreach (var batch in pending.Chunk(_settings.TaskBatchSize))
        {
            if (!dryRun) await _service.UpdateValuesAsync(projectId, batch.Select(i => (i.Task.TaskId, i.Value)).ToList(), ct).ConfigureAwait(false);
            foreach (var i in batch) results[i.Task.TaskId] = dryRun ? "Would update" : "Updated";
            updated += batch.Length;
            Line("Updated", $"{updated}/{pending.Count}" + (dryRun ? " (dry-run: nothing sent)" : string.Empty));
        }

        _out.WriteLine();
        foreach (var i in items)
            _out.WriteLine($"      {i.Task.Source.UniqueId,-9} {Trim(i.Task.Source.Name),-50} MPP {(i.Mpp is { } m ? m.ToString("0.##", CultureInfo.InvariantCulture) : "-"),6} %  sent {i.Value.ToString("0.00", CultureInfo.InvariantCulture),7}  {results[i.Task.TaskId]}");

        var equal = results.Values.Count(r => r == "Reused");
        var summary = new PmProgressSummary(false, items.Count(i => i.Value > 0), items.Count(i => i.Value >= 100m), updated, equal);
        _out.WriteLine();
        _out.WriteLine("[PM progress summary]");
        Line("Tasks", $"{items.Count} (bridges are not written)");
        Line("With % > 0", summary.WithProgress.ToString());
        Line("At 100 %", summary.Complete.ToString());
        Line(dryRun ? "Would update" : "Updated", summary.Updated.ToString());
        Line("Equal (reused)", summary.Equal.ToString());
        var skipped = results.Values.Count(r => r.StartsWith("Skipped", StringComparison.Ordinal));
        if (skipped > 0) Line("Skipped", $"{skipped} (the task does not exist yet in Dataverse)");
        Line("Note", $"{PmProgressPlanner.Field} only; msdyn_progress and the standard progress fields are not touched; no actuals are created.");
        return summary;
    }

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

    public async Task<bool> FieldExistsAsync(CancellationToken ct)
    {
        try
        {
            await _client.GetAsync($"EntityDefinitions(LogicalName='msdyn_projecttask')/Attributes(LogicalName='{PmProgressPlanner.Field}')?$select=LogicalName", ct).ConfigureAwait(false);
            return true;
        }
        catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound) { return false; }
    }

    public async Task<IReadOnlyDictionary<Guid, decimal?>> ReadValuesAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid,{PmProgressPlanner.Field}&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var values = new Dictionary<Guid, decimal?>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id)) values[id] = ToDecimal(item![PmProgressPlanner.Field]);
        return values;
    }

    public async Task UpdateValuesAsync(Guid projectId, IReadOnlyList<(Guid TaskId, decimal Value)> updates, CancellationToken ct)
    {
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = $"Importación MPP: % de avance PM de {updates.Count} tareas"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(operationSetId, $"% avance PM de {updates.Count} tareas");
        var array = new JsonArray();
        foreach (var (taskId, value) in updates)
            array.Add(new JsonObject
            {
                ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
                ["msdyn_projecttaskid"] = taskId.ToString("D"),
                [PmProgressPlanner.Field] = value
            });
        await _client.PostActionAsync("msdyn_PssUpdateV2", new JsonObject { ["EntityCollection"] = array, ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);

        var deadline = DateTime.UtcNow.AddSeconds(_settings.OperationSetTimeoutSeconds);
        while (true)
        {
            var stored = await ReadValuesAsync(projectId, ct).ConfigureAwait(false);
            if (updates.All(u => stored.TryGetValue(u.TaskId, out var v) && v is { } x && Math.Abs(x - u.Value) <= 0.01m)) return;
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

    private static decimal? ToDecimal(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : null) : null;
}
