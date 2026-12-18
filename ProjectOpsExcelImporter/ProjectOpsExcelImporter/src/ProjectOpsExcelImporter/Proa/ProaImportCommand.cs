using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using ProjectOpsExcelImporter.Calendars;

namespace ProjectOpsExcelImporter.Proa;

internal sealed record ProaImportOptions(bool Verbose, bool ImportTasks, bool ImportDependencies);

/// <summary>Outcome of <see cref="ProaImporter.RunAsync"/>. The Tasks*/Dependencies* counters are 0 when the phase was not executed.</summary>
internal sealed record ProaImportResult(
    Guid ProjectId, bool Created,
    bool TasksExecuted, int TasksCreated, int TasksExisting, int TasksTotal,
    bool DependenciesExecuted, int DependenciesSent, int DependenciesExisting, int DependenciesSkipped, int DependenciesDropped,
    IReadOnlyList<string> Warnings);

/// <summary>Progress notification. Phase is "project", "tasks" or "dependencies"; PhaseCompleted is true when that phase has just finished.</summary>
internal sealed record ProaProgress(string Phase, int TasksDone, int DependenciesDone, bool PhaseCompleted);

/// <summary>The payload failed the structure or creation-data validation.</summary>
public sealed class ProaValidationException(IReadOnlyList<string> errors) : Exception(string.Join("; ", errors))
{
    public IReadOnlyList<string> Errors { get; } = errors;
}

/// <summary>User-facing texts of the PROA import (what the operator sees in the log and in axz_errormessage).</summary>
public static class ProaUserMessages
{
    /// <summary>One message per violation of the platform limits or of the link set found while mapping; nothing has been created yet.</summary>
    public static IReadOnlyList<string> FromViolations(IReadOnlyList<PlatformLimitViolation> violations)
        => violations.Select(v => v.Rule == ProaMapper.CycleRule
            ? $"Ciclo de dependencias en el conjunto final de vínculos (tras sustituir las tareas resumen por sus subtareas): {v.Value}. " +
              "Project Operations no admite ciclos; corrige las dependencias en el plan. No se ha creado nada en Dataverse."
            : $"Límite de Project Operations: {PlatformLimits.Format(v)}. No se ha creado nada en Dataverse.").ToList();
}

/// <summary>Maps the payload and blocks the import (before any Dataverse call) when the mapping reports violations; testable without Dataverse.</summary>
public static class ProaMappingGuard
{
    private const int MaxLogLines = 50;

    public static ProaMapResult MapOrThrow(ProaPayload payload, TaskDurationRules rules, Action<string> log)
    {
        var map = ProaMapper.Map(payload, rules);
        var blocked = map.LimitViolations.Count > 0;
        log(blocked ? $"[mapeo] ERROR: {map.LimitViolations.Count} violación(es); no se crea nada" : "[mapeo] OK");
        foreach (var line in Lines(map)) log(line);
        if (blocked) throw new ProaValidationException(ProaUserMessages.FromViolations(map.LimitViolations));
        return map;
    }

    /// <summary>Violations first, then mapping warnings: one line each, at most 50 and then "y N más".</summary>
    public static IReadOnlyList<string> Lines(ProaMapResult map)
    {
        var all = map.LimitViolations.Select(v => $"[mapeo] violación: {PlatformLimits.Format(v)}")
            .Concat(map.Warnings.Select(w => $"[mapeo] aviso: {w}")).ToList();
        var lines = all.Take(MaxLogLines).ToList();
        if (all.Count > MaxLogLines) lines.Add($"[mapeo] y {all.Count - MaxLogLines} más");
        return lines;
    }
}

/// <summary>proa-import: creates a Project Operations project (tasks and dependencies) from the JSON exported by the "PROA Import" PCF.</summary>
internal static class ProaImportCommand
{
    private const int PreviewTaskCount = 10;

