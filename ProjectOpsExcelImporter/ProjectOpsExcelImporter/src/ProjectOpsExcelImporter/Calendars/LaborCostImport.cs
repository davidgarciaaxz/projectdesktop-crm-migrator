using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [LaborCosts] (--labor-costs true), paso 3: listas de coste por año, perfiles axz_mppcostrate y líneas de precio de rol (msdyn_resourcecategorypricelevel).
// Todo es idempotente (se busca antes de crear; los ids son deterministas) y las escrituras pasan por DataverseClient (bloqueadas en dry-run).
// El perfil en el miembro de equipo se informa al crearlo (ProjectResourceImporter.CostRateProfiles).

public sealed record LaborEnvironment(Guid HourUnitId, Guid TimeScheduleId, Guid CurrencyId);

public sealed record ExistingPriceList(Guid Id, string Name, int? Entity, string? BeginDate, string? EndDate);

public sealed record ExistingCostLine(Guid Id, decimal? Price, Guid? RoleId, Guid? OrganizationalUnitId, Guid? UnitId, Guid? ProfileId);

public sealed record LaborTaskCost(Guid TaskId, decimal PlannedCost, decimal PlannedMaterialCost, decimal PlannedExpenseCost);

public interface ILaborCostService
{
    /// <summary>Unidad "Hour" del grupo "Time" y moneda EUR. Falla si no existen.</summary>
    Task<LaborEnvironment> ReadEnvironmentAsync(CancellationToken cancellationToken);
    Task<ExistingPriceList?> FindListAsync(string name, CancellationToken cancellationToken);
    Task CreateListAsync(Guid id, string name, int year, LaborEnvironment environment, CancellationToken cancellationToken);
    Task<bool> IsAssociatedAsync(Guid organizationalUnitId, Guid listId, CancellationToken cancellationToken);
    Task AssociateAsync(Guid organizationalUnitId, Guid listId, CancellationToken cancellationToken);
    Task<Guid?> FindProfileAsync(string name, CancellationToken cancellationToken);
    Task CreateProfileAsync(Guid id, string name, CancellationToken cancellationToken);
    Task<IReadOnlyList<ExistingCostLine>> ReadLinesAsync(Guid listId, CancellationToken cancellationToken);
    Task CreateLineAsync(Guid id, Guid listId, Guid roleId, Guid organizationalUnitId, Guid profileId, decimal price, LaborEnvironment environment, CancellationToken cancellationToken);
    Task<IReadOnlyList<LaborTaskCost>> ReadTaskCostsAsync(Guid projectId, CancellationToken cancellationToken);
}

public static class LaborCostIds
{
    public static string ListName(int year) => $"MPP Coste {year}";
    public static Guid ListId(int year) => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"costlist:{ListName(year)}");
    public static Guid ProfileId(string name) => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"mppcostrate:{name}");
    public static Guid LineId(Guid listId, Guid profileId, Guid roleId, Guid unitId) => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"costline:{listId:D}:{profileId:D}:{roleId:D}:{unitId:D}");
}

public sealed record LaborSetupResult(IReadOnlyDictionary<int, Guid> ProfileByResource, int ListsCreated, int ListsReused, int ProfilesCreated, int ProfilesReused, int LinesCreated, int LinesReused);

public sealed class LaborCostSetupImporter
{
    private readonly ILaborCostService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;

    public LaborCostSetupImporter(ILaborCostService service, CalendarImportSettings settings, TextWriter output)
    {
        _service = service;
        _settings = settings;
        _out = output;
    }

