using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [EVMbaseline] (--evmbaseline "<fichero>.evm-baseline.json"): importa la línea base del valor ganado generada desde el .mpp.
// Escribe, solo con metadatos y registros propios (axz_), una cabecera axz_projectbaseline, una axz_projecttaskbaseline por tarea hoja y una
// axz_projecttaskbaselineperiod por tarea y mes. No toca msdyn_* ni la planificación. Es idempotente: cabecera y tareas (inmutables por el plugin
// de inmutabilidad) se crean si faltan y, si existen, se reutilizan sin modificar; los meses sí se actualizan y borran.

public static class EvmEntities
{
    public const string Header = "axz_projectbaseline";
    public const string Task = "axz_projecttaskbaseline";
    public const string Period = "axz_projecttaskbaselineperiod";
}

public enum EvmCostBucket { None, Labor, Material, Expense }

public sealed record EvmTaskCosts(decimal Labor, decimal Material, decimal Expense);

/// <summary>Un mes de una tarea: esfuerzo, coste por tipo de recurso, coste fijo, residuo y total.</summary>
public sealed record EvmMonthRow(DateOnly PeriodStart, decimal Effort, decimal Labor, decimal Material, decimal Expense, decimal Fixed, decimal Residual, decimal Total);

public sealed record EvmHeaderPlan(
    string Name, int Number, DateTime? SavedOn, decimal ProjectCost, DateTime? Start, DateTime? Finish, int TaskCount, int AssignmentCount, string Description);

/// <summary>Registro a escribir: campos planos (JSON) y lookups (columna de lookup -> id del registro destino).</summary>
public sealed record EvmRecord(Guid Id, JsonObject Fields, IReadOnlyDictionary<string, Guid> Lookups);

/// <summary>Datos del entorno: divisa del proyecto y DateTimeBehavior de las columnas de fecha usadas ("entidad.columna" -> UserLocal, DateOnly o TimeZoneIndependent).</summary>
public sealed record EvmEnvironment(Guid? CurrencyId, IReadOnlyDictionary<string, string> DateBehaviors)
{
    public string BehaviorOf(string entity, string attribute) => DateBehaviors.GetValueOrDefault($"{entity}.{attribute}", EvmBaselineMapper.UserLocal);
}

public sealed record EvmPeriodRow(
    Guid Id, Guid TaskBaselineId, DateOnly PeriodStart, decimal Effort, decimal Labor, decimal Material, decimal Expense, decimal Fixed, decimal Residual, decimal Total);

/// <summary>Cabecera axz_projectbaseline existente del proyecto (columnas necesarias para decidir si se reutiliza y qué pasa a Superseded).</summary>
public sealed record EvmExistingHeader(Guid Id, string? Name, int? Source, int? MppNumber, int? BaselineNumber, int? Status, string? BaselineDate);

public enum EvmHeaderAction { Create, Reuse }

public sealed record EvmHeaderDecision(EvmHeaderAction Action, EvmExistingHeader? Existing);

/// <summary>Tarea axz_projecttaskbaseline existente de la cabecera (inmutable: solo se lee).</summary>
public sealed record EvmExistingTask(Guid Id, decimal TotalCost);

public sealed record EvmMatchedTask(EvmTask Task, EvmExistingTask Current)
{
    public bool HasDifference => Math.Abs(Current.TotalCost - Task.Bac) > EvmBaselineMapper.TaskCostTolerance;
}

/// <summary>Tareas del fichero: las que hay que crear y las que ya existen en la cabecera (algunas con diferencias de axz_totalcost).</summary>
public sealed record EvmTaskClassification(IReadOnlyList<EvmTask> ToCreate, IReadOnlyList<EvmMatchedTask> Existing)
{
    public IReadOnlyList<EvmMatchedTask> WithDifferences => Existing.Where(m => m.HasDifference).ToList();
}

public sealed record EvmBaselineSummary(
    int Number, bool HeaderCreated, int TasksCreated, int TasksExisting, int TasksWithDifferences, int TasksWithoutPoTask, int PeriodsCreated, int PeriodsUpdated,
    int PeriodsUnchanged, int PeriodsDeleted, int Superseded, int SupersedeBlocked, decimal? DataverseMonthsTotal, decimal PlannedMonthsTotal, decimal ControlTotal)
{
    public int PeriodsUpserted => PeriodsCreated + PeriodsUpdated;
    public decimal? Difference => DataverseMonthsTotal is { } total ? total - ControlTotal : null;
}

/// <summary>Lógica pura (sin Dataverse) de la fase: mapeos, reparto por tipo de recurso y mes, nombres y formatos de fecha.</summary>
public static class EvmBaselineMapper
{
    public const string UserLocal = "UserLocal";
    public const string DateOnlyBehavior = "DateOnly";
    public const string TimeZoneIndependent = "TimeZoneIndependent";
    public const string RomanceTimeZoneId = "Romance Standard Time";
    private const string FallbackTimeZoneId = "Europe/Madrid";

    /// <summary>axz_source = MPP Migration.</summary>
    public const int SourceMppMigration = 2;
    public const int StatusApproved = 4;
    public const int StatusSuperseded = 5;
    public const int EvMethodPhysicalPercent = 1;

    /// <summary>Diferencia máxima de axz_totalcost entre la tarea existente y bac del fichero para no considerarla "con diferencias".</summary>
    public const decimal TaskCostTolerance = 0.01m;
    /// <summary>Código de error del plugin de inmutabilidad de líneas base completadas ("La Project Baseline completada no se puede modificar.").</summary>
    public const string ImmutabilityErrorCode = "0x80040265";
    private const string ImmutabilityErrorText = "no se puede modificar";

    /// <summary>
    /// Valor del parámetro opcional "tag" con el que el plugin de líneas base permite crear, modificar o borrar axz_projecttaskbaselineperiod
    /// de una línea base bloqueada. Copia de BaselineLock.MaintenanceTag (no se referencia el proyecto del plugin). Nunca se envía en cabecera ni tareas.
    /// </summary>
    public const string BaselineMaintenanceTag = "axz-baseline-maintenance";