    public static int RunDryRun(ProaPayload payload, TaskDurationRules rules, TextWriter output)
    {
        var creationErrors = ProaMapper.ValidateCreationData(payload);
        var map = ProaMapper.Map(payload, rules);
        var project = payload.Project!;
        output.WriteLine("[proa-import] DRY-RUN: solo se lee el JSON y se ejecuta el mapeo; no se conecta a Dataverse.");
        output.WriteLine($"Proyecto: {project.Name} | código: {Show(project.Code)} | inicio: {Show(project.StartDate)} | fichero: {Show(payload.File)}");
        output.WriteLine($"GUID determinista del proyecto: {map.ProjectGuid:D}");
        foreach (var line in ProaImporter.CountLines(map)) output.WriteLine(line);
        var warnings = map.Warnings.Concat(ProaImporter.PendingColumnWarnings(project)).ToList();
        output.WriteLine($"Avisos ({warnings.Count}):");
        foreach (var w in warnings) output.WriteLine($"  - {w}");
        foreach (var e in creationErrors) output.WriteLine($"  ! Bloquearía la importación real: {e}");
        var inv = CultureInfo.InvariantCulture;
        output.WriteLine($"Primeras {PreviewTaskCount} tareas mapeadas:");
        output.WriteLine($"  {"uid",8} {"Id",6} {"nivel",5} {"padre",8} {"resumen",7} {"hito",5}  duración");
        foreach (var t in map.Project.Tasks.OrderBy(t => t.Id).Take(PreviewTaskCount))
        {
            var duration = t.DurationValue is { } v ? $"{v.ToString("0.##", inv)} {t.DurationUnits}" : "-";
            output.WriteLine($"  {t.UniqueId,8} {t.Id,6} {t.OutlineLevel,5} {t.ParentUniqueId,8} {(t.IsSummary ? "sí" : "no"),7} {(t.IsMilestone ? "sí" : "no"),5}  {duration}");
        }
        return 0;
    }

    public static async Task<int> RunAsync(ProaPayload payload, AppSettings settings, ProaImportOptions options, CancellationToken ct)
    {
        var watch = Stopwatch.StartNew();
        try { ProaImporter.Validate(payload); }
        catch (ProaValidationException ex)
        {
            foreach (var e in ex.Errors) Console.Error.WriteLine($"ERROR: {e}");
            return 1;
        }

        settings.ValidateForImport();
        using var client = new DataverseClient(settings);
        var importerOutput = options.Verbose ? Console.Out : TextWriter.Null;
        ProaImportResult result;
        try
        {
            result = await ProaImporter.RunAsync(payload, client, settings.CalendarImport, options, Console.WriteLine, ct, importerOutput).ConfigureAwait(false);
        }
        catch (ProaValidationException ex)
        {
            foreach (var e in ex.Errors) Console.Error.WriteLine($"ERROR: {e}");
            return 1;
        }

        Console.WriteLine();
        foreach (var line in ProaImporter.SummaryLines(result)) Console.WriteLine(line);
        Console.WriteLine($"Duración total: {watch.Elapsed:hh\\:mm\\:ss}");
        return 0;
    }

    private static string Show(string? value) => string.IsNullOrWhiteSpace(value) ? "(vacío)" : value;
}

/// <summary>Reusable core of proa-import (validate, create/reuse the project, PATCH its fields, tasks, dependencies); also used by proa-worker.</summary>
internal static class ProaImporter
{
    private const int MadridTimeZoneCode = 105;
    /// <summary>
    /// CreateProjectAsync sends only the DATE of the UTC start (fixed T09:00:00). 00:00 in Madrid is the previous day in UTC, so the project
    /// would start one day early (a Sunday for 2027-01-11); 09:00 local keeps the UTC date equal to the requested start date.
    /// </summary>
    private const int ProjectStartLocalHour = 9;
    private const string ExportDateFormat = "yyyy-MM-dd HH:mm:ss zzz";

    /// <summary>Throws <see cref="ProaValidationException"/> when the payload cannot be imported.</summary>
    public static void Validate(ProaPayload payload)
    {
        var errors = ProaMapper.ValidateStructure(payload).Concat(ProaMapper.ValidateCreationData(payload)).ToList();
        if (errors.Count > 0) throw new ProaValidationException(errors);
    }

