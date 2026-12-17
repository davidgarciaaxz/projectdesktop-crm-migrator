using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [EVMopening] (--evmopening "<fichero>.evm-actuals.json"): carga el saldo inicial de coste real (AC) por tarea hoja del MPP en axz_evmopeningbalance
// y rellena axz_evmopeningdate / axz_evmopeningactualcost del proyecto. No crea actuals ni diarios y no toca tareas ni avance.
// Idempotente: lee las filas existentes del proyecto, crea las que faltan, actualiza las que cambian y no borra nunca (solo avisa de las sobrantes).

/// <summary>Opciones de la fase fijadas por Program.cs (el fichero y el servicio Dataverse), que el orquestador lee al llegar a la fase.</summary>
public static class EvmOpeningOptions
{
    public static string? Path { get; set; }
    public static IEvmOpeningService? Service { get; set; }
}

public static class EvmOpeningEntities
{
    public const string Table = "axz_evmopeningbalance";
    public const string EntitySet = "axz_evmopeningbalances";
}

/// <summary>Fila a escribir: campos planos (JSON) y lookups (columna de lookup -> id del registro destino).</summary>
public sealed record EvmOpeningRecord(JsonObject Fields, IReadOnlyDictionary<string, Guid> Lookups);

public sealed record EvmOpeningRow(
    int UniqueId, string Name, string Outline, string TaskName, decimal ActualCost, decimal Labor, decimal Material, decimal Fixed, decimal Work, decimal Percent,
    Guid? PoTaskId);

public sealed record EvmExistingOpening(
    int UniqueId, Guid? PoTaskId, string Name, string Outline, string TaskName, decimal ActualCost, decimal Labor, decimal Material, decimal Fixed, decimal Work,
    decimal Percent, string Cutoff, int? Source, string SourceFile, Guid? CurrencyId);

public sealed record EvmOpeningProject(Guid? CurrencyId, string? OpeningDate, decimal OpeningActualCost);

public sealed record EvmOpeningSummary(
    int Created, int Updated, int Unchanged, int Omitted, int WithoutPoTask, int Stale, decimal Labor, decimal Material, decimal Fixed, decimal ActualCost,
    decimal? DataverseActualCost, decimal ControlActualCost)
{
    public decimal? Difference => DataverseActualCost is { } total ? total - ControlActualCost : null;
}

public interface IEvmOpeningService
{
    /// <summary>Valor de la opción de axz_source cuya etiqueta (1033) es "Migración MPP". Si no existe, lanza una excepción.</summary>
    Task<int> ReadMigrationSourceAsync(CancellationToken cancellationToken);
    Task<EvmOpeningProject> ReadProjectAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Ids de las tareas (msdyn_projecttask) del proyecto en Dataverse.</summary>
    Task<IReadOnlySet<Guid>> ReadProjectTaskIdsAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Filas axz_evmopeningbalance del proyecto por axz_mpptaskuniqueid.</summary>
    Task<IReadOnlyDictionary<int, EvmExistingOpening>> ReadRowsAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Crea las filas en un solo lote ($batch).</summary>
    Task CreateAsync(IReadOnlyList<EvmOpeningRecord> records, CancellationToken cancellationToken);
    /// <summary>PATCH por la clave alternativa axz_projectid + axz_mpptaskuniqueid.</summary>
    Task UpdateAsync(Guid projectId, int uniqueId, EvmOpeningRecord record, CancellationToken cancellationToken);
    Task UpdateProjectAsync(Guid projectId, string openingDate, decimal openingActualCost, CancellationToken cancellationToken);
}

public sealed class ProjectEvmOpeningImporter
{
    internal const int NameMaxLength = 400;
    internal const int OutlineMaxLength = 100;
    private const decimal ControlTolerance = 0.01m;
    private const decimal ChangeTolerance = 0.005m;
    private readonly IEvmOpeningService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;

    public ProjectEvmOpeningImporter(IEvmOpeningService service, CalendarImportSettings settings, TextWriter output)
    {
        _service = service;
        _settings = settings;
        _out = output;
    }