    /// <summary>Añade ?tag=BaselineMaintenanceTag a la URL solo si la entidad es axz_projecttaskbaselineperiod; cabecera y tareas quedan sin tag.</summary>
    public static string WithMaintenanceTag(string entity, string url)
        => entity.Equals(EvmEntities.Period, StringComparison.OrdinalIgnoreCase)
            ? $"{url}{(url.Contains('?') ? "&" : "?")}tag={Uri.EscapeDataString(BaselineMaintenanceTag)}"
            : url;

    /// <summary>
    /// Decide si la cabecera se crea o se reutiliza: coincide el axz_source (MPP Migration), el axz_mppbaselinenumber y, si savedOn no es null,
    /// el axz_baselinedate (al minuto, en UTC, convirtiendo savedOn igual que al escribirlo). Con savedOn null solo cuentan número y source.
    /// </summary>
    public static EvmHeaderDecision DecideHeader(IEnumerable<EvmExistingHeader> headers, int number, DateTime? savedOn, string dateBehavior)
    {
        var match = headers.FirstOrDefault(h => h.Source == SourceMppMigration && h.MppNumber == number
            && (savedOn is not { } saved || HeaderDateMatches(h.BaselineDate, saved, dateBehavior)));
        return match is null ? new EvmHeaderDecision(EvmHeaderAction.Create, null) : new EvmHeaderDecision(EvmHeaderAction.Reuse, match);
    }

    /// <summary>Compara, al minuto y en UTC, el axz_baselinedate leído de Dataverse con savedOn convertido igual que al escribirlo.</summary>
    public static bool HeaderDateMatches(string? existingRaw, DateTime savedOn, string dateBehavior)
        => existingRaw is not null && TryMinuteUtc(existingRaw, out var existing) && TryMinuteUtc(FormatDate(savedOn, dateBehavior), out var expected) && existing == expected;