    /// <summary>
    /// Imports the payload with the given (already configured) client. Compact progress lines go to <paramref name="log"/>;
    /// <paramref name="importerOutput"/> receives the detailed output of the task/dependency importers (null = discarded).
    /// </summary>
    public static async Task<ProaImportResult> RunAsync(
        ProaPayload payload, DataverseClient client, CalendarImportSettings calendar, ProaImportOptions options, Action<string> log,
        CancellationToken ct, TextWriter? importerOutput = null, Action<ProaProgress>? progress = null)
    {
        Validate(payload);
        var project = payload.Project!;
        // Blocks here (before EnsureProjectAsync or any other write) if the mapping found violations, e.g. a dependency cycle.
        var map = ProaMappingGuard.MapOrThrow(payload, calendar.DurationRules, log);
        var warnings = new List<string>(map.Warnings);
        warnings.AddRange(PendingColumnWarnings(project));
        foreach (var line in CountLines(map)) log(line);

        PssOperationSets.Configure(client);
        var state = new ImportState();
        PssOperationSets.Attach(state, () => { });
        importerOutput ??= TextWriter.Null;
        var projects = new DataverseProjectOperationsProjectService(client, calendar);
        projects.EnsureConfigured();

        int tasksDone = 0, dependenciesDone = 0;
        void Report(string phase, bool completed) => progress?.Invoke(new ProaProgress(phase, tasksDone, dependenciesDone, completed));

        // Project: reuse by deterministic GUID, or create with the work hour template given by id.
        Report("project", false);
        var (projectId, created) = await EnsureProjectAsync(payload, map, projects, warnings, ct).ConfigureAwait(false);
        log($"[proyecto] {(created ? "creado" : "reutilizado")}: {projectId:D}");

        var patch = BuildProjectPatch(project, warnings);
        try { await client.PatchAsync($"msdyn_projects({projectId:D})", patch, ct).ConfigureAwait(false); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            throw new InvalidOperationException(
                $"El proyecto {projectId:D} existe pero no se pudieron guardar sus campos PROA: {ex.Message} Al relanzar se reutiliza.", ex);
        }
        log($"[proyecto] campos PROA actualizados ({patch.Count} columnas)");
        Report("project", true);

        var taskService = new DataverseProjectTaskService(client, calendar.OperationSetTimeoutSeconds);
        var taskPlan = TaskImportPlanner.Build(map.Project, calendar.DurationRules, new TaskSelection(), projectId);
        TaskImportSummary? taskSummary = null;
        if (options.ImportTasks)
        {
            Report("tasks", false);
            taskSummary = await RunTasksAsync(
                projectId, map, taskPlan, taskService, calendar, state, log, importerOutput, done => { tasksDone = done; Report("tasks", false); }, ct)
                .ConfigureAwait(false);
            tasksDone = taskSummary.Selected;
            Report("tasks", true);
        }
        else log("[tareas] omitidas (--tasks false)");

        DependencyImportSummary? dependencySummary = null;
        if (options.ImportDependencies)
        {
            Report("dependencies", false);
            var dependencyService = new DataverseProjectDependencyService(client, calendar);
            dependencySummary = await RunDependenciesAsync(
                projectId, map, taskPlan, taskService, dependencyService, calendar, state, log, importerOutput,
                done => { dependenciesDone = done; Report("dependencies", false); }, ct).ConfigureAwait(false);
            dependenciesDone = dependencySummary.Created + dependencySummary.AlreadyExisting;
            Report("dependencies", true);
        }
        else log("[dependencias] omitidas (--dependencies false)");

        return new ProaImportResult(
            projectId, created,
            taskSummary is not null, taskSummary?.Created ?? 0, taskSummary?.AlreadyExisting ?? 0, taskSummary?.Selected ?? 0,
            dependencySummary is not null, dependencySummary?.Created ?? 0, dependencySummary?.AlreadyExisting ?? 0, dependencySummary?.Skipped ?? 0,
            map.DependenciesDropped, warnings);
    }

    /// <summary>The "== Resumen proa-import ==" block (header, project, tasks, dependencies, warnings).</summary>
    public static IEnumerable<string> SummaryLines(ProaImportResult result)
    {
        yield return "== Resumen proa-import ==";
        yield return $"Proyecto: {result.ProjectId:D} ({(result.Created ? "creado" : "reutilizado")})";
        yield return result.TasksExecuted
            ? $"Tareas creadas: {result.TasksCreated} (ya existían: {result.TasksExisting}; total {result.TasksTotal})"
            : "Tareas: omitidas";
        yield return result.DependenciesExecuted
            ? $"Dependencias enviadas: {result.DependenciesSent} (ya existían: {result.DependenciesExisting}); "
              + $"descartadas: {result.DependenciesDropped} en el mapeo + {result.DependenciesSkipped} en el importador"
            : "Dependencias: omitidas";
        yield return $"Avisos ({result.Warnings.Count}):";
        foreach (var w in result.Warnings) yield return $"  - {w}";
    }

