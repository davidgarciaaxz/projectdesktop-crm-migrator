using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProjectOpsExcelImporter.Calendars;

// Fase de tareas del import de calendarios: SOLO estructura básica (nombre, jerarquía, comienzo, duración).
// No se importan dependencias, recursos, asignaciones, costes ni porcentaje completado, y NO se envía Finish:
// el objetivo es observar qué calcula Project Operations a partir de Start + Duration + calendario del proyecto.

/// <summary>Unidades de calendario para convertir la duración del MPP (Weeks/Hours/Months) a días; vienen de AppSettings, como en el importador existente.</summary>
public sealed record TaskDurationRules(decimal HoursPerDay = 8m, decimal DaysPerWeek = 5m, decimal DaysPerMonth = 20m);

/// <summary>Limita la ejecución: por UniqueIds concretos o por las N primeras tareas del fichero. Los ancestros siempre se incluyen.</summary>
public sealed record TaskSelection(int? MaxTasks = null, IReadOnlyList<int>? UniqueIds = null);

public sealed record PlannedTask(MppTask Source, Guid TaskId, Guid? ParentTaskId, decimal? DurationDays, bool AddedAsAncestor);

public sealed record TaskPlan(IReadOnlyList<PlannedTask> Tasks, IReadOnlyList<string> Warnings);

public static class TaskImportPlanner
{
    public const string Stage = "Tasks";

    /// <summary>GUID determinista: misma fórmula y espacio de nombres que el importador existente (ProjectOpsImporter.EnsureDeterministicIds).</summary>
    public static Guid TaskId(Guid projectSourceGuid, Guid taskSourceGuid)
        => DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{projectSourceGuid:D}:task:{taskSourceGuid:D}");

    /// <param name="projectId">GUID real del proyecto en Project Operations; los GUID de las tareas se derivan de él (misma fórmula que el importador existente).
    /// Si es null (vista previa sin Dataverse) se usa el GUID del MPP como marcador.</param>
    public static TaskPlan Build(MppProject project, TaskDurationRules rules, TaskSelection selection, Guid? projectId = null)
    {
        var projectGuid = projectId ?? project.ProjectGuid ?? throw Fail($"El JSON no contiene un GUID de proyecto válido ({MppProjectReader.PropGuid}).");
        var warnings = new List<string>();

        // El orden de creación y de visualización sigue el campo Id del MPP (no el UniqueId ni el orden del array).
        // La tarea resumen del proyecto (UniqueId 0) no se importa: sus hijas son las tareas raíz. Las tareas nulas tampoco.
        var candidates = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).OrderBy(t => t.Id).ToList();
        var byUid = candidates.ToDictionary(t => t.UniqueId);

        HashSet<int> selected;
        if (selection.UniqueIds is { Count: > 0 } ids)
        {
            var missing = ids.Where(id => !byUid.ContainsKey(id)).ToList();
            if (missing.Count > 0) throw Fail($"UniqueId de tarea no encontrado o no importable: {string.Join(", ", missing)}.");
            selected = [.. ids];
        }
        else if (selection.MaxTasks is { } max)
        {
            if (max < 1) throw Fail("El máximo de tareas debe ser >= 1.");
            selected = [.. candidates.Take(max).Select(t => t.UniqueId)];
        }
        else selected = [.. candidates.Select(t => t.UniqueId)];

        var requested = selected.ToHashSet();
        foreach (var uid in requested.ToList())                       // los ancestros son imprescindibles para conservar la jerarquía
        {
            var parentUid = byUid[uid].ParentUniqueId;
            while (parentUid != 0 && byUid.TryGetValue(parentUid, out var parent) && selected.Add(parent.UniqueId))
                parentUid = parent.ParentUniqueId;
        }

        var ordered = candidates.Where(t => selected.Contains(t.UniqueId)).ToList();
        var index = ordered.Select((t, i) => (t.UniqueId, i)).ToDictionary(x => x.UniqueId, x => x.i);
        var ids2 = new Dictionary<int, Guid>();
        foreach (var t in ordered)
        {
            var taskGuid = t.Guid ?? throw Fail($"La tarea UniqueId={t.UniqueId} no tiene Guid; es necesario para el GUID determinista.");
            ids2[t.UniqueId] = TaskId(projectGuid, taskGuid);
        }

        var planned = new List<PlannedTask>();
        foreach (var t in ordered)
        {
            Guid? parentId = null;
            if (t.ParentUniqueId != 0 && ids2.TryGetValue(t.ParentUniqueId, out var pid))
            {
                if (index[t.ParentUniqueId] > index[t.UniqueId])
                    throw Fail($"La tarea {t.UniqueId} aparece antes que su padre {t.ParentUniqueId}; el orden del fichero no permite crear la jerarquía.");
                parentId = pid;
            }
            else if (t.ParentUniqueId != 0)
                warnings.Add($"Tarea {t.UniqueId}: su padre {t.ParentUniqueId} no es importable; se crea como tarea raíz.");

            planned.Add(new PlannedTask(t, ids2[t.UniqueId], parentId, t.IsSummary ? null : ToDays(t, rules), !requested.Contains(t.UniqueId)));
            if (string.IsNullOrWhiteSpace(t.Name)) warnings.Add($"Tarea {t.UniqueId} sin nombre; se usará 'Task {t.UniqueId}'.");
        }
        return new TaskPlan(planned, warnings);
    }

    /// <summary>Duración en días (2 decimales, como el importador existente). Unidades no soportadas = error explícito.</summary>
    public static decimal? ToDays(MppTask task, TaskDurationRules rules)
    {
        if (task.DurationValue is not { } v) return null;
        var days = (task.DurationUnits ?? "Days").ToLowerInvariant() switch
        {
            "days" => v,
            "hours" => v / rules.HoursPerDay,
            "minutes" => v / (rules.HoursPerDay * 60m),
            "weeks" => v * rules.DaysPerWeek,
            "months" => v * rules.DaysPerMonth,
            var other => throw Fail($"Unidad de duración '{other}' no soportada en la tarea {task.UniqueId}.")
        };
        return TaskDurations.Truncate(days);
    }

    private static CalendarImportException Fail(string message) => new(ImportExitCodes.Tasks, Stage, message);
}

/// <summary>
/// Duración que se envía a PO: msdyn_duration admite como máximo 2 decimales (ScheduleAPI-AV-0012). Se trunca hacia abajo, nunca hacia arriba: el redondeo
/// al alza añade minutos que pueden llevar el fin al día siguiente (225,5 h = 28,1875 d; 28,19 d son 1,2 min más y el fin pasa del viernes al lunes).
/// </summary>
public static class TaskDurations
{
    public static decimal Truncate(decimal days) => Math.Floor(days * 100m) / 100m;
}

/// <summary>Valores de calendarImport.durationByDatesPolicy.</summary>
public static class DurationByDatesPolicy
{
    public const string Off = "Off";
    public const string Adjust = "Adjust";
}

