using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

// Calendario por tarea: las tareas hoja cuyo calendario efectivo en MS Project difiere del calendario elegido para el proyecto en Project Operations
// reciben la plantilla de horario (msdyn_taskworkhourtemplate) cuya huella coincide y msdyn_ignoreresourcecalendar = true.

/// <summary>Tareas hoja con el mismo calendario efectivo (misma huella). La plantilla es solo el horario semanal: las excepciones no viajan.</summary>
public sealed record TaskCalendarGroup(NormalizedCalendar Weekly, string CalendarNames, int ExceptionCount, IReadOnlyList<MppTask> Tasks);

public sealed record TaskCalendarPlan(IReadOnlyList<TaskCalendarGroup> Groups, int LeafTasks, string ChosenCalendarName)
{
    public int TaskCount => Groups.Sum(g => g.Tasks.Count);
}

/// <summary>Plantilla resuelta de cada grupo y plantilla de cada tarea (por UniqueId del MPP).</summary>
public sealed record TaskCalendarResolution(
    IReadOnlyDictionary<int, Guid> TemplateByTaskUid, IReadOnlyList<(TaskCalendarGroup Group, CalendarTemplateResolution Template)> Groups);

/// <summary>Valor actual del calendario de una tarea en Dataverse.</summary>
public sealed record TaskCalendarValue(Guid? TemplateId, string? CalendarId, bool? IgnoreResourceCalendar);

public static class TaskCalendarPlanner
{
    private const int MaxListed = 100;

    private sealed class Accumulator(NormalizedCalendar weekly)
    {
        public NormalizedCalendar Weekly { get; } = weekly;
        public SortedSet<string> Names { get; } = [];
        public int Exceptions { get; set; }
        public List<MppTask> Tasks { get; } = [];
    }

    /// <summary>
    /// Calendario efectivo de cada tarea hoja: el propio de la tarea si lo tiene; si no tiene asignaciones de recursos Work, el del proyecto del MPP;
    /// en otro caso no se hace nada. Solo cuenta si su huella difiere de la del calendario elegido para el proyecto.
    /// </summary>
    public static TaskCalendarPlan Build(MppProject project, ChosenProjectCalendar choice, IReadOnlyList<MppTask> leafTasks, List<string> warnings)
    {
        var chosen = MppCalendarNormalizer.NormalizeBase(choice.Chosen);
        var nonWork = EffectiveCalendarAnalyzer.NonWorkResourceUniqueIds(project);
        var withWork = project.ResourceAssignments
            .Where(a => !a.TaskMissing && !a.ResourceMissing && a.TaskUniqueId is not null && a.ResourceUniqueId is { } r && !nonWork.Contains(r))
            .Select(a => a.TaskUniqueId!.Value).ToHashSet();
        var calendars = new Dictionary<int, (NormalizedCalendar Weekly, string Name, int Exceptions)?>();
        (NormalizedCalendar Weekly, string Name, int Exceptions)? Calendar(int uid)
        {
            if (calendars.TryGetValue(uid, out var cached)) return cached;
            (NormalizedCalendar, string, int)? value = null;
            if (project.Calendars.Any(c => c.UniqueId == uid))
            {
                var (calendar, exceptions) = MppCalendarResolver.ResolveWithInheritance(project, uid);
                value = (MppCalendarNormalizer.NormalizeBase(calendar), calendar.Name ?? $"UniqueId {uid}", exceptions.Count);
            }
            else warnings.Add($"El calendario UniqueId {uid} de una tarea no aparece en Calendars[]; esas tareas no reciben calendario de tarea.");
            calendars[uid] = value;
            return value;
        }

        var byFingerprint = new Dictionary<string, Accumulator>(StringComparer.OrdinalIgnoreCase);
        foreach (var t in leafTasks)
        {
            var uid = t.CalendarUniqueId ?? (withWork.Contains(t.UniqueId) ? (int?)null : choice.ProjectCalendar.UniqueId);
            if (uid is not { } effective || Calendar(effective) is not { } cal) continue;
            if (string.Equals(cal.Weekly.Fingerprint, chosen.Fingerprint, StringComparison.OrdinalIgnoreCase)) continue;
            if (!byFingerprint.TryGetValue(cal.Weekly.Fingerprint, out var group)) byFingerprint[cal.Weekly.Fingerprint] = group = new Accumulator(cal.Weekly);
            group.Names.Add(cal.Name);
            group.Exceptions = Math.Max(group.Exceptions, cal.Exceptions);
            group.Tasks.Add(t);
        }
        var groups = byFingerprint.Values.OrderByDescending(g => g.Tasks.Count)
            .Select(g => new TaskCalendarGroup(g.Weekly, string.Join(" / ", g.Names), g.Exceptions, g.Tasks)).ToList();
        return new TaskCalendarPlan(groups, leafTasks.Count, choice.Chosen.Name ?? "?");
    }

