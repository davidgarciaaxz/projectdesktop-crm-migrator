using Microsoft.Identity.Client;

namespace ProjectOpsExcelImporter.Calendars;

public sealed class CalendarImportState
{
    public int MppCalendarUniqueId { get; set; }
    public string? MppCalendarName { get; set; }
    public string? NormalizedPattern { get; set; }
    public string? Fingerprint { get; set; }
    public Guid? CalendarTemplateId { get; set; }
    public string? CalendarTemplateName { get; set; }
    /// <summary>Obsoleto: el importador ya no crea plantillas. Se conserva para leer states anteriores; siempre false.</summary>
    public bool CalendarTemplateCreated { get; set; }
    public Guid? ProjectCalendarId { get; set; }
    public int WorkWeeksApplied { get; set; }
    public int ExceptionsApplied { get; set; }
    public HashSet<string> AppliedWorkWeekKeys { get; set; } = [];
    public HashSet<string> AppliedExceptionKeys { get; set; } = [];
}

public sealed class ProjectImportState
{
    public Guid? ProjectId { get; set; }
    public string? ProjectName { get; set; }
    public Guid? DefaultBucketId { get; set; }
    public string? CreationMethod { get; set; }
}

public static class ImportStages
{
    public const string SchemaValidation = "SchemaValidation";
    public const string CalendarResolution = "CalendarResolution";
    public const string CalendarTemplateProvisioning = "CalendarTemplateProvisioning";
    public const string ProjectCreation = "ProjectCreation";
    public const string ProjectCalendarResolution = "ProjectCalendarResolution";
    public const string WorkWeeks = "WorkWeeks";
    public const string CalendarExceptions = "CalendarExceptions";
    public const string Tasks = "Tasks";
    public const string Dependencies = "Dependencies";
    public const string Resources = "Resources";
    public const string PmProgress = "PmProgress";
    public const string Materials = "Materials";
    public const string LaborCosts = "LaborCosts";
    public const string LaborAdjust = "LaborAdjust";
    public const string AssignmentContour = "AssignmentContour";
    public const string EvmBaseline = "EvmBaseline";
    public const string EvmOpening = "EvmOpening";
}

/// <summary>Carga/guarda el state reutilizando <see cref="ImportState"/> (formato ampliado, compatible hacia atrás).</summary>
public sealed class ImportStateService
{
    public ImportState LoadOrCreate(string path, string sourceJson, string sourceHash)
    {
        var state = ImportState.Load(path) ?? new ImportState();
        if (state.SourceHash is not null && !state.SourceHash.Equals(sourceHash, StringComparison.OrdinalIgnoreCase))
            throw new CalendarImportException(ImportExitCodes.Functional, ImportStages.SchemaValidation,
                $"El state '{path}' pertenece a otro JSON (hash distinto: {state.SourceHash[..12]}… vs {sourceHash[..12]}…). Usa otro --state o bórralo.");
        state.SourceJson = sourceJson;
        state.SourceHash = sourceHash;
        state.CompletedStages ??= [];
        state.Calendar ??= new CalendarImportState();
        state.Project ??= new ProjectImportState();
        return state;
    }

    public void Save(ImportState state, string path) => state.Save(path);

    public static void MarkStage(ImportState state, string stage)
    {
        state.CompletedStages ??= [];
        if (!state.CompletedStages.Contains(stage)) state.CompletedStages.Add(stage);
    }

    public static bool IsDone(ImportState state, string stage) => state.CompletedStages?.Contains(stage) == true;
}

public sealed record CalendarImportRequest(string JsonPath, string SchemaPath, string StatePath, string SourceHash, MppProject Project, bool DryRun = false);

/// <summary>Orquesta las fases de calendario. No contiene acceso a Dataverse: usa las interfaces.</summary>
public sealed class ProjectImportOrchestrator
{
    private readonly CalendarImportSettings _settings;
    private readonly ICalendarTemplateRepository _templates;
    private readonly IProjectOperationsProjectService _projects;
    private readonly IProjectCalendarRepository _calendars;
    private readonly IProjectTaskService? _tasks;
    private readonly IProjectDependencyService? _dependencies;
    private readonly IProjectResourceService? _resources;
    private readonly IPmProgressService? _pmProgress;
    private readonly IMaterialEstimateService? _materials;
    private readonly ILaborCostService? _labor;
    private readonly ILaborAdjustService? _laborAdjust;
    private readonly IEvmBaselineService? _evmBaseline;
    private readonly IAssignmentContourService? _assignmentContour;
    private readonly ImportStateService _stateService;
    private readonly TextWriter _out;
    private readonly Func<TimeSpan, CancellationToken, Task>? _delay;

    public ProjectImportOrchestrator(
        CalendarImportSettings settings, ICalendarTemplateRepository templates, IProjectOperationsProjectService projects,
        IProjectCalendarRepository calendars, ImportStateService stateService, TextWriter output,
        Func<TimeSpan, CancellationToken, Task>? delay = null, IProjectTaskService? tasks = null, IProjectDependencyService? dependencies = null,
        IProjectResourceService? resources = null, IPmProgressService? pmProgress = null,
        IMaterialEstimateService? materials = null,
        ILaborCostService? labor = null,
        ILaborAdjustService? laborAdjust = null,
        IEvmBaselineService? evmBaseline = null,
        IAssignmentContourService? assignmentContour = null)
    {
        _evmBaseline = evmBaseline;
        _assignmentContour = assignmentContour;
        _labor = labor;
        _laborAdjust = laborAdjust;
        _pmProgress = pmProgress;
        _materials = materials;
        _tasks = tasks;
        _dependencies = dependencies;
        _resources = resources;
        _settings = settings;
        _templates = templates;
        _projects = projects;
        _calendars = calendars;
        _stateService = stateService;
        _out = output;
        _delay = delay;
    }

    private static Guid RequireProjectGuid(MppProject project) => project.ProjectGuid ?? throw new CalendarImportException(
        ImportExitCodes.ProjectCreation, ImportStages.ProjectCreation,
        $"El JSON no contiene un GUID de proyecto válido ({MppProjectReader.PropGuid}); no se puede localizar ni crear el proyecto.");