/// <summary>Una tarea hoja cuya duración se sustituye por la calculada con las fechas: valor y unidad originales del MPP y días enviados.</summary>
public sealed record DurationByDatesAdjustment(int UniqueId, string Name, decimal MppValue, string? MppUnits, decimal MppDays, decimal DatesDays)
{
    public string Describe()
    {
        var inv = CultureInfo.InvariantCulture;
        var percent = (DatesDays - MppDays) / MppDays * 100m;
        return $"UniqueId {UniqueId} \"{Name}\": MPP {MppDays.ToString("0.##", inv)} days -> {DatesDays.ToString("0.##", inv)} days "
            + $"(project working time between Start and Finish; {percent.ToString("+0.0;-0.0", inv)} %)";
    }
}

public sealed record DurationByDatesResult(
    MppProject Project, IReadOnlyList<DurationByDatesAdjustment> Adjusted, int Evaluated, int SkippedSplit, int SkippedTaskCalendar, int SkippedElapsed)
{
    public int Skipped => SkippedSplit + SkippedTaskCalendar + SkippedElapsed;

    public string Summary => $"{Adjusted.Count} adjusted / {Evaluated} evaluated / {Skipped} skipped "
        + $"(split {SkippedSplit}, task calendar {SkippedTaskCalendar}, elapsed {SkippedElapsed})";
}

/// <summary>
/// durationByDatesPolicy = Adjust: cuando la duración de una tarea hoja del MPP no es coherente con el tiempo laborable del calendario del proyecto entre su
/// Start y su Finish (p. ej. el MPP la programó con más horas por día que las de la jornada con la que se expresan los "días"), se envía a Project Operations
/// la duración calculada con las fechas: minutos laborables entre Start y Finish / minutos por día, truncada a 2 decimales (TaskDurations). Se aplica sobre el
/// modelo antes de partir las tareas largas, así que la división por límite, la prevalidación y el envío ven la misma duración.
/// Solo tareas hoja con duración > 0, Start y Finish, sin calendario propio, sin tramos (IsSplit) y sin unidades elapsed.
/// </summary>
public static class DurationByDatesAdjuster
{
    /// <summary>
    /// Unidades elapsed del MPP. MppReader vuelca TimeUnit.ToString() de MPXJ en Duration.Units, es decir ElapsedMinutes, ElapsedHours, ElapsedDays,
    /// ElapsedWeeks, ElapsedMonths, ElapsedYears o ElapsedPercent (el prefijo "Elapsed" es lo que se comprueba).
    /// </summary>
    public static bool IsElapsed(string? units) => units is not null && units.StartsWith("Elapsed", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Tiempo laborable del calendario del proyecto tal como se aplica en Project Operations: calendario elegido por projectCalendarSource, sus WorkWeeks
    /// (si ApplyWorkWeeks) y las excepciones normalizadas (si ApplyCalendarExceptions), con las recurrentes ya expandidas.
    /// </summary>
    public static ProjectWorkingTime BuildWorkingTime(MppProject project, CalendarImportSettings settings)
    {
        var choice = ProjectCalendarSelector.Choose(project, settings, []);
        var exceptions = settings.ApplyCalendarExceptions
            ? MppExceptionNormalizer.Normalize(project with { Exceptions = choice.Exceptions }, choice.Chosen, settings, [])
            : [];
        var mapped = exceptions.Select(e => ToMppException(choice.Chosen.UniqueId, e)).ToList();
        var chosen = choice.Chosen with { WorkWeeks = settings.ApplyWorkWeeks ? choice.Chosen.WorkWeeks : [] };
        return new ProjectWorkingTime(choice with { Chosen = chosen, Exceptions = mapped });
    }

    public static DurationByDatesResult Apply(MppProject project, CalendarImportSettings settings, ProjectWorkingTime workingTime)
    {
        var rules = settings.DurationRules;
        var minutesPerDay = rules.HoursPerDay * 60m;
        var adjusted = new List<DurationByDatesAdjustment>();
        var tasks = new List<MppTask>(project.Tasks.Count);
        int evaluated = 0, skippedSplit = 0, skippedCalendar = 0, skippedElapsed = 0;
        foreach (var t in project.Tasks)
        {
            tasks.Add(t);
            var candidate = !t.IsNull && !t.IsProjectSummaryTask && !t.IsSummary && !t.IsMilestone && t.DurationValue is > 0m
                && t.Start is { } start && t.Finish is { } finish && finish > start;
            if (!candidate) continue;
            if (IsElapsed(t.DurationUnits)) { skippedElapsed++; continue; }
            if (t.IsSplit) { skippedSplit++; continue; }
            if (t.CalendarUniqueId is not null) { skippedCalendar++; continue; }
            decimal? mppDays;
            try { mppDays = TaskImportPlanner.ToDays(t, rules); }
            catch (CalendarImportException) { continue; }        // unidad no soportada: se deja como está; falla donde ya fallaba
            if (mppDays is not > 0m) continue;

            evaluated++;
            var datesDays = TaskDurations.Truncate(workingTime.WorkingMinutes(t.Start!.Value, t.Finish!.Value) / minutesPerDay);
            var diff = Math.Abs(datesDays - mppDays.Value);
            if (datesDays <= 0m || diff <= settings.DurationByDatesMinDiffDays || diff / mppDays.Value * 100m <= settings.DurationByDatesMinDiffPercent) continue;
            adjusted.Add(new DurationByDatesAdjustment(t.UniqueId, t.Name, t.DurationValue!.Value, t.DurationUnits, mppDays.Value, datesDays));
            tasks[^1] = t with { DurationValue = datesDays, DurationUnits = "Days" };
        }
        return new DurationByDatesResult(project with { Tasks = tasks }, adjusted, evaluated, skippedSplit, skippedCalendar, skippedElapsed);
    }

    private static MppException ToMppException(int calendarUniqueId, NormalizedCalendarException e)
    {
        static string Hm(int minute) => $"{Math.Min(minute, 1439) / 60:00}:{Math.Min(minute, 1439) % 60:00}";
        var periods = e.Working ? e.Periods.Select(p => $"{Hm(Convert.ToInt32(p.StartMinute))}-{Hm(Convert.ToInt32(p.EndMinute))}").ToList() : [];
        return new MppException(
            CalendarUniqueId: calendarUniqueId, CalendarName: null, Name: e.SourceName, From: e.From, To: e.To, Working: e.Working, Periods: periods,
            IsRecurring: false, RecurrenceType: null, Frequency: null, Occurrences: null, UseEndDate: false, RecurrenceStart: null, RecurrenceFinish: null,
            Relative: false, DayOfWeek: null, DayNumber: null, MonthNumber: null, WeeklyDays: [], RecurrenceDescription: null, ExpandedOccurrenceCount: null);
    }
}

/// <summary>Notas de la tarea del MPP -> msdyn_descriptionplaintext. Un único criterio de normalización para enviar y para comparar.</summary>
public static class TaskNotes
{
    /// <summary>Texto plano de la nota.</summary>
    public const string Attribute = "msdyn_descriptionplaintext";
    /// <summary>La misma nota en HTML (formato del editor de Project Operations: una &lt;div&gt; por línea).</summary>
    public const string HtmlAttribute = "msdyn_description";