    private static bool TryMinuteUtc(string raw, out DateTime minute)
    {
        if (DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed))
        {
            var utc = parsed.UtcDateTime;
            minute = new DateTime(utc.Year, utc.Month, utc.Day, utc.Hour, utc.Minute, 0, DateTimeKind.Utc);
            return true;
        }
        minute = default;
        return false;
    }

    /// <summary>Siguiente axz_baselinenumber del proyecto: máximo de las cabeceras existentes + 1 (1 si no hay).</summary>
    public static int NextBaselineNumber(IEnumerable<EvmExistingHeader> headers) => headers.Max(h => h.BaselineNumber) is { } max ? max + 1 : 1;

    /// <summary>Separa las tareas del fichero en "a crear" y "existentes" (por axz_sourceprojecttaskid); las existentes no se actualizan.</summary>
    public static EvmTaskClassification ClassifyTasks(IEnumerable<EvmTask> tasks, IReadOnlyDictionary<string, EvmExistingTask> existing)
    {
        var toCreate = new List<EvmTask>();
        var found = new List<EvmMatchedTask>();
        foreach (var t in tasks)
        {
            if (existing.TryGetValue(t.TaskUniqueId.ToString(CultureInfo.InvariantCulture), out var current)) found.Add(new EvmMatchedTask(t, current));
            else toCreate.Add(t);
        }
        return new EvmTaskClassification(toCreate, found);
    }

    /// <summary>
    /// Error del plugin de inmutabilidad de líneas base completadas: código 0x80040265 o, en un 400, el texto "no se puede modificar".
    /// Cualquier otro error no es de inmutabilidad y debe fallar.
    /// </summary>
    public static bool IsImmutabilityError(System.Net.HttpStatusCode? status, string? message)
    {
        if (string.IsNullOrEmpty(message)) return false;
        if (message.Contains(ImmutabilityErrorCode, StringComparison.OrdinalIgnoreCase)) return true;
        return status == System.Net.HttpStatusCode.BadRequest && message.Contains(ImmutabilityErrorText, StringComparison.OrdinalIgnoreCase);
    }

    public static TimeZoneInfo Zone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(RomanceTimeZoneId); }
        catch (TimeZoneNotFoundException) { return TimeZoneInfo.FindSystemTimeZoneById(FallbackTimeZoneId); }
    }

    /// <summary>Hora local del importador (Romance Standard Time) a partir de un instante UTC.</summary>
    public static DateTime LocalNow(DateTime utcNow) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc), Zone());

    public static decimal Round(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    /// <summary>Start = 1, Prorated = 2, End = 3 (opciones de axz_fixedcostaccrual). Otro valor o vacío: null (no se escribe).</summary>
    public static int? FixedCostAccrualCode(string? accrual) => accrual?.Trim().ToLowerInvariant() switch
    {
        "start" => 1,
        "prorated" => 2,
        "end" => 3,
        _ => null
    };

    /// <summary>Work -> mano de obra, Material -> material, Cost -> gasto. Otro tipo no se reparte.</summary>
    public static EvmCostBucket Bucket(string? resourceType) => resourceType?.Trim().ToLowerInvariant() switch
    {
        "work" => EvmCostBucket.Labor,
        "material" => EvmCostBucket.Material,
        "cost" => EvmCostBucket.Expense,
        _ => EvmCostBucket.None
    };

    /// <summary>"MPP LB{n} {savedOn:yyyy-MM-dd}"; sin fecha, "MPP LB{n}".</summary>
    public static string HeaderName(int number, DateTime? savedOn)
        => savedOn is { } date ? $"MPP LB{number} {date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}" : $"MPP LB{number}";

    /// <summary>Día 1 del mes de un periodo "yyyy-MM".</summary>
    public static DateOnly FirstDayOfMonth(string period)
        => DateOnly.TryParseExact(period + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)
            ? day
            : throw new InvalidDataException($"Periodo '{period}' no válido (se esperaba yyyy-MM).");

    /// <summary>Coste de línea base de la tarea por tipo de recurso (suma de baselineCost de sus asignaciones).</summary>
    public static EvmTaskCosts TaskCosts(EvmTask task)
    {
        decimal labor = 0m, material = 0m, expense = 0m;
        foreach (var a in task.Assignments)
            switch (Bucket(a.ResourceType))
            {
                case EvmCostBucket.Labor: labor += a.BaselineCost; break;
                case EvmCostBucket.Material: material += a.BaselineCost; break;
                case EvmCostBucket.Expense: expense += a.BaselineCost; break;
            }
        return new EvmTaskCosts(Round(labor), Round(material), Round(expense));
    }

    /// <summary>Asignaciones cuyo tipo de recurso no es Work, Material ni Cost (su coste no entra en el reparto por tipo).</summary>
    public static int UnknownTypeAssignments(EvmTask task) => task.Assignments.Count(a => Bucket(a.ResourceType) == EvmCostBucket.None);

    /// <summary>
    /// Un registro por mes de la tarea (unión de los meses de la tarea y de sus asignaciones), ordenado por mes. Esfuerzo, coste fijo, residuo y total salen
    /// de months[] de la tarea; el coste por tipo, de la suma de assignments[].months[].cost según el resourceType.
    /// </summary>
    public static List<EvmMonthRow> MonthRows(EvmTask task)
    {
        // 0 esfuerzo, 1 mano de obra, 2 material, 3 gasto, 4 fijo, 5 residuo, 6 total
        var months = new SortedDictionary<DateOnly, decimal[]>();
        decimal[] Of(string period) => months.TryGetValue(FirstDayOfMonth(period), out var acc) ? acc : months[FirstDayOfMonth(period)] = new decimal[7];
        foreach (var m in task.Months)
        {
            var acc = Of(m.Period);
            acc[0] += m.Work ?? 0m;
            acc[4] += m.FixedCost;
            acc[5] += m.ResidualCost;
            acc[6] += m.TotalCost;
        }
        foreach (var a in task.Assignments)
        {
            var index = Bucket(a.ResourceType) switch { EvmCostBucket.Labor => 1, EvmCostBucket.Material => 2, EvmCostBucket.Expense => 3, _ => 0 };
            foreach (var m in a.Months)
            {
                var acc = Of(m.Period);
                if (index > 0) acc[index] += m.Cost;
            }
        }
        return months.Select(p => new EvmMonthRow(p.Key, Round(p.Value[0]), Round(p.Value[1]), Round(p.Value[2]), Round(p.Value[3]),
            Round(p.Value[4]), Round(p.Value[5]), Round(p.Value[6]))).ToList();
    }

    /// <summary>Datos de la cabecera: nombre, fechas mínima y máxima de la línea base de las tareas, recuentos y descripción.</summary>
    public static EvmHeaderPlan HeaderPlan(EvmBaselineFile file)
    {
        var starts = file.Tasks.Where(t => t.BaselineStart is not null).Select(t => t.BaselineStart!.Value).ToList();
        var finishes = file.Tasks.Where(t => t.BaselineFinish is not null).Select(t => t.BaselineFinish!.Value).ToList();
        var number = file.EvBaseline.Number;
        return new EvmHeaderPlan(HeaderName(number, file.EvBaseline.SavedOn), number, file.EvBaseline.SavedOn, file.Controls.LeafTasksCost,
            starts.Count > 0 ? starts.Min() : null, finishes.Count > 0 ? finishes.Max() : null, file.Tasks.Count, file.Tasks.Sum(t => t.Assignments.Count),
            $"Importada de {file.SourceFile} ({file.EvBaseline.Selection})");
    }

    /// <summary>
    /// Texto de una fecha local del MPP según el DateTimeBehavior de la columna: DateOnly "yyyy-MM-dd"; TimeZoneIndependent "yyyy-MM-ddTHH:mm:ss" (tal cual);
    /// UserLocal, la hora local de Romance Standard Time convertida a UTC ("yyyy-MM-ddTHH:mm:ssZ").
    /// </summary>
    public static string FormatDate(DateTime local, string behavior)
    {
        var unspecified = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        if (behavior.Equals(DateOnlyBehavior, StringComparison.OrdinalIgnoreCase)) return unspecified.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (behavior.Equals(TimeZoneIndependent, StringComparison.OrdinalIgnoreCase)) return unspecified.ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture);
        var zone = Zone();
        if (zone.IsInvalidTime(unspecified)) unspecified = unspecified.AddHours(1);
        return TimeZoneInfo.ConvertTimeToUtc(unspecified, zone).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
    }

    /// <summary>Valor de axz_periodstart (día 1 del mes a las 00:00) según el DateTimeBehavior de la columna.</summary>
    public static string FormatPeriodStart(DateOnly day, string behavior) => FormatDate(day.ToDateTime(TimeOnly.MinValue), behavior);

    /// <summary>Día (zona del importador) de un axz_periodstart leído de Dataverse, para compararlo con el día 1 que se quiere escribir.</summary>
    public static DateOnly NormalizePeriodStart(string raw, string behavior)
    {
        if (!behavior.Equals(UserLocal, StringComparison.OrdinalIgnoreCase))
            return DateOnly.ParseExact(raw[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var utc = DateTimeOffset.Parse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal).UtcDateTime;
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, Zone()));
    }
}

public interface IEvmBaselineService
{
    /// <summary>Divisa del proyecto y DateTimeBehavior de las columnas de fecha que escribe la fase.</summary>
    Task<EvmEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Ids de las tareas (msdyn_projecttask) del proyecto en Dataverse.</summary>
    Task<IReadOnlySet<Guid>> ReadProjectTaskIdsAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Todas las cabeceras axz_projectbaseline del proyecto (cualquier source y estado).</summary>
    Task<IReadOnlyList<EvmExistingHeader>> ReadHeadersAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Tareas de la línea base por axz_sourceprojecttaskid (texto), con su axz_totalcost.</summary>
    Task<IReadOnlyDictionary<string, EvmExistingTask>> ReadTaskBaselinesAsync(Guid baselineId, CancellationToken cancellationToken);
    Task<IReadOnlyList<EvmPeriodRow>> ReadPeriodsAsync(Guid baselineId, CancellationToken cancellationToken);
    /// <summary>Crea los registros en un solo lote ($batch) con el id indicado en cada uno.</summary>
    Task CreateAsync(string entity, IReadOnlyList<EvmRecord> records, CancellationToken cancellationToken);
    /// <summary>Solo se permite sobre meses (axz_projecttaskbaselineperiod) y para pasar una cabecera a Superseded; las tablas protegidas son inmutables.</summary>
    Task UpdateAsync(string entity, EvmRecord record, CancellationToken cancellationToken);
    /// <summary>Solo se permite sobre meses (axz_projecttaskbaselineperiod).</summary>
    Task DeleteAsync(string entity, Guid id, CancellationToken cancellationToken);
}

