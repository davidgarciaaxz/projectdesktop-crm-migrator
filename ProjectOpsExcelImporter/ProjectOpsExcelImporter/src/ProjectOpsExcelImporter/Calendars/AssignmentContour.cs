using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [AssignmentContour] (--assignment-contour true; requisito adicional A.13, PMO 22/12/2026: "el reparto mensual de horas no es lineal").
// Project Operations reparte el esfuerzo de cada asignación de forma lineal entre su inicio y su fin. Esta fase carga en msdyn_plannedwork de cada
// asignación el reparto MENSUAL del MPP (segmentos Timephased "Regular") con la acción msdyn_PssUpdateResourceAssignmentContourV1 dentro de
// OperationSets: un tramo por mes natural (hora local del proyecto, con offset), 0 minutos en los meses sin trabajo. Va después de [Resources] y antes
// de [LaborAdjust]: al cambiar el reparto cambia el coste planificado y el ajuste se tiene que calcular después.

/// <summary>Un tramo de contorno: [Start, End) en hora local del proyecto con su offset (End exclusivo) y los minutos que PO reparte entre sus días laborables.</summary>
public sealed record AssignmentContourSegment(DateTimeOffset Start, DateTimeOffset End, decimal Minutes)
{
    /// <summary>Mes natural (yyyy-MM) del tramo en hora local.</summary>
    public string Month => Start.ToString("yyyy-MM", CultureInfo.InvariantCulture);
}

/// <summary>
/// Asignación con su contorno mensual. TotalMinutes = suma de los segmentos Regular del MPP con 2 decimales (= suma de Contours).
/// ZeroFromPo = tramos de 0 minutos añadidos donde Project Operations tenía horas fuera del rango del MPP.
/// </summary>
public sealed record AssignmentContourItem(PlannedAssignment Assignment, IReadOnlyList<AssignmentContourSegment> Contours, decimal TotalMinutes, string? Note, int ZeroFromPo = 0);

/// <summary>Una operación msdyn_PssUpdateResourceAssignmentContourV1 (como mucho 100 tramos); Part/Parts cuando la asignación necesita varias.</summary>
public sealed record AssignmentContourOperation(PlannedAssignment Assignment, int Part, int Parts, IReadOnlyList<AssignmentContourSegment> Contours);

public sealed record AssignmentContourSkipped(PlannedAssignment Assignment, string Reason);

/// <summary>Plan offline: asignaciones con contorno, omitidas, operaciones y OperationSets (lotes de como mucho 200 operaciones, de un solo proyecto).</summary>
public sealed record AssignmentContourPlan(
    IReadOnlyList<AssignmentContourItem> Items, IReadOnlyList<AssignmentContourSkipped> Skipped,
    IReadOnlyList<AssignmentContourOperation> Operations, IReadOnlyList<IReadOnlyList<AssignmentContourOperation>> Batches);

/// <summary>Horas de un mes en el MPP y en Project Operations.</summary>
public sealed record AssignmentContourMonthDiff(string Month, decimal MppHours, decimal PoHours)
{
    public decimal Difference => PoHours - MppHours;
}

/// <summary>Un tramo de msdyn_plannedwork de una asignación (inicio en hora local del proyecto).</summary>
public sealed record AssignmentWorkSlice(DateTime LocalStart, decimal Hours);

/// <summary>Asignación leída de Project Operations: msdyn_plannedwork y fechas (msdyn_start / msdyn_finish) en hora local del proyecto.</summary>
public sealed record AssignmentPlannedWork(Guid AssignmentId, DateTime? LocalStart, DateTime? LocalFinish, IReadOnlyList<AssignmentWorkSlice> Slices);

public interface IAssignmentContourService
{
    /// <summary>msdyn_plannedwork (mismo parseo que DataverseLaborAdjustService.ReadPlannedWorkAsync), msdyn_start y msdyn_finish de las asignaciones del proyecto.</summary>
    Task<IReadOnlyList<AssignmentPlannedWork>> ReadPlannedWorkAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>msdyn_CreateOperationSetV1; el OperationSet se registra en el state.</summary>
    Task<Guid> CreateOperationSetAsync(Guid projectId, string description, CancellationToken cancellationToken);
    /// <summary>Una operación msdyn_PssUpdateResourceAssignmentContourV1: ResourceAssignmentId, UpdatedContours (JSON) y OperationSetId.</summary>
    Task AddContourAsync(Guid operationSetId, Guid assignmentId, string updatedContours, CancellationToken cancellationToken);
    /// <summary>msdyn_ExecuteOperationSetV1.</summary>
    Task ExecuteOperationSetAsync(Guid operationSetId, CancellationToken cancellationToken);
    /// <summary>msdyn_AbandonOperationSetV1: descarta un OperationSet que no se ha ejecutado (libera uno de los abiertos por usuario).</summary>
    Task AbandonOperationSetAsync(Guid operationSetId, CancellationToken cancellationToken);
    /// <summary>
    /// Consulta msdyn_operationsets(id) hasta Completed. Con registro de error o estado Failed/Abandoned lanza InvalidOperationException con el error;
    /// si no termina en el plazo, TimeoutException.
    /// </summary>
    Task WaitForCompletedAsync(Guid operationSetId, int timeoutSeconds, CancellationToken cancellationToken);
}

