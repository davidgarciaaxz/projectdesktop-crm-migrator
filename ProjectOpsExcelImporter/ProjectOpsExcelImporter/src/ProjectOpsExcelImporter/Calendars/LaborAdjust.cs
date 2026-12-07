using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [LaborAdjust] (--labor-adjust true): Project Operations reparte el esfuerzo de una tarea a partes iguales entre sus asignaciones y el coste
// de trabajo (msdyn_plannedcost) puede diferir del MPP. La diferencia por tarea hoja se corrige con líneas de estimación de coste de clasificación
// Expense (una por tarea y mes, repartida por las horas planificadas de Project Operations). No toca horas ni msdyn_plannedcost.

/// <summary>Month es la clave del período de la línea según la granularidad: yyyy-MM (Month), yyyy (Year) o "task" (Task).</summary>
public sealed record LaborAdjustLine(Guid LineId, Guid TaskId, string Month, DateTime LocalDate, decimal Amount);

public sealed record LaborAdjustTask(int RootUid, string? Name, decimal Mpp, decimal Po, decimal Diff, IReadOnlyList<LaborAdjustLine> Lines, string? Note);

public sealed record LaborAdjustPlan(IReadOnlyList<LaborAdjustTask> Tasks, int TasksCompared, decimal MppTotal, decimal PoTotal);

public sealed record PlannedWorkSlice(Guid TaskId, DateTime LocalStart, decimal Hours);

public sealed record ExistingAdjustLine(Guid Id, Guid? TaskId, decimal? Amount, Guid? PairedSalesLineId);

public interface ILaborAdjustService
{
    Task<MaterialEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Tramos de msdyn_plannedwork de todas las asignaciones del proyecto (inicio en hora local del proyecto).</summary>
    Task<IReadOnlyList<PlannedWorkSlice>> ReadPlannedWorkAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Líneas de coste "Ajuste reparto MO MPP" (Expense) del proyecto; no incluye las líneas de venta emparejadas ni ninguna otra.</summary>
    Task<IReadOnlyList<ExistingAdjustLine>> ReadAdjustLinesAsync(Guid projectId, CancellationToken cancellationToken);
    Task CreateLineAsync(Guid projectId, MaterialEnvironment environment, LaborAdjustLine line, CancellationToken cancellationToken);
    Task UpdateLineAmountAsync(Guid lineId, decimal amount, CancellationToken cancellationToken);
    Task<decimal?> ReadLineAmountAsync(Guid lineId, CancellationToken cancellationToken);
    /// <summary>Borra la línea de coste y, si no se ha borrado sola, su línea de venta emparejada. Devuelve cuántas líneas de venta se han borrado aparte.</summary>
    Task<int> DeleteLineAsync(ExistingAdjustLine line, CancellationToken cancellationToken);
}

/// <summary>Coste de trabajo del MPP por tarea raíz (las partes de Split se agrupan en la tarea original; una vez por asignación original).</summary>
public static class LaborCostMath
{
    public static int Root(IReadOnlyDictionary<int, MppTask> tasksByUid, int uid)
        => tasksByUid.TryGetValue(uid, out var t) && t.DurationLimitSplit?.StartsWith("part", StringComparison.Ordinal) == true ? t.ParentUniqueId : uid;

    public static Dictionary<int, decimal> MppByRoot(MppProject project, IReadOnlyDictionary<int, MppTask> tasksByUid)
    {
        var workResources = project.Resources.Where(r => string.Equals(r.Type, "Work", StringComparison.OrdinalIgnoreCase)).Select(r => r.UniqueId).ToHashSet();
        var mpp = new Dictionary<int, decimal>();
        foreach (var g in project.ResourceAssignments.GroupBy(a => a.OriginalUniqueId ?? a.UniqueId))
        {
            var a = g.First();
            if (a.ResourceUniqueId is not { } ru || !workResources.Contains(ru) || a.TaskUniqueId is not { } tu) continue;
            var root = Root(tasksByUid, tu);
            mpp[root] = mpp.GetValueOrDefault(root) + (a.Cost ?? 0m);
        }
        return mpp;
    }
}

/// <summary>Valores de CalendarImport.LaborAdjustGranularity: una línea de ajuste por tarea y mes, por tarea y año natural, o una sola por tarea.</summary>
public static class LaborAdjustGranularity
{
    public const string Month = "Month";
    public const string Year = "Year";
    public const string Task = "Task";
    public static readonly string[] All = [Month, Year, Task];