    public async Task<LaborSetupResult> RunAsync(LaborCostPlan plan, bool dryRun, CancellationToken ct)
    {
        var role = _settings.DefaultResourceRoleId is { } r && r != Guid.Empty ? r : throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", "Falta calendarImport.defaultResourceRoleId (rol 'Recurso MPP').");
        var unit = _settings.DefaultResourcingUnitId ?? throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", "Falta calendarImport.defaultResourcingUnitId.");
        var env = await _service.ReadEnvironmentAsync(ct).ConfigureAwait(false);
        var verb = dryRun ? "Would create" : "Created";
        _out.WriteLine();
        _out.WriteLine("[LaborCosts setup] price lists -> rate profiles -> role price lines (reads first; nothing is modified if it already matches)");
        Line("Role (Recurso MPP)", role.ToString("D"));
        Line("Organizational unit", unit.ToString("D"));
        Line("Unit / schedule", $"Hour {env.HourUnitId:D} / Time {env.TimeScheduleId:D}");

        // 1. Listas de precios de coste por año (+ asociación a la unidad organizativa por msdyn_organizationalunit_pricelevel).
        int listsCreated = 0, listsReused = 0;
        var listIds = new Dictionary<int, Guid>();
        foreach (var year in plan.Years)
        {
            var name = LaborCostIds.ListName(year);
            var found = await _service.FindListAsync(name, ct).ConfigureAwait(false);
            var concurrent = false;
            var newListId = LaborCostIds.ListId(year);
            if (found is null && !dryRun)
            {
                found = await CreateOrReuseAsync(() => _service.FindListAsync(name, ct), () => _service.CreateListAsync(newListId, name, year, env, ct), ct).ConfigureAwait(false);
                concurrent = found is not null;
            }
            Guid id;
            bool exists;
            if (found is not null)
            {
                if (found.Entity != 192350000 || found.BeginDate != $"{year}-01-01" || found.EndDate != $"{year}-12-31")
                    throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", $"La lista '{name}' existe pero no es de coste del año ({found.Entity}, {found.BeginDate} - {found.EndDate}); no se toca.");
                id = found.Id;
                exists = true;
                listsReused++;
                Line($"List {name}", concurrent ? $"Reused (created concurrently) {id:D}" : $"Reused {id:D}");
            }
            else
            {
                id = newListId;
                exists = false;
                listsCreated++;
                Line($"List {name}", $"{verb} {id:D} (cost, EUR, hour, {year}-01-01 - {year}-12-31)");
            }
            listIds[year] = id;
            var associated = exists && await _service.IsAssociatedAsync(unit, id, ct).ConfigureAwait(false);
            if (associated) Line("   association", "already associated to the organizational unit (msdyn_organizationalunit_pricelevel)");
            else
            {
                if (!dryRun) await _service.AssociateAsync(unit, id, ct).ConfigureAwait(false);
                Line("   association", $"{(dryRun ? "Would associate" : "Associated")} to the organizational unit (msdyn_organizationalunit_pricelevel)");
            }
        }

        // 2. Perfiles axz_mppcostrate (solo axz_name).
        int profilesCreated = 0, profilesReused = 0;
        var profileIds = new Dictionary<string, Guid>();
        foreach (var p in plan.Profiles)
        {
            var found = await _service.FindProfileAsync(p.Name, ct).ConfigureAwait(false);
            if (found is { } existing) { profileIds[p.Name] = existing; profilesReused++; Line($"Profile {p.Name}", $"Reused {existing:D}"); continue; }
            var id = LaborCostIds.ProfileId(p.Name);
            if (!dryRun)
            {
                var name = p.Name;
                var other = await CreateOrReuseAsync(() => _service.FindProfileAsync(name, ct), () => _service.CreateProfileAsync(id, name, ct), ct).ConfigureAwait(false);
                if (other is { } reusedId) { profileIds[p.Name] = reusedId; profilesReused++; Line($"Profile {p.Name}", $"Reused (created concurrently) {reusedId:D}"); continue; }
            }
            profileIds[p.Name] = id;
            profilesCreated++;
            Line($"Profile {p.Name}", $"{verb} {id:D}");
        }

        // 3. Líneas de precio de rol: lista + rol + unidad organizativa + unidad Hora + perfil. Las líneas de otros perfiles o sin perfil no se miran ni se cuentan.
        int linesCreated = 0, linesReused = 0;
        foreach (var year in plan.Years)
        {
            var listId = listIds[year];
            var existing = await _service.FindListAsync(LaborCostIds.ListName(year), ct).ConfigureAwait(false) is not null
                ? await _service.ReadLinesAsync(listId, ct).ConfigureAwait(false)
                : [];
            foreach (var p in plan.Profiles)
            {
                var profileId = profileIds[p.Name];
                if (profileId == Guid.Empty) throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", $"El perfil '{p.Name}' no tiene id: no se crean líneas con el perfil vacío.");
                var price = p.PriceByYear[year];
                var line = existing.FirstOrDefault(l => l.ProfileId == profileId && l.RoleId == role && l.OrganizationalUnitId == unit && l.UnitId == env.HourUnitId);
                var lineConcurrent = false;
                var lineId = LaborCostIds.LineId(listId, profileId, role, unit);
                if (line is null && !dryRun)
                {
                    line = await CreateOrReuseAsync(async () => (await _service.ReadLinesAsync(listId, ct).ConfigureAwait(false))
                        .FirstOrDefault(l => l.ProfileId == profileId && l.RoleId == role && l.OrganizationalUnitId == unit && l.UnitId == env.HourUnitId),
                        () => _service.CreateLineAsync(lineId, listId, role, unit, profileId, price, env, ct), ct).ConfigureAwait(false);
                    lineConcurrent = line is not null;
                }
                if (line is not null)
                {
                    if (line.Price is { } have && Math.Abs(have - price) <= 0.005m)
                    {
                        linesReused++;
                        if (lineConcurrent) Line($"Line {year}", $"Reused (created concurrently) {p.Name}");
                        continue;
                    }
                    throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts",
                        $"La línea de precio de '{LaborCostIds.ListName(year)}' para el perfil '{p.Name}' existe con precio {line.Price?.ToString("0.00", CultureInfo.InvariantCulture) ?? "-"} y el plan pide {price.ToString("0.00", CultureInfo.InvariantCulture)}; no se toca.");
                }
                linesCreated++;
                Line($"Line {year}", $"{verb} {p.Name} = {price.ToString("0.00", CultureInfo.InvariantCulture)} EUR/h");
            }
        }