    public async Task<EvmOpeningSummary> RunAsync(
        Guid projectId, EvmActualsFile file, string sourceFile, IReadOnlyDictionary<int, Guid> taskMap, bool dryRun, CancellationToken ct)
    {
        var cutoff = file.CutoffDate!;
        var source = await _service.ReadMigrationSourceAsync(ct).ConfigureAwait(false);
        var project = await _service.ReadProjectAsync(projectId, ct).ConfigureAwait(false);
        var poTasks = await _service.ReadProjectTaskIdsAsync(projectId, ct).ConfigureAwait(false);
        var existing = await _service.ReadRowsAsync(projectId, ct).ConfigureAwait(false);
        var fileName = Path.GetFileName(sourceFile);

        // 1) Filas deseadas: una por tarea hoja con coste real o trabajo real distinto de 0.
        var rows = new List<EvmOpeningRow>();
        var omitted = 0;
        var withoutPoTask = 0;
        var withoutUniqueId = file.Tasks.Count(t => t.UniqueId is null);
        if (withoutUniqueId > 0) Line("WARNING", $"{withoutUniqueId} task(s) without uniqueId in the file: they cannot be loaded.");
        foreach (var t in file.Tasks.Where(t => t.UniqueId is not null))
        {
            var row = ToRow(t, taskMap, poTasks, _settings.PmProgressSource);
            if (row.ActualCost == 0m && row.Work == 0m)
            {
                omitted++;
                continue;
            }
            if (row.PoTaskId is null)
            {
                withoutPoTask++;
                Line("WARNING", $"Task {row.UniqueId} '{Trim(row.TaskName)}' has no task in Project Operations; its opening balance is loaded without the task lookup.");
            }
            rows.Add(row);
        }

        // 2) Comparación con lo que hay en Dataverse (no se borra nada).
        var creates = new List<EvmOpeningRecord>();
        var updates = new List<(int UniqueId, EvmOpeningRecord Record)>();
        var unchanged = 0;
        foreach (var row in rows)
        {
            if (!existing.TryGetValue(row.UniqueId, out var current))
            {
                creates.Add(Record(row, projectId, project, cutoff, source, fileName, forUpdate: false));
                Trace($"task {row.UniqueId} '{Trim(row.TaskName)}': create, AC {Money(row.ActualCost)}");
            }
            else if (SameRow(current, row, project, cutoff, source, fileName)) unchanged++;
            else
            {
                updates.Add((row.UniqueId, Record(row, projectId, project, cutoff, source, fileName, forUpdate: true)));
                Trace($"task {row.UniqueId} '{Trim(row.TaskName)}': update, AC {Money(current.ActualCost)} -> {Money(row.ActualCost)}");
            }
        }
        var wanted = rows.Select(r => r.UniqueId).ToHashSet();
        var stale = existing.Keys.Where(id => !wanted.Contains(id)).OrderBy(id => id).ToList();
        if (stale.Count > 0)
            Line("WARNING", $"{stale.Count} existing row(s) in Dataverse are not in the file and are NOT deleted (axz_mpptaskuniqueid): {string.Join(", ", stale)}");

        // 3) Escritura: altas en lotes ($batch) y cambios por la clave alternativa.
        if (!dryRun)
        {
            var done = 0;
            foreach (var batch in creates.Chunk(_settings.TaskBatchSize))
            {
                await _service.CreateAsync(batch, ct).ConfigureAwait(false);
                done += batch.Length;
                Trace($"rows created {done}/{creates.Count}");
            }
            foreach (var (uniqueId, record) in updates) await _service.UpdateAsync(projectId, uniqueId, record, ct).ConfigureAwait(false);
        }
        var labor = EvmBaselineMapper.Round(rows.Sum(r => r.Labor));
        var material = EvmBaselineMapper.Round(rows.Sum(r => r.Material));
        var fixedCost = EvmBaselineMapper.Round(rows.Sum(r => r.Fixed));
        var loaded = EvmBaselineMapper.Round(rows.Sum(r => r.ActualCost));
        Line("Rows", $"{creates.Count} {(dryRun ? "to create" : "created")}, {updates.Count} {(dryRun ? "to update" : "updated")}, {unchanged} unchanged, "
            + $"{omitted} omitted (cost and work 0), {withoutPoTask} without Project Operations task" + (dryRun ? " (dry-run: nothing sent)" : string.Empty));
        Line("Totals loaded", $"labor {Money(labor)}, material {Money(material)}, fixed {Money(fixedCost)}, total AC {Money(loaded)}");

        // 4) Control final: suma de axz_actualcost en Dataverse frente a la suma de actualCost de todas las tareas hoja del fichero.
        var control = EvmBaselineMapper.Round(file.Tasks.Sum(t => EvmBaselineMapper.Round(t.ActualCost)));
        decimal? dataverseTotal = null;
        if (!dryRun) dataverseTotal = EvmBaselineMapper.Round((await _service.ReadRowsAsync(projectId, ct).ConfigureAwait(false)).Values.Sum(r => r.ActualCost));
        var summary = new EvmOpeningSummary(creates.Count, updates.Count, unchanged, omitted, withoutPoTask, stale.Count, labor, material, fixedCost, loaded,
            dataverseTotal, control);
        Print(summary, cutoff, dryRun);
        if (dataverseTotal is not { } total) return summary;
        var difference = total - control;
        if (Math.Abs(difference) > ControlTolerance)
        {
            var error = $"Control AC saldo inicial: Dataverse {Money(total)} vs fichero {Money(control)} (diferencia {Money(difference)}) supera {Money(ControlTolerance)}.";
            _out.WriteLine($"[EVMopening] ERROR: {error}");
            throw new CalendarImportException(ImportExitCodes.Tasks, ImportStages.EvmOpening, error);
        }
        _out.WriteLine($"[EVMopening] Control AC saldo inicial OK: {Money(total, comma: true)} (diferencia {Money(difference, comma: true)})");

        // 5) Campos del proyecto (solo estos dos; axz_evmignoreactualsuntil no se toca).
        if (project.OpeningDate == cutoff && Same(project.OpeningActualCost, loaded)) Line("Project", "axz_evmopeningdate and axz_evmopeningactualcost already up to date");
        else
        {
            await _service.UpdateProjectAsync(projectId, cutoff, loaded, ct).ConfigureAwait(false);
            Line("Project", $"axz_evmopeningdate = {cutoff}, axz_evmopeningactualcost = {Money(loaded)}");
        }
        return summary;
    }