/// <summary>Planificador puro (sin Dataverse) del reparto mensual de las asignaciones.</summary>
public static class AssignmentContourPlanner
{
    public const string Stage = "AssignmentContour";
    public const string ContourAction = "msdyn_PssUpdateResourceAssignmentContourV1";
    public const int MadridTimeZoneCode = 105;
    /// <summary>Diferencia por mes (h) que la verificación informa.</summary>
    public const decimal ReportThresholdHours = 0.1m;
    /// <summary>Diferencia por mes (h) por debajo de la cual la asignación ya tiene el reparto del MPP y no se envía.</summary>
    public const decimal EqualToleranceHours = 0.01m;
    public const string NoTimephasedReason = "sin timephased Regular en el MPP: no se toca (queda el reparto lineal de Project Operations)";
    public const string SplitPartReason = "asignación de una parte de tarea partida por límite de duración (Split): no se toca (queda lineal)";
    public const string NotWorkReason = "el recurso no es de tipo Work";

    private static readonly JsonSerializerOptions ContourJsonOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>
    /// Un elemento por asignación Work con segmentos Regular: un tramo por mes natural entre el inicio y el fin de la asignación (0 minutos en los meses
    /// sin trabajo en el MPP). start = max(inicio de mes, inicio de la asignación) a medianoche local; end = min(inicio del mes siguiente, fin + 1 día), exclusivo.
    /// </summary>
    public static AssignmentContourPlan Build(IEnumerable<PlannedAssignment> assignments, ProjectWorkingTime? workingTime = null,
        int timeZoneCode = MadridTimeZoneCode, int maxOperationsPerSet = PlatformLimits.MaxOperationsPerOperationSet)
    {
        var items = new List<AssignmentContourItem>();
        var skipped = new List<AssignmentContourSkipped>();
        foreach (var a in assignments)
        {
            if (!string.Equals(a.Resource.Source.Type, ResourceImportPlanner.WorkType, StringComparison.OrdinalIgnoreCase))
            {
                skipped.Add(new AssignmentContourSkipped(a, NotWorkReason));
                continue;
            }
            if (a.Source.OriginalUniqueId is not null)
            {
                skipped.Add(new AssignmentContourSkipped(a, SplitPartReason));
                continue;
            }
            var segments = RegularSegments(a.Source);
            if (segments.Count == 0)
            {
                skipped.Add(new AssignmentContourSkipped(a, NoTimephasedReason));
                continue;
            }
            items.Add(BuildItem(a, segments, workingTime, timeZoneCode));
        }
        var operations = items.SelectMany(i => Operations(i)).ToList();
        return new AssignmentContourPlan(items, skipped, operations, Batch(items, maxOperationsPerSet));
    }

    /// <summary>Trabajo planificado: claves Timephased con "Regular" (ActualRegularWork + RemainingRegularWork) y minutos &gt; 0, igual que LaborCostPlanner.</summary>
    public static List<MppTimephasedSegment> RegularSegments(MppResourceAssignment a)
        => a.Timephased.Where(kv => kv.Key.Contains("Regular", StringComparison.OrdinalIgnoreCase)).SelectMany(kv => kv.Value).Where(s => s.Minutes > 0m).ToList();

    private static AssignmentContourItem BuildItem(PlannedAssignment a, List<MppTimephasedSegment> segments, ProjectWorkingTime? workingTime, int timeZoneCode)
    {
        var minutesByMonth = new Dictionary<DateTime, decimal>();
        foreach (var s in segments)
            foreach (var (month, minutes) in SplitByMonth(s, workingTime))
                minutesByMonth[month] = (minutesByMonth.TryGetValue(month, out var m) ? m : 0m) + minutes;

        // Rango: inicio y fin de la asignación en el MPP (ampliado a los segmentos si alguno se sale); un fin a medianoche no ocupa ese día.
        var first = segments.Min(s => s.Start);
        var last = segments.Max(s => s.Finish);
        var startDay = (a.Source.Start is { } st && st < first ? st : first).Date;
        var finish = a.Source.Finish is { } fi && fi > last ? fi : last;
        var finishDay = finish.TimeOfDay == TimeSpan.Zero && finish.Date > startDay ? finish.Date.AddDays(-1) : finish.Date;
        var endExclusive = finishDay.AddDays(1);

        var months = new List<(DateTime From, DateTime To, decimal Minutes)>();
        for (var monthStart = new DateTime(startDay.Year, startDay.Month, 1); monthStart < endExclusive; monthStart = monthStart.AddMonths(1))
        {
            var next = monthStart.AddMonths(1);
            months.Add((monthStart > startDay ? monthStart : startDay, next < endExclusive ? next : endExclusive, minutesByMonth.TryGetValue(monthStart, out var v) ? v : 0m));
        }

        // 2 decimales por mes; el último mes con trabajo absorbe el redondeo para que la suma sea exactamente el total del MPP.
        var total = Math.Round(months.Sum(x => x.Minutes), 2, MidpointRounding.AwayFromZero);
        var lastWithWork = months.FindLastIndex(x => x.Minutes > 0m);
        var contours = new List<AssignmentContourSegment>();
        decimal assigned = 0m;
        for (var i = 0; i < months.Count; i++)
        {
            var minutes = i == lastWithWork ? total - assigned : Math.Round(months[i].Minutes, 2, MidpointRounding.AwayFromZero);
            assigned += minutes;
            contours.Add(new AssignmentContourSegment(Local(months[i].From, timeZoneCode), Local(months[i].To, timeZoneCode), minutes));
        }

        string? note = null;
        if (a.Source.WorkHours is { } work && Math.Abs(total / 60m - work) > EqualToleranceHours)
            note = $"timephased Regular {(total / 60m).ToString("0.##", CultureInfo.InvariantCulture)} h distinto del Work del MPP {work.ToString("0.##", CultureInfo.InvariantCulture)} h (se carga el timephased)";
        return new AssignmentContourItem(a, contours, total, note);
    }