    /// <summary>
    /// Nota ya normalizada -> HTML como el que guarda Project Operations: <c>&lt;div&gt;línea&lt;/div&gt;</c> por línea y <c>&lt;div&gt;&lt;br&gt;&lt;/div&gt;</c> para las líneas vacías
    /// (también las que solo tienen tabuladores). Se escapan &amp; &lt; &gt;, y para que HTML no los pierda cada tabulador pasa a 4 espacios no separables
    /// y las series de espacios se conservan con &amp;nbsp;.
    /// </summary>
    public static string ToHtml(string normalized)
    {
        var html = new System.Text.StringBuilder();
        foreach (var line in normalized.Split('\n'))
        {
            if (line.Trim().Length == 0) { html.Append("<div><br></div>"); continue; }
            var text = line.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\t", "    ");
            text = System.Text.RegularExpressions.Regex.Replace(text, " {2,}", m => " " + string.Concat(Enumerable.Repeat("&nbsp;", m.Length - 1)));
            if (text.StartsWith(' ')) text = "&nbsp;" + text[1..];
            html.Append("<div>").Append(text).Append("</div>");
        }
        return html.ToString();
    }

    /// <summary>
    /// Compara dos HTML de nota como los entiende Project Operations: éste reescribe <c>&amp;nbsp;</c> como <c>&amp;#160;</c> (mismo carácter)
    /// y puede cambiar mayúsculas de etiquetas, <c>&lt;br/&gt;</c> por <c>&lt;br&gt;</c> y espacios o saltos de línea entre etiquetas.
    /// </summary>
    public static bool HtmlEquivalent(string? left, string? right) => string.Equals(NormalizeHtml(left), NormalizeHtml(right), StringComparison.Ordinal);

    private static string NormalizeHtml(string? html)
    {
        if (string.IsNullOrEmpty(html)) return string.Empty;
        const RegexOptions Ignore = RegexOptions.IgnoreCase;
        var value = Regex.Replace(html, "&nbsp;|&#160;|&#xa0;", "&nbsp;", Ignore);
        value = Regex.Replace(value, @"<\s*br\s*/?\s*>", "<br>", Ignore);
        value = Regex.Replace(value, @"</?[A-Za-z][A-Za-z0-9]*", m => m.Value.ToLowerInvariant());
        value = Regex.Replace(value, @">\s+<", "><");
        value = Regex.Replace(value, @"[ \t\r\n]+", " ");
        return value.Trim();
    }

    /// <summary>Saltos de línea unificados (\n) y sin espacios finales; null si no hay texto. Los tabuladores y las líneas intermedias se conservan.</summary>
    public static string? Normalize(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var value = text.Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd();
        return value.Length == 0 ? null : value;
    }
}

/// <summary>Notas de una tarea tal como están en Dataverse: texto plano y HTML.</summary>
public sealed record TaskNotesValue(string? Plain, string? Html);

/// <summary>Atributos que se envían a la Project Scheduling API para cada tarea (mismos nombres que el importador existente).</summary>
public static class TaskEntityBuilder
{
    public static JsonObject Build(PlannedTask task, Guid projectId, Guid bucketId, int timeZoneCode, Guid? workHourTemplateId = null,
        string templateEntitySet = "msdyn_workhourtemplates")
    {
        var s = task.Source;
        var entity = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
            ["msdyn_projecttaskid"] = task.TaskId.ToString("D"),
            ["msdyn_subject"] = string.IsNullOrWhiteSpace(s.Name) ? $"Task {s.UniqueId}" : s.Name,
            ["msdyn_project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_projectbucket@odata.bind"] = $"/msdyn_projectbuckets({bucketId:D})",
            ["msdyn_LinkStatus"] = 192350000,
            ["msdyn_outlinelevel"] = s.OutlineLevel,
            // Orden visible de la tarea = campo Id del MPP (así no depende del orden ni del lote en que se creen).
            // Project Operations exige un valor decimal MAYOR que 1 (comprobado: rechaza 1), por eso Id + 1; el orden relativo se conserva.
            ["msdyn_displaysequence"] = (double)(s.Id + 1)
        };
        if (task.ParentTaskId is { } parent) entity["msdyn_parenttask@odata.bind"] = $"/msdyn_projecttasks({parent:D})";
        if (TaskNotes.Normalize(s.Notes) is { } notes)
        {
            entity[TaskNotes.Attribute] = notes;                          // texto plano
            entity[TaskNotes.HtmlAttribute] = TaskNotes.ToHtml(notes);    // mismo contenido en HTML
        }

        // Las tareas resumen las calcula Project Operations a partir de sus hijas. Finish no se envía nunca.
        if (!s.IsSummary)
        {
            if (s.Start is { } start)
            {
                var utcStart = TimeZoneHelper.ConvertMppToUtc(start, timeZoneCode);
                entity["msdyn_scheduledstart"] = utcStart.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            }
            if (task.DurationDays is { } days) entity["msdyn_duration"] = TaskDurations.Truncate(days);     // los hitos van con duración 0
            if (workHourTemplateId is { } template) SetCalendar(entity, template, templateEntitySet);
        }
        return entity;
    }

    /// <summary>Calendario de la tarea: plantilla de horario (lookup) e ignorar el calendario del recurso (msdyn_taskcalendarid lo rellena PO).</summary>
    public static void SetCalendar(JsonObject entity, Guid templateId, string templateEntitySet)
    {
        entity["msdyn_taskworkhourtemplate@odata.bind"] = $"/{templateEntitySet}({templateId:D})";
        entity["msdyn_ignoreresourcecalendar"] = true;
    }