    private static EvmOpeningRow ToRow(EvmActualsTask t, IReadOnlyDictionary<int, Guid> taskMap, IReadOnlySet<Guid> poTasks, PmProgressSourceKind source)
    {
        var uniqueId = t.UniqueId!.Value;
        var outline = Cut(string.IsNullOrWhiteSpace(t.OutlineNumber) ? t.Wbs : t.OutlineNumber, OutlineMaxLength);
        var taskName = Cut(t.Name, NameMaxLength);
        var label = outline.Length > 0 ? $"{outline} {taskName}".TrimEnd() : taskName;
        if (label.Length == 0) label = $"Task {uniqueId.ToString(CultureInfo.InvariantCulture)}";
        Guid? poTaskId = taskMap.TryGetValue(uniqueId, out var mapped) && poTasks.Contains(mapped) ? mapped : null;
        return new EvmOpeningRow(uniqueId, Cut(label, NameMaxLength), outline, taskName, EvmBaselineMapper.Round(t.ActualCost), EvmBaselineMapper.Round(t.ActualLaborCost),
            EvmBaselineMapper.Round(t.ActualMaterialCost), EvmBaselineMapper.Round(t.ActualFixedCost), EvmBaselineMapper.Round(t.ActualWork),
            EvmBaselineMapper.Round(source == PmProgressSourceKind.Work ? t.PercentWorkComplete : t.PercentComplete), poTaskId);
    }

