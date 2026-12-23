using System.Text.Json;
using ProjectOpsExcelImporter.Calendars;
using ProjectOpsExcelImporter.Proa;

namespace ProjectOpsExcelImporter;

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;
        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            PrintUsage();
            return 0;
        }

        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        try
        {
            var command = args[0].ToLowerInvariant();
            if (command == "validate-schema")
            {
                if (args.Length is not (3 or 4))
                {
                    Console.Error.WriteLine("Uso: validate-schema \"<ruta-json>\" \"<ruta-schema>\" [\"<fichero-log>\"]");
                    return 1;
                }
                return SchemaValidator.Run(args[1], args[2], args.Length == 4 ? args[3] : null);
            }
            // --execute es un indicador sin valor, exclusivo de calendar-save-test (el parser genérico exige valor).
            var executeFlag = command == "calendar-save-test" && args.Any(a => a.Equals("--execute", StringComparison.OrdinalIgnoreCase));
            var optionArgs = executeFlag ? args.Where(a => !a.Equals("--execute", StringComparison.OrdinalIgnoreCase)).ToArray() : args;
            var options = ParseOptions(optionArgs.Skip(1).ToArray());
            if (options.TryGetValue("trace", out var traceText) && traceText.Equals("true", StringComparison.OrdinalIgnoreCase))
                DataverseClient.Trace = Console.Out;     // una línea por llamada HTTP a Dataverse (hora, método, destino, estado, ms)
            if (command == "self-test") return RunSelfTest();
            if (command == "whoami")
            {
                var whoAmIConfigPath  = Required(options, "config");
                var connectionSettings = AppSettings.Load(whoAmIConfigPath);
                connectionSettings.ValidateForImport();

                using var client = new DataverseClient(connectionSettings);

                var response = await client
                    .GetAsync("WhoAmI", cts.Token)
                    .ConfigureAwait(false);

                Console.WriteLine("Conexión correcta con Dataverse.");
                Console.WriteLine($"UserId:         {response["UserId"]}");
                Console.WriteLine($"BusinessUnitId: {response["BusinessUnitId"]}");
                Console.WriteLine($"OrganizationId: {response["OrganizationId"]}");

                return 0;
            }
            if (command == "calendar-metadata")
            {
                // Solo lectura: no crea, actualiza ni borra registros.
                var metadataSettings = AppSettings.Load(Required(options, "config"));
                metadataSettings.ValidateForImport();
                using var metadataClient = new DataverseClient(metadataSettings);
                var explorer = new CalendarMetadataExplorer(metadataClient, Console.Out);
                var metadata = await explorer.ExploreAsync(metadataSettings.EnvironmentUrl, cts.Token).ConfigureAwait(false);
                if (options.TryGetValue("out", out var metadataPath))
                {
                    File.WriteAllText(metadataPath, metadata.ToJsonString(JsonDefaults.Options));
                    Console.WriteLine($"Metadatos escritos en {Path.GetFullPath(metadataPath)}");
                }
                explorer.PrintSummary(metadata);
                return 0;
            }
            if (command == "calendar-dump")
            {
                // Solo lectura: vuelca una plantilla de trabajo y sus calendar/calendarrule.
                var dumpSettings = AppSettings.Load(Required(options, "config"));
                dumpSettings.ValidateForImport();
                var dumpKey = options.ContainsKey("calendar-id") ? "calendar-id" : options.ContainsKey("project-id") ? "project-id" : "template-id";
                if (!Guid.TryParse(Required(options, dumpKey), out var dumpId))
                    throw new ArgumentException($"--{dumpKey} no es un GUID válido.");
                using var dumpClient = new DataverseClient(dumpSettings);
                var dumper = new CalendarTemplateDumper(dumpClient, Console.Out);
                var dump = await (dumpKey switch
                {
                    "calendar-id" => dumper.DumpCalendarByIdAsync(dumpId, cts.Token),
                    "project-id" => dumper.DumpProjectAsync(dumpId, cts.Token),
                    _ => dumper.DumpAsync(dumpId, cts.Token)
                }).ConfigureAwait(false);
                var dumpText = dump.ToJsonString(JsonDefaults.Options);
                if (options.TryGetValue("out", out var dumpPath))
                {
                    File.WriteAllText(dumpPath, dumpText);
                    Console.WriteLine($"Volcado escrito en {Path.GetFullPath(dumpPath)}");
                }
                else Console.WriteLine(dumpText);
                return 0;
            }
            if (command == "profile")
            {
                // Offline (sin Dataverse): perfil.csv (una fila por JSON de MppReader) y fingerprints.csv junto a él.
                return ProjectProfileCommand.Run(Required(options, "input"), Required(options, "out"));
            }
            if (command == "proa-import") return await RunProaImportAsync(options, cts.Token).ConfigureAwait(false);
            if (command == "proa-worker") return await RunProaWorkerAsync(options, cts.Token).ConfigureAwait(false);
            if (command == "tasks-preview")
            {
                // Sin Dataverse: mapeo de tareas, atributos exactos y tareas que atraviesan CalendarExceptions.
                var previewSettings = AppSettings.Load(Required(options, "config"));
                ApplyTaskOptions(options, previewSettings);
                previewSettings.CalendarImport.Validate();
                var previewProject = MppProjectReader.ReadFile(Required(options, "json"));
                TaskPreview.Print(previewProject, previewSettings.CalendarImport,
                    new TaskSelection(previewSettings.CalendarImport.TaskMaxCount, previewSettings.CalendarImport.TaskUniqueIds), Console.Out);
                return 0;
            }
            if (command == "logout")
            {
                // Borra la caché persistente de tokens (cuentas y fichero) del tenant y cliente de --config.
                var logoutSettings = AppSettings.Load(Required(options, "config"));
                await DelegatedTokenProvider.LogoutAsync(logoutSettings, Console.Out).ConfigureAwait(false);
                return 0;
            }
            if (command == "dataverse-get")
            {
                // Diagnóstico de solo lectura: un único GET relativo a /api/data/<version>/.
                var getSettings = AppSettings.Load(Required(options, "config"));
                getSettings.ValidateForImport();
                using var getClient = new DataverseClient(getSettings);
                var getResponse = await getClient.GetAsync(Required(options, "url"), cts.Token).ConfigureAwait(false);
                Console.WriteLine(getResponse.ToJsonString(JsonDefaults.Options));
                return 0;
            }
            if (command == "assignment-work-test")
            {
                // EXPERIMENTAL y aislado: esfuerzo (Work/ActualWork/RemainingWork del MPP) de las asignaciones de --task-ids. Sin --execute true es dry-run.
                var workSettings = AppSettings.Load(Required(options, "config"));
                ApplyTaskOptions(options, workSettings);
                workSettings.ValidateForImport();
                var workProject = MppProjectReader.ReadFile(Required(options, "json"));
                var workExecute = options.TryGetValue("execute", out var workExecuteText) && workExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var workClient = new DataverseClient(workSettings);
                return options.GetValueOrDefault("level", "assignment").Equals("task", StringComparison.OrdinalIgnoreCase)
                    ? await AssignmentWorkTest.RunTaskLevelAsync(workProject, workSettings.CalendarImport, workClient, workExecute, Console.Out, cts.Token,
                        options.TryGetValue("fields", out var workFields) ? workFields.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.OrdinalIgnoreCase) : null,
                        options.TryGetValue("progress-factor", out var factorText) ? decimal.Parse(factorText, System.Globalization.CultureInfo.InvariantCulture) : 1m).ConfigureAwait(false)
                    : await AssignmentWorkTest.RunAsync(workProject, workSettings.CalendarImport, workClient, workExecute, Console.Out, cts.Token,
                        options.TryGetValue("fields", out var assignFields) ? assignFields.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.OrdinalIgnoreCase) : null).ConfigureAwait(false);
            }
            if (command == "operationset-abandon")
            {
                // EXPERIMENTAL y aislado: abandona un OperationSet por id y muestra su estado final.
                var abandonSettings = AppSettings.Load(Required(options, "config"));
                abandonSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "operation-set-id"), out var abandonId)) throw new ArgumentException("--operation-set-id no es un GUID válido.");
                using var abandonClient = new DataverseClient(abandonSettings);
                return await OperationSetExperiments.AbandonAsync(abandonClient, abandonId, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "assignment-create-test")
            {
                // EXPERIMENTAL y aislado: tarea de prueba con dos asignaciones y msdyn_effort en la creación (msdyn_PssCreateV2). Sin --execute true es dry-run.
                // --delete true borra la tarea de prueba.
                var createSettings = AppSettings.Load(Required(options, "config"));
                createSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var createProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                var members = Required(options, "members").Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
                var efforts = Required(options, "efforts").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                    .Select(x => decimal.Parse(x, System.Globalization.CultureInfo.InvariantCulture)).ToList();
                if (members.Length != efforts.Count) throw new ArgumentException("--members y --efforts deben tener los mismos elementos.");
                var createExecute = options.TryGetValue("execute", out var createExecuteText) && createExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                var createDelete = options.TryGetValue("delete", out var createDeleteText) && createDeleteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var createClient = new DataverseClient(createSettings);
                return await OperationSetExperiments.CreateAssignmentsTestAsync(createSettings.CalendarImport, createClient, createProjectId, members, efforts, createExecute, createDelete, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "cost-adjustment-test")
            {
                // EXPERIMENTAL y aislado: una línea de estimación de coste (ajuste) en una tarea. Sin --execute true es dry-run.
                var adjSettings = AppSettings.Load(Required(options, "config"));
                adjSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var adjProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                if (!Guid.TryParse(Required(options, "task-id"), out var adjTaskId)) throw new ArgumentException("--task-id no es un GUID válido.");
                var adjClassification = int.Parse(Required(options, "classification"), System.Globalization.CultureInfo.InvariantCulture);
                var adjAmount = decimal.Parse(Required(options, "amount"), System.Globalization.CultureInfo.InvariantCulture);
                var adjExecute = options.TryGetValue("execute", out var adjExecuteText) && adjExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var adjClient = new DataverseClient(adjSettings);
                return await OperationSetExperiments.CreateCostAdjustmentTestAsync(adjSettings.CalendarImport, adjClient, adjProjectId, adjTaskId, adjClassification, adjAmount,
                    options.GetValueOrDefault("description", "Ajuste reparto MO MPP"), adjExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "task-calendar-test")
            {
                // EXPERIMENTAL y aislado: fija msdyn_taskcalendarid (y opcionalmente msdyn_ignoreresourcecalendar) de UNA tarea. Sin --execute true solo lee.
                var tcSettings = AppSettings.Load(Required(options, "config"));
                tcSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var tcProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                if (!Guid.TryParse(Required(options, "task-id"), out var tcTaskId)) throw new ArgumentException("--task-id no es un GUID válido.");
                Guid? tcTemplate = null;
                if (options.TryGetValue("template-id", out var tcTemplateText))
                    tcTemplate = Guid.TryParse(tcTemplateText, out var tcTemplateId)
                        ? tcTemplateId
                        : throw new ArgumentException("--template-id no es un GUID válido.");
                bool? tcIgnore = null;
                if (options.TryGetValue("ignore-resource-calendar", out var tcIgnoreText))
                    tcIgnore = tcIgnoreText.Equals("true", StringComparison.OrdinalIgnoreCase);
                var tcExecute = options.TryGetValue("execute", out var tcExecuteText) && tcExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var tcClient = new DataverseClient(tcSettings);
                return await OperationSetExperiments.TaskCalendarTestAsync(
                    tcClient, tcProjectId, tcTaskId, tcTemplate, tcIgnore, tcExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "task-actuals-test")
            {
                // EXPERIMENTAL y aislado: fija msdyn_actualstart y/o msdyn_actualend de UNA tarea (hora local MPP). Sin --execute true solo lee.
                var taSettings = AppSettings.Load(Required(options, "config"));
                taSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var taProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                if (!Guid.TryParse(Required(options, "task-id"), out var taTaskId)) throw new ArgumentException("--task-id no es un GUID válido.");
                var taCulture = System.Globalization.CultureInfo.InvariantCulture;
                DateTime? taStart = options.TryGetValue("actual-start", out var taStartText) ? DateTime.Parse(taStartText, taCulture) : null;
                DateTime? taEnd = options.TryGetValue("actual-end", out var taEndText) ? DateTime.Parse(taEndText, taCulture) : null;
                var taExecute = options.TryGetValue("execute", out var taExecuteText) && taExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var taClient = new DataverseClient(taSettings);
                return await OperationSetExperiments.TaskActualsTestAsync(
                    taClient, taProjectId, taTaskId, taStart, taEnd, taExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "sandbox-project")
            {
                // EXPERIMENTAL: crea (--name), borra (--delete-project-id) o lista los proyectos de prueba ZZ-TEST-*. Sin --execute true solo lee.
                var sbSettings = AppSettings.Load(Required(options, "config"));
                sbSettings.ValidateForImport();
                var sbExecute = options.TryGetValue("execute", out var sbExecuteText) && sbExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var sbClient = new DataverseClient(sbSettings);
                if (options.TryGetValue("name", out var sbName))
                    return await SandboxExperiments.CreateProjectAsync(sbClient, sbName, sbExecute, Console.Out, cts.Token).ConfigureAwait(false);
                Guid? sbDelete = null;
                if (options.TryGetValue("delete-project-id", out var sbDeleteText) && Guid.TryParse(sbDeleteText, out var sbDeleteId)) sbDelete = sbDeleteId;
                return await SandboxExperiments.ListOrDeleteAsync(sbClient, sbDelete, sbExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "manual-task-test")
            {
                // EXPERIMENTAL: tarea A manual con comienzo y fin + tarea B automática con vínculo FS desde A, en un proyecto de prueba ZZ-TEST-*.
                var mtSettings = AppSettings.Load(Required(options, "config"));
                mtSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var mtProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                var mtExecute = options.TryGetValue("execute", out var mtExecuteText) && mtExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var mtClient = new DataverseClient(mtSettings);
                var mtMode = options.GetValueOrDefault("mode", "create");
                var mtFields = options.GetValueOrDefault("fields", "scheduled");
                return await SandboxExperiments.ManualTaskTestAsync(mtClient, mtProjectId, mtMode, mtFields, mtExecute, Console.Out, cts.Token)
                    .ConfigureAwait(false);
            }
            if (command == "calendar-perf-test")
            {
                // EXPERIMENTAL: crea N tareas hoja en un proyecto de prueba ZZ-TEST-* (sin calendario, con plantilla o con PssUpdateV2 después) y cronometra.
                var cpSettings = AppSettings.Load(Required(options, "config"));
                cpSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var cpProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                if (!Guid.TryParse(Required(options, "template-id"), out var cpTemplateId)) throw new ArgumentException("--template-id no es un GUID válido.");
                var cpVariant = options.GetValueOrDefault("variant", "none");
                var cpCount = int.Parse(options.GetValueOrDefault("count", "100"), System.Globalization.CultureInfo.InvariantCulture);
                var cpTag = options.GetValueOrDefault("tag", "1");
                var cpExecute = options.TryGetValue("execute", out var cpExecuteText) && cpExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var cpClient = new DataverseClient(cpSettings);
                return await SandboxExperiments.CalendarPerfTestAsync(
                    cpClient, cpProjectId, cpTemplateId, cpVariant, cpCount, cpTag, cpExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "task-duration-test")
            {
                // EXPERIMENTAL: fija la duración de UNA tarea con PssUpdateV2 y lee ella y su sucesora. Sin --execute true solo lee.
                var tdSettings = AppSettings.Load(Required(options, "config"));
                tdSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var tdProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                if (!Guid.TryParse(Required(options, "task-id"), out var tdTaskId)) throw new ArgumentException("--task-id no es un GUID válido.");
                Guid? tdOther = options.TryGetValue("other-task-id", out var tdOtherText) && Guid.TryParse(tdOtherText, out var tdOtherId) ? tdOtherId : null;
                var tdCulture = System.Globalization.CultureInfo.InvariantCulture;
                double? tdDays = options.TryGetValue("duration", out var tdDaysText) ? double.Parse(tdDaysText, tdCulture) : null;
                int? tdMinutes = options.TryGetValue("minutes", out var tdMinutesText) ? int.Parse(tdMinutesText, tdCulture) : null;
                var tdExecute = options.TryGetValue("execute", out var tdExecuteText) && tdExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var tdClient = new DataverseClient(tdSettings);
                return await SandboxExperiments.TaskDurationTestAsync(
                    tdClient, tdProjectId, tdTaskId, tdOther, tdDays, tdMinutes, tdExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "perf-test")
            {
                // EXPERIMENTAL y aislado: mide 60 líneas de gasto "PERF-TEST" (secuencial, $batch, $batch paralelos) en un proyecto de prueba.
                // Sin --execute true solo lee; --cleanup true --execute true borra las líneas PERF-TEST del proyecto.
                var pfSettings = AppSettings.Load(Required(options, "config"));
                pfSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "project-id"), out var pfProjectId)) throw new ArgumentException("--project-id no es un GUID válido.");
                var pfExecute = options.TryGetValue("execute", out var pfExecuteText) && pfExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                var pfCleanup = options.TryGetValue("cleanup", out var pfCleanupText) && pfCleanupText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var pfClient = new DataverseClient(pfSettings, dryRun: !pfExecute);
                return await OperationSetExperiments.PerfTestAsync(pfSettings.CalendarImport, pfClient, pfProjectId, pfExecute, pfCleanup, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "labor-adjust-remove")
            {
                // Borra todas las líneas "Ajuste reparto MO MPP" (Expense) del proyecto del fichero --state. Sin --execute true solo informa.
                var removeSettings = AppSettings.Load(Required(options, "config"));
                removeSettings.ValidateForImport();
                var removeState = System.Text.Json.Nodes.JsonNode.Parse(await File.ReadAllTextAsync(Required(options, "state"), cts.Token).ConfigureAwait(false));
                if (!Guid.TryParse(removeState?["projectId"]?.GetValue<string>(), out var removeProjectId)) throw new ArgumentException("El fichero --state no tiene projectId.");
                var removeExecute = options.TryGetValue("execute", out var removeExecuteText) && removeExecuteText.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var removeClient = new DataverseClient(removeSettings, dryRun: !removeExecute);
                return await LaborAdjustRemover.RunAsync(new DataverseLaborAdjustService(removeClient, removeSettings.CalendarImport), removeProjectId, removeExecute, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "calendar-save-test")
            {
                // EXPERIMENTAL y aislado: un único día no laborable mediante msdyn_SaveCalendar.
                // Sin --execute es dry-run: no se llama a Dataverse.
                var saveSettings = AppSettings.Load(Required(options, "config"));
                saveSettings.ValidateForImport();
                if (!Guid.TryParse(Required(options, "calendar-id"), out var saveCalendarId))
                    throw new ArgumentException("--calendar-id no es un GUID válido.");
                if (!DateTime.TryParseExact(Required(options, "date"), "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out var saveDate))
                    throw new ArgumentException("--date debe tener el formato yyyy-MM-dd.");
                var saveZone = options.TryGetValue("timezone", out var zoneText) && int.TryParse(zoneText, out var zone) ? zone : 95;
                var execute = executeFlag;
                using var saveClient = new DataverseClient(saveSettings);
                var saveRepository = new DataverseProjectCalendarRepository(saveClient, saveSettings.CalendarImport);
                DateTime? saveEnd = null;
                if (options.TryGetValue("end-date", out var endText))
                {
                    if (!DateTime.TryParseExact(endText, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var parsedEnd))
                        throw new ArgumentException("--end-date debe tener el formato yyyy-MM-dd.");
                    saveEnd = parsedEnd;
                }
                // --periods "09:00-19:00@0,13:00-15:00@1": tramo y WorkHourType de cada Rule ("@n" opcional; por defecto --work-hour-type).
                var defaultType = options.TryGetValue("work-hour-type", out var defaultTypeText) && int.TryParse(defaultTypeText, out var dt) ? dt : 2;
                List<(NormalizedTimePeriod Period, int WorkHourType)>? savePeriods = null;
                if (options.TryGetValue("periods", out var periodsText))
                    savePeriods = periodsText.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Select(item =>
                    {
                        var parts = item.Split('@', 2);
                        return (NormalizedTimePeriod.Parse(parts[0], "--periods"), parts.Length == 2 && int.TryParse(parts[1], out var t) ? t : defaultType);
                    }).ToList();
                var saveWorkHourType = options.TryGetValue("work-hour-type", out var typeText) && int.TryParse(typeText, out var type) ? type : 2;
                var saveResult = await saveRepository.TestSaveCalendarNonWorkingDayAsync(saveCalendarId, saveDate, saveZone, cts.Token, dryRun: !execute,
                    endDate: saveEnd, workingPeriods: savePeriods, workHourType: saveWorkHourType).ConfigureAwait(false);
                return saveResult.StatusCode is null or (>= 200 and < 300) ? 0 : 1;
            }
            if (command == "workweeks-test")
            {
                // Fase 0: comando de diagnóstico y prueba para WorkWeeks.
                // Calcula los tramos de tiempo (TimeSlices) desde un JSON de proyecto MPP y los aplica
                // al calendario de un proyecto específico. Sin --execute es dry-run.
                return await WorkWeeksTestCommand.RunAsync(options, Console.Out, cts.Token).ConfigureAwait(false);
            }
            if (command == "calendar-template-create-test")
            {
                // EXPERIMENTAL y aislado: crea una msdyn_workhourtemplate con calendario de dos reglas semanales.
                // Sin --execute true es dry-run; con --trace true muestra logs HTTP.
                var createSettings = AppSettings.Load(Required(options, "config"));
                createSettings.ValidateForImport();
                var templateName = Required(options, "name");
                var startDateText = options.TryGetValue("start-date", out var startText) ? startText : "2020-01-01";
                if (!DateTime.TryParseExact(startDateText, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out var startDate))
                    throw new ArgumentException("--start-date debe tener el formato yyyy-MM-dd.");
                var compareFile = options.TryGetValue("compare", out var compareText) ? compareText : null;
                var executeTemplate = options.TryGetValue("execute", out var execText) && execText.Equals("true", StringComparison.OrdinalIgnoreCase);
                var traceTemplate = options.TryGetValue("trace", out var traceTxt) && traceTxt.Equals("true", StringComparison.OrdinalIgnoreCase);
                using var createClient = new DataverseClient(createSettings);
                var tester = new CalendarTemplateCreateTest(createClient, Console.Out);
                return await tester.RunAsync(templateName, startDate, compareFile, executeTemplate, traceTemplate, cts.Token).ConfigureAwait(false);
            }
            if (command == "create-calendar-template")
            {
                // Crear plantilla de horario desde JSON de proyecto MPP basado en fingerprint.
                // Sin --execute true es dry-run; con --trace true muestra logs HTTP.
                var importOnlyOptions = new[] { "tasks", "state", "workweeks", "dependencies", "resources", "work", "progress", "progresspm", "progresspm-source", "evmbaseline", "evmopening", "materials", "material-max-lines", "labor-costs", "labor-adjust", "assignment-contour", "assignment-contour-prevention", "max-tasks", "task-ids" };
                var conflictingOption = importOnlyOptions.FirstOrDefault(opt => options.ContainsKey(opt));
                if (conflictingOption != null)
                {
                    Console.Error.WriteLine($"❌ Error: create-calendar-template no acepta --{conflictingOption}. Las opciones de tareas/dependencias/etc. son solo para 'import'.");
                    return ImportExitCodes.Configuration;  // exit 2
                }

                var jsonPath = Required(options, "json");
                var configPathCreate = Required(options, "config");
                var schemaOption = options.TryGetValue("schema", out var schemaTxt) ? schemaTxt : null;
                var executeCreate = options.TryGetValue("execute", out var execTextCreate) && execTextCreate.Equals("true", StringComparison.OrdinalIgnoreCase);
                var traceCreate = options.TryGetValue("trace", out var traceTextCreate) && traceTextCreate.Equals("true", StringComparison.OrdinalIgnoreCase);
                var allowBreaks = options.TryGetValue("allow-breaks", out var breakText) && breakText.Equals("true", StringComparison.OrdinalIgnoreCase);

                // Validar fichero JSON
                if (!File.Exists(jsonPath))
                {
                    Console.Error.WriteLine($"ERROR: fichero no encontrado: {jsonPath}");
                    return ImportExitCodes.Configuration;  // exit 2
                }

                // Validar schema (igual que import)
                var schemaPath = CalendarImportCommand.ResolveSchemaPath(jsonPath, schemaOption);
                if (!File.Exists(schemaPath))
                {
                    Console.Error.WriteLine($"ERROR: schema no encontrado: {schemaPath}");
                    return ImportExitCodes.Configuration;  // exit 2
                }
                var schemaExit = SchemaValidator.Run(jsonPath, schemaPath);
                if (schemaExit != SchemaValidator.ExitOk)
                    return schemaExit;

                try
                {
                    var createSettings = AppSettings.Load(configPathCreate);
                    createSettings.ValidateForImport();

                    // Cargar proyecto con MppProjectReader (igual que import)
                    var mppProject = MppProjectReader.ReadFile(jsonPath);

                    using var client = new DataverseClient(createSettings);
                    var creator = new CalendarTemplateCreator(client, Console.Out);
                    var result = await creator.RunAsync(
                        mppProject,
                        createSettings.CalendarImport,
                        105,  // timeZoneCode: Madrid
                        new DateTime(2020, 1, 1),  // fecha de inicio de reglas
                        allowBreaks,
                        executeCreate,
                        traceCreate,
                        cts.Token).ConfigureAwait(false);
                    return result;
                }
                catch (FileNotFoundException ex)
                {
                    Console.Error.WriteLine($"ERROR: {ex.Message}");
                    return ImportExitCodes.Configuration;  // exit 2
                }
                catch (CalendarImportException ex)
                {
                    Console.Error.WriteLine($"ERROR [{ex.Stage}]: {ex.Message}");
                    return ex.ExitCode;
                }
                catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException)
                {
                    Console.Error.WriteLine($"ERROR: JSON inválido: {ex.Message}");
                    return ImportExitCodes.Configuration;  // exit 2
                }
            }
            if (command == "import")
            {
                // Fases de calendario (schema -> calendario MPP -> plantilla -> proyecto -> WorkWeeks -> excepciones).
                // Con CalendarImport.StopAfterCalendar=true (predeterminado) el comando termina aquí.
                var calendarResult = await RunCalendarImportAsync(options, cts.Token).ConfigureAwait(false);
                if (!calendarResult.ContinueWithTaskImport) return calendarResult.ExitCode;
            }
            var settings = options.TryGetValue("config", out var configPath) ? AppSettings.Load(configPath) : new AppSettings();
            var workbook = LoadProject(options, settings);
            var report = ProjectValidator.Validate(workbook);

            switch (command)
            {
                case "analyze":
                case "validate":
                    WriteReport(report);
                    if (options.TryGetValue("out", out var reportPath))
                        File.WriteAllText(reportPath, JsonSerializer.Serialize(report, JsonDefaults.Options));
                    return report.HasErrors ? 2 : 0;

                case "plan":
                    var planPath = Required(options, "out");
                    File.WriteAllText(planPath, JsonSerializer.Serialize(workbook, JsonDefaults.Options));
                    WriteReport(report);
                    Console.WriteLine($"Plan escrito en {Path.GetFullPath(planPath)}");
                    return report.HasErrors ? 2 : 0;

                case "resources-template":
                    var resourcePath = Required(options, "out");
                    var template = new ResourceMap
                    {
                        Resources = workbook.Tasks.SelectMany(t => t.Resources).Select(r => r.SourceName)
                            .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(n => n, StringComparer.OrdinalIgnoreCase)
                            .Select(n => new ResourceMapEntry { SourceName = n, CreateAsGeneric = true }).ToList()
                    };
                    File.WriteAllText(resourcePath, JsonSerializer.Serialize(template, JsonDefaults.Options));
                    Console.WriteLine($"Plantilla escrita en {Path.GetFullPath(resourcePath)} ({template.Resources.Count} recursos).");
                    return 0;

                case "import":
                    if (!options.ContainsKey("config")) throw new ArgumentException("El comando import requiere --config.");
                    settings.ValidateForImport();
                    WriteReport(report);
                    if (report.HasErrors)
                    {
                        Console.Error.WriteLine("Importación cancelada: corrige los errores de validación.");
                        return 2;
                    }
                    var statePath = options.GetValueOrDefault("state", "import-state.json");
                    var resources = ResourceMap.Load(options.GetValueOrDefault("resources"));
                    using (var client = new DataverseClient(settings))
                    {
                        var importer = new ProjectOpsImporter(settings, client);
                        var state = await importer.ImportAsync(workbook, resources, statePath, cts.Token).ConfigureAwait(false);
                        Console.WriteLine($"Importación enviada. ProjectId={state.ProjectId:D}; estado={Path.GetFullPath(statePath)}");
                    }
                    return 0;

                default:
                    throw new ArgumentException($"Comando desconocido: {command}");
            }
        }
        catch (OperationCanceledException)
        {
            Console.Error.WriteLine("Operación cancelada.");
            return 130;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"ERROR: {ex.Message}");
            return 1;
        }
    }

    private static async Task<CalendarImportCommandResult> RunCalendarImportAsync(IReadOnlyDictionary<string, string> options, CancellationToken cancellationToken)
    {
        var jsonPath = Required(options, "json");
        var settings = AppSettings.Load(Required(options, "config"));
        var statePath = options.GetValueOrDefault("state", "import-state.json");
        var dryRun = options.TryGetValue("dry-run", out var dryRunStr) && dryRunStr.Equals("true", StringComparison.OrdinalIgnoreCase);
        options.TryGetValue("schema", out var schemaPath);
        ApplyTaskOptions(options, settings);
        DataverseClient? client = null;
        try
        {
            return await CalendarImportCommand.RunAsync(jsonPath, schemaPath, settings.CalendarImport, statePath, () =>
            {
                // Se invoca solo después de validar el schema. Crear el cliente no abre ninguna conexión.
                settings.ValidateForImport();
                client = new DataverseClient(settings, dryRun);
                PssOperationSets.Configure(client);
                EvmOpeningOptions.Service = new DataverseEvmOpeningService(client);
                return new CalendarImportServices(
                    new DataverseCalendarTemplateRepository(client, settings.CalendarImport),
                    new DataverseProjectOperationsProjectService(client, settings.CalendarImport),
                    new DataverseProjectCalendarRepository(client, settings.CalendarImport),
                    new DataverseProjectTaskService(client, settings.CalendarImport.OperationSetTimeoutSeconds),
                    new DataverseProjectDependencyService(client, settings.CalendarImport),
                    new DataverseProjectResourceService(client, settings.CalendarImport),
                    new DataversePmProgressService(client, settings.CalendarImport),
                    new DataverseMaterialEstimateService(client, settings.CalendarImport),
                    new DataverseLaborCostService(client),
                    new DataverseLaborAdjustService(client, settings.CalendarImport),
                    new DataverseEvmBaselineService(client, settings.CalendarImport),
                    new DataverseAssignmentContourService(client));
            }, Console.Out, Console.Error, cancellationToken, dryRun).ConfigureAwait(false);
        }
        finally { client?.Dispose(); }
    }

    /// <summary>proa-import: crea un proyecto (tareas y dependencias) desde el JSON del PCF "PROA Import". Con --dry-run true no se conecta a Dataverse.</summary>
    private static async Task<int> RunProaImportAsync(IReadOnlyDictionary<string, string> options, CancellationToken cancellationToken)
    {
        var jsonPath = Required(options, "json");
        var dryRun = IsTrue(options, "dry-run");
        AppSettings settings;
        if (options.TryGetValue("config", out var configPath)) settings = AppSettings.Load(configPath);
        else if (dryRun) settings = new AppSettings();
        else throw new ArgumentException("Falta --config.");
        var calendar = settings.CalendarImport;
        // Tasks and dependencies are on by default; the config limits (max tasks, ids, lag conversion) do not apply to this command.
        calendar.ImportTasks = true;
        calendar.ImportDependencies = true;
        calendar.TaskMaxCount = null;
        calendar.TaskUniqueIds = null;
        calendar.DependencyMaxCount = null;
        calendar.ConvertLags = false;
        ApplyTaskOptions(options, settings);
        calendar.Validate();
        var payload = ProaPayloadReader.Read(jsonPath);
        if (dryRun) return ProaImportCommand.RunDryRun(payload, calendar.DurationRules, Console.Out);
        var proaOptions = new ProaImportOptions(IsTrue(options, "verbose"), calendar.ImportTasks, calendar.ImportDependencies);
        return await ProaImportCommand.RunAsync(payload, settings, proaOptions, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>proa-worker: procesa la cola axz_proaimport (Pending) con la misma lógica que proa-import. Por defecto una petición y termina.</summary>
    private static async Task<int> RunProaWorkerAsync(IReadOnlyDictionary<string, string> options, CancellationToken cancellationToken)
    {
        var settings = AppSettings.Load(Required(options, "config"));
        var calendar = settings.CalendarImport;
        // Same configuration as proa-import: tasks and dependencies on, config limits do not apply.
        calendar.ImportTasks = true;
        calendar.ImportDependencies = true;
        calendar.TaskMaxCount = null;
        calendar.TaskUniqueIds = null;
        calendar.DependencyMaxCount = null;
        calendar.ConvertLags = false;
        ApplyTaskOptions(options, settings);
        calendar.Validate();
        var interval = 30;
        if (options.TryGetValue("interval", out var intervalText))
            interval = int.TryParse(intervalText, out var seconds) && seconds >= 1 ? seconds : throw new ArgumentException("--interval debe ser un entero >= 1.");
        Guid? requestId = null;
        if (options.TryGetValue("id", out var idText))
            requestId = Guid.TryParse(idText, out var parsedId) ? parsedId : throw new ArgumentException("--id no es un GUID válido.");
        var workerOptions = new ProaWorkerOptions(IsTrue(options, "watch"), interval, requestId, IsTrue(options, "verbose"));
        return await ProaWorkerCommand.RunAsync(settings, workerOptions, cancellationToken).ConfigureAwait(false);
    }

    private static bool IsTrue(IReadOnlyDictionary<string, string> options, string key)
        => options.TryGetValue(key, out var value) && value.Equals("true", StringComparison.OrdinalIgnoreCase);

    /// <summary>Opciones de la fase de tareas: --tasks true|false, --max-tasks N, --task-ids 12,45. Las unidades de duración vienen de AppSettings.</summary>
    private static void ApplyTaskOptions(IReadOnlyDictionary<string, string> options, AppSettings settings)
    {
        var calendar = settings.CalendarImport;
        calendar.DurationRules = new TaskDurationRules(settings.HoursPerDay, settings.DaysPerWeek, settings.DaysPerMonth);
        if (options.TryGetValue("tasks", out var tasks))
            calendar.ImportTasks = tasks.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : tasks.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--tasks debe ser true o false.");
        if (options.TryGetValue("workweeks", out var workWeeks))
            calendar.ApplyWorkWeeks = workWeeks.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : workWeeks.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--workweeks debe ser true o false.");
        if (options.TryGetValue("dependencies", out var dependencies))
            calendar.ImportDependencies = dependencies.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : dependencies.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--dependencies debe ser true o false.");
        if (options.TryGetValue("resources", out var resources))
            calendar.ImportResources = resources.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : resources.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--resources debe ser true o false.");
        if (options.TryGetValue("work", out var work) && work.Equals("true", StringComparison.OrdinalIgnoreCase))
        {
            calendar.ImportWork = true;                 // el esfuerzo se fija sobre las tareas con asignaciones: implica --resources true
            calendar.ImportResources = true;
        }
        if (options.TryGetValue("progress", out var progress) && progress.Equals("true", StringComparison.OrdinalIgnoreCase))
        {
            calendar.ImportProgress = true;             // el avance se fija después del esfuerzo: implica --work true y --resources true
            calendar.ImportWork = true;
            calendar.ImportResources = true;
        }
        if (options.TryGetValue("progresspm", out var progressPm))
        {
            calendar.ImportPmProgress = progressPm.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : progressPm.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--progresspm debe ser true o false.");
            if (calendar.ImportPmProgress) calendar.ImportTasks = true;     // las tareas tienen que existir; no activa --progress ni --resources
        }
        if (options.TryGetValue("progresspm-source", out var progressPmSource))
        {
            calendar.PmProgressSource = progressPmSource.Equals("duration", StringComparison.OrdinalIgnoreCase) ? PmProgressSourceKind.Duration
                : progressPmSource.Equals("work", StringComparison.OrdinalIgnoreCase) ? PmProgressSourceKind.Work
                : throw new ArgumentException("--progresspm-source debe ser duration o work.");
        }
        if (options.TryGetValue("evmbaseline", out var evmBaseline))
        {
            if (!File.Exists(evmBaseline)) throw new ArgumentException($"--evmbaseline: no se encuentra el fichero '{evmBaseline}'.");
            calendar.EvmBaselinePath = Path.GetFullPath(evmBaseline);
            calendar.ImportTasks = true;                // el mapa de tareas sale de la fase de tareas (idempotente); no activa --resources
        }
        if (options.TryGetValue("evmopening", out var evmOpening))
        {
            if (!File.Exists(evmOpening)) throw new ArgumentException($"--evmopening: no se encuentra el fichero '{evmOpening}'.");
            EvmOpeningOptions.Path = Path.GetFullPath(evmOpening);
            calendar.ImportTasks = true;                // el mapa de tareas sale de la fase de tareas (idempotente); no activa --resources
        }
        if (options.TryGetValue("materials", out var materials))
        {
            calendar.ImportMaterials = materials.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : materials.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--materials debe ser true o false.");
            if (calendar.ImportMaterials) calendar.ImportTasks = true;      // las tareas tienen que existir; no activa --resources
        }
        if (options.TryGetValue("labor-costs", out var laborCosts))
        {
            calendar.ImportLaborCosts = laborCosts.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : laborCosts.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--labor-costs debe ser true o false.");
            if (calendar.ImportLaborCosts)
            {
                calendar.ImportTasks = true;        // las tareas tienen que existir
                calendar.ImportWork = true;         // el coste sale de horas x precio: miembros con perfil, asignaciones y esfuerzo (implica --resources)
                calendar.ImportResources = true;
            }
        }
        if (options.TryGetValue("labor-adjust", out var laborAdjust))
        {
            calendar.ImportLaborAdjust = laborAdjust.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : laborAdjust.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--labor-adjust debe ser true o false.");
            if (calendar.ImportLaborAdjust)
            {
                calendar.ImportLaborCosts = true;   // implica --labor-costs (y con él tareas, recursos y trabajo)
                calendar.ImportTasks = true;
                calendar.ImportWork = true;
                calendar.ImportResources = true;
            }
        }
        if (options.TryGetValue("assignment-contour", out var assignmentContour))
        {
            calendar.ImportAssignmentContour = assignmentContour.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : assignmentContour.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--assignment-contour debe ser true o false.");
            if (calendar.ImportAssignmentContour)
            {
                calendar.ImportTasks = true;        // las asignaciones tienen que existir: implica --resources (idempotente, reutiliza lo creado)
                calendar.ImportResources = true;
            }
        }
        if (options.TryGetValue("assignment-contour-prevention", out var contourPrevention))
        {
            var prevention = contourPrevention.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : contourPrevention.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--assignment-contour-prevention debe ser true o false.");
            calendar.AssignmentContourProtectActuals = prevention;      // las tres reglas a la vez; por separado, en CalendarImport.AssignmentContour*
            calendar.AssignmentContourSkipCompletedTasks = prevention;
            calendar.AssignmentContourClipToPoDates = prevention;
        }
        if (options.TryGetValue("labor-adjust-granularity", out var laborAdjustGranularity))
            calendar.LaborAdjustGranularity = LaborAdjustGranularity.Normalize(laborAdjustGranularity);
        if (options.TryGetValue("material-max-lines", out var materialMax))
            calendar.MaterialMaxLines = int.TryParse(materialMax, out var nm) && nm >= 1 ? nm : throw new ArgumentException("--material-max-lines debe ser un entero >= 1.");
        if (options.TryGetValue("summary-dependencies", out var summaryDeps))
            calendar.IncludeSummaryDependencies = summaryDeps.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : summaryDeps.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--summary-dependencies debe ser true o false.");
        if (options.TryGetValue("convert-lags", out var convertLags))
            calendar.ConvertLags = convertLags.Equals("true", StringComparison.OrdinalIgnoreCase)
                ? true
                : convertLags.Equals("false", StringComparison.OrdinalIgnoreCase) ? false : throw new ArgumentException("--convert-lags debe ser true o false.");
        if (options.TryGetValue("max-dependencies", out var maxDeps))
            calendar.DependencyMaxCount = int.TryParse(maxDeps, out var nd) && nd >= 1 ? nd : throw new ArgumentException("--max-dependencies debe ser un entero >= 1.");
        if (options.TryGetValue("max-tasks", out var max))
            calendar.TaskMaxCount = int.TryParse(max, out var n) && n >= 1 ? n : throw new ArgumentException("--max-tasks debe ser un entero >= 1.");
        if (options.TryGetValue("task-ids", out var ids))
            calendar.TaskUniqueIds = ids.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .Select(x => int.TryParse(x, out var id) ? id : throw new ArgumentException($"--task-ids: '{x}' no es un entero.")).ToList();
        if ((options.ContainsKey("max-tasks") || options.ContainsKey("task-ids") || calendar.ImportDependencies || calendar.ImportResources) && !options.ContainsKey("tasks")) calendar.ImportTasks = true;
    }

    private static WorkbookProject LoadProject(IReadOnlyDictionary<string, string> options, AppSettings settings)
        => new JsonProjectReader().Read(Required(options, "json"), settings);

    private static Dictionary<string, string> ParseOptions(string[] args)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--", StringComparison.Ordinal)) throw new ArgumentException($"Opción no reconocida: {args[i]}");
            var key = args[i][2..];
            if (i + 1 >= args.Length || args[i + 1].StartsWith("--", StringComparison.Ordinal)) throw new ArgumentException($"Falta valor para --{key}.");
            result[key] = args[++i];
        }
        return result;
    }

    private static string Required(IReadOnlyDictionary<string, string> options, string key)
        => options.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value)
            ? value
            : throw new ArgumentException($"Falta --{key}.");

    private static void WriteReport(ValidationReport report)
    {
        Console.WriteLine($"Proyecto: {report.ProjectName}");
        foreach (var metric in report.Metrics) Console.WriteLine($"  {metric.Key}: {FormatValue(metric.Value)}");
        foreach (var issue in report.Issues.OrderBy(i => i.Severity).ThenBy(i => i.ExcelRow))
            Console.WriteLine($"[{issue.Severity}] {issue.Code}: {issue.Message}{(issue.ExcelRow.HasValue ? $" (fila {issue.ExcelRow})" : string.Empty)}");
        Console.WriteLine($"Resultado: {(report.HasErrors ? "CON ERRORES" : "APTO PARA IMPORTAR")}");
    }

    private static string FormatValue(object? value)
        => value is null ? "-" : value is string s ? s : JsonSerializer.Serialize(value, JsonDefaults.Options);

    private static int RunSelfTest()
    {
        var settings = new AppSettings();
        Assert(ValueParsers.ParseSpanishDecimal("94.332,47 horas") == 94332.47m, "decimal español");
        Assert(ValueParsers.ParseDurationDays("1.600 horas", settings) == 200m, "duración en horas");
        Assert(ValueParsers.ParseDurationDays("4,5 mss", settings) == 90m, "duración en meses");
        var deps = ValueParsers.ParseDependencies("8FC+10 días;9FF-2 sem.", 10, settings);
        Assert(deps.Count == 2 && deps[0].LagDays == 10m && deps[1].LagDays == -10m, "dependencias");
        var resources = ValueParsers.ParseResources("PEREZ, ANA[50%];MATERIAL[5.000]");
        Assert(resources.Count == 2 && resources[0].SourceName == "PEREZ, ANA" && resources[0].Units == 0.5m && resources[1].Quantity == 5000m, "recursos");
        Console.WriteLine("Self-test correcto.");
        return 0;
    }

    private static void Assert(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"Self-test falló: {name}.");
    }

    private static void PrintUsage()
    {
        Console.WriteLine("""
    ProjectOpsExcelImporter (.NET 8)

    Origen de datos (en analyze, validate, plan, resources-template e import):
    --json fichero.json     lee el proyecto desde JSON (mismo formato que genera 'plan')

    Comandos:
    logout --config appsettings.json   (borra la caché de tokens: %LOCALAPPDATA%\ProjectOpsExcelImporter\<tenantId>-<clientId>\msal.cache; el siguiente comando pedirá login)
    analyze --json plan.json [--config appsettings.json] [--out analysis.json]
    validate --json fichero.json [--config appsettings.json]
    plan --json fichero.json --out import-plan.json [--config appsettings.json]
    resources-template --json fichero.json --out resources.json [--config appsettings.json]
    whoami --config appsettings.json
    calendar-metadata --config appsettings.json [--out calendar-metadata.json]   (solo lectura; documenta metadatos de calendarios)
    profile --input <carpeta con JSON de MppReader> --out perfil.csv   (offline; perfil por proyecto y fingerprints.csv junto al CSV)
    calendar-dump --config appsettings.json --template-id <guid> [--out calendar-dump.json]   (solo lectura; vuelca una msdyn_workhourtemplate)
    calendar-save-test --config appsettings.json --calendar-id <guid> --date yyyy-MM-dd [--timezone 95] [--execute]   (EXPERIMENTAL: un día no laborable vía msdyn_SaveCalendar; sin --execute es dry-run)
    calendar-template-create-test --config appsettings.json --name "TEST - <descripción>" [--start-date yyyy-MM-dd] [--execute true] [--trace true] [--compare <ref.json>]   (EXPERIMENTAL: crea msdyn_workhourtemplate + calendar con 2 reglas semanales; sin --execute true es dry-run)
    create-calendar-template --json fichero.json --config appsettings.json [--execute true] [--trace true] [--allow-breaks true]   (crea msdyn_workhourtemplate desde fingerprint del calendario MPP; sin --execute true es dry-run; requiere --json y --config)
    assignment-work-test --json fichero.json --config appsettings.json --task-ids 532,533 [--execute true]   (EXPERIMENTAL: esfuerzo de las asignaciones de esas tareas vía msdyn_PssUpdateV2; sin --execute true es dry-run)
    operationset-abandon --config appsettings.json --operation-set-id <guid>   (EXPERIMENTAL: abandona un OperationSet y muestra su estado)
    assignment-create-test --config appsettings.json --project-id <guid> --members "Nombre A;Nombre B" --efforts 56,16 [--execute true] [--delete true]   (EXPERIMENTAL: tarea de prueba con dos asignaciones y msdyn_effort al crearlas; --delete borra la tarea de prueba)
    proa-import --json export-proa.json --config appsettings.json [--dry-run true] [--verbose true] [--tasks true|false] [--dependencies true|false]   (crea el proyecto, las tareas y las dependencias desde el JSON del PCF "PROA Import"; con --dry-run true solo lee el JSON y muestra el mapeo, sin conectar a Dataverse; --verbose true muestra el detalle de los importadores)
    proa-worker --config appsettings.json [--once true] [--watch true] [--interval 30] [--id <guid>] [--verbose true]   (procesa la cola de Dataverse axz_proaimport en estado Pending con la lógica de proa-import; por defecto una petición y termina; --watch true repite y espera --interval segundos si no hay pendientes (Ctrl+C para parar); --id procesa solo esa petición si está en Pending; --verbose true muestra el log completo en consola; código de salida 1 si la última petición procesada falló)
    tasks-preview --json fichero.json --config appsettings.json [--max-tasks N] [--task-ids 12,45]   (sin Dataverse: mapeo de tareas y tareas que atraviesan CalendarExceptions)
    import ... [--labor-costs true|false]   (por defecto false: coste de mano de obra con la dimensión de precio axz_mppcostrateid; implica --tasks true; implica --tasks, --resources y --work; crea las listas de coste "MPP Coste yyyy" (asociadas a la unidad organizativa), los perfiles axz_mppcostrate y las líneas de precio de rol, pone el perfil al crear los miembros del equipo e informa de la validación del coste frente a msdyn_plannedcost; idempotente; con --dry-run no escribe)
    import ... [--labor-adjust-granularity Month|Year|Task]   (por defecto Year: una línea de ajuste por tarea y año natural; Month = por tarea y mes; Task = una por tarea; el importe se reparte por las horas planificadas de PO; al cambiar de granularidad se borran las líneas de la anterior)
    import ... [--labor-adjust true|false]   (por defecto false: implica --labor-costs; al final, leyendo Project Operations, crea por tarea hoja y mes líneas de estimación de coste Expense "Ajuste reparto MO MPP" = coste de trabajo del MPP - msdyn_plannedcost, repartido por las horas planificadas; idempotente (id determinista por tarea y mes; actualiza el importe o recrea la línea; borra las que ya no aplican); con --dry-run no escribe)
    task-calendar-test --config <fichero> --project-id <guid> --task-id <guid> [--template-id <guid-plantilla>] [--ignore-resource-calendar true|false] [--execute true]   (EXPERIMENTAL: fija la plantilla de horario (msdyn_taskworkhourtemplate) y/o ignorar el calendario del recurso de una tarea con msdyn_PssUpdateV2 y lee la tarea antes y después; sin --execute solo lee)
    task-actuals-test --config <fichero> --project-id <guid> --task-id <guid> [--actual-start <fecha local MPP>] [--actual-end <fecha local MPP>] [--execute true]   (EXPERIMENTAL: fija msdyn_actualstart y/o msdyn_actualend de una tarea con msdyn_PssUpdateV2 y lee la tarea y los msdyn_actual del proyecto antes y después; sin --execute solo lee)
    sandbox-project --config <fichero> [--name <nombre>] [--delete-project-id <guid>] [--execute true]   (EXPERIMENTAL: crea el proyecto de prueba ZZ-TEST-<nombre>, borra uno de prueba o lista los ZZ-TEST-*; sin --execute solo lee)
    manual-task-test --config <fichero> --project-id <guid> [--mode create|update] [--fields scheduled|startfinish] [--execute true]   (EXPERIMENTAL: tarea A manual con comienzo y fin, tarea B automática y vínculo FS A->B en un proyecto de prueba)
    calendar-perf-test --config <fichero> --project-id <guid> --template-id <guid> [--variant none|template|after] [--count 100] [--tag <t>] [--execute true]   (EXPERIMENTAL: crea N tareas hoja en un proyecto de prueba y cronometra la creación sin calendario, con plantilla de horario o con PssUpdateV2 después)
    task-duration-test --config <fichero> --project-id <guid> --task-id <guid> [--other-task-id <guid>] [--duration <dias>] [--minutes <n>] [--execute true]   (EXPERIMENTAL: fija la duración de una tarea con PssUpdateV2 y lee ella y otra tarea antes y después; sin --execute solo lee)
    perf-test --config <fichero> --project-id <guid> [--cleanup true] [--execute true]   (EXPERIMENTAL: mide 60 líneas de gasto PERF-TEST en un proyecto de prueba: secuencial, $batch y $batch paralelos; --cleanup las borra; sin --execute solo lee)
    import ... [--assignment-contour true|false]   (por defecto false: implica --tasks y --resources; tras [Resources] y antes de [LaborAdjust] carga el reparto MENSUAL de horas del MPP (timephased Regular) en msdyn_plannedwork de cada asignación con msdyn_PssUpdateResourceAssignmentContourV1: un tramo por mes natural (0 en los meses sin trabajo), OperationSets de <= 200 operaciones y <= 100 tramos por operación; las asignaciones sin timephased quedan lineales; idempotente (solo envía las que difieren); verifica mes a mes contra msdyn_plannedwork; con --dry-run no escribe; requiere usuario con licencia de Project)
    import ... [--assignment-contour-prevention true|false]   (por defecto true: con --assignment-contour no toca lo realizado (solo el trabajo restante desde el día siguiente a la fecha de estado / último real), omite las tareas al 100 % y deja los tramos dentro del inicio–fin actual de la asignación en PO; por separado en CalendarImport.AssignmentContourProtectActuals, AssignmentContourSkipCompletedTasks y AssignmentContourClipToPoDates; un lote rechazado (400 E_BATCHFAILED) no aborta la etapa: se parte en dos hasta aislar las asignaciones rechazadas, que conservan su reparto)
    labor-adjust-remove --config <fichero> --state <fichero> [--execute true]   (borra todas las líneas "Ajuste reparto MO MPP" del proyecto del estado y su línea de venta emparejada si no se borra sola; sin --execute solo informa de número e importe; no toca materiales ni otras líneas)
    import ... [--materials true|false]   (por defecto false: crea las líneas de estimación de coste de las asignaciones de recursos Material, una por asignación y mes (msdyn_estimateline); importe = coste del MPP repartido por las unidades de la escala de tiempo, la última línea absorbe el redondeo; idempotente (id determinista por asignación y mes); implica --tasks true; los recursos de tipo Coste quedan pendientes; con --dry-run no crea nada; --material-max-lines N limita las líneas creadas (pruebas))
    import ... [--progresspm true|false]   (por defecto false, independiente de --progress: escribe el PercentComplete del MPP (0-100) en axz_pmpercentcomplete y las fechas reales en axz_actualstart (ActualStart del MPP) y axz_actualfinish (ActualFinish del MPP, solo con 100 %) de msdyn_projecttask con la API de planificación, sin vaciar fechas existentes; no toca msdyn_progress ni crea reales; implica --tasks true; si el campo no existe en el entorno, avisa y omite la etapa)
    import ... [--progresspm-source duration|work]   (por defecto duration: PercentComplete del MPP; work: PercentWorkComplete, % trabajo completado, el que usa la macro de Valor Ganado de OESIA. Afecta a --progresspm y a --evmopening)
    import ... [--evmbaseline "<ruta>.evm-baseline.json"]   (opcional; al final, tras [PMprogress]: importa la línea base del valor ganado generada por MppReader --evm-baseline: una cabecera axz_projectbaseline (axz_source = 2 MPP Migration, Approved; reutiliza la del mismo axz_mppbaselinenumber y pasa las demás aprobadas a Superseded), una axz_projecttaskbaseline por tarea hoja (coste total, mano de obra, material, gasto, coste fijo y residuo) y una axz_projecttaskbaselineperiod por tarea y mes; idempotente (upsert; borra los meses que ya no vienen); implica --tasks true; muestra la suma de los meses frente a controls.leafTasksCost y avisa si la diferencia supera 1; con --dry-run no escribe; con --trace true detalla cada tarea)
    import ... [--evmopening "<ruta>.evm-actuals.json"]   (opcional; justo después de --evmbaseline: carga el saldo inicial de coste real (AC) por tarea hoja generado por MppReader --evm-actuals en axz_evmopeningbalance (una fila por tarea hoja con coste real o trabajo real distinto de 0; axz_source = Migración MPP; clave alternativa proyecto + UniqueId de la tarea MPP) y rellena axz_evmopeningdate (fecha de corte) y axz_evmopeningactualcost (suma cargada) del proyecto; idempotente (crea las que faltan, actualiza las que cambian, no borra: avisa de las filas que no están en el fichero); no crea actuals ni diarios ni toca tareas ni avance; implica --tasks true; control final: la suma de axz_actualcost en Dataverse debe coincidir con la suma de actualCost del fichero (diferencia máxima 0,01) o termina con error; con --dry-run no escribe; con --trace true detalla cada tarea)
    import ... [--resources true]   (tras las tareas y dependencias: recursos Work usados como genéricos del proyecto, equipo y asignaciones; solo proyecto, tarea y recurso)
    import ... [--dependencies true] [--max-dependencies N] [--summary-dependencies true]   (tras las tareas crea las dependencias entre ellas y termina; las que enlazan con tareas resumen se omiten salvo --summary-dependencies true)
    import ... [--tasks true] [--max-tasks N] [--task-ids 12,45]   (tras las excepciones crea la estructura básica de tareas y termina; --max-tasks/--task-ids activan --tasks)
    import --json fichero.json --config appsettings.json [--schema project-dump.schema.json] [--resources resources.json] [--state import-state.json]
    validate-schema "<ruta-json>" "<ruta-schema>" ["<log>"]   (solo valida contra JSON Schema 2020-12; sin Dataverse)
    self-test

    La importación usa autenticación delegada (usuario nominativo) y las Project Schedule APIs.
    No guarde secretos en appsettings.json.
    """);
    }
}