public sealed class ProjectEvmBaselineImporter
{
    /// <summary>Longitud máxima que se escribe en las columnas de nombre (los nombres más largos se recortan con "...").</summary>
    internal const int NameMaxLength = 100;
    private const decimal ControlTolerance = 1m;
    private const decimal ChangeTolerance = 0.005m;
    private readonly IEvmBaselineService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly Func<DateTime> _utcNow;

    public ProjectEvmBaselineImporter(IEvmBaselineService service, CalendarImportSettings settings, TextWriter output, Func<DateTime>? utcNow = null)
    {
        _service = service;
        _settings = settings;
        _out = output;
        _utcNow = utcNow ?? (() => DateTime.UtcNow);
    }

    public async Task<EvmBaselineSummary> RunAsync(
        Guid projectId, EvmBaselineFile file, IReadOnlyDictionary<int, Guid> taskMap, bool dryRun, CancellationToken ct)
    {
        var env = await _service.ReadEnvironmentAsync(projectId, ct).ConfigureAwait(false);
        var plan = EvmBaselineMapper.HeaderPlan(file);
        if (env.BehaviorOf(EvmEntities.Period, "axz_periodstart").Equals(EvmBaselineMapper.UserLocal, StringComparison.OrdinalIgnoreCase))
            Line("WARNING", "axz_periodstart is UserLocal: the first day of each month is written as 00:00 Romance Standard Time converted to UTC.");
        var unknownTypes = file.Tasks.Sum(EvmBaselineMapper.UnknownTypeAssignments);
        if (unknownTypes > 0) Line("WARNING", $"{unknownTypes} assignment(s) with a resource type other than Work, Material or Cost: their cost is not split by type.");

        // 1) Cabecera (inmutable una vez creada: se reutiliza sin modificar)
        var header = await SaveHeaderAsync(projectId, plan, env, dryRun, ct).ConfigureAwait(false);
        var baselineId = header.Id;
        var headerExists = baselineId != Guid.Empty;

        // 2) Tareas (inmutables: solo se crean las que faltan; las existentes no se tocan)
        var existingTasks = headerExists ? await _service.ReadTaskBaselinesAsync(baselineId, ct).ConfigureAwait(false) : new Dictionary<string, EvmExistingTask>();
        var poTasks = await _service.ReadProjectTaskIdsAsync(projectId, ct).ConfigureAwait(false);
        var classification = EvmBaselineMapper.ClassifyTasks(file.Tasks, existingTasks);
        var differences = classification.WithDifferences;
        var taskBaselineIds = classification.Existing.ToDictionary(m => m.Task.TaskUniqueId, m => m.Current.Id);
        var taskCreates = new List<EvmRecord>();
        var withoutTask = 0;
        foreach (var t in file.Tasks)
        {
            Guid? poTaskId = taskMap.TryGetValue(t.TaskUniqueId, out var mapped) && poTasks.Contains(mapped) ? mapped : null;
            if (poTaskId is null)
            {
                withoutTask++;
                Line("WARNING", $"Task {t.TaskUniqueId} '{Trim(t.Name)}' has no task in Project Operations; its baseline is created without the task lookup.");
            }
            var isNew = !taskBaselineIds.ContainsKey(t.TaskUniqueId);
            if (isNew)
            {
                var id = Guid.NewGuid();
                taskBaselineIds[t.TaskUniqueId] = id;
                taskCreates.Add(TaskRecord(t, id, projectId, baselineId, poTaskId, env));
            }
            Trace($"task {t.TaskUniqueId} '{Trim(t.Name)}': {(isNew ? "create" : "exists, not modified")}, PO task {(poTaskId is { } p ? p.ToString("D") : "-")}");
        }
        foreach (var d in differences)
        {
            var existingCost = d.Current.TotalCost.ToString("0.00", CultureInfo.InvariantCulture);
            var fileCost = d.Task.Bac.ToString("0.00", CultureInfo.InvariantCulture);
            Trace($"AVISO: task {d.Task.TaskUniqueId} existente con diferencias: axz_totalcost en Dataverse {existingCost}, bac del fichero {fileCost}");
        }
        if (!dryRun)
            foreach (var batch in taskCreates.Chunk(_settings.TaskBatchSize))
                await _service.CreateAsync(EvmEntities.Task, batch, ct).ConfigureAwait(false);
        var tasksLine = $"{(dryRun ? "Would create" : "Created")} {taskCreates.Count}, {classification.Existing.Count} existing ({differences.Count} with differences), {withoutTask} without Project Operations task";
        Line("Tasks", tasksLine + (dryRun ? " (dry-run: nothing sent)" : string.Empty));

        // 3) Meses
        var existingPeriods = headerExists ? await _service.ReadPeriodsAsync(baselineId, ct).ConfigureAwait(false) : [];
        var byKey = new Dictionary<(Guid, DateOnly), EvmPeriodRow>();
        foreach (var row in existingPeriods) byKey.TryAdd((row.TaskBaselineId, row.PeriodStart), row);
        var desired = new HashSet<(Guid, DateOnly)>();
        var periodCreates = new List<EvmRecord>();
        var periodUpdates = new List<EvmRecord>();
        var unchanged = 0;
        var plannedTotal = 0m;
        foreach (var t in file.Tasks)
        {
            var taskBaselineId = taskBaselineIds[t.TaskUniqueId];
            foreach (var m in EvmBaselineMapper.MonthRows(t))
            {
                plannedTotal += m.Total;
                desired.Add((taskBaselineId, m.PeriodStart));
                if (byKey.TryGetValue((taskBaselineId, m.PeriodStart), out var current))
                {
                    if (SamePeriod(current, m)) { unchanged++; continue; }
                    periodUpdates.Add(PeriodRecord(t, m, current.Id, projectId, baselineId, taskBaselineId, env, forUpdate: true));
                }
                else periodCreates.Add(PeriodRecord(t, m, Guid.NewGuid(), projectId, baselineId, taskBaselineId, env, forUpdate: false));
            }
        }
        // Meses que ya no vienen para una tarea del fichero: se borran (solo los de esta línea base).
        var taskIdsInFile = taskBaselineIds.Values.ToHashSet();
        var stale = existingPeriods.Where(p => taskIdsInFile.Contains(p.TaskBaselineId) && !desired.Contains((p.TaskBaselineId, p.PeriodStart))).ToList();
        if (!dryRun)
        {
            var done = 0;
            foreach (var batch in periodCreates.Chunk(_settings.TaskBatchSize))
            {
                await _service.CreateAsync(EvmEntities.Period, batch, ct).ConfigureAwait(false);
                done += batch.Length;
                Trace($"months created {done}/{periodCreates.Count}");
            }
            foreach (var update in periodUpdates) await _service.UpdateAsync(EvmEntities.Period, update, ct).ConfigureAwait(false);
            foreach (var row in stale) await _service.DeleteAsync(EvmEntities.Period, row.Id, ct).ConfigureAwait(false);
        }
        Line("Months", $"{periodCreates.Count} created, {periodUpdates.Count} updated, {unchanged} unchanged, {stale.Count} deleted" + (dryRun ? " (dry-run: nothing sent)" : string.Empty));

        // 4) Control final
        decimal? dataverseTotal = null;
        if (!dryRun && baselineId != Guid.Empty)
            dataverseTotal = (await _service.ReadPeriodsAsync(baselineId, ct).ConfigureAwait(false)).Sum(p => p.Total);
        var summary = new EvmBaselineSummary(plan.Number, header.Created, taskCreates.Count, classification.Existing.Count, differences.Count, withoutTask,
            periodCreates.Count, periodUpdates.Count, unchanged, stale.Count, header.Superseded, header.SupersedeBlocked, dataverseTotal,
            EvmBaselineMapper.Round(plannedTotal), file.Controls.LeafTasksCost);
        Print(summary, dryRun);
        return summary;
    }