    private static EvmOpeningRecord Record(EvmOpeningRow row, Guid projectId, EvmOpeningProject project, string cutoff, int source, string fileName, bool forUpdate)
    {
        var fields = new JsonObject
        {
            ["axz_name"] = row.Name,
            ["axz_outlinenumber"] = row.Outline,
            ["axz_taskname"] = row.TaskName,
            ["axz_actualcost"] = row.ActualCost,
            ["axz_actuallaborcost"] = row.Labor,
            ["axz_actualmaterialcost"] = row.Material,
            ["axz_actualfixedcost"] = row.Fixed,
            ["axz_actualwork"] = row.Work,
            ["axz_percentcomplete"] = row.Percent,
            ["axz_cutoffdate"] = cutoff,
            ["axz_source"] = source,
            ["axz_sourcefile"] = fileName
        };
        var lookups = new Dictionary<string, Guid>();
        if (row.PoTaskId is { } po) lookups["axz_projecttaskid"] = po;
        if (project.CurrencyId is { } currency) lookups["transactioncurrencyid"] = currency;
        // La clave alternativa (proyecto + UniqueId de la tarea) solo se escribe al crear.
        if (!forUpdate)
        {
            fields["axz_mpptaskuniqueid"] = row.UniqueId;
            lookups["axz_projectid"] = projectId;
        }
        return new EvmOpeningRecord(fields, lookups);
    }

    private static bool SameRow(EvmExistingOpening c, EvmOpeningRow r, EvmOpeningProject project, string cutoff, int source, string fileName)
        => Same(c.ActualCost, r.ActualCost) && Same(c.Labor, r.Labor) && Same(c.Material, r.Material) && Same(c.Fixed, r.Fixed) && Same(c.Work, r.Work)
            && Same(c.Percent, r.Percent) && c.Name == r.Name && c.Outline == r.Outline && c.TaskName == r.TaskName && c.Cutoff == cutoff && c.Source == source
            && c.SourceFile == fileName && (r.PoTaskId is null || c.PoTaskId == r.PoTaskId) && (project.CurrencyId is null || c.CurrencyId == project.CurrencyId);

    private static bool Same(decimal a, decimal b) => Math.Abs(a - b) <= ChangeTolerance;

    private void Print(EvmOpeningSummary s, string cutoff, bool dryRun)
    {
        _out.WriteLine();
        _out.WriteLine($"[EVMopening] cutoff {cutoff}{(dryRun ? " (dry-run)" : string.Empty)}: {s.Created} creadas, {s.Updated} actualizadas, {s.Unchanged} sin cambios, "
            + $"{s.Omitted} omitidas (coste y trabajo 0), {s.WithoutPoTask} sin tarea PO; {s.Stale} filas de Dataverse no están en el fichero (no se borran)");
        if (s.DataverseActualCost is { } total)
            _out.WriteLine($"[EVMopening] suma de axz_actualcost (Dataverse): {Money(total)}; suma de actualCost del fichero: {Money(s.ControlActualCost)}; diferencia: {Money(s.Difference!.Value)}");
        else
            _out.WriteLine($"[EVMopening] dry-run: suma de actualCost del fichero: {Money(s.ControlActualCost)} (no se lee de Dataverse)");
    }

    private static string Cut(string? text, int max)
    {
        var value = (text ?? string.Empty).Trim();
        return value.Length <= max ? value : value[..max];
    }

    private static string Money(decimal value, bool comma = false)
    {
        var text = value.ToString("0.00", CultureInfo.InvariantCulture);
        return comma ? text.Replace('.', ',') : text;
    }

    private static string Trim(string? name) => (name ?? string.Empty).Length <= 50 ? name ?? string.Empty : name![..47] + "...";
    private void Trace(string text) { if (DataverseClient.Trace is not null) _out.WriteLine($"      [EVMopening] {text}"); }
    private void Line(string label, string value) => _out.WriteLine($"      {label,-22}: {value}");
}

public sealed class DataverseEvmOpeningService : IEvmOpeningService
{
    // axz_source = MPP Migration; valor estable entre entornos al transportar la solución
    private const int SourceMigrationMppValue = 913640000;
    private const int EnglishLanguageCode = 1033;
    private static readonly Regex PartStatus = new(@"HTTP/1\.1 (\d{3})", RegexOptions.Compiled);

    // Columna de lookup -> entity set destino.
    private static readonly Dictionary<string, string> LookupSets = new(StringComparer.OrdinalIgnoreCase)
    {
        ["axz_projectid"] = "msdyn_projects",
        ["axz_projecttaskid"] = "msdyn_projecttasks",
        ["transactioncurrencyid"] = "transactioncurrencies"
    };

    private readonly DataverseClient _client;
    private Dictionary<string, string>? _navigation;

    public DataverseEvmOpeningService(DataverseClient client) => _client = client;