    public static string Normalize(string? value)
        => All.FirstOrDefault(v => string.Equals(v, value?.Trim(), StringComparison.OrdinalIgnoreCase))
           ?? throw new ArgumentException($"LaborAdjustGranularity '{value}' no válido. Valores: {string.Join(", ", All)}.");
}

public static class LaborAdjustPlanner
{
    public const string Description = "Ajuste reparto MO MPP";
    public const int ExpenseClassification = 192350001;
    public const decimal Threshold = 0.01m;

    /// <summary>
    /// Id determinista de la línea. Con Month conserva la fórmula original (las líneas ya creadas siguen valiendo); con Year y Task la granularidad
    /// forma parte del id: al cambiar de granularidad las líneas anteriores dejan de coincidir y se borran como obsoletas.
    /// </summary>
    public static Guid LineId(Guid projectId, Guid taskId, string key, string granularity = LaborAdjustGranularity.Month)
        => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, string.Equals(granularity, LaborAdjustGranularity.Month, StringComparison.OrdinalIgnoreCase)
            ? $"{projectId:D}:{taskId:D}:{key}:labor-adjust"
            : $"{projectId:D}:{taskId:D}:{key}:{granularity.ToLowerInvariant()}:labor-adjust");

    public static string PeriodKey(DateTime localStart, string granularity) => granularity switch
    {
        LaborAdjustGranularity.Month => localStart.ToString("yyyy-MM", CultureInfo.InvariantCulture),
        LaborAdjustGranularity.Year => localStart.ToString("yyyy", CultureInfo.InvariantCulture),
        _ => "task"
    };

    private static DateTime PeriodStart(string key, string granularity) => granularity switch
    {
        LaborAdjustGranularity.Month => DateTime.ParseExact(key + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture),
        LaborAdjustGranularity.Year => new DateTime(int.Parse(key, CultureInfo.InvariantCulture), 1, 1),
        _ => DateTime.MinValue
    };

    public static LaborAdjustPlan Build(MppProject project, TaskPlan taskPlan, IReadOnlyList<LaborTaskCost> costs, IReadOnlyList<PlannedWorkSlice> slices,
        Guid projectId, string granularity = LaborAdjustGranularity.Year)
    {
        granularity = LaborAdjustGranularity.Normalize(granularity);
        var inv = CultureInfo.InvariantCulture;
        var costByTask = costs.GroupBy(c => c.TaskId).ToDictionary(g => g.Key, g => g.First().PlannedCost);
        var tasksByUid = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var mpp = LaborCostMath.MppByRoot(project, tasksByUid);
        var slicesByTask = slices.Where(s => s.Hours > 0m).ToLookup(s => s.TaskId);
        var leafGroups = taskPlan.Tasks.Where(t => t.Source.LinkLimitBridge is null && !t.Source.IsSummary && costByTask.ContainsKey(t.TaskId))
            .GroupBy(t => LaborCostMath.Root(tasksByUid, t.Source.UniqueId)).OrderBy(g => g.Key);
        var tasks = new List<LaborAdjustTask>();
        decimal mppTotal = 0m, poTotal = 0m;
        var compared = 0;
        foreach (var group in leafGroups)
        {
            if (!mpp.TryGetValue(group.Key, out var mppRaw)) continue;
            var parts = group.OrderBy(t => t.Source.UniqueId).ToList();
            var po = parts.Sum(p => costByTask[p.TaskId]);
            var mppCost = Math.Round(mppRaw, 2, MidpointRounding.AwayFromZero);
            var diff = Math.Round(mppCost - po, 2, MidpointRounding.AwayFromZero);
            compared++;
            mppTotal += mppCost;
            poTotal += po;
            if (Math.Abs(diff) <= Threshold) continue;
            var name = tasksByUid.TryGetValue(group.Key, out var task) ? task.Name : null;
            var work = parts.SelectMany(p => slicesByTask[p.TaskId]).ToList();
            if (work.Count == 0)
            {
                if (parts[0].Source.Start is not { } start)
                {
                    tasks.Add(new LaborAdjustTask(group.Key, name, mppCost, po, diff, [], "no planned work in Project Operations and no task start: no line"));
                    continue;
                }
                var key = PeriodKey(start, granularity);
                tasks.Add(new LaborAdjustTask(group.Key, name, mppCost, po, diff,
                    [new LaborAdjustLine(LineId(projectId, parts[0].TaskId, key, granularity), parts[0].TaskId, key, start.Date, diff)],
                    "no planned work in Project Operations: one line at the task start"));
                continue;
            }

            var taskStart = work.Min(s => s.LocalStart).Date;
            var totalHours = work.Sum(s => s.Hours);
            var months = work.GroupBy(s => PeriodKey(s.LocalStart, granularity)).OrderBy(g => g.Key, StringComparer.Ordinal).ToList();
            var lines = new List<LaborAdjustLine>();
            decimal assigned = 0m;
            for (var i = 0; i < months.Count; i++)
            {
                var m = months[i];
                var amount = i == months.Count - 1 ? diff - assigned : Math.Round(diff * m.Sum(s => s.Hours) / totalHours, 2, MidpointRounding.AwayFromZero);
                assigned += amount;
                if (amount == 0m) continue;
                var firstOfPeriod = PeriodStart(m.Key, granularity);
                var attach = m.GroupBy(s => s.TaskId).OrderByDescending(x => x.Sum(s => s.Hours)).ThenBy(x => parts.FindIndex(p => p.TaskId == x.Key)).First().Key;
                var lineDate = taskStart > firstOfPeriod ? taskStart : firstOfPeriod;
                lines.Add(new LaborAdjustLine(LineId(projectId, attach, m.Key, granularity), attach, m.Key, lineDate, amount));
            }
            tasks.Add(new LaborAdjustTask(group.Key, name, mppCost, po, diff, lines, null));
        }
        return new LaborAdjustPlan(tasks, compared, mppTotal, poTotal);
    }
}