    public static IEnumerable<string> CountLines(ProaMapResult map)
    {
        yield return $"Tareas: {map.Tasks} (resúmenes {map.Summaries}, hitos {map.Milestones}, hojas {map.Tasks - map.Summaries - map.Milestones}); puentes añadidos: {map.BridgeTasks}";
        yield return $"Dependencias: entrada {map.DependenciesIn}, descartadas {map.DependenciesDropped}, enviadas al importador {map.DependenciesSent}";
    }

    public static IEnumerable<string> PendingColumnWarnings(ProaProject project)
    {
        if (!string.IsNullOrWhiteSpace(project.Code)) yield return $"Código '{project.Code}': pendiente de columna (no se escribe).";
    }

    private static async Task<(Guid ProjectId, bool Created)> EnsureProjectAsync(
        ProaPayload payload, ProaMapResult map, DataverseProjectOperationsProjectService projects, List<string> warnings, CancellationToken ct)
    {
        var project = payload.Project!;
        var templateId = Guid.Parse(project.WorkHourTemplateId!);
        if (await projects.FindProjectBySourceGuidAsync(map.ProjectGuid, ct).ConfigureAwait(false) is { } existingId)
        {
            var linked = await projects.GetLinkedTemplateIdAsync(existingId, ct).ConfigureAwait(false);
            if (linked != templateId)
                warnings.Add($"El proyecto existente tiene la plantilla de horario {linked?.ToString("D") ?? "(ninguna)"} y el JSON indica {templateId:D}; no se modifica.");
            return (existingId, false);
        }

        ProaMapper.TryParseStartDate(project.StartDate, out var startDate);
        var startUtc = TimeZoneHelper.ConvertMppToUtc(startDate.AddHours(ProjectStartLocalHour), MadridTimeZoneCode);
        var template = new CalendarTemplateResolution(templateId, project.WorkHourTemplateName ?? string.Empty, string.Empty, false, "PROA (workHourTemplateId)");
        var fileName = string.IsNullOrWhiteSpace(payload.File) ? null : Path.GetFileName(payload.File);
        var result = await projects.CreateProjectAsync(project.Name!, startUtc, template, map.ProjectGuid, fileName, ct).ConfigureAwait(false);
        return (result.ProjectId, true);
    }