    public async Task<int> ReadMigrationSourceAsync(CancellationToken ct)
    {
        var url = $"EntityDefinitions(LogicalName='{EvmOpeningEntities.Table}')/Attributes(LogicalName='axz_source')"
            + "/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)";
        var metadata = await _client.GetAsync(url, ct).ConfigureAwait(false);
        foreach (var option in metadata["OptionSet"]?["Options"] as JsonArray ?? [])
        {
            if (option?["Value"] is not JsonValue value || !value.TryGetValue<int>(out var number) || number != SourceMigrationMppValue) continue;
            var labels = option["Label"]?["LocalizedLabels"] as JsonArray ?? [];
            var label = labels.FirstOrDefault(l => l?["LanguageCode"]?.GetValue<int>() == EnglishLanguageCode)?["Label"]?.GetValue<string>();
            Console.WriteLine($"      axz_source            : {number} ('{label}', {EnglishLanguageCode})");
            return number;
        }
        throw new InvalidOperationException($"axz_source no tiene la opción {SourceMigrationMppValue} (MPP Migration)");
    }

    public async Task<EvmOpeningProject> ReadProjectAsync(Guid projectId, CancellationToken ct)
    {
        var project = await _client.GetAsync(
            $"msdyn_projects({projectId:D})?$select=_transactioncurrencyid_value,axz_evmopeningdate,axz_evmopeningactualcost", ct).ConfigureAwait(false);
        Guid? currency = Guid.TryParse(project["_transactioncurrencyid_value"]?.GetValue<string>(), out var currencyId) ? currencyId : null;
        var date = project["axz_evmopeningdate"]?.GetValue<string>();
        return new EvmOpeningProject(currency, date is { Length: >= 10 } ? date[..10] : null, D(project["axz_evmopeningactualcost"]));
    }

    public async Task<IReadOnlySet<Guid>> ReadProjectTaskIdsAsync(Guid projectId, CancellationToken ct)
    {
        var rows = await ReadAllAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid&$filter={Filter($"_msdyn_project_value eq {projectId:D}")}", ct).ConfigureAwait(false);
        return rows.Select(r => Guid.TryParse(r["msdyn_projecttaskid"]?.GetValue<string>(), out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty).ToHashSet();
    }

    public async Task<IReadOnlyDictionary<int, EvmExistingOpening>> ReadRowsAsync(Guid projectId, CancellationToken ct)
    {
        var select = "axz_mpptaskuniqueid,axz_name,axz_outlinenumber,axz_taskname,axz_actualcost,axz_actuallaborcost,axz_actualmaterialcost,axz_actualfixedcost,"
            + "axz_actualwork,axz_percentcomplete,axz_cutoffdate,axz_source,axz_sourcefile,_axz_projecttaskid_value,_transactioncurrencyid_value";
        var rows = await ReadAllAsync($"{EvmOpeningEntities.EntitySet}?$select={select}&$filter={Filter($"_axz_projectid_value eq {projectId:D}")}", ct).ConfigureAwait(false);
        var result = new Dictionary<int, EvmExistingOpening>();
        foreach (var r in rows)
        {
            if (r["axz_mpptaskuniqueid"] is not JsonValue key || !key.TryGetValue<int>(out var uniqueId)) continue;
            var cutoff = r["axz_cutoffdate"]?.GetValue<string>();
            int? source = r["axz_source"] is JsonValue s && s.TryGetValue<int>(out var sourceValue) ? sourceValue : null;
            result.TryAdd(uniqueId, new EvmExistingOpening(uniqueId, Id(r["_axz_projecttaskid_value"]), Text(r["axz_name"]), Text(r["axz_outlinenumber"]), Text(r["axz_taskname"]),
                D(r["axz_actualcost"]), D(r["axz_actuallaborcost"]), D(r["axz_actualmaterialcost"]), D(r["axz_actualfixedcost"]), D(r["axz_actualwork"]),
                D(r["axz_percentcomplete"]), cutoff is { Length: >= 10 } ? cutoff[..10] : string.Empty, source, Text(r["axz_sourcefile"]), Id(r["_transactioncurrencyid_value"])));
        }
        return result;
    }

    public async Task CreateAsync(IReadOnlyList<EvmOpeningRecord> records, CancellationToken ct)
    {
        if (records.Count == 0) return;
        var requests = new List<(string EntitySet, JsonObject Body)>();
        foreach (var record in records) requests.Add((EvmOpeningEntities.EntitySet, await BodyAsync(record, ct).ConfigureAwait(false)));
        var (status, text) = await _client.PostBatchAsync(requests, changeSet: false, ct).ConfigureAwait(false);
        if (status is < 200 or >= 300) throw new InvalidOperationException($"El lote de {EvmOpeningEntities.Table} fue rechazado ({status}): {Snippet(text)}");
        var failed = PartStatus.Matches(text).Select(m => int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)).Count(code => code >= 400);
        if (failed > 0) throw new InvalidOperationException($"{failed} de {requests.Count} creaciones de {EvmOpeningEntities.Table} fallaron: {Snippet(text)}");
    }