    private sealed record HeaderOutcome(Guid Id, bool Created, int Superseded, int SupersedeBlocked);

    private async Task<HeaderOutcome> SaveHeaderAsync(Guid projectId, EvmHeaderPlan plan, EvmEnvironment env, bool dryRun, CancellationToken ct)
    {
        var headers = await _service.ReadHeadersAsync(projectId, ct).ConfigureAwait(false);
        var decision = EvmBaselineMapper.DecideHeader(headers, plan.Number, plan.SavedOn, env.BehaviorOf(EvmEntities.Header, "axz_baselinedate"));
        Guid id;
        var created = decision.Action == EvmHeaderAction.Create;
        if (decision.Existing is { } existing)
        {
            // La cabecera aprobada es inmutable (plugin de otro equipo): nunca se hace PATCH.
            id = existing.Id;
            Line("Header", $"{existing.Name ?? plan.Name} ya existe ({id:D}), inmutable: se reutiliza sin modificar");
        }
        else
        {
            var fields = HeaderFields(plan, env);
            fields["axz_baselinenumber"] = EvmBaselineMapper.NextBaselineNumber(headers);
            id = dryRun ? Guid.Empty : Guid.NewGuid();
            if (!dryRun) await _service.CreateAsync(EvmEntities.Header, [new EvmRecord(id, fields, HeaderLookups(projectId, env))], ct).ConfigureAwait(false);
            Line("Header", $"{plan.Name}: {(dryRun ? "Would create" : "Created")}" + (id == Guid.Empty ? string.Empty : $" ({id:D})"));
        }

        // Las demás líneas base aprobadas del proyecto pasan a Superseded; si el plugin de inmutabilidad lo bloquea, se avisa y se continúa.
        var superseded = 0;
        var blocked = 0;
        foreach (var other in headers.Where(h => h.Status == EvmBaselineMapper.StatusApproved && h.Id != id))
        {
            if (dryRun)
            {
                superseded++;
                continue;
            }
            try
            {
                await _service.UpdateAsync(EvmEntities.Header,
                    new EvmRecord(other.Id, new JsonObject { ["axz_status"] = EvmBaselineMapper.StatusSuperseded }, new Dictionary<string, Guid>()), ct).ConfigureAwait(false);
                superseded++;
            }
            catch (HttpRequestException ex) when (EvmBaselineMapper.IsImmutabilityError(ex.StatusCode, ex.Message))
            {
                blocked++;
                _out.WriteLine($"AVISO: no se pudo pasar a Superseded {other.Name} ({other.Id:D}): bloqueado por el plugin de inmutabilidad");
            }
        }
        return new HeaderOutcome(id, created, superseded, blocked);
    }

    private JsonObject HeaderFields(EvmHeaderPlan plan, EvmEnvironment env)
    {
        var fields = new JsonObject
        {
            ["axz_name"] = Cut(plan.Name),
            ["axz_source"] = EvmBaselineMapper.SourceMppMigration,
            ["axz_status"] = EvmBaselineMapper.StatusApproved,
            ["axz_evmethod"] = EvmBaselineMapper.EvMethodPhysicalPercent,
            ["axz_mppbaselinenumber"] = plan.Number,
            ["axz_baselinedate"] = EvmBaselineMapper.FormatDate(plan.SavedOn ?? EvmBaselineMapper.LocalNow(_utcNow()), env.BehaviorOf(EvmEntities.Header, "axz_baselinedate")),
            ["axz_projectcost"] = plan.ProjectCost,
            ["axz_taskcount"] = plan.TaskCount,
            ["axz_assignmentcount"] = plan.AssignmentCount,
            ["axz_description"] = plan.Description
        };
        if (plan.Start is { } start) fields["axz_projectstart"] = EvmBaselineMapper.FormatDate(start, env.BehaviorOf(EvmEntities.Header, "axz_projectstart"));
        if (plan.Finish is { } finish) fields["axz_projectfinish"] = EvmBaselineMapper.FormatDate(finish, env.BehaviorOf(EvmEntities.Header, "axz_projectfinish"));
        return fields;
    }

    private static Dictionary<string, Guid> HeaderLookups(Guid projectId, EvmEnvironment env)
    {
        var lookups = new Dictionary<string, Guid> { ["axz_projectid"] = projectId };
        if (env.CurrencyId is { } currency) lookups["transactioncurrencyid"] = currency;
        return lookups;
    }