    /// <summary>Entidad mínima para msdyn_PssUpdateV2 que fija solo el calendario de la tarea.</summary>
    public static JsonObject CalendarUpdate(Guid taskId, Guid templateId, string templateEntitySet)
    {
        var entity = new JsonObject { ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask", ["msdyn_projecttaskid"] = taskId.ToString("D") };
        SetCalendar(entity, templateId, templateEntitySet);
        return entity;
    }
}

public sealed record TaskSnapshot(Guid Id, string? Name, DateTime? Start, DateTime? End, decimal? DurationDays, decimal? Effort = null,
    decimal? Progress = null, decimal? EffortCompleted = null, decimal? EffortRemaining = null);

public interface IProjectTaskService
{
    Task<Guid> GetDefaultBucketIdAsync(Guid projectId, CancellationToken cancellationToken);
    Task<IReadOnlySet<Guid>> GetExistingTaskIdsAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Crea las tareas con la Project Scheduling API (OperationSet + PssCreate + ExecuteOperationSet).</summary>
    Task CreateTasksAsync(Guid projectId, IReadOnlyList<JsonObject> entities, CancellationToken cancellationToken);
    Task WaitForTaskAsync(Guid taskId, CancellationToken cancellationToken);
    /// <summary>Abandona el último OperationSet de creación si sigue abierto o pendiente; devuelve una descripción de lo hecho para la traza.</summary>
    Task<string> AbandonLastOperationSetAsync(CancellationToken cancellationToken) => Task.FromResult("nothing to abandon");
    Task<IReadOnlyList<TaskSnapshot>> ReadTasksAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>True con --dry-run: no se escribe nada y no hay nada que esperar.</summary>
    bool IsDryRun => false;
    /// <summary>Plantilla de horario, msdyn_taskcalendarid e ignorar calendario del recurso de cada tarea del proyecto.</summary>
    Task<IReadOnlyDictionary<Guid, TaskCalendarValue>> ReadTaskCalendarsAsync(Guid projectId, CancellationToken cancellationToken)
        => Task.FromResult<IReadOnlyDictionary<Guid, TaskCalendarValue>>(new Dictionary<Guid, TaskCalendarValue>());
    /// <summary>Actualiza tareas con msdyn_PssUpdateV2 en un OperationSet y espera a que termine (o a que el servicio informe de un error).</summary>
    Task UpdateTasksAsync(Guid projectId, IReadOnlyList<JsonObject> entities, string description, CancellationToken cancellationToken) => Task.CompletedTask;
    /// <summary>Notas actuales (texto plano y HTML) de las tareas del proyecto: id -> valores (null si están vacíos).</summary>
    Task<IReadOnlyDictionary<Guid, TaskNotesValue>> ReadTaskNotesAsync(Guid projectId, CancellationToken cancellationToken);
    /// <summary>Actualiza msdyn_descriptionplaintext y msdyn_description de las tareas con msdyn_PssUpdateV2 y espera a que lo reflejen (o a que el servicio informe de un error).</summary>
    Task UpdateTaskNotesAsync(Guid projectId, IReadOnlyList<(Guid TaskId, string Plain, string Html)> updates, CancellationToken cancellationToken);
}

public static class TaskCrossing
{
    public static HashSet<DateOnly> NonWorkingDays(IEnumerable<NormalizedCalendarException> exceptions)
    {
        var set = new HashSet<DateOnly>();
        foreach (var e in exceptions.Where(e => !e.Working))
            for (var d = e.From; d <= e.To; d = d.AddDays(1)) set.Add(d);
        return set;
    }

    /// <summary>Días no laborables (excepciones) que caen dentro del período Start..Finish del MPP.</summary>
    public static List<DateOnly> Crossed(MppTask task, HashSet<DateOnly> nonWorkingDays)
    {
        if (task.IsSummary || task.Start is not { } start || task.Finish is not { } finish) return [];
        var from = DateOnly.FromDateTime(start);
        var to = DateOnly.FromDateTime(finish);
        return nonWorkingDays.Where(d => d >= from && d <= to).OrderBy(d => d).ToList();
    }
}

/// <summary>Lote de creación de tareas; ForcedCut = corte dentro de un subárbol que no cabe en un lote (las hijas siguen en el lote).</summary>
public sealed record TaskBatch(IReadOnlyList<PlannedTask> Tasks, bool ForcedCut);

/// <summary>
/// Reparte las tareas pendientes (en orden de esquema, padre antes que hijas) en lotes de como máximo maxSize cortando solo en fronteras seguras:
/// la tarea siguiente no tiene padre pendiente o su padre ya está en un lote anterior. Si ningún corte es seguro (un subárbol no cabe), corta en maxSize
/// y lo marca como ForcedCut; el importador espera entonces a ver completado el lote antes de enviar las hijas.
/// </summary>
public static class TaskBatchPlanner
{
    public static List<TaskBatch> Split(IReadOnlyList<PlannedTask> pending, int maxSize)
    {
        var index = new Dictionary<Guid, int>();
        for (var i = 0; i < pending.Count; i++) index[pending[i].TaskId] = i;
        var batches = new List<TaskBatch>();
        var start = 0;
        while (start < pending.Count)
        {
            var end = Math.Min(start + maxSize, pending.Count);
            var forced = false;
            if (end < pending.Count && !IsSafeCut(pending, index, start, end))
            {
                var safe = end - 1;
                while (safe > start && !IsSafeCut(pending, index, start, safe)) safe--;
                if (safe > start) end = safe;
                else forced = true;
            }
            batches.Add(new TaskBatch(pending.Skip(start).Take(end - start).ToList(), forced));
            start = end;
        }
        return batches;
    }

    // Cortar antes de pending[next] es seguro si su padre no está en el lote que empieza en start (las siguientes tampoco: el esquema es un árbol).
    private static bool IsSafeCut(IReadOnlyList<PlannedTask> pending, Dictionary<Guid, int> index, int start, int next)
        => pending[next].ParentTaskId is not { } parent || !index.TryGetValue(parent, out var parentIndex) || parentIndex < start;

    /// <summary>Informe offline: cómo se cortarían los lotes y cuántos cortes de tamaño fijo habrían separado a una hija de su padre.</summary>
    public static void PrintPlan(IReadOnlyList<PlannedTask> tasks, int maxSize, TextWriter o)
    {
        var batches = Split(tasks, maxSize);
        var index = new Dictionary<Guid, int>();
        for (var i = 0; i < tasks.Count; i++) index[tasks[i].TaskId] = i;
        var position = 0;
        var forcedCount = 0;
        o.WriteLine($"      Batches (max {maxSize})   : {batches.Count} for {tasks.Count} tasks; a cut needs the next task without parent in the batch");
        foreach (var (batch, number) in batches.Select((b, n) => (b, n + 1)))
        {
            position += batch.Tasks.Count;
            var last = batch.Tasks[^1].Source;
            var next = position < tasks.Count ? tasks[position].Source : null;
            if (batch.ForcedCut) forcedCount++;
            var cut = next is null ? "end"
                : batch.ForcedCut ? $"FORCED: next {next.UniqueId} (level {next.OutlineLevel}) is a child of {next.ParentUniqueId}, inside this batch"
                : $"safe: next {next.UniqueId} (level {next.OutlineLevel}, parent {next.ParentUniqueId})";
            o.WriteLine($"          batch {number,3}: {batch.Tasks.Count,3} tasks, last {last.UniqueId} (level {last.OutlineLevel}); {cut}");
        }
        var unsafeFixed = 0;
        for (var boundary = maxSize; boundary < tasks.Count; boundary += maxSize)
            if (tasks[boundary].ParentTaskId is { } p && index.TryGetValue(p, out var pi) && pi >= boundary - maxSize) unsafeFixed++;
        o.WriteLine($"      Forced cuts           : {forcedCount}; cuts of the previous fixed-size batching that split a child from its parent: {unsafeFixed}");
    }
}

public sealed record TaskImportSummary(int Selected, int Created, int AlreadyExisting, int Match, int Difference, int CrossingMatch, int CrossingDifference, bool ReadbackComplete,
    int NotesSent = 0, int NotesUpdated = 0, int NotesAlreadyEqual = 0);

/// <summary>Crea las tareas (idempotente), lee de Dataverse lo que calcula Project Operations y lo compara con el MPP sin corregir nada.</summary>
public sealed class ProjectTaskImporter
{
    private readonly IProjectTaskService _service;
    private readonly CalendarImportSettings _settings;
    private readonly TextWriter _out;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;
    private readonly TaskCalendarPlan? _calendarPlan;
    private readonly TaskCalendarResolution? _calendars;
    private readonly IReadOnlyDictionary<int, DurationByDatesAdjustment> _durationsByDates;
    private bool _calendarOnCreate = true;