        var byResource = plan.ProfileByResource.ToDictionary(kv => kv.Key, kv => profileIds[kv.Value.Name]);
        _out.WriteLine();
        _out.WriteLine("[LaborCosts setup summary]");
        Line("Price lists", $"{listsCreated} {(dryRun ? "to create" : "created")}, {listsReused} reused");
        Line("Rate profiles", $"{profilesCreated} {(dryRun ? "to create" : "created")}, {profilesReused} reused");
        Line("Role price lines", $"{linesCreated} {(dryRun ? "to create" : "created")}, {linesReused} reused");
        Line("Members with profile", $"{byResource.Count} Work resources will get their profile when the team member is created; existing members without profile are reported, not updated");
        if (plan.ZeroRateResources.Count > 0) Line("Without profile (0)", $"{plan.ZeroRateResources.Count}: {string.Join(", ", plan.ZeroRateResources.Select(x => x.Name))}");
        return new LaborSetupResult(byResource, listsCreated, listsReused, profilesCreated, profilesReused, linesCreated, linesReused);
    }

    private void Line(string label, string value) => _out.WriteLine($"      {label,-28}: {value}");

    private const int MaxCreateAttempts = 3;

    /// <summary>
    /// Crea el registro; si otro proceso lo creó antes (duplicado), espera 1-3 s (creciente por intento), relee con <paramref name="find"/> y devuelve el encontrado.
    /// Devuelve null si lo ha creado este proceso. Tras 3 intentos sin encontrarlo relanza el último error.
    /// </summary>
    private static async Task<T> CreateOrReuseAsync<T>(Func<Task<T>> find, Func<Task> create, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await create().ConfigureAwait(false);
                return default!;
            }
            catch (Exception ex) when (IsDuplicate(ex))
            {
                await Task.Delay(Random.Shared.Next(1000, 3001) * attempt, ct).ConfigureAwait(false);
                var found = await find().ConfigureAwait(false);
                if (found is not null) return found;
                if (attempt >= MaxCreateAttempts) throw;
            }
        }
    }

    internal static bool IsDuplicate(Exception? ex)
    {
        for (; ex is not null; ex = ex.InnerException)
        {
            if (ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.PreconditionFailed }) return true;
            var m = ex.Message;
            if (m.Contains("0x80040237", StringComparison.OrdinalIgnoreCase) || m.Contains("0x80060892", StringComparison.OrdinalIgnoreCase)
                || m.Contains("already exists", StringComparison.OrdinalIgnoreCase) || m.Contains("Duplicate", StringComparison.OrdinalIgnoreCase)
                || m.Contains("PreconditionFailed", StringComparison.OrdinalIgnoreCase) || System.Text.RegularExpressions.Regex.IsMatch(m, @"\b412\b")) return true;
        }
        return false;
    }
}

/// <summary>Tras importar: coste de trabajo del MPP por tarea frente a msdyn_plannedcost leído de Project Operations (no incluye el material).</summary>
public sealed class LaborCostValidator
{
    private readonly ILaborCostService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly ILaborAdjustService? _adjust;