    /// <summary>
    /// Un segmento dentro de un mes pasa entero; uno que cruza meses se reparte por el tiempo laborable del calendario del proyecto (o por tiempo natural
    /// si no hay calendario o no tiene tiempo laborable en el segmento), como MaterialPlanner.SplitSegment. Devuelve (1.er día del mes, minutos).
    /// </summary>
    public static IEnumerable<(DateTime Month, decimal Minutes)> SplitByMonth(MppTimephasedSegment s, ProjectWorkingTime? workingTime = null)
    {
        var firstMonth = new DateTime(s.Start.Year, s.Start.Month, 1);
        if (s.Start.Year == s.Finish.Year && s.Start.Month == s.Finish.Month)
        {
            yield return (firstMonth, s.Minutes);
            yield break;
        }
        var parts = new List<(DateTime Month, DateTime From, DateTime To)>();
        for (var monthStart = firstMonth; monthStart <= s.Finish; monthStart = monthStart.AddMonths(1))
        {
            var next = monthStart.AddMonths(1);
            parts.Add((monthStart, monthStart > s.Start ? monthStart : s.Start, next < s.Finish ? next : s.Finish));
        }
        var weights = parts.Select(p => workingTime?.WorkingMinutes(p.From, p.To) ?? 0m).ToList();
        if (weights.Sum() <= 0m) weights = parts.Select(p => (decimal)(p.To - p.From).TotalMinutes).ToList();
        var total = weights.Sum();
        if (total <= 0m)
        {
            yield return (firstMonth, s.Minutes);
            yield break;
        }
        for (var i = 0; i < parts.Count; i++)
            if (weights[i] > 0m) yield return (parts[i].Month, s.Minutes * weights[i] / total);
    }

    /// <summary>Medianoche (u hora) local del proyecto con el offset de esa fecha; misma conversión que el resto del importador (TimeZoneHelper).</summary>
    public static DateTimeOffset Local(DateTime localTime, int timeZoneCode = MadridTimeZoneCode)
    {
        var local = DateTime.SpecifyKind(localTime, DateTimeKind.Unspecified);
        var utc = TimeZoneHelper.ConvertMppToUtc(local, timeZoneCode);
        return new DateTimeOffset(local, local - utc);
    }