public sealed record LaborAdjustSummary(
    int Tasks, int Created, int Reused, int Updated, int Recreated, int Deleted, int PairedDeleted, decimal AdjustTotal, int Unbalanced);

public sealed class ProjectLaborAdjustImporter
{
    private const decimal Tolerance = 0.005m;
    private readonly ILaborAdjustService _adjust;
    private readonly ILaborCostService _labor;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;

    public ProjectLaborAdjustImporter(ILaborAdjustService adjust, ILaborCostService labor, CalendarImportSettings settings, TextWriter output)
    {
        _adjust = adjust;
        _labor = labor;
        _settings = settings;
        _out = output;
    }

    public async Task<LaborAdjustSummary?> RunAsync(Guid projectId, MppProject project, bool dryRun, CancellationToken ct)
    {
        var inv = CultureInfo.InvariantCulture;
        var taskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var costs = await _labor.ReadTaskCostsAsync(projectId, ct).ConfigureAwait(false);
        if (costs.Count == 0)
        {
            Line("WARNING", "Project Operations returned no tasks for the project: nothing adjusted (and nothing deleted)");
            return null;
        }
        var slices = await _adjust.ReadPlannedWorkAsync(projectId, ct).ConfigureAwait(false);
        var granularity = LaborAdjustGranularity.Normalize(_settings.LaborAdjustGranularity);
        var period = granularity == LaborAdjustGranularity.Month ? "month" : granularity == LaborAdjustGranularity.Year ? "calendar year" : "task";
        Line("Granularity", $"{granularity} (one line per task and {period})");
        var plan = LaborAdjustPlanner.Build(project, taskPlan, costs, slices, projectId, granularity);
        var env = await _adjust.ReadEnvironmentAsync(projectId, ct).ConfigureAwait(false);
        var existing = (await _adjust.ReadAdjustLinesAsync(projectId, ct).ConfigureAwait(false)).GroupBy(l => l.Id).ToDictionary(g => g.Key, g => g.First());
        var plannedIds = plan.Tasks.SelectMany(t => t.Lines).Select(l => l.LineId).ToHashSet();
        var selectedTaskIds = taskPlan.Tasks.Select(t => t.TaskId).ToHashSet();

        int created = 0, reused = 0, updated = 0, recreated = 0, deleted = 0, pairedDeleted = 0, unbalanced = 0;
        _out.WriteLine();
        foreach (var t in plan.Tasks)
        {
            var results = new List<string>();
            foreach (var l in t.Lines)
            {
                string result;
                if (existing.TryGetValue(l.LineId, out var found))
                {
                    if (found.Amount is { } a && Math.Abs(a - l.Amount) <= Tolerance) { result = "Reused"; reused++; }
                    else if (dryRun) { result = $"Would update (existing {found.Amount?.ToString("0.00", inv) ?? "-"})"; updated++; }
                    else
                    {
                        var ok = false;
                        try
                        {
                            await _adjust.UpdateLineAmountAsync(l.LineId, l.Amount, ct).ConfigureAwait(false);
                            ok = await _adjust.ReadLineAmountAsync(l.LineId, ct).ConfigureAwait(false) is { } after && Math.Abs(after - l.Amount) <= Tolerance;
                        }
                        catch (HttpRequestException) { }
                        if (ok) { result = "Updated"; updated++; }
                        else
                        {
                            pairedDeleted += await _adjust.DeleteLineAsync(found, ct).ConfigureAwait(false);
                            await _adjust.CreateLineAsync(projectId, env, l, ct).ConfigureAwait(false);
                            result = "Recreated (the amount could not be updated)";
                            recreated++;
                        }
                    }
                }
                else
                {
                    if (!dryRun) await _adjust.CreateLineAsync(projectId, env, l, ct).ConfigureAwait(false);
                    result = dryRun ? "Would create" : "Created";
                    created++;
                }
                results.Add($"{l.Month}: {l.Amount.ToString("0.00", inv)} [{result}]");
            }

            var linesTotal = t.Lines.Sum(l => l.Amount);
            var balanced = t.Note is null && Math.Abs(t.Diff - linesTotal) <= LaborAdjustPlanner.Threshold;
            if (!balanced) unbalanced++;
            _out.WriteLine($"      Task {t.RootUid,-8} {Trim(t.Name)}: MPP {t.Mpp.ToString("0.00", inv)}  PO {t.Po.ToString("0.00", inv)}  adjustment {t.Diff.ToString("0.00", inv)}");
            _out.WriteLine($"         lines {t.Lines.Count}: {(results.Count == 0 ? "-" : string.Join("; ", results))}");
            if (t.Note is not null) _out.WriteLine($"         NOTE: {t.Note}");
        }

        // Líneas de ajuste de tareas del plan que ya no aplican (mes sin importe, tarea sin diferencia, otra tarea de la parte...).
        foreach (var stale in existing.Values.Where(l => !plannedIds.Contains(l.Id) && l.TaskId is { } tid && selectedTaskIds.Contains(tid)))
        {
            if (!dryRun) pairedDeleted += await _adjust.DeleteLineAsync(stale, ct).ConfigureAwait(false);
            deleted++;
            _out.WriteLine($"      Stale adjustment line {stale.Id:D} (task {stale.TaskId:D}, amount {stale.Amount?.ToString("0.00", inv) ?? "-"}) [{(dryRun ? "Would delete" : "Deleted")}]");
        }

        var adjustTotal = plan.Tasks.Sum(t => t.Lines.Sum(l => l.Amount));
        _out.WriteLine();
        _out.WriteLine("[LaborAdjust summary]");
        Line("Leaf tasks compared", plan.TasksCompared.ToString(inv));
        Line("Tasks adjusted", plan.Tasks.Count(t => t.Lines.Count > 0).ToString(inv));
        Line(dryRun ? "Would create" : "Created", created.ToString(inv));
        Line("Reused (same amount)", reused.ToString(inv));
        Line(dryRun ? "Would update" : "Updated", updated.ToString(inv));
        Line("Recreated (update refused)", recreated.ToString(inv));
        Line(dryRun ? "Would delete (stale)" : "Deleted (stale)", deleted.ToString(inv));
        Line("Paired sales lines deleted", pairedDeleted.ToString(inv));
        Line("Adjustment total", adjustTotal.ToString("0.00", inv));
        Line("MPP total", plan.MppTotal.ToString("0.00", inv));
        Line("PO + adjustment", $"{plan.PoTotal.ToString("0.00", inv)} + {adjustTotal.ToString("0.00", inv)} = {(plan.PoTotal + adjustTotal).ToString("0.00", inv)}");
        Line("Tasks not balanced", unbalanced.ToString(inv));
        foreach (var t in plan.Tasks.Where(t => t.Note is not null || Math.Abs(t.Diff - t.Lines.Sum(l => l.Amount)) > LaborAdjustPlanner.Threshold).Take(10))
            Line("  not balanced", $"task {t.RootUid} diff {t.Diff.ToString("0.00", inv)}, lines {t.Lines.Sum(l => l.Amount).ToString("0.00", inv)}: {t.Note}");
        return new LaborAdjustSummary(plan.Tasks.Count(t => t.Lines.Count > 0), created, reused, updated, recreated, deleted, pairedDeleted, adjustTotal, unbalanced);
    }