    private EvmRecord TaskRecord(EvmTask t, Guid id, Guid projectId, Guid baselineId, Guid? poTaskId, EvmEnvironment env)
    {
        var costs = EvmBaselineMapper.TaskCosts(t);
        var fields = new JsonObject
        {
            ["axz_name"] = Cut(t.Name),
            ["axz_wbs"] = t.Wbs,
            ["axz_sourceprojecttaskid"] = t.TaskUniqueId.ToString(CultureInfo.InvariantCulture),
            ["axz_issummary"] = false,
            ["axz_effort"] = t.BaselineWork ?? 0m,
            ["axz_totalcost"] = t.Bac,
            ["axz_laborcost"] = costs.Labor,
            ["axz_materialcost"] = costs.Material,
            ["axz_expensecost"] = costs.Expense,
            ["axz_fixedcost"] = t.BaselineFixedCost,
            ["axz_residualcost"] = t.ResidualCost
        };
        if (t.BaselineStart is { } start) fields["axz_start"] = EvmBaselineMapper.FormatDate(start, env.BehaviorOf(EvmEntities.Task, "axz_start"));
        if (t.BaselineFinish is { } finish) fields["axz_finish"] = EvmBaselineMapper.FormatDate(finish, env.BehaviorOf(EvmEntities.Task, "axz_finish"));
        if (EvmBaselineMapper.FixedCostAccrualCode(t.FixedCostAccrual) is { } accrual) fields["axz_fixedcostaccrual"] = accrual;
        var lookups = new Dictionary<string, Guid> { ["axz_projectid"] = projectId, ["axz_projectbaselineid"] = baselineId };
        if (poTaskId is { } po) lookups["axz_projecttaskid"] = po;
        if (env.CurrencyId is { } currency) lookups["transactioncurrencyid"] = currency;
        return new EvmRecord(id, fields, lookups);
    }

    private EvmRecord PeriodRecord(EvmTask t, EvmMonthRow m, Guid id, Guid projectId, Guid baselineId, Guid taskBaselineId, EvmEnvironment env, bool forUpdate)
    {
        var label = string.IsNullOrWhiteSpace(t.Wbs) ? t.TaskId.ToString(CultureInfo.InvariantCulture) : t.Wbs;
        var fields = new JsonObject
        {
            ["axz_name"] = Cut($"{label} {m.PeriodStart.ToString("yyyy-MM", CultureInfo.InvariantCulture)}"),
            ["axz_effort"] = m.Effort,
            ["axz_laborcost"] = m.Labor,
            ["axz_materialcost"] = m.Material,
            ["axz_expensecost"] = m.Expense,
            ["axz_fixedcost"] = m.Fixed,
            ["axz_residualcost"] = m.Residual,
            ["axz_totalcost"] = m.Total
        };
        var lookups = new Dictionary<string, Guid> { ["axz_projectid"] = projectId, ["axz_projectbaselineid"] = baselineId };
        if (env.CurrencyId is { } currency) lookups["transactioncurrencyid"] = currency;
        // La clave alternativa (axz_periodstart + axz_projecttaskbaselineid) solo se escribe al crear.
        if (!forUpdate)
        {
            fields["axz_periodstart"] = EvmBaselineMapper.FormatPeriodStart(m.PeriodStart, env.BehaviorOf(EvmEntities.Period, "axz_periodstart"));
            lookups["axz_projecttaskbaselineid"] = taskBaselineId;
        }
        return new EvmRecord(id, fields, lookups);
    }

    private static bool SamePeriod(EvmPeriodRow row, EvmMonthRow m)
        => Same(row.Effort, m.Effort) && Same(row.Labor, m.Labor) && Same(row.Material, m.Material) && Same(row.Expense, m.Expense)
            && Same(row.Fixed, m.Fixed) && Same(row.Residual, m.Residual) && Same(row.Total, m.Total);

    private static bool Same(decimal a, decimal b) => Math.Abs(a - b) <= ChangeTolerance;

    private void Print(EvmBaselineSummary s, bool dryRun)
    {
        var inv = CultureInfo.InvariantCulture;
        _out.WriteLine();
        var header = dryRun ? (s.HeaderCreated ? "Would create" : "Would reuse") : (s.HeaderCreated ? "creada" : "reutilizada");
        var tasks = $"tareas {(dryRun ? "Would create " : string.Empty)}{s.TasksCreated}{(dryRun ? string.Empty : " creadas")} / {s.TasksExisting} existentes "
            + $"({s.TasksWithDifferences} con diferencias) / {s.TasksWithoutPoTask} sin tarea en PO";
        var months = $"meses {(dryRun ? "Would upsert " : string.Empty)}{s.PeriodsUpserted}{(dryRun ? string.Empty : " upsert")} ({s.PeriodsCreated} creados, "
            + $"{s.PeriodsUpdated} actualizados, {s.PeriodsUnchanged} sin cambios) / {s.PeriodsDeleted} borrados";
        var supersede = dryRun ? $"Would supersede {s.Superseded}" : $"superseded {s.Superseded}, bloqueadas {s.SupersedeBlocked}";
        _out.WriteLine($"[EVMbaseline] línea base {s.Number}{(dryRun ? " (dry-run)" : string.Empty)}: cabecera {header}; {tasks}; {months}; {supersede}");
        if (s.DataverseMonthsTotal is { } total)
        {
            var difference = s.Difference!.Value;
            _out.WriteLine($"[EVMbaseline] suma de axz_totalcost de los meses (Dataverse): {total.ToString("0.00", inv)}; controls.leafTasksCost: "
                + $"{s.ControlTotal.ToString("0.00", inv)}; diferencia: {difference.ToString("0.00", inv)}");
            if (Math.Abs(difference) > ControlTolerance)
                _out.WriteLine($"[EVMbaseline] AVISO: la diferencia ({difference.ToString("0.00", inv)}) supera {ControlTolerance.ToString("0.00", inv)}.");
        }
        else
        {
            _out.WriteLine($"[EVMbaseline] dry-run: suma de axz_totalcost de los meses del fichero: {s.PlannedMonthsTotal.ToString("0.00", inv)}; controls.leafTasksCost: "
                + $"{s.ControlTotal.ToString("0.00", inv)}; diferencia: {(s.PlannedMonthsTotal - s.ControlTotal).ToString("0.00", inv)} (no se lee de Dataverse)");
        }
    }