    /// <summary>Formato de la API: "2027-02-01T00:00:00+01:00".</summary>
    public static string Iso(DateTimeOffset value) => value.ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture);

    public static string MonthKey(DateTime localDate) => localDate.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    /// <summary>Operaciones de una asignación: una por cada 100 tramos (PlatformLimits.MaxContoursPerUpdate); cada una cuenta como una operación del OperationSet.</summary>
    public static IReadOnlyList<AssignmentContourOperation> Operations(AssignmentContourItem item)
    {
        var chunks = item.Contours.Chunk(PlatformLimits.MaxContoursPerUpdate).ToList();
        return chunks.Select((c, i) => new AssignmentContourOperation(item.Assignment, i + 1, chunks.Count, c)).ToList();
    }

    /// <summary>Lotes de como mucho maxOperations operaciones (un OperationSet cada uno); las operaciones de una misma asignación no se separan entre lotes.</summary>
    public static List<IReadOnlyList<AssignmentContourOperation>> Batch(IEnumerable<AssignmentContourItem> items, int maxOperations = PlatformLimits.MaxOperationsPerOperationSet)
    {
        var batches = new List<IReadOnlyList<AssignmentContourOperation>>();
        var current = new List<AssignmentContourOperation>();
        foreach (var item in items)
        {
            var operations = Operations(item);
            if (current.Count > 0 && current.Count + operations.Count > maxOperations)
            {
                batches.Add(current);
                current = [];
            }
            current.AddRange(operations);
        }
        if (current.Count > 0) batches.Add(current);
        return batches;
    }

    /// <summary>Parámetro UpdatedContours: [{"minutes":900.0,"start":"2022-06-13T00:00:00-07:00","end":"2022-06-18T00:00:00-07:00"}] (sin escapar el "+").</summary>
    public static string ContoursJson(IEnumerable<AssignmentContourSegment> contours)
    {
        var array = new JsonArray();
        foreach (var c in contours)
            array.Add(new JsonObject { ["minutes"] = c.Minutes, ["start"] = Iso(c.Start), ["end"] = Iso(c.End) });
        return array.ToJsonString(ContourJsonOptions);
    }

    public static Dictionary<string, decimal> MppHoursByMonth(IEnumerable<AssignmentContourSegment> contours)
        => contours.GroupBy(c => c.Month).ToDictionary(g => g.Key, g => g.Sum(c => c.Minutes) / 60m);

    public static Dictionary<string, decimal> PoHoursByMonth(IEnumerable<AssignmentWorkSlice> slices)
        => slices.GroupBy(s => MonthKey(s.LocalStart)).ToDictionary(g => g.Key, g => g.Sum(s => s.Hours));

    /// <summary>Meses (de cualquiera de los dos lados) cuya diferencia supera la tolerancia, por orden de mes.</summary>
    public static List<AssignmentContourMonthDiff> Compare(IReadOnlyDictionary<string, decimal> mpp, IReadOnlyDictionary<string, decimal> po, decimal tolerance)
        => mpp.Keys.Union(po.Keys).OrderBy(k => k, StringComparer.Ordinal)
            .Select(k => new AssignmentContourMonthDiff(k, mpp.TryGetValue(k, out var m) ? m : 0m, po.TryGetValue(k, out var p) ? p : 0m))
            .Where(d => Math.Abs(d.Difference) > tolerance).ToList();

    /// <summary>
    /// Añade tramos de 0 minutos donde Project Operations tiene horas fuera de los tramos del MPP (días antes del inicio o después del fin de la asignación
    /// en el MPP), para que no queden horas lineales: uno por mes y lado, del primer al último día con horas.
    /// </summary>
    public static AssignmentContourItem WithPoMonths(AssignmentContourItem item, IEnumerable<AssignmentWorkSlice> poSlices, int timeZoneCode = MadridTimeZoneCode)
    {
        if (item.Contours.Count == 0) return item;
        var firstStart = item.Contours.Min(c => c.Start.DateTime);
        var uncovered = poSlices.Where(s => s.Hours > 0m).Select(s => s.LocalStart.Date).Distinct()
            .Where(d => !item.Contours.Any(c => d >= c.Start.DateTime && d < c.End.DateTime)).ToList();
        if (uncovered.Count == 0) return item;
        var extra = uncovered.GroupBy(d => (Month: MonthKey(d), Before: d < firstStart))
            .Select(g => new AssignmentContourSegment(Local(g.Min(), timeZoneCode), Local(g.Max().AddDays(1), timeZoneCode), 0m)).ToList();
        return item with { Contours = item.Contours.Concat(extra).OrderBy(c => c.Start).ToList(), ZeroFromPo = item.ZeroFromPo + extra.Count };
    }

    /// <summary>Aviso si el contorno del MPP empieza antes o termina después de las fechas de la asignación en Project Operations; null si cabe.</summary>
    public static string? OutsidePoDates(AssignmentContourItem item, AssignmentPlannedWork po)
    {
        if (item.Contours.Count == 0 || po.LocalStart is not { } poStart || po.LocalFinish is not { } poFinish) return null;
        var from = item.Contours.Min(c => c.Start.DateTime);
        var to = item.Contours.Max(c => c.End.DateTime).AddDays(-1);
        if (from >= poStart.Date && to <= poFinish.Date) return null;
        var inv = CultureInfo.InvariantCulture;
        return $"MPP {from.ToString("yyyy-MM-dd", inv)}..{to.ToString("yyyy-MM-dd", inv)} fuera de las fechas de la asignación en PO {poStart.ToString("yyyy-MM-dd", inv)}..{poFinish.ToString("yyyy-MM-dd", inv)}";
    }
}

public sealed record AssignmentContourSummary(
    int Assignments, int Updated, int Equal, int NoTimephased, int OtherSkipped, int Missing, int Rejected, int Operations, int OperationSets,
    int MonthsWithDifference, decimal MppHours, decimal PoHours);

/// <summary>
/// Carga el contorno mensual. Idempotente: solo envía las asignaciones cuyo reparto en PO difiere del MPP en algún mes (&gt; 0,01 h). Un OperationSet
/// abierto cada vez; si el servicio de planificación rechaza un lote, se parte en dos para aislar las asignaciones rechazadas (como mucho 20 OperationSets).
/// </summary>
public sealed class ProjectAssignmentContourImporter
{
    private const int MaxIsolationOperationSets = 20;
    private const int MaxListed = 10;
    private readonly IAssignmentContourService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;
    private int _operationSets;
    private int _isolationOperationSets;