    public ProjectTaskImporter(
        IProjectTaskService service, CalendarImportSettings settings, TextWriter output, Func<TimeSpan, CancellationToken, Task>? delay = null,
        TaskCalendarPlan? calendarPlan = null, TaskCalendarResolution? calendars = null,
        IReadOnlyDictionary<int, DurationByDatesAdjustment>? durationsByDates = null)
    {
        _durationsByDates = durationsByDates ?? new Dictionary<int, DurationByDatesAdjustment>();
        _calendarPlan = calendarPlan;
        _calendars = calendars;
        _service = service;
        _settings = settings;
        _out = output;
        _delay = delay ?? Task.Delay;
    }

    public async Task<TaskImportSummary> RunAsync(Guid projectId, MppProject project, IReadOnlyList<NormalizedCalendarException> exceptions,
        ImportState state, Action save, CancellationToken ct)
    {
        const int timeZoneCode = 105;  // Madrid
        var plan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), projectId);
        var summaryCount = plan.Tasks.Count(t => t.Source.IsSummary);
        var milestones = plan.Tasks.Count(t => !t.Source.IsSummary && t.DurationDays == 0);
        Line("Selected", $"{plan.Tasks.Count} ({summaryCount} summary, {plan.Tasks.Count - summaryCount} leaf, of which {milestones} milestones; {plan.Tasks.Count(t => t.AddedAsAncestor)} added as ancestors)");
        foreach (var w in plan.Warnings) Line("WARNING", w);

        var bucketId = await GetBucketAsync(projectId, ct).ConfigureAwait(false);
        state.BucketId = bucketId;
        var existing = await _service.GetExistingTaskIdsAsync(projectId, ct).ConfigureAwait(false);
        var pending = plan.Tasks.Where(t => !existing.Contains(t.TaskId)).ToList();
        foreach (var t in plan.Tasks) state.TaskIds[t.Source.UniqueId] = t.TaskId;                // UniqueID MPP -> GUID en Project Operations
        foreach (var t in plan.Tasks.Where(t => existing.Contains(t.TaskId))) state.CreatedTasks.Add(t.Source.UniqueId);
        save();
        Line("Existing", $"{plan.Tasks.Count - pending.Count} already in Dataverse (not recreated)");

        var created = 0;
        foreach (var item in TaskBatchPlanner.Split(pending, _settings.TaskBatchSize))
        {
            var batch = item.Tasks.ToArray();
            await SendBatchWithTaskNotFoundRetryAsync(projectId, bucketId, timeZoneCode, batch, created, ct).ConfigureAwait(false);
            await WaitUntilVisibleAsync(projectId, batch, ct).ConfigureAwait(false);   // nunca se envía el siguiente lote sin ver todas las tareas de este
            foreach (var t in batch) state.CreatedTasks.Add(t.Source.UniqueId);
            created += batch.Length;
            save();
            var forcedNote = item.ForcedCut ? " (cut inside a subtree; waited for completion before the children)" : string.Empty;
            Line("Created", $"{created}/{pending.Count}{forcedNote}");
        }

        // Notas: las tareas nuevas ya las llevan en la creación; las que ya existían se actualizan solo si el texto difiere.
        var notesSent = pending.Count(t => TaskNotes.Normalize(t.Source.Notes) is not null);
        int notesUpdated = 0, notesEqual = 0;
        var pendingIds = pending.Select(t => t.TaskId).ToHashSet();
        var withNotes = plan.Tasks.Where(t => !pendingIds.Contains(t.TaskId) && TaskNotes.Normalize(t.Source.Notes) is not null).ToList();
        if (withNotes.Count > 0)
        {
            var current = await _service.ReadTaskNotesAsync(projectId, ct).ConfigureAwait(false);
            var changes = new List<(Guid TaskId, string Plain, string Html)>();
            foreach (var t in withNotes)
            {
                var target = TaskNotes.Normalize(t.Source.Notes)!;
                var targetHtml = TaskNotes.ToHtml(target);
                var equal = current.TryGetValue(t.TaskId, out var now)
                    && TaskNotes.Normalize(now.Plain) == target && TaskNotes.HtmlEquivalent(now.Html, targetHtml);
                if (equal) notesEqual++;
                else changes.Add((t.TaskId, target, targetHtml));
            }
            foreach (var batch in changes.Chunk(_settings.TaskBatchSize))
            {
                await _service.UpdateTaskNotesAsync(projectId, batch, ct).ConfigureAwait(false);
                notesUpdated += batch.Length;
            }
        }
        Line("Notes", $"sent with creation {notesSent}; updated on existing tasks {notesUpdated}; already equal {notesEqual} (msdyn_descriptionplaintext + msdyn_description as HTML)");

        // Calendario por tarea: antes de leer las fechas y de las fases siguientes (dependencias, esfuerzo, costes y ajuste dependen de fechas y costes).
        if (_calendars is { TemplateByTaskUid.Count: > 0 } && _calendarPlan is not null)
        {
            var applier = new ProjectTaskCalendarApplier(_service, _settings, _out, _delay);
            await applier.RunAsync(projectId, plan, _calendarPlan, _calendars, pendingIds, _calendarOnCreate, ct).ConfigureAwait(false);
        }