    private static string Cut(string? text)
    {
        var value = text ?? string.Empty;
        return value.Length <= NameMaxLength ? value : value[..(NameMaxLength - 3)] + "...";
    }

    private static string Trim(string? name) => (name ?? string.Empty).Length <= 50 ? name ?? string.Empty : name![..47] + "...";
    private void Trace(string text) { if (DataverseClient.Trace is not null) _out.WriteLine($"      [EVMbaseline] {text}"); }
    private void Line(string label, string value) => _out.WriteLine($"      {label,-22}: {value}");
}

public sealed class DataverseEvmBaselineService : IEvmBaselineService
{
    private static readonly Regex PartStatus = new(@"HTTP/1\.1 (\d{3})", RegexOptions.Compiled);

    // Columna de lookup -> tabla destino (la propiedad de navegación y el entity set se leen de los metadatos del entorno).
    private static readonly Dictionary<string, string> LookupTargets = new(StringComparer.OrdinalIgnoreCase)
    {
        ["axz_projectid"] = "msdyn_project",
        ["axz_projectbaselineid"] = EvmEntities.Header,
        ["axz_projecttaskid"] = "msdyn_projecttask",
        ["axz_projecttaskbaselineid"] = EvmEntities.Task,
        ["transactioncurrencyid"] = "transactioncurrency"
    };

    private static readonly (string Entity, string Attribute)[] DateColumns =
    [
        (EvmEntities.Header, "axz_baselinedate"), (EvmEntities.Header, "axz_projectstart"), (EvmEntities.Header, "axz_projectfinish"),
        (EvmEntities.Task, "axz_start"), (EvmEntities.Task, "axz_finish"), (EvmEntities.Period, "axz_periodstart")
    ];

    private readonly DataverseClient _client;
    private readonly Dictionary<string, string> _entitySets = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, Dictionary<string, string>> _navigation = new(StringComparer.OrdinalIgnoreCase);
    private EvmEnvironment? _environment;

    public DataverseEvmBaselineService(DataverseClient client, CalendarImportSettings settings) => _client = client;

    public async Task<EvmEnvironment> ReadEnvironmentAsync(Guid projectId, CancellationToken ct)
    {
        if (_environment is not null) return _environment;
        var project = await _client.GetAsync($"msdyn_projects({projectId:D})?$select=_transactioncurrencyid_value", ct).ConfigureAwait(false);
        Guid? currency = Guid.TryParse(project["_transactioncurrencyid_value"]?.GetValue<string>(), out var currencyId) ? currencyId : null;
        var behaviors = new Dictionary<string, string>();
        foreach (var (entity, attribute) in DateColumns)
        {
            var url = $"EntityDefinitions(LogicalName='{entity}')/Attributes(LogicalName='{attribute}')/Microsoft.Dynamics.CRM.DateTimeAttributeMetadata?$select=DateTimeBehavior";
            try
            {
                var metadata = await _client.GetAsync(url, ct).ConfigureAwait(false);
                behaviors[$"{entity}.{attribute}"] = metadata["DateTimeBehavior"]?["Value"]?.GetValue<string>() ?? EvmBaselineMapper.UserLocal;
            }
            catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
            {
                throw new InvalidOperationException($"La columna {entity}.{attribute} no existe en este entorno (o no es de tipo fecha y hora).", ex);
            }
        }
        return _environment = new EvmEnvironment(currency, behaviors);
    }