    public ProjectAssignmentContourImporter(IAssignmentContourService service, CalendarImportSettings settings, TextWriter output,
        Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _service = service;
        _settings = settings;
        _out = output;
        _delay = delay ?? Task.Delay;
    }

    public async Task<AssignmentContourSummary> RunAsync(Guid projectId, MppProject project, ProjectWorkingTime? workingTime, bool dryRun, CancellationToken ct)
    {
        var inv = CultureInfo.InvariantCulture;
        _operationSets = 0;
        _isolationOperationSets = 0;
        var taskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var resourcePlan = ResourceImportPlanner.Build(project, taskPlan, projectId, _settings);
        var plan = AssignmentContourPlanner.Build(resourcePlan.Assignments, workingTime);
        var before = await ReadAsync(projectId, ct).ConfigureAwait(false);

        var noTimephased = plan.Skipped.Where(s => s.Reason == AssignmentContourPlanner.NoTimephasedReason).ToList();
        Line("Asignaciones Work", $"{resourcePlan.Assignments.Count} del plan de recursos; {plan.Items.Count} con timephased; {plan.Skipped.Count} omitidas");
        foreach (var group in plan.Skipped.GroupBy(s => s.Reason)) Line("Omitidas", $"{group.Count()}: {group.Key}");
        foreach (var s in noTimephased.Take(MaxListed))
            _out.WriteLine($"         asignación {s.Assignment.Source.UniqueId,-7} tarea {s.Assignment.Task.Source.UniqueId,-6} {Trim(s.Assignment.Task.Source.Name, 40)}: Work {H(s.Assignment.Source.WorkHours ?? 0m)} h, sin timephased (queda lineal)");
        if (noTimephased.Count > MaxListed) _out.WriteLine($"         ... {noTimephased.Count - MaxListed} más");
        var notes = plan.Items.Where(i => i.Note is not null).ToList();
        if (notes.Count > 0) Line("AVISO", $"{notes.Count} asignación(es) con timephased Regular distinto del Work del MPP (se carga el timephased)");
        foreach (var i in notes.Take(MaxListed))
            _out.WriteLine($"         asignación {i.Assignment.Source.UniqueId,-7} tarea {i.Assignment.Task.Source.UniqueId,-6}: {i.Note}");

        var results = new Dictionary<Guid, string>();
        var pending = new List<AssignmentContourItem>();
        int missing = 0, equal = 0, outside = 0;
        foreach (var item in plan.Items)
        {
            var id = item.Assignment.AssignmentId;
            if (!before.TryGetValue(id, out var current))
            {
                results[id] = "Omitida (la asignación no existe en Dataverse; ejecuta antes --resources true)";
                missing++;
                continue;
            }
            var diffs = AssignmentContourPlanner.Compare(AssignmentContourPlanner.MppHoursByMonth(item.Contours),
                AssignmentContourPlanner.PoHoursByMonth(current.Slices), AssignmentContourPlanner.EqualToleranceHours);
            if (diffs.Count == 0)
            {
                results[id] = "Sin cambios (PO ya tiene el reparto del MPP)";
                equal++;
                continue;
            }
            if (AssignmentContourPlanner.OutsidePoDates(item, current) is { } outsideText)
            {
                outside++;
                if (outside <= MaxListed) Line("AVISO", $"asignación {item.Assignment.Source.UniqueId} (tarea {item.Assignment.Task.Source.UniqueId}): {outsideText}");
            }
            pending.Add(AssignmentContourPlanner.WithPoMonths(item, current.Slices));
            results[id] = dryRun ? "Se enviaría" : "Actualizada";
        }
        if (outside > MaxListed) Line("AVISO", $"... {outside - MaxListed} asignación(es) más con fechas del MPP fuera de las de PO");

        var batches = AssignmentContourPlanner.Batch(pending);
        var operationCount = batches.Sum(b => b.Count);
        Line("Operaciones", $"{operationCount} ({AssignmentContourPlanner.ContourAction}; una por asignación, más si tiene > {PlatformLimits.MaxContoursPerUpdate} meses)");
        Line("OperationSets", $"{batches.Count} de <= {PlatformLimits.MaxOperationsPerOperationSet} operaciones; uno abierto cada vez (límite {PlatformLimits.MaxOpenOperationSetsPerUser} por usuario)");
        var rejected = new Dictionary<Guid, string>();
        if (dryRun)
        {
            if (batches.Count > 0)
            {
                var sample = batches[0][0];
                Line("Ejemplo", $"asignación {sample.Assignment.Source.UniqueId} ({sample.Assignment.AssignmentId:D}), operación {sample.Part}/{sample.Parts}");
                _out.WriteLine($"         UpdatedContours = {AssignmentContourPlanner.ContoursJson(sample.Contours)}");
            }
            Line("DRY-RUN", "no se ha enviado nada; repite sin --dry-run para cargar el reparto");
        }
        else
        {
            for (var b = 0; b < batches.Count; b++)
            {
                await SendAsync(projectId, batches[b], $"Contour batch {b + 1}/{batches.Count}", rejected, ct).ConfigureAwait(false);
                Line("Lotes enviados", $"{b + 1}/{batches.Count} ({batches[b].Count} operaciones)");
            }
            foreach (var (id, why) in rejected) results[id] = $"RECHAZADA: {why}";
        }

        // Verificación: horas por mes en PO (msdyn_plannedwork) frente al MPP. En dry-run se compara con lo que hay ahora (antes de cargar).
        var after = dryRun || pending.Count == 0 ? before : await ReadAfterAsync(projectId, pending.Where(i => !rejected.ContainsKey(i.Assignment.AssignmentId)).ToList(), ct).ConfigureAwait(false);
        var sentById = pending.ToDictionary(i => i.Assignment.AssignmentId);
        var monthDiffs = new List<(AssignmentContourItem Item, AssignmentContourMonthDiff Diff)>();
        decimal mppHours = 0m, poHours = 0m;
        _out.WriteLine();
        foreach (var planned in plan.Items)
        {
            var id = planned.Assignment.AssignmentId;
            var item = sentById.TryGetValue(id, out var sent) ? sent : planned;
            if (!after.TryGetValue(id, out var po))
            {
                _out.WriteLine($"      asignación {item.Assignment.Source.UniqueId,-7} tarea {item.Assignment.Task.Source.UniqueId,-6} {Trim(item.Assignment.Task.Source.Name, 40),-40} {Trim(item.Assignment.Resource.Source.Name, 24),-24} [{results[id]}]");
                continue;
            }
            var mpp = item.TotalMinutes / 60m;
            var poTotal = po.Slices.Sum(s => s.Hours);
            mppHours += mpp;
            poHours += poTotal;
            var diffs = AssignmentContourPlanner.Compare(AssignmentContourPlanner.MppHoursByMonth(item.Contours), AssignmentContourPlanner.PoHoursByMonth(po.Slices),
                AssignmentContourPlanner.ReportThresholdHours);
            if (!rejected.ContainsKey(id)) monthDiffs.AddRange(diffs.Select(d => (Item: item, Diff: d)));
            var zero = item.ZeroFromPo > 0 ? $"; {item.ZeroFromPo} tramo(s) a 0 donde PO tenía horas" : string.Empty;
            _out.WriteLine($"      asignación {item.Assignment.Source.UniqueId,-7} tarea {item.Assignment.Task.Source.UniqueId,-6} {Trim(item.Assignment.Task.Source.Name, 40),-40} {Trim(item.Assignment.Resource.Source.Name, 24),-24} "
                + $"meses {item.Contours.Count,3}  MPP {H(mpp),9} h  PO {H(poTotal),9} h  meses distintos {diffs.Count,3} [{results[id]}{zero}]");
            if (DataverseClient.Trace is not null)
                _out.WriteLine($"         MPP: {string.Join(" | ", item.Contours.Select(c => $"{c.Month} {H(c.Minutes / 60m)} h"))}");
        }

        var poLabel = dryRun ? "PO actual (antes de cargar)" : "PO";
        _out.WriteLine();
        _out.WriteLine("[AssignmentContour verificación] Horas por mes: msdyn_plannedwork de Project Operations frente al timephased del MPP");
        Line("Meses con diferencia > 0,1 h", $"{monthDiffs.Count} ({monthDiffs.Select(d => d.Item.Assignment.AssignmentId).Distinct().Count()} asignaciones)");
        foreach (var (item, d) in monthDiffs.OrderByDescending(x => Math.Abs(x.Diff.Difference)).Take(MaxListed))
            _out.WriteLine($"         {(dryRun ? "-" : "AVISO")} asignación {item.Assignment.Source.UniqueId,-7} tarea {item.Assignment.Task.Source.UniqueId,-6} {d.Month}: MPP {H(d.MppHours)} h, {poLabel} {H(d.PoHours)} h, diferencia {H(d.Difference)} h");
        if (!dryRun && monthDiffs.Count > 0)
            Line("AVISO", "un mes que no cuadra suele deberse a días no laborables del recurso o de la plantilla en PO (no admiten horas) o a fechas de la asignación distintas en PO; no es un error de la carga");

        var summary = new AssignmentContourSummary(plan.Items.Count, dryRun ? pending.Count : pending.Count - rejected.Count, equal, noTimephased.Count,
            plan.Skipped.Count - noTimephased.Count, missing, rejected.Count, operationCount, _operationSets, monthDiffs.Count, mppHours, poHours);
        _out.WriteLine();
        _out.WriteLine("[AssignmentContour summary]");
        Line("Asignaciones con timephased", summary.Assignments.ToString(inv));
        Line(dryRun ? "Se actualizarían" : "Actualizadas", summary.Updated.ToString(inv));
        Line("Sin cambios (ya iguales)", summary.Equal.ToString(inv));
        Line("Sin timephased (lineales)", summary.NoTimephased.ToString(inv));
        Line("Otras omitidas", summary.OtherSkipped.ToString(inv));
        Line("No existen en Dataverse", summary.Missing.ToString(inv));
        Line("Rechazadas por PO", summary.Rejected.ToString(inv));
        Line("Fechas MPP fuera de PO", outside.ToString(inv));
        Line("Operaciones", summary.Operations.ToString(inv));
        Line("OperationSets ejecutados", dryRun ? "0 (dry-run)" : summary.OperationSets.ToString(inv));
        Line("Meses con diferencia > 0,1 h", summary.MonthsWithDifference.ToString(inv));
        Line("Total horas MPP", H(summary.MppHours));
        Line($"Total horas {(dryRun ? "PO actual" : "PO")}", H(summary.PoHours));
        return summary;
    }