    public async Task<CalendarImportResult> RunAsync(CalendarImportRequest request, CancellationToken cancellationToken)
    {
        var bar = new string('=', 60);
        _out.WriteLine(bar);
        _out.WriteLine("PROJECT OPERATIONS IMPORT");
        _out.WriteLine(bar);
        Line("Source JSON", request.JsonPath, 0);
        Line("Schema", request.SchemaPath, 0);

        var state = _stateService.LoadOrCreate(request.StatePath, request.JsonPath, request.SourceHash);
        // En --dry-run nada se escribe en Dataverse, así que el state no se guarda: marcaría como aplicado lo que no lo está.
        void Save() { if (!request.DryRun) _stateService.Save(state, request.StatePath); }
        PssOperationSets.Attach(state, Save);
        var warnings = new List<string>();
        var workWeekCounters = new StageCounters();
        var exceptionCounters = new StageCounters();
        var stage = ImportStages.SchemaValidation;
        // Tiempos por fase: se imprimen en el bloque [Timing] al final (también si la importación falla).
        var total = System.Diagnostics.Stopwatch.StartNew();
        var lap = System.Diagnostics.Stopwatch.StartNew();
        var timings = new List<(string Phase, TimeSpan Elapsed)>();
        void Lap(string phase) { timings.Add((phase, lap.Elapsed)); lap.Restart(); }
        var exceptionCount = 0;
        ProjectResourceImporter? resourceImporter = null;
        try
        {
            // [1/8] El schema ya fue validado por el comando antes de llegar aquí (y antes de cualquier conexión).
            _out.WriteLine();
            _out.WriteLine("[1/8] JSON Schema validation");
            Line("Result", "VALID");

            // Prevalidación offline de los límites de Project Operations (antes de crear plantilla ni proyecto).
            var project = request.Project;
            // Sin GUID de proyecto no se puede continuar: se comprueba antes de cualquier otra validación o llamada a Dataverse.
            RequireProjectGuid(project);
            var splitPolicy = _settings.LongLeafTaskPolicy;
            var linksPolicy = _settings.ManyLinksPolicy;
            // Tareas inactivas: no se importan ni sus vínculos ni sus asignaciones (antes de cualquier otro filtro).
            var (activeProject, inactiveOmitted) = InactiveTaskFilter.Apply(project);
            project = activeProject;
            if (inactiveOmitted.Count > 0)
            {
                _out.WriteLine();
                _out.WriteLine("[Inactive tasks] Not imported (offline)");
                InactiveTaskFilter.Print(inactiveOmitted, _out);
            }
            var omittedUnmet = new List<OmittedUnmetLink>();
            // Vínculos no cumplidos en el MPP con sucesora completada: antes de Bridge para no crear puentes innecesarios.
            var skipUnmetCompleted = _settings.ImportDependencies && string.Equals(_settings.UnmetLinkPolicy, UnmetLinkPolicy.SkipIfSuccessorCompleted, StringComparison.OrdinalIgnoreCase);
            var adjustUnmetLags = _settings.ImportDependencies && string.Equals(_settings.UnmetLinkLagPolicy, UnmetLinkLagPolicy.AdjustToMppDates, StringComparison.OrdinalIgnoreCase);
            // Tiempo laborable del calendario del proyecto para medir el retardo de los vínculos (se reutiliza en el filtro, el recuento y la fase de dependencias).
            var linkWorkingTime = skipUnmetCompleted || adjustUnmetLags ? MppLinkChecker.TryBuildWorkingTime(project, _settings) : null;
            if (skipUnmetCompleted)
            {
                var (filteredProject, omitted) = UnmetLinkFilter.Apply(project, _settings.DurationRules, linkWorkingTime);
                project = filteredProject;
                omittedUnmet = omitted;
            }
            var unresolvedBridges = new List<LinkBridgeUnresolved>();
            int splitCount = 0, bridgedTaskCount = 0, bridgeCount = 0;
            // Puentes por límite de vínculos: antes de partir las tareas largas (usa los UniqueId originales).
            if (_settings.ImportTasks && _settings.ImportDependencies && string.Equals(linksPolicy, ManyLinksPolicy.Bridge, StringComparison.OrdinalIgnoreCase))
            {
                var originalLinks = project.Dependencies;
                var originalNames = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First().Name);
                var (bridgedProject, bridged, unresolved) = ManyLinksBridger.Apply(project);
                project = bridgedProject;
                bridgedTaskCount = bridged.Count;
                bridgeCount = bridged.Sum(b => b.Bridges.Count);
                unresolvedBridges = unresolved;
                foreach (var b in bridged)
                {
                    Line("Bridge by links", $"UniqueId {b.UniqueId} \"{b.Name}\": {b.Predecessors} pred + {b.Successors} succ -> {b.Bridges.Count} bridge(s), {b.DirectLinks} links kept on the original, {b.Bridges.Sum(x => x.MovedLinks)} moved");
                    foreach (var x in b.Bridges)
                        _out.WriteLine($"          bridge {x.UniqueId} \"{x.Name}\": {x.Side}, {(x.Side == "successors" ? "original -> bridge" : "bridge -> original")} {(x.BridgeLink == "FinishStart" ? "FS" : x.BridgeLink == "StartStart" ? "SS" : "FF")} lag 0, {x.MovedLinks} links moved (puente por límite de vínculos de Project Operations)");
                }
                foreach (var x in bridged.SelectMany(b => b.Bridges))
                    foreach (var moved in bridgedProject.Dependencies.Where(d => d.LinkLimitBridge is { } t && t.StartsWith("moved", StringComparison.Ordinal) && t.Contains($"bridge {x.UniqueId} ")))
                    {
                        var original = originalLinks.First(d => d.RelationUniqueId == moved.RelationUniqueId);
                        var added = bridgedProject.Dependencies.First(d => d.LinkLimitBridge is { } t && t.StartsWith("added", StringComparison.Ordinal) && t.Contains($"bridge {x.UniqueId}"));
                        string N(int uid) => originalNames.TryGetValue(uid, out var n) ? $"{uid} \"{n}\"" : uid.ToString();
                        string L(MppDependency d) => $"{d.RelationType} lag {d.LagValue.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} {d.LagUnits}";
                        _out.WriteLine($"          bridge {x.UniqueId}: original link {N(original.PredecessorUniqueId)} -> {N(original.SuccessorUniqueId)} [{L(original)}]");
                        _out.WriteLine($"             now: {original.PredecessorUniqueId} -> {(moved.SuccessorUniqueId == original.SuccessorUniqueId ? original.SuccessorUniqueId.ToString() : "bridge " + moved.SuccessorUniqueId)} [{L(moved)}]; "
                            + $"{(added.PredecessorUniqueId == x.UniqueId ? "bridge " + x.UniqueId : added.PredecessorUniqueId.ToString())} -> {(added.SuccessorUniqueId == x.UniqueId ? "bridge " + x.UniqueId : added.SuccessorUniqueId.ToString())} [{L(added)}]");
                    }
                foreach (var u in unresolved) Line("Bridge not possible", $"UniqueId {u.UniqueId} \"{u.Name}\": {u.Reason}");
            }
            // Duración por fechas: antes de partir las tareas largas, para que la división, la prevalidación y el envío usen la misma duración.
            var durationByDatesPolicy = _settings.DurationByDatesPolicy;
            DurationByDatesResult? byDates = null;
            if (_settings.ImportTasks && string.Equals(durationByDatesPolicy, DurationByDatesPolicy.Adjust, StringComparison.OrdinalIgnoreCase))
            {
                byDates = DurationByDatesAdjuster.Apply(project, _settings, DurationByDatesAdjuster.BuildWorkingTime(project, _settings));
                project = byDates.Project;
                foreach (var a in byDates.Adjusted) Line("Duration by dates", a.Describe());
            }
            if (_settings.ImportTasks && string.Equals(splitPolicy, LongLeafTaskPolicy.Split, StringComparison.OrdinalIgnoreCase))
            {
                var (splitProject, splits) = LongLeafTaskSplitter.Apply(project, _settings.DurationRules);
                project = splitProject;
                splitCount = splits.Count;
                foreach (var s in splits)
                    Line("Split by limit", $"UniqueId {s.UniqueId} \"{s.Name}\": {s.TotalDays.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} days -> summary + {s.Parts} parts of <= {PlatformLimits.MaxLeafTaskDays:0} days");
            }
            var limitViolations = PlatformLimits.Validate(project, _settings);
            _out.WriteLine();
            _out.WriteLine("[1/8] Project Operations limits (offline)");
            Line("Long leaf task policy", splitPolicy);
            Line("Many links policy", linksPolicy);
            Line("Duration by dates", byDates is not null ? byDates.Summary
                : string.Equals(durationByDatesPolicy, DurationByDatesPolicy.Adjust, StringComparison.OrdinalIgnoreCase) ? "Adjust (not applied: tasks are not imported)" : "Off");
            var countedTasks = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).ToList();
            Line("Tasks (after Split and bridges)", $"{countedTasks.Count} (leaf {countedTasks.Count(t => !t.IsSummary)}; limit {PlatformLimits.MaxTasks})");
            Line("Max outline level", $"{countedTasks.Max(t => t.OutlineLevel)} (limit {PlatformLimits.MaxOutlineLevels})");
            Line("Leaf tasks > 1250 days", $"{splitCount} split into parts");
            Line("Tasks with > 20 links", $"{bridgedTaskCount} bridged with {bridgeCount} bridge milestone(s)");
            Line("Unmet link policy", $"{_settings.UnmetLinkPolicy}" + (omittedUnmet.Count > 0 ? $" ({omittedUnmet.Count} links omitted; listed in [Dependencies])" : string.Empty));
            // Número de lags que se ajustarán a las fechas del MPP: mismo plan que la fase de dependencias (offline; si el plan falla, ya lo dirá esa fase).
            int? lagsAdjusted = null;
            if (adjustUnmetLags && linkWorkingTime is not null)
            {
                try
                {
                    var lagGuid = project.ProjectGuid ?? Guid.Empty;
                    var lagTaskPlan = TaskImportPlanner.Build(project, _settings.DurationRules, new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds), lagGuid);
                    var lagPlan = DependencyImportPlanner.Build(project, lagTaskPlan, _settings.DurationRules, _settings, lagGuid, linkWorkingTime);
                    lagsAdjusted = lagPlan.Dependencies.Count(x => x.AdjustedFromLagSeconds is not null);
                }
                catch (CalendarImportException) { lagsAdjusted = null; }
            }
            Line("Unmet link lag policy", $"{_settings.UnmetLinkLagPolicy}" + (lagsAdjusted is > 0 ? $" ({lagsAdjusted} lags adjusted to MPP dates; listed in [Dependencies])" : string.Empty));
            foreach (var o in omittedUnmet)
                _out.WriteLine($"          omitted link {o.Link.PredecessorUniqueId} -> {o.Link.SuccessorUniqueId} [{o.Link.RelationType} lag {o.Link.LagValue.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} {o.Link.LagUnits}]: {o.Detail}");
            if (_settings.ImportTasks)
            {
                var selection = new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds);
                var batchPlan = TaskImportPlanner.Build(project, _settings.DurationRules, selection, project.ProjectGuid ?? Guid.Empty);
                TaskBatchPlanner.PrintPlan(batchPlan.Tasks, _settings.TaskBatchSize, _out);
            }
            Line("Result", limitViolations.Count == 0 ? "WITHIN LIMITS" : $"{limitViolations.Count} VIOLATION(S)");
            foreach (var v in limitViolations)
            {
                _out.WriteLine($"      {PlatformLimits.Format(v)}");
                if (v.Rule == "LinksPerTask" && unresolvedBridges.FirstOrDefault(u => u.UniqueId == v.UniqueId) is { } why) _out.WriteLine($"          Bridge not possible: {why.Reason}");
            }
            if (limitViolations.Count > 0)
                throw new CalendarImportException(ImportExitCodes.PlatformLimits, stage,
                    $"{limitViolations.Count} límite(s) de Project Operations incumplido(s); no se ha creado nada." +
                    (limitViolations.Any(v => v.Rule == "LeafTaskDuration") ? " Para las tareas hoja largas use CalendarImport.LongLeafTaskPolicy = \"Split\"." : string.Empty) +
                    (limitViolations.Any(v => v.Rule == "LinksPerTask") && !string.Equals(linksPolicy, ManyLinksPolicy.Bridge, StringComparison.OrdinalIgnoreCase) ? " Para las tareas con más de 20 vínculos use CalendarImport.ManyLinksPolicy = \"Bridge\"." : string.Empty));
            state.SchemaValidated = true;
            ImportStateService.MarkStage(state, ImportStages.SchemaValidation);
            Save();

            // [2/8] Resolución offline (sin Dataverse): calendario, WorkWeeks y excepciones.
            stage = ImportStages.CalendarResolution;
            if (string.IsNullOrWhiteSpace(project.Title))
                throw new CalendarImportException(ImportExitCodes.Functional, stage, $"{MppProjectReader.PropTitle} está vacío; no se puede nombrar el proyecto.");
            var choice = ProjectCalendarSelector.Choose(project, _settings, warnings);
            var mppProjectCalendar = choice.ProjectCalendar;
            var mppCalendar = choice.Chosen;
            var calendarExceptions = choice.Exceptions;
            var calendarReason = choice.Reason;
            var calendarHoursPercent = choice.HoursPercent;
            var projectForExceptions = project with { Exceptions = calendarExceptions };
            var weekly = MppCalendarNormalizer.NormalizeBase(mppCalendar);
            var normalized = _settings.ApplyWorkWeeks ? MppCalendarNormalizer.NormalizeWorkWeeks(mppCalendar, warnings) : [];
            // Inicio del proyecto = comienzo de la primera tarea activa (PMO OESIA, 22/12/2026); respaldo: Fecha de comienzo del MPP.
            // Las WorkWeeks se filtran con este mismo inicio para no descartar las que caen entre la primera tarea y la Fecha de comienzo.
            var projectStart = ProjectStartRule.Evaluate(project);
            var projectStartDate = projectStart.Date;
            var filterResult = WorkWeekFilterService.Filter(normalized, projectStartDate, warnings);
            var workWeeks = filterResult.Filtered;
            var exceptions = _settings.ApplyCalendarExceptions ? MppExceptionNormalizer.Normalize(projectForExceptions, mppCalendar, _settings, warnings) : [];
            exceptionCount = exceptions.Count;

            var cal = state.Calendar!;
            if (cal.Fingerprint is not null && cal.Fingerprint != weekly.Fingerprint)
                throw new CalendarImportException(ImportExitCodes.Functional, stage, "El horario base del JSON no coincide con el fingerprint guardado en el state.");
            cal.MppCalendarUniqueId = mppCalendar.UniqueId;
            cal.MppCalendarName = mppCalendar.Name;
            cal.NormalizedPattern = weekly.CanonicalPattern;
            cal.Fingerprint = weekly.Fingerprint;
            _out.WriteLine();
            _out.WriteLine("[2/8] MPP project calendar");
            Line("MPP project calendar", $"{mppProjectCalendar.Name} (UniqueId {mppProjectCalendar.UniqueId})");
            Line("Chosen calendar", $"{mppCalendar.Name} (UniqueId {mppCalendar.UniqueId})");
            Line("Work hours %", calendarHoursPercent is { } pct ? pct.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) : "-");
            Line("Reason", calendarReason);
            Line("Name", mppCalendar.Name);
            Line("UniqueId", mppCalendar.UniqueId.ToString());
            Line("Pattern", weekly.DisplayPattern);
            Line("Fingerprint", weekly.Fingerprint[..16] + "...");
            if (_settings.ApplyWorkWeeks && filterResult.TotalCount > 0)
            {
                _out.WriteLine();
                _out.WriteLine("WorkWeeks (filtered by project start date)");
                Line("Total", filterResult.TotalCount.ToString());
                if (filterResult.DiscardedCount > 0) Line("Discarded", filterResult.DiscardedCount.ToString());
                if (filterResult.TrimmedCount > 0) Line("Trimmed", filterResult.TrimmedCount.ToString());
                Line("Applied", filterResult.Filtered.Count.ToString());
            }
            ImportStateService.MarkStage(state, ImportStages.CalendarResolution);
            Save();

            // [LaborCosts] Plan offline (perfiles de tarifa y precios por año); en esta versión no crea nada.
            LaborCostPlan? laborPlan = null;
            IReadOnlyDictionary<int, Guid>? laborProfiles = null;
            if (_settings.ImportLaborCosts)
            {
                laborPlan = LaborCostPlanner.Build(project);
                LaborCostPlanner.Print(laborPlan, _out);
                LaborCostPlanner.PrintNegative(laborPlan, project, _out);
                var laborRows = LaborCostPlanner.Validate(project, laborPlan, new ProjectWorkingTime(choice));
                LaborCostPlanner.PrintValidation(laborRows, _out);
                LaborCostPlanner.PrintNotReproducible(laborRows, _out);
            }
            if (_settings.ImportMaterials) ProjectMaterialImporter.PrintOfflinePlan(project, _settings, choice, _out);
            // [EVMbaseline] Lectura y validación offline del fichero (antes de crear nada).
            EvmBaselineFile? evmFile = null;
            if (!string.IsNullOrWhiteSpace(_settings.EvmBaselinePath))
            {
                evmFile = EvmBaselineFileReader.ReadFile(_settings.EvmBaselinePath);
                _out.WriteLine();
                _out.WriteLine("[EVMbaseline] Plan (offline)");
                Line("File", _settings.EvmBaselinePath, 6, 22);
                Line("Baseline", $"MPP baseline {evmFile.EvBaseline.Number} ({evmFile.EvBaseline.Selection}), saved {evmFile.EvBaseline.SavedOn?.ToString("yyyy-MM-dd HH:mm") ?? "-"}", 6, 22);
                Line("Leaf tasks", evmFile.Tasks.Count.ToString(), 6, 22);
                Line("controls.leafTasksCost", evmFile.Controls.LeafTasksCost.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture), 6, 22);
            }
            // [EVMopening] Lectura y validación offline del fichero de saldo inicial (antes de crear nada).
            EvmActualsFile? evmActuals = null;
            if (!string.IsNullOrWhiteSpace(EvmOpeningOptions.Path))
            {
                evmActuals = EvmActualsFileReader.ReadFile(EvmOpeningOptions.Path);
                _out.WriteLine();
                _out.WriteLine("[EVMopening] Plan (offline)");
                Line("File", EvmOpeningOptions.Path, 6, 22);
                Line("Cutoff date", evmActuals.CutoffDate ?? "-", 6, 22);
                Line("Leaf tasks", evmActuals.Tasks.Count.ToString(), 6, 22);
                Line("Sum actualCost", evmActuals.Tasks.Sum(t => EvmBaselineMapper.Round(t.ActualCost)).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture), 6, 22);
            }
            // Calendario por tarea (offline): qué tareas hoja necesitan una plantilla distinta de la del proyecto.
            TaskCalendarPlan? taskCalendarPlan = null;
            if (_settings.ImportTasks)
            {
                var calendarSelection = new TaskSelection(_settings.TaskMaxCount, _settings.TaskUniqueIds);
                var calendarLeaves = TaskImportPlanner.Build(project, _settings.DurationRules, calendarSelection, project.ProjectGuid ?? Guid.Empty).Tasks
                    .Where(t => !t.Source.IsSummary).Select(t => t.Source).ToList();
                taskCalendarPlan = TaskCalendarPlanner.Build(project, choice, calendarLeaves, warnings);
                _out.WriteLine();
                _out.WriteLine("[Task calendars] Plan (offline)");
                string TemplateName(TaskCalendarGroup g)
                {
                    var fingerprint = g.Weekly.Fingerprint;
                    var mapping = _settings.CalendarTemplates
                        .FirstOrDefault(m => string.Equals(m.Fingerprint?.Trim(), fingerprint, StringComparison.OrdinalIgnoreCase));
                    return mapping is null ? "template MISSING in CalendarImport.CalendarTemplates" : $"template '{mapping.Name}'";
                }
                TaskCalendarPlanner.Print(taskCalendarPlan, TemplateName, null, _out);
            }
            if (_settings.ImportResources)
            {
                _out.WriteLine();
                _out.WriteLine("[Resources] Assignments not imported (offline)");
                ResourceImportPlanner.PrintNoResourceWithHours(ResourceImportPlanner.NoResourceAssignments(project), _out);
            }

            // Metadatos sin confirmar: se detecta ANTES de crear nada y antes de conectar.
            stage = "MetadataCheck";
            Preflight();
            Lap("Offline resolution + metadata check");

            // [3/8] Calendar Template
            stage = ImportStages.CalendarTemplateProvisioning;
            var template = await ResolveTemplateAsync(state, weekly, mppCalendar, project.Title!, request, cancellationToken).ConfigureAwait(false);
            cal.CalendarTemplateId = template.Id;
            cal.CalendarTemplateName = template.Name;
            ImportStateService.MarkStage(state, stage);
            Save();
            _out.WriteLine();
            _out.WriteLine("[3/8] Calendar Template (manual; never created by the importer)");
            Line("Name", template.Name);
            Line("Result", template.Result);
            Line("Id", template.Id.ToString("D"));
            if (template.Warning is not null) Line("Note", template.Warning);
            // Plantillas de los calendarios de tarea: si falta alguna se para aquí, antes de crear el proyecto.
            TaskCalendarResolution? taskCalendars = null;
            if (taskCalendarPlan is { Groups.Count: > 0 })
            {
                var templateResolver = new CalendarTemplateResolver(_templates, _settings);
                taskCalendars = await TaskCalendarPlanner.ResolveTemplatesAsync(taskCalendarPlan, templateResolver, cancellationToken).ConfigureAwait(false);
                foreach (var (group, groupTemplate) in taskCalendars.Groups)
                {
                    var found = $"'{group.CalendarNames}' -> template '{groupTemplate.Name}' ({groupTemplate.Id:D}): {group.Tasks.Count} tasks";
                    Line("Task calendar", found, 6, 20);
                }
            }
            Lap("Calendar template lookup (incl. sign-in)");

            // [4/8] Proyecto
            stage = ImportStages.ProjectCreation;
            var proj = state.Project!;
            string projectResult;
            if (proj.ProjectId is { } existingId)
            {
                if (!await _projects.ProjectExistsAsync(existingId, cancellationToken).ConfigureAwait(false))
                    throw new CalendarImportException(ImportExitCodes.ProjectCreation, stage,
                        $"El proyecto {existingId:D} guardado en el state ya no existe en Dataverse. Borra el state para empezar de nuevo; no se recrea automáticamente.");
                projectResult = "REUSED (state)";
            }
            else
            {
                // El GUID de Project Desktop se guarda en un campo del proyecto (el msdyn_projectid es propio de Project Operations):
                // si ya hay un proyecto con ese GUID se reutiliza, no se duplica. Un proyecto borrado ya no aparece, y se crea uno nuevo.
                var mppGuid = RequireProjectGuid(project);
                if (await _projects.FindProjectBySourceGuidAsync(mppGuid, cancellationToken).ConfigureAwait(false) is { } foundId)
                {
                    var linked = await _projects.GetLinkedTemplateIdAsync(foundId, cancellationToken).ConfigureAwait(false);
                    if (linked != template.Id)
                        throw new CalendarImportException(ImportExitCodes.ProjectCreation, stage,
                            $"El proyecto {foundId:D} (GUID MPP {mppGuid:D}) ya existe en Dataverse con la Calendar Template {(linked?.ToString("D") ?? "(ninguna)")} y la configuración resuelve {template.Id:D} ('{template.Name}'). " +
                            "No se modifica un proyecto existente.");
                    proj.ProjectId = foundId;
                    proj.ProjectName = project.Title;
                    proj.CreationMethod = "existing (found by MPP GUID)";
                    state.ProjectId = foundId;
                    projectResult = "REUSED (found in Dataverse by MPP GUID)";
                }
                else
                {
                    const int timeZoneCode = 105;  // Madrid
                    // Inicio del proyecto = comienzo de la primera tarea activa (PMO OESIA, 22/12/2026); respaldo: Fecha de comienzo del MPP.
                    // Se pasa el día en la hora local del MPP, sin convertir a UTC: CreateProjectAsync solo usa la fecha (y fija las 09:00),
                    // así un comienzo antes de la 01:00/02:00 de Madrid no pasa al día anterior. projectStart se calcula antes de filtrar las WorkWeeks.
                    var startDate = projectStart.Date?.ToDateTime(TimeOnly.MinValue);

                    var created = await _projects.CreateProjectAsync(project.Title!, startDate, template, mppGuid, Path.GetFileName(request.JsonPath), cancellationToken).ConfigureAwait(false);
                    proj.ProjectId = created.ProjectId;
                    proj.ProjectName = created.ProjectName;
                    proj.DefaultBucketId = created.DefaultBucketId;
                    proj.CreationMethod = created.CreationMethod;
                    state.ProjectId = created.ProjectId;                       // compatibilidad con el flujo de tareas existente
                    if (created.DefaultBucketId is { } b) state.BucketId = b;
                    projectResult = "CREATED";
                    
                    if (project.StartDate is { } projectStartMpp)
                    {
                        _out.WriteLine($"  Start date        : {TimeZoneHelper.FormatMppWithUtcFull(projectStartMpp, timeZoneCode)}");
                    }
                    if (ProjectStartRule.LogLine(projectStart) is { } projectStartLine) _out.WriteLine($"  Project start     : {projectStartLine}");
                }
            }
            ImportStateService.MarkStage(state, stage);
            Save();
            _out.WriteLine();
            _out.WriteLine("[4/8] Project");
            Line("Name", proj.ProjectName ?? project.Title!);
            Line("Result", projectResult);
            Line("ProjectId", proj.ProjectId!.Value.ToString("D"));
            Line("BucketId", proj.DefaultBucketId?.ToString("D") ?? "(n/a)");
            if (proj.CreationMethod is not null) Line("Method", proj.CreationMethod);

            // [Sabana] Importe "Sábana" del MPP -> columna moneda del proyecto (creado o reutilizado). Sin importe no es error.
            var sabana = SabanaKeywords.Detect(request.Project.CustomFieldValues, _settings.SabanaAliasKeywords, _settings.SabanaVarianceKeywords);
            var sabanaAttribute = _settings.DataverseMetadata.ProjectSabanaAmountAttribute;
            string sabanaResult;
            if (string.IsNullOrWhiteSpace(sabanaAttribute)) sabanaResult = "Skipped (attribute not configured)";
            else if (request.DryRun) sabanaResult = "Skipped (dry-run)";
            else
            {
                try
                {
                    sabanaResult = (await _projects.UpdateProjectSabanaAsync(proj.ProjectId.Value, sabana.Amount, cancellationToken).ConfigureAwait(false)) switch
                    {
                        ProjectSabanaOutcome.Updated => "Updated",
                        ProjectSabanaOutcome.Cleared => "Cleared",
                        ProjectSabanaOutcome.AlreadyEqual => "Already equal",
                        _ => "Skipped (attribute not configured)"
                    };
                }
                catch (Exception ex) when (ex is not OperationCanceledException and not CalendarImportException)
                {
                    throw new CalendarImportException(ImportExitCodes.ProjectCreation, stage, $"No se pudo guardar {sabanaAttribute} en el proyecto: {ex.Message}", ex);
                }
            }
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            _out.WriteLine();
            _out.WriteLine("[Sabana]");
            Line("Keywords", $"{string.Join(", ", _settings.SabanaAliasKeywords)} | exclude: {string.Join(", ", _settings.SabanaVarianceKeywords)}", 6, 20);
            Line("MPP field", sabana.Field is not null ? $"{sabana.Field} '{sabana.Alias}'" : sabana.AmbiguousFields.Count > 0 ? $"ambiguous: {string.Join(", ", sabana.AmbiguousFields)}" : "not found", 6, 20);
            Line("MPP amount", sabana.Amount?.ToString("0.00", inv) ?? "-", 6, 20);
            if (sabana.VarianceField is not null)
                Line("MPP variance field", $"{sabana.VarianceField} '{sabana.VarianceAlias}' = {sabana.VarianceMpp?.ToString("0.00", inv) ?? "-"} (informative; PO calculates it)", 6, 20);
            Line("Project Operations", sabanaResult, 6, 20);
            foreach (var w in sabana.Warnings) Line("WARNING", w, 6, 20);

            // Inicio real del proyecto = primer real (tramos ActualRegularWork) más temprano de las tareas hoja activas, en msdyn_actualstart.
            // Sin ninguna tarea con real, se usa el "Comienzo" de la primera fila del MPP (la tarea resumen del proyecto).
            var summaryTask = project.Tasks.FirstOrDefault(t => t.IsProjectSummaryTask);
            var summaryStart = summaryTask?.Start;
            var actualStartRule = ProjectActualStartRule.Evaluate(project);
            var chosenStart = actualStartRule.Start ?? summaryStart;
            if (chosenStart is { } mppStart)
            {
                try
                {
                    const int timeZoneCode = 105;  // Madrid
                    var utcStart = TimeZoneHelper.ConvertMppToUtc(mppStart, timeZoneCode);
                    var actual = await _projects.EnsureProjectActualStartAsync(proj.ProjectId.Value, utcStart, cancellationToken, request.DryRun).ConfigureAwait(false);
                    var summaryText = summaryStart is { } ss ? $"summary 'Comienzo' {ProjectActualStartRule.Format(ss)}" : "no summary task";
                    var basis = actualStartRule.First is { } f
                        ? $"{(f.FromTimephased ? "first timephased actual" : "task ActualStart, no timephased")}, task UID {f.TaskUid} '{f.TaskName}'; "
                          + $"first work actual {(actualStartRule.FirstWorkActual is { } fw ? ProjectActualStartRule.Format(fw) : "none")}; {summaryText}"
                        : $"no task with actuals, using {summaryText}";
                    Line("Actual start", $"MPP {ProjectActualStartRule.Format(mppStart)} ({basis}) -> msdyn_actualstart: {(actual.Changed ? $"{(request.DryRun ? "WOULD SET" : "SET")} (before {(actual.Before is { } b0 ? b0.ToString("yyyy-MM-dd HH:mm") : "empty")})" : "REUSED (already equal)")}");
                    if (ProjectActualStartRule.ProjectWarning(actualStartRule, project.StartDate) is { } projectWarning)
                    {
                        Line("WARNING", projectWarning);
                        warnings.Add(projectWarning);
                    }
                    if (ProjectActualStartRule.TaskWarning(actualStartRule) is { } taskWarning)
                    {
                        Line("WARNING", taskWarning);
                        warnings.Add(taskWarning);
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException and not CalendarImportException)
                {
                    throw new CalendarImportException(ImportExitCodes.ProjectCreation, stage, $"No se pudo guardar msdyn_actualstart del proyecto: {ex.Message}", ex);
                }
            }
            else
            {
                Line("Actual start", "WARNING: the JSON has no project summary task (first row); msdyn_actualstart not set");
                warnings.Add("El JSON no tiene la tarea resumen del proyecto (primera fila): msdyn_actualstart no se informa.");
            }

            // Para importar el avance de las tareas el proyecto tiene que permitir actualizar el porcentaje completado (nace con false).
            if (_settings.ImportProgress)
            {
                try
                {
                    var allow = await _projects.EnsureAllowPercentCompleteUpdateAsync(proj.ProjectId.Value, cancellationToken).ConfigureAwait(false);
                    Line("Allow % update", $"msdyn_allowpercentcompleteupdate = true: {(allow.Changed ? $"SET (before {(allow.Before is { } b1 ? b1.ToString().ToLowerInvariant() : "empty")})" : "REUSED (already true)")}");
                }
                catch (Exception ex) when (ex is not OperationCanceledException and not CalendarImportException)
                {
                    throw new CalendarImportException(ImportExitCodes.ProjectCreation, stage, $"No se pudo activar msdyn_allowpercentcompleteupdate en el proyecto: {ex.Message}", ex);
                }
            }
            Lap("Project (create or find + actual start)");

            // [5/8] Calendario propio del proyecto
            stage = ImportStages.ProjectCalendarResolution;
            var resolver = new ProjectCalendarResolver(_calendars, _settings, _delay);
            var hadCalendar = cal.ProjectCalendarId.HasValue;
            var info = await resolver.ResolveAsync(proj.ProjectId.Value, weekly.CanonicalPattern, hadCalendar, cancellationToken).ConfigureAwait(false);
            cal.ProjectCalendarId = info.CalendarId;
            ImportStateService.MarkStage(state, stage);
            Save();
            _out.WriteLine();
            _out.WriteLine("[5/8] Project calendar");
            Line("Result", "FOUND");
            Line("CalendarId", info.CalendarId.ToString("D"));
            Lap("Project calendar (wait + lookup)");

            // [6/8] WorkWeeks
            stage = ImportStages.WorkWeeks;
            _out.WriteLine();
            _out.WriteLine("[6/8] WorkWeeks");
            if (_settings.ApplyWorkWeeks)
            {
                Line("Total", filterResult.TotalCount.ToString());
                if (filterResult.DiscardedCount > 0) Line("Discarded (before project start)", filterResult.DiscardedCount.ToString());
                if (filterResult.TrimmedCount > 0) Line("Trimmed (start date adjusted)", filterResult.TrimmedCount.ToString());
                Line("Filtered", filterResult.Filtered.Count.ToString());
                if (filterResult.Filtered.Count > 0)
                {
                    const int timeZoneCode = 105;  // Madrid
                    var projectEndDate = project.FinishDate.HasValue ? DateOnly.FromDateTime(project.FinishDate.Value) : DateOnly.MaxValue;
                    
                    try
                    {
                        await new ProjectWorkWeekImporter(_calendars).ApplyAsync(
                            projectId: state.Project!.ProjectId!.Value,
                            projectCalendarId: info.CalendarId,
                            baseCalendar: weekly,
                            projectStartDate: projectStartDate ?? DateOnly.MinValue,
                            projectEndDate: projectEndDate,
                            workWeeks: workWeeks,
                            timeZoneCode: timeZoneCode,
                            state: cal,
                            counters: workWeekCounters,
                            output: _out,
                            verbose: DataverseClient.Trace is not null,
                            saveState: Save,
                            cancellationToken: cancellationToken
                        ).ConfigureAwait(false);
                    }
                    finally { PrintCounters(workWeekCounters, request.DryRun); }
                }
                else
                {
                    Line("Result", "No WorkWeeks to apply");
                }
                ImportStateService.MarkStage(state, stage);
                Save();
            }
            else Line("Result", "SKIPPED (CalendarImport.ApplyWorkWeeks=false)");
            Lap("WorkWeeks");

            // [7/8] CalendarExceptions
            stage = ImportStages.CalendarExceptions;
            _out.WriteLine();
            _out.WriteLine("[7/8] Calendar exceptions");
            if (_settings.ApplyCalendarExceptions)
            {
                var expanded = exceptions.Where(x => x.IsExpanded).OrderBy(x => x.From).ToList();
                if (expanded.Count > 0)
                {
                    var (windowStart, windowEnd) = MppExceptionNormalizer.ResolveWindow(projectForExceptions, _settings);
                    Line("Recurrence window", $"{windowStart:yyyy-MM-dd}..{windowEnd:yyyy-MM-dd}");
                    Line("Recurring dates", expanded.Count.ToString(System.Globalization.CultureInfo.InvariantCulture));
                    Line("Recurring first/last", $"{expanded[0].From:yyyy-MM-dd} / {expanded[^1].From:yyyy-MM-dd}");
                }
                else Line("Recurrence window", "no recurring exceptions expanded");
                try { await new ProjectCalendarExceptionImporter(_calendars, _out, DataverseClient.Trace is not null).ApplyAsync(info.CalendarId, exceptions, cal, exceptionCounters, Save, cancellationToken).ConfigureAwait(false); }
                finally { PrintCounters(exceptionCounters, request.DryRun); }
                ImportStateService.MarkStage(state, stage);
                Save();
            }
            else Line("Result", "SKIPPED (CalendarImport.ApplyCalendarExceptions=false)");
            Lap($"Calendar exceptions ({exceptionCount})");

            // [Tasks] Solo con CalendarImport.ImportTasks=true: estructura básica de tareas y comparación con lo que calcula Project Operations.
            if (_settings.ImportTasks)
            {
                // [LaborCosts setup] listas de coste, perfiles y líneas de precio (no dependen del proyecto); antes de crear los miembros del equipo.
                if (_settings.ImportLaborCosts && laborPlan is not null)
                {
                    stage = ImportStages.LaborCosts;
                    var laborService = _labor ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "--labor-costs true pero no hay servicio de costes de mano de obra configurado.");
                    laborProfiles = (await new LaborCostSetupImporter(laborService, _settings, _out).RunAsync(laborPlan, request.DryRun, cancellationToken).ConfigureAwait(false)).ProfileByResource;
                    Lap("Labor costs setup");
                }

                stage = ImportStages.Tasks;
                var taskService = _tasks ?? throw new CalendarImportException(ImportExitCodes.Tasks, stage, "CalendarImport.ImportTasks=true pero no hay servicio de tareas configurado.");
                _out.WriteLine();
                _out.WriteLine("[Tasks] Basic task structure (name, hierarchy, start, duration; no dependencies, resources, assignments, costs or progress)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Tasks, cancellationToken).ConfigureAwait(false);
                var adjustedDurations = byDates?.Adjusted.ToDictionary(a => a.UniqueId);
                var taskImporter = new ProjectTaskImporter(taskService, _settings, _out, _delay, taskCalendarPlan, taskCalendars, adjustedDurations);
                await taskImporter.RunAsync(proj.ProjectId.Value, project, exceptions, state, Save, cancellationToken).ConfigureAwait(false);
                Lap("Tasks (create + notes + read-back)");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [Dependencies] Solo con CalendarImport.ImportDependencies=true: relaciones entre las tareas ya creadas (tipo y retardo).
            if (_settings.ImportDependencies)
            {
                stage = ImportStages.Dependencies;
                var dependencyService = _dependencies ?? throw new CalendarImportException(ImportExitCodes.Dependencies, stage, "CalendarImport.ImportDependencies=true pero no hay servicio de dependencias configurado.");
                var taskService = _tasks ?? throw new CalendarImportException(ImportExitCodes.Dependencies, stage, "La fase de dependencias necesita el servicio de tareas.");
                _out.WriteLine();
                _out.WriteLine("[Dependencies] Task dependencies (type and lag; no resources, assignments, costs or progress)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Dependencies, cancellationToken).ConfigureAwait(false);
                await new ProjectDependencyImporter(dependencyService, taskService, _settings, _out, _delay).RunAsync(proj.ProjectId.Value, project, state, Save, cancellationToken, omittedUnmet, linkWorkingTime).ConfigureAwait(false);
                Lap("Dependencies");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [Resources] Solo con CalendarImport.ImportResources=true: recursos Work usados (genéricos), equipo del proyecto y asignaciones.
            if (_settings.ImportResources)
            {
                stage = ImportStages.Resources;
                var resourceService = _resources ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "CalendarImport.ImportResources=true pero no hay servicio de recursos configurado.");
                var taskService = _tasks ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "La fase de recursos necesita el servicio de tareas.");
                _out.WriteLine();
                _out.WriteLine("[Resources] Generic project team members (one per used Work resource, shared generic resource), role, resourcing unit and assignments");
                resourceImporter = new ProjectResourceImporter(resourceService, taskService, _settings, _out, _delay) { CostRateProfiles = laborProfiles };
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Resources, cancellationToken).ConfigureAwait(false);
                try { await resourceImporter.RunAsync(proj.ProjectId.Value, project, state, Save, cancellationToken).ConfigureAwait(false); }
                finally { Lap("Resources, assignments, effort and progress (total)"); }
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [AssignmentContour] Solo con --assignment-contour true: reparto mensual de horas del MPP en las asignaciones (A.13).
            // Después de [Resources] (las asignaciones tienen que existir) y antes de la validación de costes y de [LaborAdjust]: el reparto cambia el coste planificado.
            if (_settings.ImportAssignmentContour)
            {
                stage = ImportStages.AssignmentContour;
                var contourService = _assignmentContour ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "--assignment-contour true pero no hay servicio de contornos de asignación configurado.");
                _out.WriteLine();
                _out.WriteLine($"[AssignmentContour] Reparto mensual de horas del MPP (timephased Regular) -> msdyn_plannedwork de las asignaciones ({AssignmentContourPlanner.ContourAction}; un tramo por mes, 0 en los meses sin trabajo)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Resources, cancellationToken).ConfigureAwait(false);
                var contour = await new ProjectAssignmentContourImporter(contourService, _settings, _out, _delay)
                    .RunAsync(proj.ProjectId.Value, project, new ProjectWorkingTime(choice), request.DryRun, cancellationToken).ConfigureAwait(false);
                if (!request.DryRun && contour.Rejected > 0)
                    warnings.Add($"[AssignmentContour] {contour.Rejected} asignación(es) rechazada(s) por el servicio de planificación: conservan el reparto anterior.");
                if (!request.DryRun && contour.MonthsWithDifference > 0)
                    warnings.Add($"[AssignmentContour] {contour.MonthsWithDifference} mes(es) con diferencia > 0,1 h entre PO y el MPP (aviso: días no laborables del recurso o fechas distintas en PO).");
                Lap("Assignment contour");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [LaborCosts validation] Tras importar: coste de trabajo del MPP por tarea frente a msdyn_plannedcost de Project Operations.
            if (_settings.ImportLaborCosts && !_settings.ImportLaborAdjust && _settings.ImportResources && _labor is not null && !request.DryRun)
            {
                stage = ImportStages.LaborCosts;
                await new LaborCostValidator(_labor, _settings, _out).RunAsync(proj.ProjectId.Value, project, cancellationToken).ConfigureAwait(false);
                Lap("Labor costs validation");
            }

            // [PM progress] Solo con --progresspm true: % de avance del MPP en axz_pmpercentcomplete y fechas reales en axz_actualstart / axz_actualfinish (solo con 100 %, sin vaciar fechas; no toca msdyn_progress ni crea reales).
            if (_settings.ImportPmProgress)
            {
                stage = ImportStages.PmProgress;
                var pmService = _pmProgress ?? throw new CalendarImportException(ImportExitCodes.Tasks, stage, "--progresspm true pero no hay servicio de avance PM configurado.");
                _out.WriteLine();
                _out.WriteLine($"[PM progress] MPP PercentComplete (0-100) -> {PmProgressPlanner.Field}, ActualStart -> {PmProgressPlanner.StartField}, ActualFinish (only at 100 %) -> {PmProgressPlanner.FinishField} on msdyn_projecttask (planning API; existing dates are never cleared; msdyn_progress is not touched)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Tasks, cancellationToken).ConfigureAwait(false);
                await new ProjectPmProgressImporter(pmService, _settings, _out).RunAsync(proj.ProjectId.Value, project, request.DryRun, cancellationToken).ConfigureAwait(false);
                Lap("PM progress");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [EVMbaseline] Solo con --evmbaseline: línea base del valor ganado del MPP (cabecera, tareas y meses axz_*), al final de [PM progress].
            if (evmFile is not null)
            {
                stage = ImportStages.EvmBaseline;
                var evmService = _evmBaseline ?? throw new CalendarImportException(ImportExitCodes.Tasks, stage, "--evmbaseline pero no hay servicio de línea base EVM configurado.");
                _out.WriteLine();
                _out.WriteLine("[EVMbaseline] MPP baseline -> axz_projectbaseline (header), axz_projecttaskbaseline (leaf tasks) and axz_projecttaskbaselineperiod (task x month)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Tasks, cancellationToken).ConfigureAwait(false);
                await new ProjectEvmBaselineImporter(evmService, _settings, _out).RunAsync(proj.ProjectId.Value, evmFile, state.TaskIds, request.DryRun, cancellationToken).ConfigureAwait(false);
                Lap("EVM baseline");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [EVMopening] Solo con --evmopening: saldo inicial de coste real (AC) por tarea hoja en axz_evmopeningbalance y 2 campos del proyecto. Sin actuals ni diarios.
            if (evmActuals is not null)
            {
                stage = ImportStages.EvmOpening;
                var openingService = EvmOpeningOptions.Service ?? throw new CalendarImportException(ImportExitCodes.Tasks, stage, "--evmopening pero no hay servicio de saldo inicial EVM configurado.");
                _out.WriteLine();
                _out.WriteLine("[EVMopening] MPP actual cost at cutoff -> axz_evmopeningbalance (leaf tasks) and axz_evmopeningdate / axz_evmopeningactualcost on msdyn_project (no actuals, no journals)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Tasks, cancellationToken).ConfigureAwait(false);
                await new ProjectEvmOpeningImporter(openingService, _settings, _out).RunAsync(proj.ProjectId.Value, evmActuals, EvmOpeningOptions.Path!, state.TaskIds, request.DryRun, cancellationToken).ConfigureAwait(false);
                Lap("EVM opening");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [Materials] Solo con --materials true: líneas de estimación de coste de los recursos Material (una por asignación y mes).
            if (_settings.ImportMaterials)
            {
                stage = ImportStages.Materials;
                var materialService = _materials ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "--materials true pero no hay servicio de materiales configurado.");
                _out.WriteLine();
                _out.WriteLine("[Materials] Cost estimate lines for Material assignments (one per assignment and month; amount = MPP cost split by timephased units)");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Resources, cancellationToken).ConfigureAwait(false);
                await new ProjectMaterialImporter(materialService, _settings, _out).RunAsync(proj.ProjectId.Value, project, choice, request.DryRun, cancellationToken).ConfigureAwait(false);
                Lap("Materials");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            // [LaborAdjust] Solo con --labor-adjust true: al final, leyendo Project Operations, líneas de coste (Expense) que corrigen el reparto de esfuerzo.
            if (_settings.ImportLaborAdjust)
            {
                stage = ImportStages.LaborAdjust;
                var adjustService = _laborAdjust ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "--labor-adjust true pero no hay servicio de ajuste configurado.");
                var laborService = _labor ?? throw new CalendarImportException(ImportExitCodes.Resources, stage, "--labor-adjust true pero no hay servicio de costes configurado.");
                _out.WriteLine();
                _out.WriteLine($"[LaborAdjust] Cost estimate lines \"{LaborAdjustPlanner.Description}\" (Expense): MPP labor cost - msdyn_plannedcost per leaf task, split by month by planned hours");
                await PssOperationSets.WaitForPendingAsync(state, _settings.OperationSetTimeoutSeconds, _out, stage, ImportExitCodes.Resources, cancellationToken).ConfigureAwait(false);
                await new ProjectLaborAdjustImporter(adjustService, laborService, _settings, _out).RunAsync(proj.ProjectId.Value, project, request.DryRun, cancellationToken).ConfigureAwait(false);
                if (!request.DryRun) await new LaborCostValidator(laborService, _settings, _out, adjustService).RunAsync(proj.ProjectId.Value, project, cancellationToken).ConfigureAwait(false);
                Lap("Labor adjust");
                ImportStateService.MarkStage(state, stage);
                Save();
            }

            _out.WriteLine();
            _out.WriteLine("[8/8] Result");
            Line("Status", "SUCCESS");
            foreach (var w in warnings) _out.WriteLine($"      WARNING     : {w}");
            if (_settings.ImportTasks && !request.DryRun) await PrintFinishCheckAsync(proj.ProjectId.Value, project, template.Name, cancellationToken).ConfigureAwait(false);
            _out.WriteLine();
            var optionalPhases = new (string Name, bool Run)[]
            {
                ("Tasks", _settings.ImportTasks), ("Resources", _settings.ImportResources),
                ("WorkWeeks", _settings.ApplyWorkWeeks), ("Dependencies", _settings.ImportDependencies), ("Work", _settings.ImportWork),
                ("Labor costs", _settings.ImportLaborCosts), ("PM progress", _settings.ImportPmProgress), ("EVM baseline", evmFile is not null),
                ("EVM opening", evmActuals is not null), ("Materials", _settings.ImportMaterials), ("Assignment contour", _settings.ImportAssignmentContour),
                ("Labor adjust", _settings.ImportLaborAdjust),
            };
            var phasesRun = string.Join(", ", optionalPhases.Where(p => p.Run).Select(p => p.Name));
            var phasesSkipped = string.Join(", ", optionalPhases.Where(p => !p.Run).Select(p => p.Name));
            _out.WriteLine($"Phases run: {(phasesRun.Length > 0 ? phasesRun : "(none)")}");
            _out.WriteLine($"Phases skipped: {(phasesSkipped.Length > 0 ? phasesSkipped : "(none)")}");
            var anyPostCalendarPhase = _settings.ImportTasks || _settings.ImportResources || optionalPhases.Any(p => p.Run && p.Name != "WorkWeeks");
            if (!anyPostCalendarPhase)
            {
                _out.WriteLine("Only the calendar phases ran. To import the rest, add the phase options (e.g. --tasks true --dependencies true --resources true --work true); see --help.");
            }
            if (_settings.StopAfterCalendar) _out.WriteLine("Stopped after the calendar because CalendarImport.StopAfterCalendar=true.");
            PrintTiming(timings, total.Elapsed, project, exceptionCount, resourceImporter, "SUCCESS");
            _out.WriteLine(bar);

            return new CalendarImportResult(true, proj.ProjectId.Value, proj.ProjectName ?? project.Title!, template.Id, template.Name,
                weekly.Fingerprint, proj.DefaultBucketId, info.CalendarId, workWeekCounters, exceptionCounters);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            PrintFailure(stage, ex, state, warnings);
            Lap($"{stage} (failed here)");
            PrintTiming(timings, total.Elapsed, request.Project, exceptionCount, resourceImporter, "FAILED");
            throw Translate(stage, ex);
        }
    }

    /// <summary>Compara el fin del proyecto en PO (msdyn_finish) con el del MPP y lo deja en el log. Informativo: nunca cambia el Status ni lanza.</summary>
    private async Task PrintFinishCheckAsync(Guid projectId, MppProject project, string templateName, CancellationToken cancellationToken)
    {
        try
        {
            var poFinishUtc = await _projects.GetProjectFinishAsync(projectId, cancellationToken).ConfigureAwait(false);
            if (poFinishUtc is not { } poUtc) { _out.WriteLine("Finish check: PO finish not available yet"); return; }
            // Fin del MPP: fila resumen del proyecto o, si no existe, el máximo fin de las tareas (datos ya leídos por MppProjectReader).
            var mppFinish = project.Tasks.FirstOrDefault(t => t.IsProjectSummaryTask)?.Finish ?? project.MaxTaskFinish;
            if (mppFinish is not { } mpp) { _out.WriteLine("Finish check: not available (the MPP has no finish date)"); return; }
            var poLocal = TimeZoneHelper.ConvertUtcToLocal(DateTime.SpecifyKind(poUtc, DateTimeKind.Utc), 105);
            var mppDay = DateOnly.FromDateTime(mpp);
            var poDay = DateOnly.FromDateTime(poLocal);
            var diff = poDay.DayNumber - mppDay.DayNumber;
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            _out.WriteLine($"Finish check: MPP {mppDay.ToString("yyyy-MM-dd", inv)} / PO {poDay.ToString("yyyy-MM-dd", inv)} / difference {diff} days");
            if (Math.Abs(diff) > 1)
                _out.WriteLine($"WARNING: la fecha de fin de PO difiere {Math.Abs(diff)} días del MPP; revisa calendarImport.projectCalendarSource (plantilla aplicada: {templateName})");
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            var message = ex.Message.ReplaceLineEndings(" ");
            _out.WriteLine($"Finish check: not available ({(message.Length > 120 ? message[..120] : message)})");
        }
    }

    private void Preflight()
    {
        var problems = new List<CalendarMetadataNotConfiguredException>();
        foreach (var check in new Action[] { _templates.EnsureConfigured, _projects.EnsureConfigured, _calendars.EnsureConfigured })
        {
            try { check(); }
            catch (CalendarMetadataNotConfiguredException ex) { problems.Add(ex); }
        }
        if (problems.Count == 0) return;
        var keys = problems.SelectMany(p => p.MissingKeys).Distinct().ToList();
        throw new CalendarMetadataNotConfiguredException(problems[0].Area, keys,
            string.Join(" ", problems.Select(p => p.Message.Replace(" Run calendar-metadata and configure CalendarImport.DataverseMetadata.", string.Empty).TrimEnd()))
            + " Run calendar-metadata and configure CalendarImport.DataverseMetadata.");
    }

    /// <summary>Siempre se resuelve por configuración (solo lectura). Si el proyecto ya se creó con otra plantilla, se detiene.</summary>
    private async Task<CalendarTemplateResolution> ResolveTemplateAsync(ImportState state, NormalizedCalendar weekly, 
        MppCalendar mppCalendar, string projectTitle, CalendarImportRequest request, CancellationToken ct)
    {
        var cal = state.Calendar!;
        var resolved = await new CalendarTemplateResolver(_templates, _settings).ResolveAsync(weekly, ct).ConfigureAwait(false);
        if (state.Project?.ProjectId is not null && cal.CalendarTemplateId is { } storedId && storedId != resolved.Id)
            throw new CalendarImportException(ImportExitCodes.CalendarTemplate, ImportStages.CalendarTemplateProvisioning,
                $"El proyecto del state se creó con la Calendar Template {storedId:D} ('{cal.CalendarTemplateName}') y la configuración actual resuelve '{resolved.Name}' ({resolved.Id:D}). " +
                "Restaura la configuración o borra el state; el importador no cambia la plantilla de un proyecto ya creado.");
        return resolved;
    }

    private static Exception Translate(string stage, Exception ex) => ex switch
    {
        CalendarImportException or CalendarMetadataNotConfiguredException => ex,
        MsalException => new CalendarImportException(ImportExitCodes.Connection, stage, $"Error de autenticación/conexión con Dataverse: {ex.Message}", ex),
        _ => new CalendarImportException(StageExitCode(stage), stage, ex.Message, ex)
    };

    public static int StageExitCode(string stage) => stage switch
    {
        ImportStages.CalendarTemplateProvisioning => ImportExitCodes.CalendarTemplate,
        ImportStages.ProjectCreation => ImportExitCodes.ProjectCreation,
        ImportStages.ProjectCalendarResolution => ImportExitCodes.ProjectCalendar,
        ImportStages.WorkWeeks => ImportExitCodes.WorkWeeks,
        ImportStages.CalendarExceptions => ImportExitCodes.CalendarExceptions,
        ImportStages.Tasks => ImportExitCodes.Tasks,
        ImportStages.PmProgress => ImportExitCodes.Tasks,
        ImportStages.EvmBaseline => ImportExitCodes.Tasks,
        ImportStages.EvmOpening => ImportExitCodes.Tasks,
        ImportStages.Materials => ImportExitCodes.Resources,
        ImportStages.LaborCosts => ImportExitCodes.Resources,
        ImportStages.LaborAdjust => ImportExitCodes.Resources,
        ImportStages.AssignmentContour => ImportExitCodes.Resources,
        ImportStages.Dependencies => ImportExitCodes.Dependencies,
        ImportStages.Resources => ImportExitCodes.Resources,
        _ => ImportExitCodes.Functional
    };

    /// <summary>
    /// Bloque [Timing]: duración de cada fase, total y tamaño del proyecto, para estimar el tiempo de importar más proyectos.
    /// Una línea por fase con el formato fijo "      nombre : segundos s" (fácil de leer con un script).
    /// </summary>
    private void PrintTiming(List<(string Phase, TimeSpan Elapsed)> timings, TimeSpan total, MppProject project, int exceptionCount, ProjectResourceImporter? resourceImporter, string status)
    {
        string S(TimeSpan t) => t.TotalSeconds.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture);
        var tasks = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).ToList();
        _out.WriteLine();
        _out.WriteLine("[Timing]");
        foreach (var (phase, elapsed) in timings)
        {
            Line(phase, $"{S(elapsed),8} s", 6, 62);
            if (phase.StartsWith("Resources, assignments", StringComparison.Ordinal) && resourceImporter is not null)
                foreach (var (sub, subElapsed) in resourceImporter.PhaseTimings)
                    Line("  - " + sub, $"{S(subElapsed),8} s", 6, 62);
        }
        Line("TOTAL", $"{S(total),8} s  ({total:hh\\:mm\\:ss}) [{status}]", 6, 62);
        Line("Size", $"tasks {tasks.Count} (leaf {tasks.Count(t => !t.IsSummary)}), dependencies {project.Dependencies.Count}, " +
                      $"Work resources {project.Resources.Count(r => r.Type == "Work")}, assignments {project.ResourceAssignments.Count}, calendar exceptions {exceptionCount}", 6, 62);
    }

    private void PrintFailure(string stage, Exception ex, ImportState state, List<string> warnings)
    {
        _out.WriteLine();
        _out.WriteLine($"FAILED at stage {stage}: {ex.Message}");
        foreach (var w in warnings) _out.WriteLine($"      WARNING     : {w}");
        _out.WriteLine("Elements created so far (kept; nothing is deleted automatically):");
        var cal = state.Calendar;
        _out.WriteLine($"  Calendar Template : {(cal?.CalendarTemplateId is { } t ? $"{cal.CalendarTemplateName} ({t:D}) [manual]" : "-")}");
        _out.WriteLine($"  Project           : {(state.Project?.ProjectId is { } p ? p.ToString("D") : "-")}");
        _out.WriteLine($"  Project calendar  : {(cal?.ProjectCalendarId is { } c ? c.ToString("D") : "-")}");
        _out.WriteLine($"  WorkWeeks applied : {cal?.WorkWeeksApplied ?? 0}; exceptions applied: {cal?.ExceptionsApplied ?? 0}");
        _out.WriteLine("Re-run the same command with the same --state to resume without duplicating data.");
    }

    private void PrintCounters(StageCounters c, bool isDryRun = false)
    {
        Line("Found", c.Found.ToString());
        Line(isDryRun ? "Would create" : "Created", c.Created.ToString());
        Line(isDryRun ? "Would reuse" : "Reused", c.Reused.ToString());
        Line("Failed", c.Failed.ToString());
    }

    private void Line(string label, string value, int indent = 6, int width = 12)
        => _out.WriteLine($"{new string(' ', indent)}{label.PadRight(width)}: {value}");
}