        var (snapshots, complete) = await ReadBackAsync(projectId, plan, ct).ConfigureAwait(false);
        return Compare(plan, snapshots, complete, TaskCrossing.NonWorkingDays(exceptions), created, plan.Tasks.Count - pending.Count) with
        {
            NotesSent = notesSent, NotesUpdated = notesUpdated, NotesAlreadyEqual = notesEqual
        };
    }

    private const int MaxBatchAttempts = 3;
    private static readonly TimeSpan TaskNotFoundWait = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Envía un lote de tareas; si falla con E_TASKNOTFOUND abandona su OperationSet, espera 30 s y lo reintenta (3 intentos en total) antes de parar.
    /// Los ids de tarea son deterministas y el lote fallido no crea nada (y E_DUPLICATE_ID ya se trata al enviar), así que el reintento no duplica.
    /// </summary>
    private async Task SendBatchWithTaskNotFoundRetryAsync(
        Guid projectId, Guid bucketId, int timeZoneCode, PlannedTask[] batch, int alreadyCreated, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await PssOperationSets.SendWithDuplicateRetryAsync<PlannedTask>(batch, async part =>
                {
                    var entities = part.Select(t => TaskEntityBuilder.Build(t, projectId, bucketId, timeZoneCode, TemplateFor(t), TemplateEntitySet)).ToList();
                    await _service.CreateTasksAsync(projectId, entities, ct).ConfigureAwait(false);
                    await _service.WaitForTaskAsync(part[^1].TaskId, ct).ConfigureAwait(false);
                }, () => _service.GetExistingTaskIdsAsync(projectId, ct), t => t.TaskId, message => Line("WARNING", message),
                    _out, _delay, ct).ConfigureAwait(false);
                return;
            }
            catch (Exception ex) when (PssOperationSets.IsTaskNotFound(ex) && attempt < MaxBatchAttempts)
            {
                var abandoned = await _service.AbandonLastOperationSetAsync(ct).ConfigureAwait(false);
                var wait = $"waiting {TaskNotFoundWait.TotalSeconds:0} s before retrying the same batch";
                Line("WARNING", $"E_TASKNOTFOUND after {alreadyCreated} tasks (attempt {attempt}/{MaxBatchAttempts}); OperationSet: {abandoned}; {wait}");
                await _delay(TaskNotFoundWait, ct).ConfigureAwait(false);
            }
            catch (Exception ex) when (_calendarOnCreate && batch.Any(t => TemplateFor(t) is not null) && !PssOperationSets.IsTaskNotFound(ex))
            {
                // El servicio ha rechazado el calendario en la creación: se reintenta el mismo lote sin él y se aplica después con PssUpdateV2.
                var abandoned = await _service.AbandonLastOperationSetAsync(ct).ConfigureAwait(false);
                _calendarOnCreate = false;
                var rejected = $"PssCreateV2 rejected the task calendar fields ({ex.Message.ReplaceLineEndings(" ")}); OperationSet: {abandoned}";
                Line("WARNING", rejected + "; creating without them and applying them with PssUpdateV2 afterwards");
                attempt--;
            }
        }
    }

    private string TemplateEntitySet => _settings.DataverseMetadata.CalendarTemplateEntitySet ?? "msdyn_workhourtemplates";

    private Guid? TemplateFor(PlannedTask task)
    {
        if (!_calendarOnCreate || task.Source.IsSummary || _calendars is null) return null;
        return _calendars.TemplateByTaskUid.TryGetValue(task.Source.UniqueId, out var id) ? id : null;
    }

    private async Task WaitUntilVisibleAsync(Guid projectId, IReadOnlyList<PlannedTask> batch, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(_settings.OperationSetTimeoutSeconds);
        while (true)
        {
            var existing = await _service.GetExistingTaskIdsAsync(projectId, ct).ConfigureAwait(false);
            var missing = batch.Count(t => !existing.Contains(t.TaskId));
            if (missing == 0) return;
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"{missing} tarea(s) del lote no aparecen en Dataverse tras {_settings.OperationSetTimeoutSeconds} s.");
            await _delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    private async Task<Guid> GetBucketAsync(Guid projectId, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { return await _service.GetDefaultBucketIdAsync(projectId, ct).ConfigureAwait(false); }
            catch (InvalidDataException) when (attempt < 5) { await _delay(TimeSpan.FromSeconds(2 * attempt), ct).ConfigureAwait(false); }
        }
    }

    /// <summary>Project Operations puede tardar en calcular fechas: se reintenta hasta que todas las tareas no resumen tengan Start y End.</summary>
    private async Task<(Dictionary<Guid, TaskSnapshot> Snapshots, bool Complete)> ReadBackAsync(Guid projectId, TaskPlan plan, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow.AddSeconds(_settings.TaskReadbackTimeoutSeconds);
        while (true)
        {
            var all = (await _service.ReadTasksAsync(projectId, ct).ConfigureAwait(false)).ToDictionary(s => s.Id);
            var ready = plan.Tasks.Where(t => !t.Source.IsSummary).All(t => all.TryGetValue(t.TaskId, out var s) && s.Start is not null && s.End is not null);
            if (ready || DateTime.UtcNow >= deadline) return (all, ready);
            await _delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    private TaskImportSummary Compare(TaskPlan plan, Dictionary<Guid, TaskSnapshot> snapshots, bool complete, HashSet<DateOnly> nonWorking, int created, int existing)
    {
        const int timeZoneCode = 105;  // Madrid
        const int toleranceMinutes = 5; // Tolerancia para diferencias de minutos (Project Operations a veces añade 1-2 min)
        var byUid = plan.Tasks.ToDictionary(t => t.Source.UniqueId, t => t.Source);
        int match = 0, diff = 0, crossMatch = 0, crossDiff = 0, splitDiffs = 0, limitSplitTasks = 0, bridgeTasks = 0;
        var splitCounts = new Dictionary<string, int> { ["Progress"] = 0, ["ActualGap"] = 0, ["Manual"] = 0 };
        foreach (var task in plan.Tasks)
        {
            var s = task.Source;
            snapshots.TryGetValue(task.TaskId, out var po);
            var crossed = TaskCrossing.Crossed(s, nonWorking);
            var reasons = new List<string>();
            if (po is null) reasons.Add("not found in Dataverse");
            else
            {
                // Convertir fechas de Dataverse (UTC) a hora local para comparar con MPP
                var poStartLocal = po.Start is { } poStart ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(poStart, timeZoneCode) : null;
                var poEndLocal = po.End is { } poEnd ? (DateTime?)TimeZoneHelper.ConvertUtcToLocal(poEnd, timeZoneCode) : null;
                
                // Comparar fecha y hora al minuto con tolerancia de 5 minutos
                if (s.Start is { } ms && poStartLocal is { } psl)
                {
                    var diff_minutes = Math.Abs((ms - psl).TotalMinutes);
                    if (diff_minutes > toleranceMinutes) reasons.Add("start date/time");
                }
                if (s.Finish is { } mf && poEndLocal is { } pel)
                {
                    var diff_minutes = Math.Abs((mf - pel).TotalMinutes);
                    if (diff_minutes > toleranceMinutes) reasons.Add("finish date/time");
                }
                if (po.Start is null || po.End is null) reasons.Add("PO dates not calculated yet");
                if (!s.IsSummary && task.DurationDays is { } md && po.DurationDays is { } pd && Math.Abs(md - pd) > 0.01m) reasons.Add("duration");
            }
            var isMatch = reasons.Count == 0;
            if (s.IsSplit) { var key = s.SplitReason ?? "Manual"; splitCounts[key] = splitCounts.GetValueOrDefault(key) + 1; if (!isMatch) splitDiffs++; }
            if (isMatch) match++; else diff++;
            if (crossed.Count > 0) { if (isMatch) crossMatch++; else crossDiff++; }

            _out.WriteLine();
            _out.WriteLine("[Task]");
            Line("MPP UniqueID", s.UniqueId.ToString());
            Line("Name", s.Name);
            Line("Parent", s.ParentUniqueId != 0 && byUid.TryGetValue(s.ParentUniqueId, out var parent) ? $"{parent.UniqueId} ({parent.Name})" : "-");
            Line("Kind", s.IsSummary ? "summary" : task.DurationDays == 0 ? "milestone" : "task");
            Line("MPP Start", Fmt(s.Start));
            Line("MPP Finish", Fmt(s.Finish) + "   (comparison only; not sent)");
            if (_durationsByDates.TryGetValue(s.UniqueId, out var byDates))
            {
                var original = $"{byDates.MppValue.ToString(CultureInfo.InvariantCulture)} {byDates.MppUnits}";
                var datesText = byDates.DatesDays.ToString(CultureInfo.InvariantCulture);
                var sent = s.IsSummary ? $"by dates: {datesText} Days, sent in parts" : $"sent: {datesText} Days, by dates";
                Line("MPP Duration", $"{original} ({sent})");
            }
            else Line("MPP Duration", s.DurationValue is { } dv ? $"{dv.ToString(CultureInfo.InvariantCulture)} {s.DurationUnits}" + (task.DurationDays is { } d && s.DurationUnits != "Days" ? $"  (= {d.ToString(CultureInfo.InvariantCulture)} days sent)" : string.Empty) : "-");
            Line("Project Operations ID", task.TaskId.ToString("D"));
            Line("PO Start", po?.Start is { } ps ? $"{Fmt(TimeZoneHelper.ConvertUtcToLocal(ps, timeZoneCode))} ({Fmt(ps)})" : "-");
            Line("PO Finish", po?.End is { } pe ? $"{Fmt(TimeZoneHelper.ConvertUtcToLocal(pe, timeZoneCode))} ({Fmt(pe)})" : "-");
            Line("PO Duration", po?.DurationDays is { } pdur ? $"{pdur.ToString(CultureInfo.InvariantCulture)} days" : "-");
            if (crossed.Count > 0)
                Line("Crosses exceptions", $"{crossed.Count} non-working day(s): {string.Join(", ", crossed.Take(6).Select(c => c.ToString("yyyy-MM-dd")))}{(crossed.Count > 6 ? ", ..." : string.Empty)}");
            if (s.DurationLimitSplit is not null)
            {
                limitSplitTasks++;
                Line("Split by limit", $"partida por límite de duración de Project Operations ({s.DurationLimitSplit})");
            }
            if (s.LinkLimitBridge is not null)
            {
                bridgeTasks++;
                Line("Bridge by links", $"puente por límite de vínculos de Project Operations ({s.LinkLimitBridge})");
            }
            var splitNote = s.IsSplit ? $"tarea dividida en el MPP: {s.SplitReason ?? "Manual"}; Project Operations no admite divisiones" : null;
            Line("Result", isMatch ? "MATCH" : s.IsSplit ? $"DIFFERENCE ({splitNote}) [{string.Join(", ", reasons)}]" : $"DIFFERENCE ({string.Join(", ", reasons)})");
        }

        _out.WriteLine();
        _out.WriteLine("[Tasks summary]");
        Line("Tasks", plan.Tasks.Count.ToString());
        Line("MATCH / DIFFERENCE", $"{match} / {diff}");
        Line("Crossing exceptions", $"{crossMatch + crossDiff} tasks (MATCH {crossMatch}, DIFFERENCE {crossDiff})");
        var splitTotal = splitCounts.Values.Sum();
        if (bridgeTasks > 0)
            Line("Bridge by links", $"{bridgeTasks} tasks puente por límite de vínculos de Project Operations (hitos de 0 días)");
        if (limitSplitTasks > 0)
            Line("Split by limit", $"{limitSplitTasks} tasks partida por límite de duración de Project Operations (resumen + partes de <= 1250 días)");
        Line("Split tasks", $"{splitTotal} (Progress {splitCounts["Progress"]}, ActualGap {splitCounts["ActualGap"]}, Manual {splitCounts["Manual"]}); differences explained by splits: {splitDiffs}");
        if (!complete) Line("WARNING", "Project Operations had not finished calculating dates for every task when the read-back timed out.");
        Line("Note", "Differences are observations of what Project Operations calculated (times are shown in local and UTC); nothing is corrected automatically.");
        return new TaskImportSummary(plan.Tasks.Count, created, existing, match, diff, crossMatch, crossDiff, complete);
    }

    private static string Fmt(DateTime? value) => value is { } v ? v.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) + (v.Kind == DateTimeKind.Utc ? "Z" : string.Empty) : "-";
    private void Line(string label, string value) => _out.WriteLine($"      {label,-20}: {value}");
}