    private async Task<Dictionary<Guid, AssignmentPlannedWork>> ReadAsync(Guid projectId, CancellationToken ct)
        => (await _service.ReadPlannedWorkAsync(projectId, ct).ConfigureAwait(false)).GroupBy(p => p.AssignmentId).ToDictionary(g => g.Key, g => g.First());

    /// <summary>Lee hasta que todas las asignaciones enviadas cuadran (diferencia por mes &lt;= 0,1 h) o se agota CalendarImport.TaskReadbackTimeoutSeconds.</summary>
    private async Task<Dictionary<Guid, AssignmentPlannedWork>> ReadAfterAsync(Guid projectId, IReadOnlyList<AssignmentContourItem> sent, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(_settings.TaskReadbackTimeoutSeconds);
        while (true)
        {
            var rows = await ReadAsync(projectId, ct).ConfigureAwait(false);
            var open = sent.Count(i => !rows.TryGetValue(i.Assignment.AssignmentId, out var r)
                || AssignmentContourPlanner.Compare(AssignmentContourPlanner.MppHoursByMonth(i.Contours), AssignmentContourPlanner.PoHoursByMonth(r.Slices),
                    AssignmentContourPlanner.ReportThresholdHours).Count > 0);
            if (open == 0 || DateTime.UtcNow >= deadline) return rows;
            await _delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
        }
    }