    private static string Trim(string? name) => (name ?? string.Empty).Length <= 40 ? name ?? string.Empty : name![..37] + "...";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-28}: {value}");
}

/// <summary>labor-adjust-remove: borra las líneas "Ajuste reparto MO MPP" (Expense) del proyecto. Sin execute solo informa.</summary>
public static class LaborAdjustRemover
{
    public static async Task<int> RunAsync(ILaborAdjustService service, Guid projectId, bool execute, TextWriter o, CancellationToken ct)
    {
        var inv = CultureInfo.InvariantCulture;
        var lines = await service.ReadAdjustLinesAsync(projectId, ct).ConfigureAwait(false);
        o.WriteLine($"Project {projectId:D}: {lines.Count} lines \"{LaborAdjustPlanner.Description}\" (Expense), amount {lines.Sum(l => l.Amount ?? 0m).ToString("0.00", inv)}");
        if (!execute) { o.WriteLine("Dry-run: nothing deleted (use --execute true)."); return 0; }
        var pairedDeleted = 0;
        foreach (var l in lines) pairedDeleted += await service.DeleteLineAsync(l, ct).ConfigureAwait(false);
        var left = await service.ReadAdjustLinesAsync(projectId, ct).ConfigureAwait(false);
        o.WriteLine($"Deleted {lines.Count - left.Count} lines (paired sales lines deleted separately: {pairedDeleted}); remaining {left.Count}.");
        return left.Count == 0 ? 0 : 2;
    }
}