    /// <param name="adjust">Con --labor-adjust: el coste de Project Operations es msdyn_plannedcost + las líneas "Ajuste reparto MO MPP" de la tarea.</param>
    public LaborCostValidator(ILaborCostService service, CalendarImportSettings settings, TextWriter output, ILaborAdjustService? adjust = null)
    {
        _service = service;
        _settings = settings;
        _out = output;
        _adjust = adjust;
    }

    public async Task RunAsync(Guid projectId, MppProject project, CancellationToken ct)
    {
        var inv = CultureInfo.InvariantCulture;
        var taskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var costs = (await _service.ReadTaskCostsAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(c => c.TaskId);
        var tasksByUid = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var mpp = LaborCostMath.MppByRoot(project, tasksByUid);

        // Project Operations por tarea: msdyn_plannedcost; las partes se suman en la original; solo hojas.
        var po = new Dictionary<int, decimal>();
        var rootByTask = new Dictionary<Guid, int>();
        foreach (var t in taskPlan.Tasks.Where(t => t.Source.LinkLimitBridge is null && !t.Source.IsSummary))
            if (costs.TryGetValue(t.TaskId, out var c))
            {
                var root = LaborCostMath.Root(tasksByUid, t.Source.UniqueId);
                rootByTask[t.TaskId] = root;
                po[root] = po.GetValueOrDefault(root) + c.PlannedCost;
            }
        decimal adjustTotal = 0m;
        if (_adjust is not null)
            foreach (var l in await _adjust.ReadAdjustLinesAsync(projectId, ct).ConfigureAwait(false))
                if (l.TaskId is { } tid && rootByTask.TryGetValue(tid, out var r))
                {
                    po[r] = po.GetValueOrDefault(r) + (l.Amount ?? 0m);
                    adjustTotal += l.Amount ?? 0m;
                }

        var rows = mpp.Keys.Union(po.Keys).Select(uid => (Uid: uid, Name: tasksByUid.TryGetValue(uid, out var t) ? t.Name : null, Mpp: mpp.GetValueOrDefault(uid), Po: po.GetValueOrDefault(uid)))
            .Select(x => (x.Uid, x.Name, x.Mpp, x.Po, Diff: x.Po - x.Mpp)).ToList();
        var different = rows.Where(x => Math.Abs(x.Diff) > 0.01m).ToList();
        _out.WriteLine();
        _out.WriteLine(_adjust is null
            ? "[LaborCosts validation] MPP labor cost per task vs msdyn_plannedcost (leaf tasks; msdyn_plannedcost does not include msdyn_plannedmaterialcost: checked with the I-9016 materials)"
            : $"[LaborCosts validation] MPP labor cost per task vs msdyn_plannedcost + \"{LaborAdjustPlanner.Description}\" lines (leaf tasks; adjustment lines {adjustTotal.ToString("0.00", inv)})");
        _out.WriteLine($"      Tasks compared        : {rows.Count}");
        _out.WriteLine($"      MPP total             : {rows.Sum(x => x.Mpp).ToString("0.00", inv)}");
        _out.WriteLine($"      Project Operations    : {rows.Sum(x => x.Po).ToString("0.00", inv)}");
        _out.WriteLine($"      Difference            : {rows.Sum(x => x.Diff).ToString("0.00", inv)}");
        _out.WriteLine($"      With difference > 0.01: {different.Count}");
        foreach (var x in different.OrderByDescending(x => Math.Abs(x.Diff)).Take(10))
            _out.WriteLine($"         task {x.Uid,-8} {(x.Name ?? string.Empty).PadRight(40)[..40]} MPP {x.Mpp.ToString("0.00", inv),10}  PO {x.Po.ToString("0.00", inv),10}  diff {x.Diff.ToString("0.00", inv),10}");
        if (rows.Sum(x => x.Po) == 0m && rows.Sum(x => x.Mpp) != 0m)
            _out.WriteLine("      WARNING: Project Operations shows no planned cost; the work (effort) of the assignments is needed (--work true) and the team members need their profile.");
    }
}

public sealed class DataverseLaborCostService : ILaborCostService
{
    private const int CostEntity = 192350000;
    private const int Module = 192350000;
    private const int PriceCalculationPricePerUnit = 192350000;
    private readonly DataverseClient _client;

    private readonly TextWriter _log;