    private async Task SendAsync(Guid projectId, IReadOnlyList<AssignmentContourOperation> operations, string label, Dictionary<Guid, string> rejected, CancellationToken ct)
    {
        try
        {
            await PssBusyRetry.RunAsync(_ => SendOnceAsync(projectId, operations, ct), label, _out, _delay, ct).ConfigureAwait(false);
        }
        catch (InvalidOperationException ex) when (!PssBusyRetry.IsProjectBusy(ex.Message))
        {
            var ids = operations.Select(o => o.Assignment.AssignmentId).Distinct().ToList();
            if (ids.Count == 1)
            {
                rejected[ids[0]] = Short(ex.Message);
                Line("AVISO", $"asignación {operations[0].Assignment.Source.UniqueId} (tarea {operations[0].Assignment.Task.Source.UniqueId}) rechazada por el servicio de planificación: {Short(ex.Message)}");
                return;
            }
            if (_isolationOperationSets + 2 > MaxIsolationOperationSets)
                throw new CalendarImportException(ImportExitCodes.Resources, AssignmentContourPlanner.Stage,
                    $"El servicio de planificación rechaza los contornos y se ha llegado al máximo de {MaxIsolationOperationSets} OperationSets para aislar las asignaciones rechazadas: {ex.Message}", ex);
            _isolationOperationSets += 2;
            var half = ids.Take(ids.Count / 2).ToHashSet();
            Line("AVISO", $"{label} rechazado ({Short(ex.Message)}); se parte en dos lotes ({half.Count} y {ids.Count - half.Count} asignaciones) para aislar las rechazadas");
            await SendAsync(projectId, operations.Where(o => half.Contains(o.Assignment.AssignmentId)).ToList(), label + ".1", rejected, ct).ConfigureAwait(false);
            await SendAsync(projectId, operations.Where(o => !half.Contains(o.Assignment.AssignmentId)).ToList(), label + ".2", rejected, ct).ConfigureAwait(false);
        }
    }

    // Bloque completo (OperationSet nuevo + una operación de contorno por elemento + Execute + espera); PssBusyRetry lo repite entero si el proyecto está ocupado.
    private async Task SendOnceAsync(Guid projectId, IReadOnlyList<AssignmentContourOperation> operations, CancellationToken ct)
    {
        var assignments = operations.Select(o => o.Assignment.AssignmentId).Distinct().Count();
        var operationSetId = await _service.CreateOperationSetAsync(projectId,
            $"Importación MPP: reparto mensual de {assignments} asignaciones ({operations.Count} operaciones)", ct).ConfigureAwait(false);
        _operationSets++;
        try
        {
            foreach (var o in operations)
                await _service.AddContourAsync(operationSetId, o.Assignment.AssignmentId, AssignmentContourPlanner.ContoursJson(o.Contours), ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Sin ejecutar: se abandona para no dejar OperationSets abiertos (máximo 10 por usuario).
            await TryAbandonAsync(operationSetId, ct).ConfigureAwait(false);
            if (ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.BadRequest })
                throw new InvalidOperationException($"Operación de contorno rechazada al añadirla al OperationSet {operationSetId:D}: {ex.Message}", ex);
            throw;
        }
        await _service.ExecuteOperationSetAsync(operationSetId, ct).ConfigureAwait(false);
        await _service.WaitForCompletedAsync(operationSetId, _settings.OperationSetTimeoutSeconds, ct).ConfigureAwait(false);
    }