    /// <summary>
    /// Busca la plantilla de cada grupo (solo lectura). Si falta alguna se detiene ANTES de crear el proyecto y lista todos los calendarios sin plantilla.
    /// </summary>
    public static async Task<TaskCalendarResolution> ResolveTemplatesAsync(TaskCalendarPlan plan, CalendarTemplateResolver resolver, CancellationToken ct)
    {
        var resolved = new List<(TaskCalendarGroup, CalendarTemplateResolution)>();
        var problems = new List<string>();
        foreach (var group in plan.Groups)
        {
            try { resolved.Add((group, await resolver.ResolveAsync(group.Weekly, ct).ConfigureAwait(false))); }
            catch (CalendarImportException ex)
            {
                problems.Add($"  - Calendar '{group.CalendarNames}' ({group.Tasks.Count} tasks, {group.Weekly.DisplayPattern}): {ex.Message}");
            }
        }
        if (problems.Count > 0)
        {
            var list = string.Join(Environment.NewLine, problems);
            var message = $"Faltan {problems.Count} Calendar Template(s) para los calendarios de tarea; no se ha creado el proyecto:{Environment.NewLine}{list}";
            throw new CalendarImportException(ImportExitCodes.CalendarTemplate, ImportStages.CalendarTemplateProvisioning, message);
        }
        var map = new Dictionary<int, Guid>();
        foreach (var (group, template) in resolved)
            foreach (var t in group.Tasks) map[t.UniqueId] = template.Id;
        return new TaskCalendarResolution(map, resolved);
    }

    /// <summary>Categoría "Task calendar applied": tareas por plantilla y lista de tareas (máximo 100) con su estado si ya se conoce.</summary>
    public static void Print(TaskCalendarPlan plan, Func<TaskCalendarGroup, string> templateOf, IReadOnlyDictionary<int, string>? statusByUid, TextWriter o)
    {
        var header = $"{plan.TaskCount} of {plan.LeafTasks} leaf tasks (effective calendar differs from the project calendar '{plan.ChosenCalendarName}')";
        o.WriteLine($"      Task calendar applied : {header}");
        foreach (var g in plan.Groups)
        {
            var exceptions = g.ExceptionCount > 0 ? $"; the MPP calendar has {g.ExceptionCount} exception(s) that the template does not carry" : string.Empty;
            o.WriteLine($"          {templateOf(g)}: {g.Tasks.Count} tasks (calendar '{g.CalendarNames}', {g.Weekly.DisplayPattern}){exceptions}");
        }
        var listed = 0;
        foreach (var g in plan.Groups)
            foreach (var t in g.Tasks.OrderBy(t => t.UniqueId))
            {
                if (listed++ >= MaxListed) break;
                var status = statusByUid is not null && statusByUid.TryGetValue(t.UniqueId, out var s) ? $" [{s}]" : string.Empty;
                o.WriteLine($"              task {t.UniqueId} \"{t.Name}\" -> {templateOf(g)}{status}");
            }
        if (plan.TaskCount > MaxListed) o.WriteLine($"              ... {plan.TaskCount - MaxListed} more tasks not listed (max {MaxListed})");
    }
}

/// <summary>
/// Aplica las plantillas de tarea tras crear las tareas y antes de dependencias, esfuerzo, costes y ajuste. Idempotente: lo que ya tiene la plantilla
/// y msdyn_ignoreresourcecalendar = true no se reenvía. Espera a que Project Operations rellene msdyn_taskcalendarid (aplicación asíncrona).
/// </summary>
public sealed class ProjectTaskCalendarApplier
{
    private const int MaxTasksPerOperationSet = 200;
    private readonly IProjectTaskService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    public ProjectTaskCalendarApplier(
        IProjectTaskService service, CalendarImportSettings settings, TextWriter output, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _service = service;
        _settings = settings;
        _out = output;
        _delay = delay ?? Task.Delay;
    }