/// <summary>Lectura/escritura en Dataverse con los nombres que ya usa el importador existente (OperationSet + msdyn_PssCreateV2).</summary>
public sealed class DataverseProjectTaskService : IProjectTaskService
{
    private readonly DataverseClient _client;
    private readonly int _operationTimeoutSeconds;
    private Guid _lastOperationSetId;

    public DataverseProjectTaskService(DataverseClient client, int operationTimeoutSeconds = 180)
    {
        _client = client;
        _operationTimeoutSeconds = operationTimeoutSeconds;
    }

    public async Task<Guid> GetDefaultBucketIdAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_projectbuckets?$select=msdyn_projectbucketid&$filter={filter}&$top=1", ct).ConfigureAwait(false);
        var values = response["value"]?.AsArray() ?? throw new InvalidDataException("Dataverse no devolvió el array value al buscar el bucket.");
        if (values.Count == 0) throw new InvalidDataException("No se encontró el bucket predeterminado del proyecto.");
        return JsonHelpers.RequiredGuid(values[0]!.AsObject(), "msdyn_projectbucketid");
    }

    /// <summary>Hasta 5000 tareas (sin paginación); suficiente para las pruebas actuales.</summary>
    public async Task<IReadOnlySet<Guid>> GetExistingTaskIdsAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var set = new HashSet<Guid>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id)) set.Add(id);
        return set;
    }

    public async Task CreateTasksAsync(Guid projectId, IReadOnlyList<JsonObject> entities, CancellationToken ct)
    {
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = $"Importación MPP: crear {entities.Count} tareas"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        _lastOperationSetId = operationSetId;
        PssOperationSets.Register(operationSetId, $"crear {entities.Count} tareas");

        var array = new JsonArray();
        foreach (var entity in entities) array.Add(entity);
        await _client.PostActionAsync("msdyn_PssCreateV2", new JsonObject
        {
            ["EntityCollection"] = array,
            ["OperationSetId"] = operationSetId.ToString("D")
        }, ct).ConfigureAwait(false);
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
    }

    // Si el servicio de planificación rechaza el lote, se informa enseguida con su mensaje en lugar de esperar al timeout.
    public async Task<string> AbandonLastOperationSetAsync(CancellationToken ct)
    {
        if (_lastOperationSetId == Guid.Empty) return "nothing to abandon";
        var set = await _client.GetAsync($"msdyn_operationsets({_lastOperationSetId:D})?$select=msdyn_status", ct).ConfigureAwait(false);
        var status = PssOperationSets.Observe(_lastOperationSetId, set);
        var name = PssOperationSets.StatusName(status);
        if (status is PssOperationSets.Completed or PssOperationSets.Failed or PssOperationSets.Abandoned)
            return $"{_lastOperationSetId:D} already {name}; not abandoned";
        var body = new JsonObject { ["OperationSetId"] = _lastOperationSetId.ToString("D") }.ToJsonString(JsonDefaults.Options);
        var (code, _) = await _client.PostRawAsync("msdyn_AbandonOperationSetV1", body, ct).ConfigureAwait(false);
        return $"{_lastOperationSetId:D} was {name}; abandon request HTTP {code}";
    }

    // Además de ver el registro, espera a que el OperationSet esté Completed: el lote siguiente puede depender de las tareas de este (hijas de un resumen).
    public async Task WaitForTaskAsync(Guid taskId, CancellationToken ct)
    {
        if (_lastOperationSetId == Guid.Empty)
        {
            await _client.WaitForRecordAsync("msdyn_projecttasks", taskId, ct).ConfigureAwait(false);
            return;
        }
        await PssOperationSets.WaitForRecordOrFailureAsync(
            _client, _lastOperationSetId, "msdyn_projecttasks", taskId, _operationTimeoutSeconds, ct).ConfigureAwait(false);
        await PssOperationSets.WaitForCompletedAsync(_client, _lastOperationSetId, _operationTimeoutSeconds, ct).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<TaskSnapshot>> ReadTasksAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync(
            $"msdyn_projecttasks?$select=msdyn_projecttaskid,msdyn_subject,msdyn_scheduledstart,msdyn_scheduledend,msdyn_duration,msdyn_effort,msdyn_progress,msdyn_effortcompleted,msdyn_effortremaining&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var list = new List<TaskSnapshot>();
        foreach (var item in response["value"] as JsonArray ?? [])
        {
            if (!Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id)) continue;
            list.Add(new TaskSnapshot(id, item!["msdyn_subject"]?.GetValue<string>(),
                ParseUtc(item["msdyn_scheduledstart"]), ParseUtc(item["msdyn_scheduledend"]),
                item["msdyn_duration"] is { } d ? (decimal?)d.GetValue<decimal>() : null,
                item["msdyn_effort"] is { } e ? (decimal?)e.GetValue<decimal>() : null,
                item["msdyn_progress"] is { } pr ? (decimal?)pr.GetValue<decimal>() : null,
                item["msdyn_effortcompleted"] is { } ec ? (decimal?)ec.GetValue<decimal>() : null,
                item["msdyn_effortremaining"] is { } er ? (decimal?)er.GetValue<decimal>() : null));
        }
        return list;
    }

    public bool IsDryRun => _client.IsDryRun;

    public async Task<IReadOnlyDictionary<Guid, TaskCalendarValue>> ReadTaskCalendarsAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        const string Select = "msdyn_projecttaskid,msdyn_taskcalendarid,_msdyn_taskworkhourtemplate_value,msdyn_ignoreresourcecalendar";
        var response = await _client.GetAsync($"msdyn_projecttasks?$select={Select}&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var map = new Dictionary<Guid, TaskCalendarValue>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id))
                map[id] = new TaskCalendarValue(
                    Guid.TryParse(item!["_msdyn_taskworkhourtemplate_value"]?.GetValue<string>(), out var template) ? template : null,
                    item["msdyn_taskcalendarid"]?.ToString(),
                    item["msdyn_ignoreresourcecalendar"] is JsonValue v && v.TryGetValue<bool>(out var ignore) ? ignore : null);
        return map;
    }

    public Task UpdateTasksAsync(Guid projectId, IReadOnlyList<JsonObject> entities, string description, CancellationToken ct)
        => PssBusyRetry.RunAsync(_ => UpdateTasksOnceAsync(projectId, entities, description, ct), "Task update", null, null, ct);

    private async Task UpdateTasksOnceAsync(Guid projectId, IReadOnlyList<JsonObject> entities, string description, CancellationToken ct)
    {
        if (_client.IsDryRun) return;   // dry-run: no se crea el OperationSet (la respuesta simulada no trae su id)
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = description
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(operationSetId, description);
        var array = new JsonArray();
        foreach (var entity in entities) array.Add(entity);
        var update = new JsonObject { ["EntityCollection"] = array, ["OperationSetId"] = operationSetId.ToString("D") };
        await _client.PostActionAsync("msdyn_PssUpdateV2", update, ct).ConfigureAwait(false);
        var execute = new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") };
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", execute, ct).ConfigureAwait(false);

        var deadline = DateTime.UtcNow.AddSeconds(_operationTimeoutSeconds);
        var setUrl = $"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value";
        while (true)
        {
            var set = await _client.GetAsync(setUrl, ct).ConfigureAwait(false);
            var status = PssOperationSets.Observe(operationSetId, set);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await _client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                var rejected = $"El servicio de planificación rechazó la actualización (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}";
                throw new InvalidOperationException(rejected);
            }
            if (status == PssOperationSets.Completed) return;
            var name = PssOperationSets.StatusName(status);
            if (status is PssOperationSets.Failed or PssOperationSets.Abandoned)
                throw new InvalidOperationException($"El OperationSet {operationSetId:D} terminó en estado {name} sin registro de error.");
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"La actualización no terminó en {_operationTimeoutSeconds} s (OperationSet {operationSetId:D}, estado {name}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    public async Task<IReadOnlyDictionary<Guid, TaskNotesValue>> ReadTaskNotesAsync(Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        var response = await _client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid,{TaskNotes.Attribute},{TaskNotes.HtmlAttribute}&$filter={filter}&$top=5000", ct).ConfigureAwait(false);
        var map = new Dictionary<Guid, TaskNotesValue>();
        foreach (var item in response["value"] as JsonArray ?? [])
            if (Guid.TryParse(item?["msdyn_projecttaskid"]?.GetValue<string>(), out var id))
                map[id] = new TaskNotesValue(item![TaskNotes.Attribute]?.GetValue<string>(), item[TaskNotes.HtmlAttribute]?.GetValue<string>());
        return map;
    }

    public Task UpdateTaskNotesAsync(Guid projectId, IReadOnlyList<(Guid TaskId, string Plain, string Html)> updates, CancellationToken ct)
        => PssBusyRetry.RunAsync(_ => UpdateTaskNotesOnceAsync(projectId, updates, ct), "Notes", null, null, ct);

    private async Task UpdateTaskNotesOnceAsync(Guid projectId, IReadOnlyList<(Guid TaskId, string Plain, string Html)> updates, CancellationToken ct)
    {
        if (_client.IsDryRun) return;   // dry-run: no se crea el OperationSet (la respuesta simulada no trae su id)
        var operationSet = await _client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = $"Importación MPP: notas de {updates.Count} tareas"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        PssOperationSets.Register(operationSetId, $"notas de {updates.Count} tareas");
        var array = new JsonArray();
        foreach (var (taskId, plain, html) in updates)
            array.Add(new JsonObject
            {
                ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
                ["msdyn_projecttaskid"] = taskId.ToString("D"),
                [TaskNotes.Attribute] = plain,
                [TaskNotes.HtmlAttribute] = html
            });
        await _client.PostActionAsync("msdyn_PssUpdateV2", new JsonObject { ["EntityCollection"] = array, ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
        await _client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);

        var deadline = DateTime.UtcNow.AddSeconds(_operationTimeoutSeconds);
        while (true)
        {
            var current = await ReadTaskNotesAsync(projectId, ct).ConfigureAwait(false);
            // Se espera al texto plano exacto y a que el HTML esté informado (no se exige igualdad exacta del HTML por si la plataforma lo reescribe).
            if (updates.All(u => current.TryGetValue(u.TaskId, out var now) && TaskNotes.Normalize(now.Plain) == u.Plain && !string.IsNullOrEmpty(now.Html))) return;
            var set = await _client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            var status = PssOperationSets.Observe(operationSetId, set);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await _client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                throw new InvalidOperationException($"El servicio de planificación rechazó las notas (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
            }
            if (DateTime.UtcNow >= deadline)
                throw new TimeoutException($"Las tareas no tomaron las notas enviadas en {_operationTimeoutSeconds} s (OperationSet {operationSetId:D}, estado {PssOperationSets.StatusName(status)}).");
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }
    }

    private static DateTime? ParseUtc(JsonNode? node)
        => node?.GetValue<string>() is { } text
           && DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var value) ? value : null;
}