    private async Task TryAbandonAsync(Guid operationSetId, CancellationToken ct)
    {
        try { await _service.AbandonOperationSetAsync(operationSetId, ct).ConfigureAwait(false); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Line("AVISO", $"no se pudo abandonar el OperationSet {operationSetId:D} ({Short(ex.Message)}); abandónalo con operationset-abandon");
        }
    }

    private static string H(decimal hours) => hours.ToString("0.##", CultureInfo.InvariantCulture);
    private static string Short(string message)
    {
        var text = message.ReplaceLineEndings(" ");
        return text.Length <= 300 ? text : text[..300] + "...";
    }
    private static string Trim(string? name, int length) => (name ?? string.Empty).Length <= length ? name ?? string.Empty : name![..(length - 3)] + "...";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-28}: {value}");
}

public sealed class DataverseAssignmentContourService : IAssignmentContourService
{
    private static readonly Regex DatePattern = new(@"/Date\((-?\d+)\)/", RegexOptions.Compiled);
    private readonly DataverseClient _client;

    public DataverseAssignmentContourService(DataverseClient client) => _client = client;

    public async Task<IReadOnlyList<AssignmentPlannedWork>> ReadPlannedWorkAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_projectid_value eq {projectId:D}");
        var list = new List<AssignmentPlannedWork>();
        foreach (var item in await GetAllAsync($"msdyn_resourceassignments?$select=msdyn_resourceassignmentid,msdyn_start,msdyn_finish,msdyn_plannedwork&$filter={filter}", ct).ConfigureAwait(false))
        {
            if (!Guid.TryParse(item["msdyn_resourceassignmentid"]?.GetValue<string>(), out var id)) continue;
            var slices = new List<AssignmentWorkSlice>();
            if (item["msdyn_plannedwork"]?.GetValue<string>() is { Length: > 0 } json && JsonNode.Parse(json) is JsonArray array)
            {
                foreach (var s in array)
                {
                    var m = DatePattern.Match(s?["Start"]?.GetValue<string>() ?? string.Empty);
                    if (!m.Success || s?["Hours"] is not JsonValue h || !h.TryGetValue<decimal>(out var hours)) continue;
                    var utc = DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)).UtcDateTime, DateTimeKind.Utc);
                    slices.Add(new AssignmentWorkSlice(TimeZoneHelper.ConvertUtcToLocal(utc, AssignmentContourPlanner.MadridTimeZoneCode), hours));
                }
            }
            list.Add(new AssignmentPlannedWork(id, LocalDate(item["msdyn_start"]), LocalDate(item["msdyn_finish"]), slices));
        }
        return list;
    }

    public async Task<Guid> CreateOperationSetAsync(Guid projectId, string description, CancellationToken ct)
    {
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = description
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(operationSetId, description);
        return operationSetId;
    }

    public Task AddContourAsync(Guid operationSetId, Guid assignmentId, string updatedContours, CancellationToken ct)
        => _client.PostActionAsync(AssignmentContourPlanner.ContourAction, new JsonObject
        {
            ["ResourceAssignmentId"] = assignmentId.ToString("D"),
            ["UpdatedContours"] = updatedContours,
            ["OperationSetId"] = operationSetId.ToString("D")
        }, ct);

    public Task ExecuteOperationSetAsync(Guid operationSetId, CancellationToken ct)
        => _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct);

    public Task AbandonOperationSetAsync(Guid operationSetId, CancellationToken ct)
        => _client.PostActionAsync("msdyn_AbandonOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct);

    public async Task WaitForCompletedAsync(Guid operationSetId, int timeoutSeconds, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
        while (true)
        {
            var set = await _client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            var status = PssOperationSets.Observe(operationSetId, set);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await _client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                throw new InvalidOperationException($"El servicio de planificación rechazó los contornos (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
            }
            if (status == PssOperationSets.Completed) return;
            if (status is PssOperationSets.Failed or PssOperationSets.Abandoned)
                throw new InvalidOperationException($"El OperationSet {operationSetId:D} terminó en estado {PssOperationSets.StatusName(status)} sin registro de error.");
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"El OperationSet {operationSetId:D} no llegó a Completed en {timeoutSeconds} s (estado {PssOperationSets.StatusName(status)}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    /// <summary>Fecha y hora UTC de Dataverse ("2027-02-01T07:00:00Z") en hora local del proyecto; null si falta.</summary>
    private static DateTime? LocalDate(JsonNode? node)
        => node is JsonValue v && v.TryGetValue<string>(out var text)
           && DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var utc)
            ? TimeZoneHelper.ConvertUtcToLocal(DateTime.SpecifyKind(utc, DateTimeKind.Utc), AssignmentContourPlanner.MadridTimeZoneCode)
            : null;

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
}