    public async Task RunAsync(Guid projectId, TaskPlan plan, TaskCalendarPlan calendarPlan, TaskCalendarResolution resolution, IReadOnlySet<Guid> createdNow,
        bool sentOnCreate, CancellationToken ct)
    {
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var entitySet = _settings.DataverseMetadata.CalendarTemplateEntitySet ?? "msdyn_workhourtemplates";
        var targets = plan.Tasks.Where(t => !t.Source.IsSummary && resolution.TemplateByTaskUid.ContainsKey(t.Source.UniqueId)).ToList();
        var current = await _service.ReadTaskCalendarsAsync(projectId, ct).ConfigureAwait(false);
        var status = new Dictionary<int, string>();
        var toUpdate = new List<PlannedTask>();
        foreach (var t in targets)
        {
            var template = resolution.TemplateByTaskUid[t.Source.UniqueId];
            if (current.TryGetValue(t.TaskId, out var value) && value.TemplateId == template && value.IgnoreResourceCalendar == true)
                status[t.Source.UniqueId] = createdNow.Contains(t.TaskId) ? "set on creation" : "already set (not resent)";
            else toUpdate.Add(t);
        }
        var onCreateNote = sentOnCreate ? "sent with the creation (PssCreateV2)" : "creation did not carry it; PssUpdateV2 after creating";
        var plannedText = $"{targets.Count} tasks to carry a task calendar; {targets.Count - toUpdate.Count} already set; {toUpdate.Count} to send with PssUpdateV2";
        Line("Task calendars", $"{plannedText} ({onCreateNote})");

        var updated = 0;
        foreach (var chunk in toUpdate.Chunk(MaxTasksPerOperationSet))
        {
            var entities = chunk.Select(t => TaskEntityBuilder.CalendarUpdate(t.TaskId, resolution.TemplateByTaskUid[t.Source.UniqueId], entitySet)).ToList();
            await _service.UpdateTasksAsync(projectId, entities, $"Importación MPP: calendario de {entities.Count} tareas", ct).ConfigureAwait(false);
            foreach (var t in chunk) status[t.Source.UniqueId] = "updated";
            updated += chunk.Length;
            Line("Task calendars", $"sent {updated}/{toUpdate.Count}");
        }

        if (_service.IsDryRun) Line("Task calendars", "dry-run: nothing sent and nothing awaited");
        else if (targets.Count > 0) await WaitUntilAppliedAsync(projectId, targets, ct).ConfigureAwait(false);
        var seconds = watch.Elapsed.TotalSeconds.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture);
        var alreadySet = status.Count(s => s.Value.StartsWith("already", StringComparison.Ordinal));
        var onCreation = status.Count(s => s.Value == "set on creation");
        Line("Task calendars", $"applied in {seconds} s; sent {updated}, already set {alreadySet}, set on creation {onCreation}");
        TaskCalendarPlanner.Print(calendarPlan, g => $"template '{resolution.Groups.First(x => x.Group == g).Template.Name}'", status, _out);
    }

    // msdyn_taskcalendarid lo rellena Project Operations de forma asíncrona (unos 25 s); después se espera a que las fechas fin dejen de moverse.
    private async Task WaitUntilAppliedAsync(Guid projectId, IReadOnlyList<PlannedTask> targets, CancellationToken ct)
    {
        var timeout = TimeSpan.FromSeconds(Math.Max(_settings.OperationSetTimeoutSeconds, 300));
        var deadline = DateTime.UtcNow + timeout;
        var announced = DateTime.UtcNow;
        while (true)
        {
            var current = await _service.ReadTaskCalendarsAsync(projectId, ct).ConfigureAwait(false);
            var missing = targets.Count(t => !current.TryGetValue(t.TaskId, out var v) || string.IsNullOrWhiteSpace(v.CalendarId));
            if (missing == 0) break;
            if (DateTime.UtcNow >= deadline)
            {
                var message = $"{missing} de {targets.Count} tareas sin msdyn_taskcalendarid tras {timeout.TotalSeconds:0} s; no se continúa con las fases siguientes.";
                throw new TimeoutException(message);
            }
            if (DateTime.UtcNow - announced > TimeSpan.FromSeconds(30))
            {
                Line("Task calendars", $"waiting for Project Operations: {missing} of {targets.Count} tasks without msdyn_taskcalendarid");
                announced = DateTime.UtcNow;
            }
            await _delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
        }
        Dictionary<Guid, DateTime?>? previous = null;
        for (var round = 0; round < 12; round++)
        {
            var ends = (await _service.ReadTasksAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(s => s.Id, s => s.End);
            if (previous is not null && ends.Count == previous.Count && ends.All(e => previous.TryGetValue(e.Key, out var p) && p == e.Value)) return;
            previous = ends;
            await _delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
        }
        Line("WARNING", "task end dates were still changing after 60 s of waiting for the task calendars");
    }

    private void Line(string label, string value) => _out.WriteLine($"      {label,-20}: {value}");
}