    public DataverseLaborCostService(DataverseClient client, TextWriter? log = null)
    {
        _client = client;
        _log = log ?? Console.Out;
    }

    private void WarnDuplicates(string what, string name, IEnumerable<Guid?> ids, Guid? used)
        => _log.WriteLine($"      WARNING: there are {ids.Count()} {what} named '{name}' ({string.Join(", ", ids.Select(x => x?.ToString("D")))}); using the oldest by createdon ({used:D}).");

    private static string Quote(string value) => Uri.EscapeDataString($"'{value.Replace("'", "''")}'");
    private static Guid? G(JsonNode? n, string key) => Guid.TryParse(n?[key]?.GetValue<string>(), out var g) ? g : null;

    public async Task<LaborEnvironment> ReadEnvironmentAsync(CancellationToken ct)
    {
        var uoms = await _client.GetAsync($"uoms?$select=uomid,_uomscheduleid_value&$filter=name eq {Quote("Hour")}", ct).ConfigureAwait(false);
        foreach (var uom in uoms["value"] as JsonArray ?? [])
        {
            var scheduleId = G(uom, "_uomscheduleid_value");
            if (G(uom, "uomid") is not { } uomId || scheduleId is not { } schedule) continue;
            var s = await _client.GetAsync($"uomschedules({schedule:D})?$select=name", ct).ConfigureAwait(false);
            if (s["name"]?.GetValue<string>() != "Time") continue;
            var currencies = await _client.GetAsync($"transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq {Quote("EUR")}", ct).ConfigureAwait(false);
            var currency = G((currencies["value"] as JsonArray)?.FirstOrDefault(), "transactioncurrencyid")
                ?? throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", "No existe la moneda EUR en el entorno.");
            return new LaborEnvironment(uomId, schedule, currency);
        }
        throw new CalendarImportException(ImportExitCodes.Resources, "LaborCosts", "No se encuentra la unidad 'Hour' del grupo de unidades 'Time'.");
    }

    public async Task<ExistingPriceList?> FindListAsync(string name, CancellationToken ct)
    {
        var r = await _client.GetAsync($"pricelevels?$select=pricelevelid,name,msdyn_entity,msdyn_begindate,msdyn_enddate,createdon&$filter=name eq {Quote(name)}&$orderby=createdon asc", ct).ConfigureAwait(false);
        var items = r["value"] as JsonArray ?? [];
        var i = items.FirstOrDefault();
        if (items.Count > 1) WarnDuplicates("price lists", name, items.Select(x => G(x, "pricelevelid")), G(i, "pricelevelid"));
        return i is null || G(i, "pricelevelid") is not { } id
            ? null
            : new ExistingPriceList(id, name, i["msdyn_entity"]?.GetValue<int>(), i["msdyn_begindate"]?.GetValue<string>(), i["msdyn_enddate"]?.GetValue<string>());
    }

    public async Task CreateListAsync(Guid id, string name, int year, LaborEnvironment env, CancellationToken ct)
        => await _client.PostActionAsync("pricelevels", new JsonObject
        {
            ["pricelevelid"] = id.ToString("D"),
            ["name"] = name,
            ["msdyn_entity"] = CostEntity,
            ["msdyn_module"] = Module,
            ["msdyn_begindate"] = $"{year}-01-01",
            ["msdyn_enddate"] = $"{year}-12-31",
            ["begindate"] = $"{year - 1}-12-31T23:00:00Z",
            ["enddate"] = $"{year}-12-30T23:00:00Z",
            ["utcconversiontimezonecode"] = 105,
            ["msdyn_TimeUnit@odata.bind"] = $"/uoms({env.HourUnitId:D})",
            ["transactioncurrencyid@odata.bind"] = $"/transactioncurrencies({env.CurrencyId:D})"
        }, ct).ConfigureAwait(false);

    public async Task<bool> IsAssociatedAsync(Guid unitId, Guid listId, CancellationToken ct)
    {
        var r = await _client.GetAsync($"msdyn_organizationalunits({unitId:D})/msdyn_organizationalunit_pricelevel?$select=pricelevelid&$filter=pricelevelid eq {listId:D}", ct).ConfigureAwait(false);
        return (r["value"] as JsonArray)?.Count > 0;
    }

    public async Task AssociateAsync(Guid unitId, Guid listId, CancellationToken ct)
        => await _client.PostActionAsync($"msdyn_organizationalunits({unitId:D})/msdyn_organizationalunit_pricelevel/$ref",
            new JsonObject { ["@odata.id"] = $"{_client.ApiBase}pricelevels({listId:D})" }, ct).ConfigureAwait(false);

    public async Task<Guid?> FindProfileAsync(string name, CancellationToken ct)
    {
        var r = await _client.GetAsync($"axz_mppcostrates?$select=axz_mppcostrateid,createdon&$filter=axz_name eq {Quote(name)}&$orderby=createdon asc", ct).ConfigureAwait(false);
        var items = r["value"] as JsonArray ?? [];
        var used = G(items.FirstOrDefault(), "axz_mppcostrateid");
        if (items.Count > 1) WarnDuplicates("axz_mppcostrate profiles", name, items.Select(x => G(x, "axz_mppcostrateid")), used);
        return used;
    }

    public async Task CreateProfileAsync(Guid id, string name, CancellationToken ct)
        => await _client.PostActionAsync("axz_mppcostrates", new JsonObject { ["axz_mppcostrateid"] = id.ToString("D"), ["axz_name"] = name }, ct).ConfigureAwait(false);

    public async Task<IReadOnlyList<ExistingCostLine>> ReadLinesAsync(Guid listId, CancellationToken ct)
    {
        var r = await _client.GetAsync(
            "msdyn_resourcecategorypricelevels?$select=msdyn_resourcecategorypricelevelid,msdyn_price,_msdyn_resourcecategory_value,_msdyn_organizationalunit_value,_msdyn_unit_value,_axz_mppcostrateid_value"
            + $"&$filter=_msdyn_pricelist_value eq {listId:D}&$top=5000", ct).ConfigureAwait(false);
        var list = new List<ExistingCostLine>();
        foreach (var i in r["value"] as JsonArray ?? [])
            if (G(i, "msdyn_resourcecategorypricelevelid") is { } id)
                list.Add(new ExistingCostLine(id, ToDecimal(i!["msdyn_price"]), G(i, "_msdyn_resourcecategory_value"), G(i, "_msdyn_organizationalunit_value"), G(i, "_msdyn_unit_value"), G(i, "_axz_mppcostrateid_value")));
        return list;
    }

    public async Task CreateLineAsync(Guid id, Guid listId, Guid roleId, Guid unitId, Guid profileId, decimal price, LaborEnvironment env, CancellationToken ct)
        => await _client.PostActionAsync("msdyn_resourcecategorypricelevels", new JsonObject
        {
            ["msdyn_resourcecategorypricelevelid"] = id.ToString("D"),
            ["msdyn_PriceList@odata.bind"] = $"/pricelevels({listId:D})",
            ["msdyn_ResourceCategory@odata.bind"] = $"/bookableresourcecategories({roleId:D})",
            ["msdyn_organizationalunit@odata.bind"] = $"/msdyn_organizationalunits({unitId:D})",
            ["msdyn_Unit@odata.bind"] = $"/uoms({env.HourUnitId:D})",
            ["msdyn_UnitSchedule@odata.bind"] = $"/uomschedules({env.TimeScheduleId:D})",
            ["msdyn_PrimaryUnit@odata.bind"] = $"/uoms({env.HourUnitId:D})",
            ["transactioncurrencyid@odata.bind"] = $"/transactioncurrencies({env.CurrencyId:D})",
            ["axz_mppcostrateid@odata.bind"] = $"/axz_mppcostrates({profileId:D})",
            ["msdyn_pricecalculation"] = PriceCalculationPricePerUnit,
            ["msdyn_price"] = price,
            ["msdyn_priceinprimaryunit"] = price
        }, ct).ConfigureAwait(false);

    public async Task<IReadOnlyList<LaborTaskCost>> ReadTaskCostsAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var r = await _client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid,msdyn_plannedcost,msdyn_plannedmaterialcost,msdyn_plannedexpensecost&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var list = new List<LaborTaskCost>();
        foreach (var i in r["value"] as JsonArray ?? [])
            if (G(i, "msdyn_projecttaskid") is { } id)
                list.Add(new LaborTaskCost(id, ToDecimal(i!["msdyn_plannedcost"]) ?? 0m, ToDecimal(i["msdyn_plannedmaterialcost"]) ?? 0m, ToDecimal(i["msdyn_plannedexpensecost"]) ?? 0m));
        return list;
    }

    private static decimal? ToDecimal(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : null) : null;
}