    public async Task<IReadOnlySet<Guid>> ReadProjectTaskIdsAsync(Guid projectId, CancellationToken ct)
    {
        var rows = await ReadAllAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid&$filter={Filter($"_msdyn_project_value eq {projectId:D}")}", ct).ConfigureAwait(false);
        return rows.Select(r => Guid.TryParse(r["msdyn_projecttaskid"]?.GetValue<string>(), out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty).ToHashSet();
    }

    public async Task<IReadOnlyList<EvmExistingHeader>> ReadHeadersAsync(Guid projectId, CancellationToken ct)
    {
        var set = await SetAsync(EvmEntities.Header, ct).ConfigureAwait(false);
        var select = "axz_projectbaselineid,axz_name,axz_source,axz_mppbaselinenumber,axz_baselinenumber,axz_status,axz_baselinedate";
        var rows = await ReadAllAsync($"{set}?$select={select}&$filter={Filter($"_axz_projectid_value eq {projectId:D}")}", ct).ConfigureAwait(false);
        var result = new List<EvmExistingHeader>();
        foreach (var r in rows)
            if (Guid.TryParse(r["axz_projectbaselineid"]?.GetValue<string>(), out var id))
                result.Add(new EvmExistingHeader(id, r["axz_name"]?.GetValue<string>(), Int(r["axz_source"]), Int(r["axz_mppbaselinenumber"]), Int(r["axz_baselinenumber"]),
                    Int(r["axz_status"]), r["axz_baselinedate"]?.GetValue<string>()));
        return result;
    }

    public async Task<IReadOnlyDictionary<string, EvmExistingTask>> ReadTaskBaselinesAsync(Guid baselineId, CancellationToken ct)
    {
        var set = await SetAsync(EvmEntities.Task, ct).ConfigureAwait(false);
        var filter = Filter($"_axz_projectbaselineid_value eq {baselineId:D}");
        var rows = await ReadAllAsync($"{set}?$select=axz_projecttaskbaselineid,axz_sourceprojecttaskid,axz_totalcost&$filter={filter}", ct).ConfigureAwait(false);
        var result = new Dictionary<string, EvmExistingTask>();
        foreach (var r in rows)
            if (r["axz_sourceprojecttaskid"]?.GetValue<string>() is { } key && Guid.TryParse(r["axz_projecttaskbaselineid"]?.GetValue<string>(), out var id))
                result.TryAdd(key, new EvmExistingTask(id, D(r["axz_totalcost"])));
        return result;
    }

    public async Task<IReadOnlyList<EvmPeriodRow>> ReadPeriodsAsync(Guid baselineId, CancellationToken ct)
    {
        var env = _environment ?? throw new InvalidOperationException("Hay que leer el entorno antes de leer los meses.");
        var behavior = env.BehaviorOf(EvmEntities.Period, "axz_periodstart");
        var set = await SetAsync(EvmEntities.Period, ct).ConfigureAwait(false);
        var select = "axz_projecttaskbaselineperiodid,_axz_projecttaskbaselineid_value,axz_periodstart,axz_effort,axz_laborcost,axz_materialcost,axz_expensecost,"
            + "axz_fixedcost,axz_residualcost,axz_totalcost";
        var rows = await ReadAllAsync($"{set}?$select={select}&$filter={Filter($"_axz_projectbaselineid_value eq {baselineId:D}")}", ct).ConfigureAwait(false);
        var result = new List<EvmPeriodRow>();
        foreach (var r in rows)
        {
            if (!Guid.TryParse(r["axz_projecttaskbaselineperiodid"]?.GetValue<string>(), out var id)
                || !Guid.TryParse(r["_axz_projecttaskbaselineid_value"]?.GetValue<string>(), out var taskBaselineId)
                || r["axz_periodstart"]?.GetValue<string>() is not { } start) continue;
            result.Add(new EvmPeriodRow(id, taskBaselineId, EvmBaselineMapper.NormalizePeriodStart(start, behavior), D(r["axz_effort"]), D(r["axz_laborcost"]),
                D(r["axz_materialcost"]), D(r["axz_expensecost"]), D(r["axz_fixedcost"]), D(r["axz_residualcost"]), D(r["axz_totalcost"])));
        }
        return result;
    }

    public async Task CreateAsync(string entity, IReadOnlyList<EvmRecord> records, CancellationToken ct)
    {
        if (records.Count == 0) return;
        // Cada petición interna del lote lleva el tag (solo en meses), no la envolvente.
        var set = EvmBaselineMapper.WithMaintenanceTag(entity, await SetAsync(entity, ct).ConfigureAwait(false));
        var requests = new List<(string EntitySet, JsonObject Body)>();
        foreach (var record in records)
        {
            var body = await BodyAsync(entity, record, ct).ConfigureAwait(false);
            body[$"{entity}id"] = record.Id.ToString("D");
            requests.Add((set, body));
        }
        var (status, text) = await _client.PostBatchAsync(requests, changeSet: false, ct).ConfigureAwait(false);
        if (status is < 200 or >= 300) throw new InvalidOperationException($"El lote de {entity} fue rechazado ({status}): {Snippet(text)}");
        var failed = PartStatus.Matches(text).Select(m => int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)).Count(code => code >= 400);
        if (failed > 0) throw new InvalidOperationException($"{failed} de {requests.Count} creaciones de {entity} fallaron: {Snippet(text)}");
    }

    public async Task UpdateAsync(string entity, EvmRecord record, CancellationToken ct)
    {
        // Defensa: las tareas de la línea base son inmutables (plugin de otro equipo); la cabecera solo admite el intento de Superseded.
        if (entity.Equals(EvmEntities.Task, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"{entity} es inmutable: no se actualiza.");
        var set = await SetAsync(entity, ct).ConfigureAwait(false);
        await _client.PatchAsync(EvmBaselineMapper.WithMaintenanceTag(entity, $"{set}({record.Id:D})"), await BodyAsync(entity, record, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
    }

    public async Task DeleteAsync(string entity, Guid id, CancellationToken ct)
    {
        if (!entity.Equals(EvmEntities.Period, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"{entity} es inmutable: no se borra.");
        var url = $"{await SetAsync(entity, ct).ConfigureAwait(false)}({id:D})";
        await _client.DeleteAsync(EvmBaselineMapper.WithMaintenanceTag(entity, url), ct).ConfigureAwait(false);
    }

    private static int? Int(JsonNode? node) => node is JsonValue v && v.TryGetValue<int>(out var number) ? number : null;

    private async Task<JsonObject> BodyAsync(string entity, EvmRecord record, CancellationToken ct)
    {
        var body = (JsonObject)record.Fields.DeepClone();
        foreach (var (attribute, id) in record.Lookups)
        {
            var target = LookupTargets.TryGetValue(attribute, out var t) ? t : throw new InvalidOperationException($"Lookup sin tabla destino conocida: {attribute}.");
            var navigation = await NavigationAsync(entity, attribute, ct).ConfigureAwait(false);
            body[$"{navigation}@odata.bind"] = $"/{await SetAsync(target, ct).ConfigureAwait(false)}({id:D})";
        }
        return body;
    }

    private async Task<string> NavigationAsync(string entity, string attribute, CancellationToken ct)
    {
        if (!_navigation.TryGetValue(entity, out var map))
        {
            var response = await _client.GetAsync(
                $"EntityDefinitions(LogicalName='{entity}')/ManyToOneRelationships?$select=ReferencingAttribute,ReferencingEntityNavigationPropertyName", ct).ConfigureAwait(false);
            map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in response["value"] as JsonArray ?? [])
                if (r?["ReferencingAttribute"]?.GetValue<string>() is { } column && r["ReferencingEntityNavigationPropertyName"]?.GetValue<string>() is { } name)
                    map.TryAdd(column, name);
            _navigation[entity] = map;
        }
        return map.TryGetValue(attribute, out var navigation)
            ? navigation
            : throw new InvalidOperationException($"No se encontró la propiedad de navegación de {entity}.{attribute} en los metadatos.");
    }

    private async Task<string> SetAsync(string entity, CancellationToken ct)
    {
        if (_entitySets.TryGetValue(entity, out var set)) return set;
        var response = await _client.GetAsync($"EntityDefinitions(LogicalName='{entity}')?$select=EntitySetName", ct).ConfigureAwait(false);
        return _entitySets[entity] = response["EntitySetName"]?.GetValue<string>() ?? throw new InvalidOperationException($"No se encontró el entity set de {entity}.");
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

    private static decimal D(JsonNode? node)
        => node is JsonValue v ? (v.TryGetValue<decimal>(out var d) ? d : v.TryGetValue<double>(out var x) ? (decimal)x : 0m) : 0m;

    private static string Snippet(string text) => text.Length <= 600 ? text : text[..600] + "...";
}