    private static JsonObject BuildProjectPatch(ProaProject project, List<string> warnings)
    {
        var patch = new JsonObject { ["msdyn_projectmanager@odata.bind"] = $"/systemusers({Guid.Parse(project.ProjectManagerId!):D})" };
        if (!string.IsNullOrWhiteSpace(project.TechnicalLeadId))
        {
            if (Guid.TryParse(project.TechnicalLeadId, out var lead)) patch["axz_technicalleadid@odata.bind"] = $"/systemusers({lead:D})";
            else warnings.Add($"project.technicalLeadId '{project.TechnicalLeadId}' no es un GUID válido; se omite el responsable técnico.");
        }
        if (!string.IsNullOrWhiteSpace(project.PortfolioId))
        {
            if (Guid.TryParse(project.PortfolioId, out var portfolio)) patch["axz_portfolioid@odata.bind"] = $"/axz_portfolios({portfolio:D})";
            else warnings.Add($"project.portfolioId '{project.PortfolioId}' no es un GUID válido; se omite el portafolio.");
        }
        if (!string.IsNullOrWhiteSpace(project.Description)) patch["msdyn_description"] = project.Description;

        var proa = project.Proa ?? [];
        void SetText(string column, string key)
        {
            if (proa.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value)) patch[column] = value;
        }
        SetText("axz_proaprojecttype", "TIPO DE PROYECTO");
        SetText("axz_securityclassification", "CLASIFICACION DE SEGURIDAD");
        SetText("axz_proaofferstatus", "ESTADO ACTUAL DE OFERTA");
        if (proa.TryGetValue("FECHA DE EXPORTACION", out var exportText) && !string.IsNullOrWhiteSpace(exportText))
        {
            if (TryParseExportDate(exportText, out var exportedUtc))
                patch["axz_proaexportdate"] = exportedUtc.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            else warnings.Add($"FECHA DE EXPORTACION '{exportText}' no tiene el formato '{ExportDateFormat}'; axz_proaexportdate se omite.");
        }
        return patch;
    }

    /// <summary>Parses "yyyy-MM-dd HH:mm:ss +0100" (offset with or without colon) to UTC.</summary>
    private static bool TryParseExportDate(string text, out DateTime utc)
    {
        utc = default;
        var value = text.Trim();
        var space = value.LastIndexOf(' ');
        if (space > 0 && space == value.Length - 6 && (value[space + 1] is '+' or '-') && value.IndexOf(':', space) < 0)
            value = $"{value[..(space + 4)]}:{value[(space + 4)..]}";
        if (!DateTimeOffset.TryParseExact(value, ExportDateFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)) return false;
        utc = parsed.UtcDateTime;
        return true;
    }

    private static async Task<TaskImportSummary> RunTasksAsync(
        Guid projectId, ProaMapResult map, TaskPlan taskPlan, DataverseProjectTaskService taskService, CalendarImportSettings calendar,
        ImportState state, Action<string> log, TextWriter importerOutput, Action<int> onDone, CancellationToken ct)
    {
        var existing = await taskService.GetExistingTaskIdsAsync(projectId, ct).ConfigureAwait(false);
        var pending = taskPlan.Tasks.Where(t => !existing.Contains(t.TaskId)).ToList();
        var batchTotal = TaskBatchPlanner.Split(pending, calendar.TaskBatchSize).Count;
        log($"[tareas] {pending.Count} por crear en {batchTotal} lote(s); ya existían {taskPlan.Tasks.Count - pending.Count}");
        int batchNumber = 0, lastDone = 0;
        void Save()
        {
            var done = pending.Count(t => state.CreatedTasks.Contains(t.Source.UniqueId));
            if (done <= lastDone) return;
            lastDone = done;
            log($"[tareas] lote {++batchNumber}/{batchTotal} OK ({done}/{pending.Count})");
            onDone(taskPlan.Tasks.Count - pending.Count + done);
        }
        var importer = new ProjectTaskImporter(taskService, calendar, importerOutput);
        var summary = await importer.RunAsync(projectId, map.Project, [], state, Save, ct).ConfigureAwait(false);
        log($"[tareas] terminado: {summary.Created} creadas");
        return summary;
    }

    private static async Task<DependencyImportSummary> RunDependenciesAsync(
        Guid projectId, ProaMapResult map, TaskPlan taskPlan, DataverseProjectTaskService taskService, DataverseProjectDependencyService dependencyService,
        CalendarImportSettings calendar, ImportState state, Action<string> log, TextWriter importerOutput, Action<int> onDone, CancellationToken ct)
    {
        var plan = DependencyImportPlanner.Build(map.Project, taskPlan, calendar.DurationRules, calendar, projectId);
        var existing = await dependencyService.GetExistingDependencyIdsAsync(projectId, ct).ConfigureAwait(false);
        var pending = plan.Dependencies.Where(d => !existing.Contains(d.DependencyId)).ToList();
        var batchTotal = (pending.Count + calendar.TaskBatchSize - 1) / calendar.TaskBatchSize;
        log($"[dependencias] {pending.Count} por crear en {batchTotal} lote(s); ya existían {plan.Dependencies.Count - pending.Count}");
        int batchNumber = 0, lastDone = 0;
        void Save()
        {
            var done = pending.Count(d => state.CreatedDependencies.Contains(d.DependencyId));
            if (done <= lastDone) return;
            lastDone = done;
            log($"[dependencias] lote {++batchNumber}/{batchTotal} OK ({done}/{pending.Count})");
            onDone(plan.Dependencies.Count - pending.Count + done);
        }
        var importer = new ProjectDependencyImporter(dependencyService, taskService, calendar, importerOutput);
        var summary = await importer.RunAsync(projectId, map.Project, state, Save, ct).ConfigureAwait(false);
        log($"[dependencias] terminado: {summary.Created} enviadas, {summary.Skipped} omitidas por el importador");
        return summary;
    }
}
