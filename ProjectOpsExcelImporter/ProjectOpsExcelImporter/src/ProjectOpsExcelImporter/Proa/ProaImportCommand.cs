using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using ProjectOpsExcelImporter.Calendars;

namespace ProjectOpsExcelImporter.Proa;

internal sealed record ProaImportOptions(bool Verbose, bool ImportTasks, bool ImportDependencies);

/// <summary>proa-import: creates a Project Operations project (tasks and dependencies) from the JSON exported by the "PROA Import" PCF.</summary>
internal static class ProaImportCommand
{
    private const int MadridTimeZoneCode = 105;
    /// <summary>
    /// CreateProjectAsync sends only the DATE of the UTC start (fixed T09:00:00). 00:00 in Madrid is the previous day in UTC, so the project
    /// would start one day early (a Sunday for 2027-01-11); 09:00 local keeps the UTC date equal to the requested start date.
    /// </summary>
    private const int ProjectStartLocalHour = 9;
    private const int PreviewTaskCount = 10;
    private const string ExportDateFormat = "yyyy-MM-dd HH:mm:ss zzz";

    public static int RunDryRun(ProaPayload payload, TaskDurationRules rules, TextWriter output)
    {
        var creationErrors = ProaMapper.ValidateCreationData(payload);
        var map = ProaMapper.Map(payload, rules);
        var project = payload.Project!;
        output.WriteLine("[proa-import] DRY-RUN: solo se lee el JSON y se ejecuta el mapeo; no se conecta a Dataverse.");
        output.WriteLine($"Proyecto: {project.Name} | código: {Show(project.Code)} | inicio: {Show(project.StartDate)} | fichero: {Show(payload.File)}");
        output.WriteLine($"GUID determinista del proyecto: {map.ProjectGuid:D}");
        PrintCounts(map, output);
        var warnings = map.Warnings.Concat(PendingColumnWarnings(project)).ToList();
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
        var errors = ProaMapper.ValidateStructure(payload).Concat(ProaMapper.ValidateCreationData(payload)).ToList();
        if (errors.Count > 0)
        {
            foreach (var e in errors) Console.Error.WriteLine($"ERROR: {e}");
            return 1;
        }

        var project = payload.Project!;
        var calendar = settings.CalendarImport;
        var map = ProaMapper.Map(payload, calendar.DurationRules);
        var warnings = new List<string>(map.Warnings);
        warnings.AddRange(PendingColumnWarnings(project));
        settings.ValidateForImport();
        Console.WriteLine("[mapeo] OK");
        PrintCounts(map, Console.Out);

        using var client = new DataverseClient(settings);
        PssOperationSets.Configure(client);
        var state = new ImportState();
        PssOperationSets.Attach(state, () => { });
        var importerOutput = options.Verbose ? Console.Out : TextWriter.Null;
        var projects = new DataverseProjectOperationsProjectService(client, calendar);
        projects.EnsureConfigured();

        // Project: reuse by deterministic GUID, or create with the work hour template given by id.
        var (projectId, created) = await EnsureProjectAsync(payload, map, projects, warnings, ct).ConfigureAwait(false);
        Console.WriteLine($"[proyecto] {(created ? "creado" : "reutilizado")}: {projectId:D}");

        var patch = BuildProjectPatch(project, warnings);
        try { await client.PatchAsync($"msdyn_projects({projectId:D})", patch, ct).ConfigureAwait(false); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            throw new InvalidOperationException(
                $"El proyecto {projectId:D} existe pero no se pudieron guardar sus campos PROA: {ex.Message} Al relanzar se reutiliza.", ex);
        }
        Console.WriteLine($"[proyecto] campos PROA actualizados ({patch.Count} columnas)");

        var taskService = new DataverseProjectTaskService(client, calendar.OperationSetTimeoutSeconds);
        var taskPlan = TaskImportPlanner.Build(map.Project, calendar.DurationRules, new TaskSelection(), projectId);
        TaskImportSummary? taskSummary = null;
        if (options.ImportTasks)
            taskSummary = await RunTasksAsync(projectId, map, taskPlan, taskService, calendar, state, importerOutput, ct).ConfigureAwait(false);
        else Console.WriteLine("[tareas] omitidas (--tasks false)");

        DependencyImportSummary? dependencySummary = null;
        if (options.ImportDependencies)
        {
            var dependencyService = new DataverseProjectDependencyService(client, calendar);
            dependencySummary = await RunDependenciesAsync(projectId, map, taskPlan, taskService, dependencyService, calendar, state, importerOutput, ct)
                .ConfigureAwait(false);
        }
        else Console.WriteLine("[dependencias] omitidas (--dependencies false)");

        Console.WriteLine();
        Console.WriteLine("== Resumen proa-import ==");
        Console.WriteLine($"Proyecto: {projectId:D} ({(created ? "creado" : "reutilizado")})");
        Console.WriteLine(taskSummary is null
            ? "Tareas: omitidas"
            : $"Tareas creadas: {taskSummary.Created} (ya existían: {taskSummary.AlreadyExisting}; total {taskSummary.Selected})");
        Console.WriteLine(dependencySummary is null
            ? "Dependencias: omitidas"
            : $"Dependencias enviadas: {dependencySummary.Created} (ya existían: {dependencySummary.AlreadyExisting}); "
              + $"descartadas: {map.DependenciesDropped} en el mapeo + {dependencySummary.Skipped} en el importador");
        Console.WriteLine($"Avisos ({warnings.Count}):");
        foreach (var w in warnings) Console.WriteLine($"  - {w}");
        Console.WriteLine($"Duración total: {watch.Elapsed:hh\\:mm\\:ss}");
        return 0;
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

    private static IEnumerable<string> PendingColumnWarnings(ProaProject project)
    {
        if (!string.IsNullOrWhiteSpace(project.Code)) yield return $"Código '{project.Code}': pendiente de columna (no se escribe).";
        if (!string.IsNullOrWhiteSpace(project.PortfolioId) || !string.IsNullOrWhiteSpace(project.PortfolioName))
            yield return $"Portfolio '{project.PortfolioName}' ({project.PortfolioId}): pendiente de columna (no se escribe).";
    }

    private static async Task<TaskImportSummary> RunTasksAsync(
        Guid projectId, ProaMapResult map, TaskPlan taskPlan, DataverseProjectTaskService taskService, CalendarImportSettings calendar,
        ImportState state, TextWriter importerOutput, CancellationToken ct)
    {
        var existing = await taskService.GetExistingTaskIdsAsync(projectId, ct).ConfigureAwait(false);
        var pending = taskPlan.Tasks.Where(t => !existing.Contains(t.TaskId)).ToList();
        var batchTotal = TaskBatchPlanner.Split(pending, calendar.TaskBatchSize).Count;
        Console.WriteLine($"[tareas] {pending.Count} por crear en {batchTotal} lote(s); ya existían {taskPlan.Tasks.Count - pending.Count}");
        int batchNumber = 0, lastDone = 0;
        void Save()
        {
            var done = pending.Count(t => state.CreatedTasks.Contains(t.Source.UniqueId));
            if (done <= lastDone) return;
            lastDone = done;
            Console.WriteLine($"[tareas] lote {++batchNumber}/{batchTotal} OK ({done}/{pending.Count})");
        }
        var importer = new ProjectTaskImporter(taskService, calendar, importerOutput);
        var summary = await importer.RunAsync(projectId, map.Project, [], state, Save, ct).ConfigureAwait(false);
        Console.WriteLine($"[tareas] terminado: {summary.Created} creadas");
        return summary;
    }

    private static async Task<DependencyImportSummary> RunDependenciesAsync(
        Guid projectId, ProaMapResult map, TaskPlan taskPlan, DataverseProjectTaskService taskService, DataverseProjectDependencyService dependencyService,
        CalendarImportSettings calendar, ImportState state, TextWriter importerOutput, CancellationToken ct)
    {
        var plan = DependencyImportPlanner.Build(map.Project, taskPlan, calendar.DurationRules, calendar, projectId);
        var existing = await dependencyService.GetExistingDependencyIdsAsync(projectId, ct).ConfigureAwait(false);
        var pending = plan.Dependencies.Where(d => !existing.Contains(d.DependencyId)).ToList();
        var batchTotal = (pending.Count + calendar.TaskBatchSize - 1) / calendar.TaskBatchSize;
        Console.WriteLine($"[dependencias] {pending.Count} por crear en {batchTotal} lote(s); ya existían {plan.Dependencies.Count - pending.Count}");
        int batchNumber = 0, lastDone = 0;
        void Save()
        {
            var done = pending.Count(d => state.CreatedDependencies.Contains(d.DependencyId));
            if (done <= lastDone) return;
            lastDone = done;
            Console.WriteLine($"[dependencias] lote {++batchNumber}/{batchTotal} OK ({done}/{pending.Count})");
        }
        var importer = new ProjectDependencyImporter(dependencyService, taskService, calendar, importerOutput);
        var summary = await importer.RunAsync(projectId, map.Project, state, Save, ct).ConfigureAwait(false);
        Console.WriteLine($"[dependencias] terminado: {summary.Created} enviadas, {summary.Skipped} omitidas por el importador");
        return summary;
    }

    private static void PrintCounts(ProaMapResult map, TextWriter output)
    {
        output.WriteLine($"Tareas: {map.Tasks} (resúmenes {map.Summaries}, hitos {map.Milestones}, hojas {map.Tasks - map.Summaries - map.Milestones}); puentes añadidos: {map.BridgeTasks}");
        output.WriteLine($"Dependencias: entrada {map.DependenciesIn}, descartadas {map.DependenciesDropped}, enviadas al importador {map.DependenciesSent}");
    }

    private static string Show(string? value) => string.IsNullOrWhiteSpace(value) ? "(vacío)" : value;
}