    public async Task UpdateAsync(Guid projectId, int uniqueId, EvmOpeningRecord record, CancellationToken ct)
    {
        var key = $"axz_projectid={projectId:D},axz_mpptaskuniqueid={uniqueId.ToString(CultureInfo.InvariantCulture)}";
        await _client.PatchAsync($"{EvmOpeningEntities.EntitySet}({key})", await BodyAsync(record, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
    }

    public Task UpdateProjectAsync(Guid projectId, string openingDate, decimal openingActualCost, CancellationToken ct)
        => _client.PatchAsync($"msdyn_projects({projectId:D})", new JsonObject { ["axz_evmopeningdate"] = openingDate, ["axz_evmopeningactualcost"] = openingActualCost }, ct);

    private async Task<JsonObject> BodyAsync(EvmOpeningRecord record, CancellationToken ct)
    {
        var body = (JsonObject)record.Fields.DeepClone();
        foreach (var (attribute, id) in record.Lookups)
        {
            var set = LookupSets.TryGetValue(attribute, out var s) ? s : throw new InvalidOperationException($"Lookup sin tabla destino conocida: {attribute}.");
            body[$"{await NavigationAsync(attribute, ct).ConfigureAwait(false)}@odata.bind"] = $"/{set}({id:D})";
        }
        return body;
    }

    /// <summary>Propiedad de navegación de cada lookup, leída de los metadatos (el nombre distingue mayúsculas en @odata.bind).</summary>
    private async Task<string> NavigationAsync(string attribute, CancellationToken ct)
    {
        if (_navigation is null)
        {
            var response = await _client.GetAsync(
                $"EntityDefinitions(LogicalName='{EvmOpeningEntities.Table}')/ManyToOneRelationships?$select=ReferencingAttribute,ReferencingEntityNavigationPropertyName",
                ct).ConfigureAwait(false);
            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in response["value"] as JsonArray ?? [])
                if (r?["ReferencingAttribute"]?.GetValue<string>() is { } column && r["ReferencingEntityNavigationPropertyName"]?.GetValue<string>() is { } name)
                    map.TryAdd(column, name);
            _navigation = map;
        }
        return _navigation.TryGetValue(attribute, out var navigation)
            ? navigation
            : throw new InvalidOperationException($"No se encontró la propiedad de navegación de {EvmOpeningEntities.Table}.{attribute} en los metadatos.");
    }

    /// <summary>Lee todas las páginas (sigue @odata.nextLink).</summary>
    private async Task<List<JsonObject>> ReadAllAsync(string relativeUrl, CancellationToken ct)
    {
        var rows = new List<JsonObject>();
        string? next = relativeUrl;
        while (next is not null)
        {
            var response = await _client.GetAsync(next, ct).ConfigureAwait(false);
            foreach (var item in response["value"] as JsonArray ?? []) if (item is JsonObject o) rows.Add(o);
            next = response["@odata.nextLink"]?.GetValue<string>();
        }
        return rows;
    }

    private static string Filter(string text) => Uri.EscapeDataString(text);
    private static string Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var text) ? text : string.Empty;
    private static Guid? Id(JsonNode? node) => Guid.TryParse(node is JsonValue v && v.TryGetValue<string>(out var text) ? text : null, out var id) ? id : null;

    private static decimal D(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : 0m) : 0m;

    private static string Snippet(string text) => text.Length <= 600 ? text : text[..600] + "...";
}