public sealed class DataverseLaborAdjustService : ILaborAdjustService
{
    private const int CostTransactionType = 192350000;
    private const int BillingTypeNonChargeable = 192350001;
    private const int MadridTimeZoneCode = 105;
    private static readonly Regex DatePattern = new(@"/Date\((-?\d+)\)/", RegexOptions.Compiled);
    private readonly DataverseClient _client;
    private readonly DataverseMaterialEstimateService _estimates;

    public DataverseLaborAdjustService(DataverseClient client, CalendarImportSettings settings)
    {
        _client = client;
        _estimates = new DataverseMaterialEstimateService(client, settings);
    }

    public Task<MaterialEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken ct) => _estimates.ReadEnvironmentAsync(projectId, ct);

    public async Task<IReadOnlyList<PlannedWorkSlice>> ReadPlannedWorkAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_projectid_value eq {projectId:D}");
        var list = new List<PlannedWorkSlice>();
        foreach (var item in await GetAllAsync($"msdyn_resourceassignments?$select=_msdyn_taskid_value,msdyn_plannedwork&$filter={filter}", ct).ConfigureAwait(false))
        {
            if (!Guid.TryParse(item["_msdyn_taskid_value"]?.GetValue<string>(), out var taskId)) continue;
            if (item["msdyn_plannedwork"]?.GetValue<string>() is not { Length: > 0 } json || JsonNode.Parse(json) is not JsonArray slices) continue;
            foreach (var s in slices)
            {
                var m = DatePattern.Match(s?["Start"]?.GetValue<string>() ?? string.Empty);
                if (!m.Success || s?["Hours"] is not JsonValue h || !h.TryGetValue<decimal>(out var hours)) continue;
                var utc = DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)).UtcDateTime, DateTimeKind.Utc);
                list.Add(new PlannedWorkSlice(taskId, TimeZoneHelper.ConvertUtcToLocal(utc, MadridTimeZoneCode), hours));
            }
        }
        return list;
    }

    public async Task<IReadOnlyList<ExistingAdjustLine>> ReadAdjustLinesAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString(
            $"_msdyn_project_value eq {projectId:D} and msdyn_transactiontypecode eq {CostTransactionType} "
            + $"and msdyn_transactionclassification eq {LaborAdjustPlanner.ExpenseClassification} and msdyn_writeinproductdescription eq '{LaborAdjustPlanner.Description}'");
        var list = new List<ExistingAdjustLine>();
        foreach (var item in await GetAllAsync(
            $"msdyn_estimatelines?$select=msdyn_estimatelineid,msdyn_amount,_msdyn_task_value,_msdyn_pairedsalesline_value&$filter={filter}", ct).ConfigureAwait(false))
            if (Guid.TryParse(item["msdyn_estimatelineid"]?.GetValue<string>(), out var id))
                list.Add(new ExistingAdjustLine(id, GuidOf(item, "_msdyn_task_value"), ToDecimal(item["msdyn_amount"]), GuidOf(item, "_msdyn_pairedsalesline_value")));
        return list;
    }

    public async Task CreateLineAsync(Guid projectId, MaterialEnvironment env, LaborAdjustLine line, CancellationToken ct)
    {
        var utc = TimeZoneHelper.ConvertMppToUtc(line.LocalDate.Date, MadridTimeZoneCode).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var body = new JsonObject
        {
            ["msdyn_estimatelineid"] = line.LineId.ToString("D"),
            ["msdyn_transactiontypecode"] = CostTransactionType,
            ["msdyn_transactionclassification"] = LaborAdjustPlanner.ExpenseClassification,
            ["msdyn_isproductoverridden"] = true,
            ["msdyn_writeinproductdescription"] = LaborAdjustPlanner.Description,
            ["msdyn_quantity"] = 1,
            ["msdyn_price"] = line.Amount,
            ["msdyn_amount"] = line.Amount,
            ["msdyn_startdatetime"] = utc,
            ["msdyn_enddatetime"] = utc,
            ["msdyn_accountingdate"] = utc,
            ["msdyn_billingtype"] = BillingTypeNonChargeable,
            ["msdyn_Task@odata.bind"] = $"/msdyn_projecttasks({line.TaskId:D})",
            ["msdyn_Project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_Estimate@odata.bind"] = $"/msdyn_estimates({env.EstimateId:D})",
            ["msdyn_Unit@odata.bind"] = $"/uoms({env.UnitId:D})",
            ["msdyn_UnitSchedule@odata.bind"] = $"/uomschedules({env.UnitScheduleId:D})",
            ["msdyn_ResourceOrganizationalUnitId@odata.bind"] = $"/msdyn_organizationalunits({env.OrganizationalUnitId:D})"
        };
        await _client.PostActionAsync("msdyn_estimatelines", body, ct).ConfigureAwait(false);
    }

    public Task UpdateLineAmountAsync(Guid lineId, decimal amount, CancellationToken ct)
        => _client.PatchAsync($"msdyn_estimatelines({lineId:D})", new JsonObject { ["msdyn_price"] = amount, ["msdyn_amount"] = amount }, ct);

    public async Task<decimal?> ReadLineAmountAsync(Guid lineId, CancellationToken ct)
        => ToDecimal((await _client.GetAsync($"msdyn_estimatelines({lineId:D})?$select=msdyn_amount", ct).ConfigureAwait(false))["msdyn_amount"]);

    public async Task<int> DeleteLineAsync(ExistingAdjustLine line, CancellationToken ct)
    {
        await _client.DeleteAsync($"msdyn_estimatelines({line.Id:D})", ct).ConfigureAwait(false);
        if (line.PairedSalesLineId is not { } paired || _client.IsDryRun) return 0;
        var still = await _client.GetAsync($"msdyn_estimatelines?$select=msdyn_estimatelineid&$filter=msdyn_estimatelineid eq {paired:D}", ct).ConfigureAwait(false);
        if ((still["value"] as JsonArray)?.Count is not > 0) return 0;
        await _client.DeleteAsync($"msdyn_estimatelines({paired:D})", ct).ConfigureAwait(false);
        return 1;
    }

    /// <summary>GET con paginación: sigue @odata.nextLink hasta el final.</summary>
    private async Task<List<JsonNode>> GetAllAsync(string relativeUrl, CancellationToken ct)
    {
        var all = new List<JsonNode>();
        string? url = relativeUrl;
        while (url is not null)
        {
            var page = await _client.GetAsync(url, ct).ConfigureAwait(false);
            foreach (var item in page["value"] as JsonArray ?? []) if (item is not null) all.Add(item);
            var next = page["@odata.nextLink"]?.GetValue<string>();
            url = next is null ? null : next.StartsWith(_client.ApiBase, StringComparison.OrdinalIgnoreCase) ? next[_client.ApiBase.Length..] : next;
        }
        return all;
    }

    private static Guid? GuidOf(JsonNode n, string key) => Guid.TryParse(n[key]?.GetValue<string>(), out var g) ? g : null;

    private static decimal? ToDecimal(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : null) : null;
}
