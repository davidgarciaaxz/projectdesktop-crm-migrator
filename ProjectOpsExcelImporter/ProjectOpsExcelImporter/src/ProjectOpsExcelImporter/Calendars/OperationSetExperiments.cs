using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// EXPERIMENTALES y aislados (no forman parte de la importación): abandono de un OperationSet y prueba de creación de una tarea con dos asignaciones
/// con esfuerzo (msdyn_effort) enviado en la propia creación (msdyn_PssCreateV2), con borrado posterior de la tarea de prueba.
/// </summary>
public static class OperationSetExperiments
{
    private const string TestTaskSubject = "TEST esfuerzo por asignación";

    /// <summary>Abandona un OperationSet: prueba los nombres de acción conocidos en orden y muestra la respuesta de cada uno y el estado final.</summary>
    public static async Task<int> AbandonAsync(DataverseClient client, Guid operationSetId, TextWriter o, CancellationToken ct)
    {
        var body = new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }.ToJsonString(JsonDefaults.Options);
        foreach (var action in new[] { "msdyn_AbandonOperationSetV1", "msdyn_PssAbandonV1" })
        {
            var (status, text) = await client.PostRawAsync(action, body, ct).ConfigureAwait(false);
            o.WriteLine($"POST {action} -> HTTP {status} {(text.Length > 300 ? text[..300] : text)}");
            if (status is >= 200 and < 300) break;
        }
        var set = await client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,msdyn_description", ct).ConfigureAwait(false);
        var code = set["msdyn_status"]?.GetValue<int>();
        o.WriteLine($"OperationSet {operationSetId:D} '{set["msdyn_description"]}': estado {code} ({(code is { } c ? PssOperationSets.StatusName(c) : "?")})");
        return code == PssOperationSets.Abandoned ? 0 : 2;
    }

    public static async Task<int> CreateAssignmentsTestAsync(
        CalendarImportSettings settings, DataverseClient client, Guid projectId, IReadOnlyList<string> memberNames, IReadOnlyList<decimal> efforts, bool execute, bool delete,
        TextWriter o, CancellationToken ct)
    {
        var taskId = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"test-effort-per-assignment:{projectId:D}");
        if (delete) return await DeleteAsync(client, projectId, taskId, o, ct).ConfigureAwait(false);

        var tasks = new DataverseProjectTaskService(client, settings.OperationTimeoutSeconds);
        var bucketId = await tasks.GetDefaultBucketIdAsync(projectId, ct).ConfigureAwait(false);
        var team = await client.GetAsync($"msdyn_projectteams?$select=msdyn_projectteamid,msdyn_name,_axz_mppcostrateid_value&$filter={Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}")}&$top=5000", ct).ConfigureAwait(false);
        var members = new List<(Guid Id, string Name, string? Profile)>();
        foreach (var name in memberNames)
        {
            var found = (team["value"] as JsonArray ?? []).Where(t => string.Equals(t?["msdyn_name"]?.GetValue<string>(), name, StringComparison.Ordinal)).ToList();
            if (found.Count != 1) { o.WriteLine($"El miembro '{name}' no existe o no es único en el proyecto ({found.Count})."); return 1; }
            members.Add((Guid.Parse(found[0]!["msdyn_projectteamid"]!.GetValue<string>()), name, found[0]!["_axz_mppcostrateid_value"]?.GetValue<string>()));
        }

        var start = TimeZoneHelper.ConvertMppToUtc(new DateTime(2025, 3, 3, 8, 30, 0), 105).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        var entities = new JsonArray
        {
            new JsonObject
            {
                ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
                ["msdyn_projecttaskid"] = taskId.ToString("D"),
                ["msdyn_subject"] = TestTaskSubject,
                ["msdyn_project@odata.bind"] = $"/msdyn_projects({projectId:D})",
                ["msdyn_projectbucket@odata.bind"] = $"/msdyn_projectbuckets({bucketId:D})",
                ["msdyn_LinkStatus"] = 192350000,
                ["msdyn_outlinelevel"] = 1,
                ["msdyn_displaysequence"] = 9999.0,
                ["msdyn_scheduledstart"] = start,
                ["msdyn_duration"] = 5
            }
        };
        var assignmentIds = new List<Guid>();
        for (var i = 0; i < members.Count; i++)
        {
            var id = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"test-effort-per-assignment:{projectId:D}:{members[i].Id:D}");
            assignmentIds.Add(id);
            entities.Add(new JsonObject
            {
                ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_resourceassignment",
                ["msdyn_resourceassignmentid"] = id.ToString("D"),
                ["msdyn_name"] = $"{members[i].Name} - {TestTaskSubject}",
                ["msdyn_projectid@odata.bind"] = $"/msdyn_projects({projectId:D})",
                ["msdyn_taskid@odata.bind"] = $"/msdyn_projecttasks({taskId:D})",
                ["msdyn_projectteamid@odata.bind"] = $"/msdyn_projectteams({members[i].Id:D})",
                ["msdyn_effort"] = efforts[i]
            });
        }
        o.WriteLine($"[Assignment create test] proyecto {projectId:D}; tarea {taskId:D}; modo {(execute ? "EXECUTE" : "DRY-RUN")}");
        foreach (var m in members) o.WriteLine($"  miembro {m.Name} ({m.Id:D}) perfil {m.Profile ?? "-"}");
        o.WriteLine("Payload de msdyn_PssCreateV2 (EntityCollection, un solo OperationSet):");
        o.WriteLine(entities.ToJsonString(JsonDefaults.Options));
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada. Repite con --execute true."); return 0; }

        var operationSet = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = "Prueba MPP: tarea con dos asignaciones y esfuerzo por asignación"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        o.WriteLine($"OperationSet {operationSetId:D}");
        await client.PostActionAsync("msdyn_PssCreateV2", new JsonObject { ["EntityCollection"] = entities.DeepClone(), ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
        await client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);

        var deadline = DateTime.UtcNow.AddSeconds(settings.OperationTimeoutSeconds);
        JsonArray rows;
        while (true)
        {
            rows = await ReadAssignmentsAsync(client, taskId, ct).ConfigureAwait(false);
            if (rows.Count >= assignmentIds.Count) break;
            var set = await client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                o.WriteLine($"El servicio de planificación rechazó la creación (OperationSet {operationSetId:D}): {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
                return 2;
            }
            if (DateTime.UtcNow >= deadline) { o.WriteLine($"No aparecieron las asignaciones en {settings.OperationTimeoutSeconds} s (estado {set["msdyn_status"]})."); return 2; }
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
        }

        // La plataforma recalcula de forma asíncrona: se lee hasta que dos lecturas seguidas coinciden.
        string? previous = null;
        var stable = DateTime.UtcNow.AddSeconds(settings.TaskReadbackTimeoutSeconds);
        while (true)
        {
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
            rows = await ReadAssignmentsAsync(client, taskId, ct).ConfigureAwait(false);
            var current = rows.ToJsonString();
            if (current == previous || DateTime.UtcNow >= stable) break;
            previous = current;
        }
        var task = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select=msdyn_subject,msdyn_effort,msdyn_scheduledstart,msdyn_scheduledend,msdyn_duration,msdyn_plannedcost", ct).ConfigureAwait(false);
        o.WriteLine();
        o.WriteLine($"[Task] effort {task["msdyn_effort"]}  start {task["msdyn_scheduledstart"]}  end {task["msdyn_scheduledend"]}  duration {task["msdyn_duration"]}  plannedcost {task["msdyn_plannedcost"]}");
        for (var i = 0; i < members.Count; i++)
        {
            var row = rows.FirstOrDefault(r => r?["msdyn_resourceassignmentid"]?.GetValue<string>() == assignmentIds[i].ToString("D"));
            o.WriteLine($"[Assignment] {members[i].Name}: sent {efforts[i]}  -> msdyn_effort {row?["msdyn_effort"]}  plannedcost {row?["msdyn_plannedcost"]}");
            o.WriteLine($"             plannedwork {row?["msdyn_plannedwork"]}");
        }
        return 0;
    }

    private static async Task<JsonArray> ReadAssignmentsAsync(DataverseClient client, Guid taskId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_taskid_value eq {taskId:D}");
        var r = await client.GetAsync($"msdyn_resourceassignments?$select=msdyn_resourceassignmentid,msdyn_effort,msdyn_plannedwork,msdyn_plannedcost&$filter={filter}", ct).ConfigureAwait(false);
        return r["value"] as JsonArray ?? [];
    }

    /// <summary>Borra la tarea de prueba (y con ella sus asignaciones) con msdyn_PssDeleteV2; solo si es la tarea de prueba por id y asunto.</summary>
    private static async Task<int> DeleteAsync(DataverseClient client, Guid projectId, Guid taskId, TextWriter o, CancellationToken ct)
    {
        var task = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select=msdyn_subject,_msdyn_project_value", ct).ConfigureAwait(false);
        if (task["msdyn_subject"]?.GetValue<string>() != TestTaskSubject || !string.Equals(task["_msdyn_project_value"]?.GetValue<string>(), projectId.ToString("D"), StringComparison.OrdinalIgnoreCase))
        { o.WriteLine("La tarea no es la de prueba; no se borra nada."); return 1; }
        var operationSet = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
        {
            ["ProjectId"] = projectId.ToString("D"),
            ["Description"] = "Prueba MPP: borrado de la tarea de prueba"
        }, ct).ConfigureAwait(false);
        var operationSetId = JsonHelpers.RequiredGuid(operationSet, "OperationSetId", "msdyn_operationsetid");
        var entities = new JsonArray();
        foreach (var a in await ReadAssignmentsAsync(client, taskId, ct).ConfigureAwait(false))
            entities.Add(new JsonObject { ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_resourceassignment", ["msdyn_resourceassignmentid"] = a!["msdyn_resourceassignmentid"]!.GetValue<string>() });
        entities.Add(new JsonObject { ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask", ["msdyn_projecttaskid"] = taskId.ToString("D") });
        o.WriteLine($"OperationSet {operationSetId:D}; PssDeleteV2: {entities.ToJsonString(JsonDefaults.Options)}");
        var (status, text) = await client.PostRawAsync("msdyn_PssDeleteV2", new JsonObject { ["EntityCollection"] = entities, ["OperationSetId"] = operationSetId.ToString("D") }.ToJsonString(JsonDefaults.Options), ct).ConfigureAwait(false);
        o.WriteLine($"msdyn_PssDeleteV2 -> HTTP {status} {(text.Length > 400 ? text[..400] : text)}");
        if (status is < 200 or >= 300) return 2;
        await client.PostActionAsync("msdyn_ExecuteOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct).ConfigureAwait(false);
        for (var i = 0; i < 40; i++)
        {
            await Task.Delay(TimeSpan.FromSeconds(3), ct).ConfigureAwait(false);
            var exists = await client.RecordExistsAsync("msdyn_projecttasks", taskId, ct).ConfigureAwait(false);
            if (!exists) { o.WriteLine("Tarea de prueba borrada."); return 0; }
            var set = await client.GetAsync($"msdyn_operationsets({operationSetId:D})?$select=_msdyn_psserrorlog_value", ct).ConfigureAwait(false);
            if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
            {
                var log = await client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                o.WriteLine($"El servicio rechazó el borrado: {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
                return 2;
            }
        }
        o.WriteLine("La tarea de prueba sigue existiendo tras la espera.");
        return 2;
    }

    /// <summary>
    /// Prueba aislada: fija msdyn_actualstart y/o msdyn_actualend de UNA tarea con msdyn_PssUpdateV2 (fechas MPP en hora local de Madrid, se envían en UTC).
    /// Lee la tarea y el número de msdyn_actual del proyecto antes y después, para comprobar que se guardan, que las fechas planificadas no cambian
    /// y que no se crean actuals. Sin execute solo lee. Si la API rechaza la petición, muestra el error exacto.
    /// </summary>
    public static async Task<int> TaskActualsTestAsync(
        DataverseClient client,
        Guid projectId,
        Guid taskId,
        DateTime? actualStartLocal,
        DateTime? actualEndLocal,
        bool execute,
        TextWriter o,
        CancellationToken ct)
    {
        const int TimeZoneCode = 105;  // Madrid
        const string Fields = "msdyn_subject,msdyn_actualstart,msdyn_actualend,msdyn_scheduledstart,msdyn_scheduledend,msdyn_duration,msdyn_effort,"
            + "msdyn_progress,axz_pmpercentcomplete,msdyn_effortcompleted,msdyn_effortremaining";
        async Task PrintAsync(string title)
        {
            var t = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select={Fields}", ct).ConfigureAwait(false);
            var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
            var actuals = await client.GetAsync($"msdyn_actuals?$select=msdyn_actualid&$count=true&$top=1&$filter={filter}", ct).ConfigureAwait(false);
            o.WriteLine($"{title}: {t["msdyn_subject"]} | msdyn_actual del proyecto: {actuals["@odata.count"]}");
            foreach (var f in Fields.Split(',').Skip(1)) o.WriteLine($"  {f,-26}: {t[f]}");
        }
        string Utc(DateTime local) => TimeZoneHelper.ConvertMppToUtc(local, TimeZoneCode).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        var entity = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
            ["msdyn_projecttaskid"] = taskId.ToString("D")
        };
        if (actualStartLocal is { } actualStart) entity["msdyn_actualstart"] = Utc(actualStart);
        if (actualEndLocal is { } actualEnd) entity["msdyn_actualend"] = Utc(actualEnd);
        o.WriteLine(entity.ToJsonString(JsonDefaults.Options));
        await PrintAsync("Antes").ConfigureAwait(false);
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada (use --execute true)."); return 0; }
        Guid operationSetId = Guid.Empty;
        try
        {
            var set = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
            {
                ["ProjectId"] = projectId.ToString("D"),
                ["Description"] = "Prueba: fechas reales de la tarea"
            }, ct).ConfigureAwait(false);
            operationSetId = JsonHelpers.RequiredGuid(set, "OperationSetId", "msdyn_operationsetid");
            PssOperationSets.Register(operationSetId, "prueba fechas reales de tarea");
            await client.PostActionAsync("msdyn_PssUpdateV2", new JsonObject
            {
                ["EntityCollection"] = new JsonArray { entity },
                ["OperationSetId"] = operationSetId.ToString("D")
            }, ct).ConfigureAwait(false);
            var executeBody = new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") };
            await client.PostActionAsync("msdyn_ExecuteOperationSetV1", executeBody, ct).ConfigureAwait(false);
            await PssOperationSets.WaitForCompletedAsync(client, operationSetId, 180, ct).ConfigureAwait(false);
            o.WriteLine($"OperationSet {operationSetId:D}: Completed.");
        }
        catch (Exception ex)
        {
            o.WriteLine($"RECHAZADO O FALLIDO (OperationSet {operationSetId:D}): {ex.Message}");
            if (operationSetId != Guid.Empty)
            {
                var url = $"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value";
                var set = await client.GetAsync(url, ct).ConfigureAwait(false);
                o.WriteLine($"  estado: {PssOperationSets.StatusName(set["msdyn_status"]?.GetValue<int>())}; psserrorlog: {set["_msdyn_psserrorlog_value"]}");
                if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
                {
                    var log = await client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                    o.WriteLine($"  {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
                }
            }
        }
        await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);   // PO recalcula de forma asíncrona
        await PrintAsync("Después (10 s)").ConfigureAwait(false);
        await Task.Delay(TimeSpan.FromSeconds(20), ct).ConfigureAwait(false);
        await PrintAsync("Después (30 s)").ConfigureAwait(false);
        return 0;
    }

    /// <summary>Una única línea de estimación de coste (ajuste) en una tarea, con la clasificación indicada. Sin execute solo muestra el cuerpo.</summary>
    /// <summary>
    /// Prueba aislada: fija la plantilla de horario de la tarea (lookup msdyn_taskworkhourtemplate) y/o msdyn_ignoreresourcecalendar de UNA tarea
    /// con msdyn_PssUpdateV2, espera a que Project Operations aplique el calendario (asíncrono) y lee la tarea antes y después.
    /// Sin execute solo lee. Si la API rechaza la petición, muestra el error exacto.
    /// </summary>
    public static async Task<int> TaskCalendarTestAsync(
        DataverseClient client, Guid projectId, Guid taskId, Guid? templateId, bool? ignoreResourceCalendar, bool execute, TextWriter o, CancellationToken ct)
    {
        const string Fields = "msdyn_subject,msdyn_taskcalendarid,_msdyn_taskworkhourtemplate_value,msdyn_ignoreresourcecalendar,"
            + "msdyn_scheduledstart,msdyn_scheduledend,msdyn_duration,msdyn_effort";
        async Task PrintTaskAsync(string title)
        {
            var t = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select={Fields}", ct).ConfigureAwait(false);
            o.WriteLine($"{title}: {t["msdyn_subject"]}");
            foreach (var f in Fields.Split(',').Skip(1)) o.WriteLine($"  {f,-30}: {t[f]}");
        }
        var entity = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttask",
            ["msdyn_projecttaskid"] = taskId.ToString("D")
        };
        if (templateId is { } template) entity["msdyn_taskworkhourtemplate@odata.bind"] = $"/msdyn_workhourtemplates({template:D})";
        if (ignoreResourceCalendar is { } ignore) entity["msdyn_ignoreresourcecalendar"] = ignore;
        o.WriteLine(entity.ToJsonString(JsonDefaults.Options));
        await PrintTaskAsync("Antes").ConfigureAwait(false);
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada (use --execute true)."); return 0; }
        Guid operationSetId = Guid.Empty;
        try
        {
            var set = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
            {
                ["ProjectId"] = projectId.ToString("D"),
                ["Description"] = "Prueba: calendario de la tarea"
            }, ct).ConfigureAwait(false);
            operationSetId = JsonHelpers.RequiredGuid(set, "OperationSetId", "msdyn_operationsetid");
            PssOperationSets.Register(operationSetId, "prueba calendario de tarea");
            await client.PostActionAsync("msdyn_PssUpdateV2", new JsonObject
            {
                ["EntityCollection"] = new JsonArray { entity },
                ["OperationSetId"] = operationSetId.ToString("D")
            }, ct).ConfigureAwait(false);
            var executeBody = new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") };
            await client.PostActionAsync("msdyn_ExecuteOperationSetV1", executeBody, ct).ConfigureAwait(false);
            await PssOperationSets.WaitForCompletedAsync(client, operationSetId, 180, ct).ConfigureAwait(false);
            o.WriteLine($"OperationSet {operationSetId:D}: Completed.");
        }
        catch (Exception ex)
        {
            o.WriteLine($"RECHAZADO O FALLIDO (OperationSet {operationSetId:D}): {ex.Message}");
            if (operationSetId != Guid.Empty)
            {
                var url = $"msdyn_operationsets({operationSetId:D})?$select=msdyn_status,_msdyn_psserrorlog_value";
                var set = await client.GetAsync(url, ct).ConfigureAwait(false);
                o.WriteLine($"  estado: {PssOperationSets.StatusName(set["msdyn_status"]?.GetValue<int>())}; psserrorlog: {set["_msdyn_psserrorlog_value"]}");
                if (Guid.TryParse(set["_msdyn_psserrorlog_value"]?.GetValue<string>(), out var logId))
                {
                    var log = await client.GetAsync($"msdyn_psserrorlogs({logId:D})?$select=msdyn_errorcode,msdyn_log", ct).ConfigureAwait(false);
                    o.WriteLine($"  {log["msdyn_errorcode"]}: {log["msdyn_log"]}");
                }
            }
        }
        // El cambio de calendario es asíncrono: se espera a que Project Operations rellene msdyn_taskcalendarid y a que el fin se estabilice.
        string? previousEnd = null;
        for (var poll = 1; poll <= 30; poll++)
        {
            await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
            var t = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select={Fields}", ct).ConfigureAwait(false);
            var end = t["msdyn_scheduledend"]?.ToString();
            var calendar = t["msdyn_taskcalendarid"]?.ToString();
            o.WriteLine($"  espera {poll * 10,3} s: taskcalendarid '{calendar}', fin {end}, duración {t["msdyn_duration"]}");
            if (!string.IsNullOrEmpty(calendar) && end == previousEnd) break;
            previousEnd = end;
        }
        await PrintTaskAsync("Después").ConfigureAwait(false);
        return 0;
    }

    /// <summary>
    /// Medida aislada en UN proyecto de prueba: 20 líneas de gasto "PERF-TEST" en secuencia, 20 en un $batch (changeset) y 20 en 4 $batch paralelos de 5,
    /// todas en tareas distintas. Con cleanup borra las líneas PERF-TEST y compara los totales de líneas de coste y de venta con los de antes.
    /// </summary>
    public static async Task<int> PerfTestAsync(
        CalendarImportSettings settings, DataverseClient client, Guid projectId, bool execute, bool cleanup, TextWriter o, CancellationToken ct)
    {
        const string Description = "PERF-TEST";
        var inv = CultureInfo.InvariantCulture;
        string InProject(string extra) => Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D} and {extra}");
        async Task<int> CountAsync(string extra)
        {
            var r = await client.GetAsync($"msdyn_estimatelines?$select=msdyn_estimatelineid&$count=true&$top=1&$filter={InProject(extra)}", ct).ConfigureAwait(false);
            return r["@odata.count"]?.GetValue<int>() ?? -1;
        }
        async Task PrintCountsAsync(string title)
        {
            var cost = await CountAsync("msdyn_transactiontypecode eq 192350000").ConfigureAwait(false);
            var sales = await CountAsync("msdyn_transactiontypecode eq 192350005").ConfigureAwait(false);
            var perf = await CountAsync($"msdyn_writeinproductdescription eq '{Description}'").ConfigureAwait(false);
            o.WriteLine($"{title}: líneas de coste {cost}, líneas de venta {sales}, líneas {Description} {perf}");
        }
        async Task<List<Guid>> ReadPerfIdsAsync()
        {
            var r = await client.GetAsync($"msdyn_estimatelines?$select=msdyn_estimatelineid&$top=5000&$filter={InProject($"msdyn_writeinproductdescription eq '{Description}'")}", ct)
                .ConfigureAwait(false);
            return (r["value"] as JsonArray ?? []).Select(n => Guid.Parse(n!["msdyn_estimatelineid"]!.GetValue<string>())).ToList();
        }

        await PrintCountsAsync("Antes").ConfigureAwait(false);
        if (cleanup)
        {
            var ids = await ReadPerfIdsAsync().ConfigureAwait(false);
            o.WriteLine($"Líneas {Description} encontradas: {ids.Count}");
            if (!execute) { o.WriteLine("Dry-run: no se ha borrado nada (use --execute true)."); return 0; }
            foreach (var id in ids) await client.DeleteAsync($"msdyn_estimatelines({id:D})", ct).ConfigureAwait(false);
            o.WriteLine($"Borradas {ids.Count} líneas {Description}.");
            await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
            await PrintCountsAsync("Después").ConfigureAwait(false);
            return 0;
        }

        if ((await ReadPerfIdsAsync().ConfigureAwait(false)).Count > 0) { o.WriteLine($"Ya hay líneas {Description}: ejecute antes --cleanup true."); return 2; }
        var env = await new DataverseMaterialEstimateService(client, settings).ReadEnvironmentAsync(projectId, ct).ConfigureAwait(false);
        var taskFilter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D} and msdyn_summary eq false and msdyn_plannedexpensecost eq 0");
        var taskResponse = await client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid&$top=60&$filter={taskFilter}", ct).ConfigureAwait(false);
        var taskIds = (taskResponse["value"] as JsonArray ?? []).Select(n => Guid.Parse(n!["msdyn_projecttaskid"]!.GetValue<string>())).ToList();
        o.WriteLine($"Tareas hoja sin gasto disponibles para la prueba: {taskIds.Count} (se necesitan 60)");
        if (taskIds.Count < 60) return 2;
        var utc = TimeZoneHelper.ConvertMppToUtc(new DateTime(2026, 1, 1), 105).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var api = client.ApiBase;
        JsonObject Body(string variant, int index) => new()
        {
            ["msdyn_estimatelineid"] = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{projectId:D}:perf-test:{variant}:{index}").ToString("D"),
            ["msdyn_transactiontypecode"] = 192350000,
            ["msdyn_transactionclassification"] = 192350001,
            ["msdyn_isproductoverridden"] = true,
            ["msdyn_writeinproductdescription"] = Description,
            ["msdyn_quantity"] = 1,
            ["msdyn_price"] = 1,
            ["msdyn_amount"] = 1,
            ["msdyn_startdatetime"] = utc,
            ["msdyn_enddatetime"] = utc,
            ["msdyn_accountingdate"] = utc,
            ["msdyn_billingtype"] = 192350001,
            ["msdyn_Task@odata.bind"] = $"{api}msdyn_projecttasks({taskIds[index]:D})",
            ["msdyn_Project@odata.bind"] = $"{api}msdyn_projects({projectId:D})",
            ["msdyn_Estimate@odata.bind"] = $"{api}msdyn_estimates({env.EstimateId:D})",
            ["msdyn_Unit@odata.bind"] = $"{api}uoms({env.UnitId:D})",
            ["msdyn_UnitSchedule@odata.bind"] = $"{api}uomschedules({env.UnitScheduleId:D})",
            ["msdyn_ResourceOrganizationalUnitId@odata.bind"] = $"{api}msdyn_organizationalunits({env.OrganizationalUnitId:D})"
        };
        List<(string EntitySet, JsonObject Body)> Requests(string variant, int from, int count)
            => Enumerable.Range(from, count).Select(i => ("msdyn_estimatelines", Body(variant, i))).ToList();
        string Summarize(int status, string body)
        {
            var codes = System.Text.RegularExpressions.Regex.Matches(body, @"HTTP/1\.1 (\d{3})").Select(m => m.Groups[1].Value).ToList();
            var failed = codes.Count(c => c[0] != '2');
            var detail = status >= 400 || failed > 0 ? " | " + (body.Length > 500 ? body[..500] : body).Replace("\r", " ").Replace("\n", " ") : string.Empty;
            return $"HTTP {status}, respuestas {codes.Count}, fallidas {failed}{detail}";
        }

        o.WriteLine($"Plan: A) 20 en secuencia; B) 20 en un $batch (changeset); C) 20 en 4 $batch paralelos de 5. 1,00 € cada una, descripción {Description}.");
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada (use --execute true)."); return 0; }

        var watch = System.Diagnostics.Stopwatch.StartNew();
        var errorsA = 0;
        string? firstA = null;
        foreach (var (set, body) in Requests("A", 0, 20))
        {
            try { await client.PostActionAsync(set, body, ct).ConfigureAwait(false); }
            catch (Exception ex) { errorsA++; firstA ??= ex.Message.Length > 300 ? ex.Message[..300] : ex.Message; }
        }
        o.WriteLine($"A) secuencial 20 líneas: {watch.Elapsed.TotalSeconds.ToString("0.0", inv)} s ({(watch.Elapsed.TotalSeconds / 20).ToString("0.00", inv)} s/línea), errores {errorsA} {firstA}");

        watch.Restart();
        var (statusB, bodyB) = await client.PostBatchAsync(Requests("B", 20, 20), true, ct).ConfigureAwait(false);
        o.WriteLine($"B) 1 $batch (changeset de 20): {watch.Elapsed.TotalSeconds.ToString("0.0", inv)} s ({(watch.Elapsed.TotalSeconds / 20).ToString("0.00", inv)} s/línea); {Summarize(statusB, bodyB)}");

        watch.Restart();
        var parts = await Task.WhenAll(Enumerable.Range(0, 4).Select(async k =>
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var (status, body) = await client.PostBatchAsync(Requests("C", 40 + k * 5, 5), true, ct).ConfigureAwait(false);
            return (Seconds: sw.Elapsed.TotalSeconds, Text: Summarize(status, body));
        })).ConfigureAwait(false);
        o.WriteLine($"C) 4 $batch paralelos de 5: {watch.Elapsed.TotalSeconds.ToString("0.0", inv)} s en total ({(watch.Elapsed.TotalSeconds / 20).ToString("0.00", inv)} s/línea)");
        for (var k = 0; k < parts.Length; k++) o.WriteLine($"     lote {k + 1}: {parts[k].Seconds.ToString("0.0", inv)} s; {parts[k].Text}");

        await PrintCountsAsync("Después de crear").ConfigureAwait(false);
        o.WriteLine("Para borrar: perf-test --cleanup true --execute true");
        return 0;
    }

    public static async Task<int> CreateCostAdjustmentTestAsync(
        CalendarImportSettings settings, DataverseClient client, Guid projectId, Guid taskId, int classification, decimal amount, string description,
        bool execute, TextWriter o, CancellationToken ct)
    {
        const string Fields = "msdyn_subject,msdyn_plannedcost,msdyn_plannedmaterialcost,msdyn_plannedexpensecost,msdyn_totalplannedcost";
        async Task PrintTaskAsync(string title)
        {
            var t = await client.GetAsync($"msdyn_projecttasks({taskId:D})?$select={Fields}", ct).ConfigureAwait(false);
            o.WriteLine($"{title}: {t["msdyn_subject"]}");
            foreach (var f in Fields.Split(',').Skip(1)) o.WriteLine($"  {f,-28}: {t[f]}");
        }
        var env = await new DataverseMaterialEstimateService(client, settings).ReadEnvironmentAsync(projectId, ct).ConfigureAwait(false);
        var lineId = DeterministicGuid.Create(ProjectOpsImporter.IdNamespace, $"{projectId:D}:costadjustment:{taskId:D}");
        var utc = TimeZoneHelper.ConvertMppToUtc(new DateTime(2025, 1, 1), 105).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var body = new JsonObject
        {
            ["msdyn_estimatelineid"] = lineId.ToString("D"),
            ["msdyn_transactiontypecode"] = 192350000,
            ["msdyn_transactionclassification"] = classification,
            ["msdyn_isproductoverridden"] = true,
            ["msdyn_writeinproductdescription"] = description,
            ["msdyn_quantity"] = 1,
            ["msdyn_price"] = amount,
            ["msdyn_amount"] = amount,
            ["msdyn_startdatetime"] = utc,
            ["msdyn_enddatetime"] = utc,
            ["msdyn_accountingdate"] = utc,
            ["msdyn_billingtype"] = 192350001,
            ["msdyn_Task@odata.bind"] = $"/msdyn_projecttasks({taskId:D})",
            ["msdyn_Project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_Estimate@odata.bind"] = $"/msdyn_estimates({env.EstimateId:D})",
            ["msdyn_Unit@odata.bind"] = $"/uoms({env.UnitId:D})",
            ["msdyn_UnitSchedule@odata.bind"] = $"/uomschedules({env.UnitScheduleId:D})",
            ["msdyn_ResourceOrganizationalUnitId@odata.bind"] = $"/msdyn_organizationalunits({env.OrganizationalUnitId:D})"
        };
        o.WriteLine(body.ToJsonString(JsonDefaults.Options));
        await PrintTaskAsync("Antes").ConfigureAwait(false);
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada (use --execute true)."); return 0; }
        await client.PostActionAsync("msdyn_estimatelines", body, ct).ConfigureAwait(false);
        o.WriteLine($"Línea creada: {lineId:D}. Esperando a que Project Operations recalcule la tarea...");
        await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
        await PrintTaskAsync("Después").ConfigureAwait(false);
        var line = await client.GetAsync($"msdyn_estimatelines?$select=msdyn_amount,msdyn_transactiontypecode,msdyn_transactionclassification&$filter={Uri.EscapeDataString($"_msdyn_task_value eq {taskId:D}")}", ct).ConfigureAwait(false);
        o.WriteLine("Líneas de estimación de la tarea: " + line["value"]!.ToJsonString());
        return 0;
    }
}
