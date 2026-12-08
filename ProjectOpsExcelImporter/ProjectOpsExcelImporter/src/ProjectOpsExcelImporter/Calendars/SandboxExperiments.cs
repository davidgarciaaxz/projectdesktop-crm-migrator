using System.Globalization;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Experimentos aislados en proyectos de prueba "ZZ-TEST-*" (sin importar ningún MPP). Sin execute solo leen.</summary>
public static class SandboxExperiments
{
    public const string ProjectPrefix = "ZZ-TEST-";
    private const string TaskType = "Microsoft.Dynamics.CRM.msdyn_projecttask";

    /// <summary>Crea un proyecto de prueba con msdyn_CreateProjectV1 y espera a su bucket predeterminado.</summary>
    public static async Task<int> CreateProjectAsync(DataverseClient client, string name, bool execute, TextWriter o, CancellationToken ct)
    {
        var subject = ProjectPrefix + name;
        o.WriteLine($"Proyecto de prueba '{subject}' ({(execute ? "EXECUTE" : "DRY-RUN")})");
        if (!execute) return 0;
        var entity = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_project",
            ["msdyn_subject"] = subject,
            ["msdyn_scheduledstart"] = "2027-01-04T09:00:00"
        };
        var response = await client.PostActionAsync("msdyn_CreateProjectV1", new JsonObject { ["Project"] = entity }, ct).ConfigureAwait(false);
        var projectId = JsonHelpers.RequiredGuid(response, "ProjectId", "msdyn_projectid");
        o.WriteLine($"ProjectId {projectId:D}");
        var bucket = await WaitForBucketAsync(client, projectId, ct).ConfigureAwait(false);
        o.WriteLine($"Bucket {bucket:D}");
        return 0;
    }

    /// <summary>Lista los proyectos ZZ-TEST-* o borra uno (solo si su nombre empieza por el prefijo de prueba) y comprueba que ya no existe.</summary>
    public static async Task<int> ListOrDeleteAsync(DataverseClient client, Guid? deleteProjectId, bool execute, TextWriter o, CancellationToken ct)
    {
        if (deleteProjectId is { } id)
        {
            var row = await client.GetAsync($"msdyn_projects({id:D})?$select=msdyn_subject", ct).ConfigureAwait(false);
            var subject = row["msdyn_subject"]?.GetValue<string>() ?? "";
            if (!subject.StartsWith(ProjectPrefix, StringComparison.Ordinal))
            {
                o.WriteLine($"'{subject}' no es un proyecto de prueba; no se borra.");
                return 2;
            }
            o.WriteLine($"Borrar '{subject}' ({id:D}) ({(execute ? "EXECUTE" : "DRY-RUN")})");
            if (!execute) return 0;
            await client.DeleteAsync($"msdyn_projects({id:D})", ct).ConfigureAwait(false);
            for (var i = 0; i < 12 && await client.RecordExistsAsync("msdyn_projects", id, ct).ConfigureAwait(false); i++)
                await Task.Delay(TimeSpan.FromSeconds(5), ct).ConfigureAwait(false);
            o.WriteLine(await client.RecordExistsAsync("msdyn_projects", id, ct).ConfigureAwait(false) ? "Sigue existiendo." : "Borrado.");
        }
        var filter = Uri.EscapeDataString($"startswith(msdyn_subject,'{ProjectPrefix}')");
        var list = await client.GetAsync($"msdyn_projects?$select=msdyn_projectid,msdyn_subject&$filter={filter}", ct).ConfigureAwait(false);
        var rows = list["value"] as JsonArray ?? [];
        o.WriteLine($"Proyectos {ProjectPrefix}* existentes: {rows.Count}");
        foreach (var r in rows) o.WriteLine($"  {r?["msdyn_projectid"]}  {r?["msdyn_subject"]}");
        return 0;
    }

    /// <summary>
    /// Tarea A en modo manual (msdyn_ismanual) con comienzo y fin dados, tarea B automática y vínculo FS A -> B. mode: create (A manual desde la creación)
    /// o update (A automática y PssUpdateV2 después). fields: scheduled (msdyn_scheduledstart/end) o startfinish (msdyn_start/msdyn_finish).
    /// </summary>
    public static async Task<int> ManualTaskTestAsync(
        DataverseClient client, Guid projectId, string mode, string fields, bool execute, TextWriter o, CancellationToken ct)
    {
        const string StartUtc = "2027-01-11T08:00:00Z";
        const string EndUtc = "2027-01-15T16:00:00Z";
        var bucket = await WaitForBucketAsync(client, projectId, ct).ConfigureAwait(false);
        Guid a = Guid.NewGuid(), b = Guid.NewGuid();
        JsonObject NewTask(Guid id, string subject, double sequence) => new()
        {
            ["@odata.type"] = TaskType,
            ["msdyn_projecttaskid"] = id.ToString("D"),
            ["msdyn_subject"] = subject,
            ["msdyn_project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_projectbucket@odata.bind"] = $"/msdyn_projectbuckets({bucket:D})",
            ["msdyn_LinkStatus"] = 192350000,
            ["msdyn_outlinelevel"] = 1,
            ["msdyn_displaysequence"] = sequence
        };
        void ManualFields(JsonObject t)
        {
            t["msdyn_ismanual"] = true;
            t[fields == "startfinish" ? "msdyn_start" : "msdyn_scheduledstart"] = StartUtc;
            t[fields == "startfinish" ? "msdyn_finish" : "msdyn_scheduledend"] = EndUtc;
        }
        var taskA = NewTask(a, "A manual", 2.0);
        if (mode == "create") ManualFields(taskA);
        else { taskA["msdyn_scheduledstart"] = StartUtc; taskA["msdyn_duration"] = 5; }
        var taskB = NewTask(b, "B automatica", 3.0);
        taskB["msdyn_scheduledstart"] = StartUtc;
        taskB["msdyn_duration"] = 2;
        o.WriteLine($"[manual-task-test] proyecto {projectId:D}; modo {mode}; campos {fields}; {(execute ? "EXECUTE" : "DRY-RUN")}");
        o.WriteLine(new JsonArray { taskA.DeepClone(), taskB.DeepClone() }.ToJsonString(JsonDefaults.Options));
        if (!execute) return 0;

        var e1 = await RunSetAsync(client, projectId, "prueba: crear A y B", "msdyn_PssCreateV2", new JsonArray { taskA, taskB }, o, ct).ConfigureAwait(false);
        if (e1 is not null) { o.WriteLine($"RECHAZADO al crear: {e1}"); return 2; }
        if (mode == "update")
        {
            var update = new JsonObject { ["@odata.type"] = TaskType, ["msdyn_projecttaskid"] = a.ToString("D") };
            ManualFields(update);
            o.WriteLine(update.ToJsonString(JsonDefaults.Options));
            var e2 = await RunSetAsync(client, projectId, "prueba: A a manual", "msdyn_PssUpdateV2", new JsonArray { update }, o, ct).ConfigureAwait(false);
            if (e2 is not null)
            {
            o.WriteLine($"RECHAZADO al actualizar: {e2}");
            await PrintAsync("Tras crear (A automática)").ConfigureAwait(false);
            return 2;
        }
        }
        await PrintAsync("Antes del vínculo").ConfigureAwait(false);
        var dependency = new JsonObject
        {
            ["@odata.type"] = "Microsoft.Dynamics.CRM.msdyn_projecttaskdependency",
            ["msdyn_projecttaskdependencyid"] = Guid.NewGuid().ToString("D"),
            ["msdyn_Project@odata.bind"] = $"/msdyn_projects({projectId:D})",
            ["msdyn_PredecessorTask@odata.bind"] = $"/msdyn_projecttasks({a:D})",
            ["msdyn_SuccessorTask@odata.bind"] = $"/msdyn_projecttasks({b:D})",
            ["msdyn_linktype"] = 192350000,
            ["msdyn_projecttaskdependencylinktype"] = 1
        };
        var e3 = await RunSetAsync(client, projectId, "prueba: vinculo A->B", "msdyn_PssCreateV2", new JsonArray { dependency }, o, ct).ConfigureAwait(false);
        if (e3 is not null) { o.WriteLine($"RECHAZADO al crear el vínculo: {e3}"); return 2; }
        for (var i = 1; i <= 3; i++)
        {
            await Task_Delay(10, ct).ConfigureAwait(false);
            await PrintAsync($"Después del vínculo (+{i * 10} s)").ConfigureAwait(false);
        }
        return 0;

        async Task PrintAsync(string title)
        {
            o.WriteLine(title);
            foreach (var (id, label) in new[] { (a, "A"), (b, "B") })
            {
                var t = await client.GetAsync($"msdyn_projecttasks({id:D})?$select={ReadFields}", ct).ConfigureAwait(false);
                o.WriteLine($"  {label}: " + string.Join(" | ", ReadFields.Split(',').Select(f => $"{f.Replace("msdyn_", "")}={t[f]}")));
            }
        }
    }

    /// <summary>
    /// Mide la creación de N tareas hoja en un proyecto de prueba. variant: none (sin calendario), template (plantilla + ignorar calendario del recurso
    /// en la creación) o after (sin calendario y luego un único PssUpdateV2 con todas). Cronometra cada fase y la espera a msdyn_taskcalendarid.
    /// </summary>
    public static async Task<int> CalendarPerfTestAsync(
        DataverseClient client, Guid projectId, Guid templateId, string variant, int count, string tag, bool execute, TextWriter o, CancellationToken ct)
    {
        var bucket = await WaitForBucketAsync(client, projectId, ct).ConfigureAwait(false);
        var prefix = $"PERF-{tag}-{variant}-";
        var ids = Enumerable.Range(1, count).Select(_ => Guid.NewGuid()).ToList();
        var origin = new DateTime(2027, 1, 11, 8, 0, 0, DateTimeKind.Utc);
        var orderBase = 10.0 + DateTimeOffset.UtcNow.ToUnixTimeSeconds() % 1000000;   // orden único por ejecución
        var entities = new JsonArray();
        for (var i = 0; i < count; i++)
        {
            var task = new JsonObject
            {
                ["@odata.type"] = TaskType,
                ["msdyn_projecttaskid"] = ids[i].ToString("D"),
                ["msdyn_subject"] = $"{prefix}{i + 1:000}",
                ["msdyn_project@odata.bind"] = $"/msdyn_projects({projectId:D})",
                ["msdyn_projectbucket@odata.bind"] = $"/msdyn_projectbuckets({bucket:D})",
                ["msdyn_LinkStatus"] = 192350000,
                ["msdyn_outlinelevel"] = 1,
                ["msdyn_displaysequence"] = orderBase + i * 0.001,
                ["msdyn_scheduledstart"] = origin.AddDays(i % 20).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                ["msdyn_duration"] = 1 + i % 5
            };
            if (variant == "template") TaskEntityBuilder.SetCalendar(task, templateId, "msdyn_workhourtemplates");
            entities.Add(task);
        }
        o.WriteLine($"[calendar-perf-test] proyecto {projectId:D}; variante {variant}; {count} tareas; etiqueta {tag}; {(execute ? "EXECUTE" : "DRY-RUN")}");
        if (!execute) return 0;
        var sets = new List<(string Name, Guid Id)>();
        var clock = System.Diagnostics.Stopwatch.StartNew();

        async Task RunAsync(string name, string action, JsonArray payload)
        {
            var t0 = clock.Elapsed.TotalSeconds;
            var set = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
            {
                ["ProjectId"] = projectId.ToString("D"),
                ["Description"] = $"{prefix}{name}"
            }, ct).ConfigureAwait(false);
            var setId = JsonHelpers.RequiredGuid(set, "OperationSetId", "msdyn_operationsetid");
            sets.Add((name, setId));
            var t1 = clock.Elapsed.TotalSeconds;
            await client.PostActionAsync(action, new JsonObject
            {
                ["EntityCollection"] = payload.DeepClone(),
                ["OperationSetId"] = setId.ToString("D")
            }, ct).ConfigureAwait(false);
            var t2 = clock.Elapsed.TotalSeconds;
            var executeBody = new JsonObject { ["OperationSetId"] = setId.ToString("D") };
            await client.PostActionAsync("msdyn_ExecuteOperationSetV1", executeBody, ct).ConfigureAwait(false);
            var t3 = clock.Elapsed.TotalSeconds;
            await PssOperationSets.WaitForCompletedAsync(client, setId, 600, ct).ConfigureAwait(false);
            var t4 = clock.Elapsed.TotalSeconds;
            o.WriteLine($"  {name,-8}: crear set {t1 - t0:0.0} s | enviar {payload.Count} operaciones {t2 - t1:0.0} s | Execute {t3 - t2:0.0} s "
                + $"| espera Completed {t4 - t3:0.0} s | TOTAL {t4 - t0:0.0} s");
        }

        await RunAsync("create", "msdyn_PssCreateV2", entities).ConfigureAwait(false);
        if (variant == "after")
        {
            var updates = new JsonArray();
            foreach (var id in ids) updates.Add(TaskEntityBuilder.CalendarUpdate(id, templateId, "msdyn_workhourtemplates"));
            await RunAsync("update", "msdyn_PssUpdateV2", updates).ConfigureAwait(false);
        }
        if (variant != "none")
        {
            var started = clock.Elapsed.TotalSeconds;
            var text = $"_msdyn_project_value eq {projectId:D} and startswith(msdyn_subject,'{prefix}') and msdyn_taskcalendarid ne null";
            var filter = Uri.EscapeDataString(text);
            var withCalendar = 0;
            while (clock.Elapsed.TotalSeconds - started < 300)
            {
                var r = await client.GetAsync($"msdyn_projecttasks?$select=msdyn_projecttaskid&$count=true&$top=1&$filter={filter}", ct).ConfigureAwait(false);
                withCalendar = r["@odata.count"]?.GetValue<int>() ?? 0;
                if (withCalendar >= count) break;
                await Task_Delay(2, ct).ConfigureAwait(false);
            }
            o.WriteLine($"  espera a msdyn_taskcalendarid en {withCalendar}/{count}: {clock.Elapsed.TotalSeconds - started:0.0} s");
        }
        foreach (var (name, id) in sets)
        {
            var row = await client.GetAsync($"msdyn_operationsets({id:D})?$select=createdon,msdyn_executedon,msdyn_completedon", ct).ConfigureAwait(false);
            o.WriteLine($"  PO {name,-8}: createdon {row["createdon"]} | executedon {row["msdyn_executedon"]} | completedon {row["msdyn_completedon"]}");
        }
        return 0;
    }

    /// <summary>
    /// Fija la duración de UNA tarea con msdyn_PssUpdateV2 (msdyn_duration en días y/o msdyn_scheduleddurationminutes) y lee ella y, si se indica,
    /// otra tarea (la sucesora) antes y después. Sin execute solo lee. Si la API rechaza la petición, muestra el error exacto.
    /// </summary>
    public static async Task<int> TaskDurationTestAsync(
        DataverseClient client,
        Guid projectId,
        Guid taskId,
        Guid? otherTaskId,
        double? durationDays,
        int? durationMinutes,
        bool execute,
        TextWriter o,
        CancellationToken ct)
    {
        const string Fields = "msdyn_subject,msdyn_duration,msdyn_scheduleddurationminutes,msdyn_scheduledstart,msdyn_scheduledend,msdyn_tzascheduledend";
        async Task PrintAsync(string title)
        {
            o.WriteLine(title);
            foreach (var id in new[] { taskId, otherTaskId ?? Guid.Empty }.Where(g => g != Guid.Empty))
            {
                var t = await client.GetAsync($"msdyn_projecttasks({id:D})?$select={Fields}", ct).ConfigureAwait(false);
                o.WriteLine($"  {id:D}: " + string.Join(" | ", Fields.Split(',').Select(f => $"{f.Replace("msdyn_", "")}={t[f]}")));
            }
        }
        var entity = new JsonObject { ["@odata.type"] = TaskType, ["msdyn_projecttaskid"] = taskId.ToString("D") };
        if (durationDays is { } days) entity["msdyn_duration"] = days;
        if (durationMinutes is { } minutes) entity["msdyn_scheduleddurationminutes"] = minutes;
        o.WriteLine(entity.ToJsonString(JsonDefaults.Options));
        await PrintAsync("Antes").ConfigureAwait(false);
        if (!execute) { o.WriteLine("Dry-run: no se ha escrito nada (use --execute true)."); return 0; }
        var payload = new JsonArray { entity };
        var error = await RunSetAsync(client, projectId, "prueba: duracion de la tarea", "msdyn_PssUpdateV2", payload, o, ct).ConfigureAwait(false);
        if (error is not null) { o.WriteLine($"RECHAZADO: {error}"); return 2; }
        string? previous = null;
        for (var i = 1; i <= 12; i++)
        {
            await Task_Delay(5, ct).ConfigureAwait(false);
            var t = await client.GetAsync($"msdyn_projecttasks({otherTaskId ?? taskId:D})?$select=msdyn_scheduledend", ct).ConfigureAwait(false);
            var end = t["msdyn_scheduledend"]?.ToString();
            if (end == previous && i >= 3) break;
            previous = end;
        }
        await PrintAsync("Despues").ConfigureAwait(false);
        return 0;
    }

    private const string ReadFields = "msdyn_ismanual,msdyn_scheduledstart,msdyn_scheduledend,msdyn_start,msdyn_finish,msdyn_duration";

    private static Task Task_Delay(int seconds, CancellationToken ct) => System.Threading.Tasks.Task.Delay(TimeSpan.FromSeconds(seconds), ct);

    /// <summary>Ejecuta un OperationSet con una llamada Pss y espera a Completed. Devuelve null si va bien o el error exacto (y abandona el set).</summary>
    public static async Task<string?> RunSetAsync(
        DataverseClient client, Guid projectId, string description, string action, JsonArray entities, TextWriter o, CancellationToken ct)
    {
        var operationSetId = Guid.Empty;
        try
        {
            var set = await client.PostActionAsync("msdyn_CreateOperationSetV1", new JsonObject
            {
                ["ProjectId"] = projectId.ToString("D"),
                ["Description"] = description
            }, ct).ConfigureAwait(false);
            operationSetId = JsonHelpers.RequiredGuid(set, "OperationSetId", "msdyn_operationsetid");
            await client.PostActionAsync(action, new JsonObject
            {
                ["EntityCollection"] = entities.DeepClone(),
                ["OperationSetId"] = operationSetId.ToString("D")
            }, ct).ConfigureAwait(false);
            var executeBody = new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") };
            await client.PostActionAsync("msdyn_ExecuteOperationSetV1", executeBody, ct).ConfigureAwait(false);
            await PssOperationSets.WaitForCompletedAsync(client, operationSetId, 300, ct).ConfigureAwait(false);
            return null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var message = ex.Message;
            if (operationSetId != Guid.Empty)
            {
                try
                {
                    await client.PostActionAsync("msdyn_AbandonOperationSetV1", new JsonObject { ["OperationSetId"] = operationSetId.ToString("D") }, ct)
                        .ConfigureAwait(false);
                    message += $" [OperationSet {operationSetId:D} abandonado]";
                }
                catch (Exception abandon) when (abandon is not OperationCanceledException)
                {
                    message += $" [no se pudo abandonar el OperationSet: {abandon.Message}]";
                }
            }
            return message;
        }
    }

    public static async Task<Guid> WaitForBucketAsync(DataverseClient client, Guid projectId, CancellationToken ct)
    {
        var filter = Uri.EscapeDataString($"_msdyn_project_value eq {projectId:D}");
        for (var i = 0; i < 36; i++)
        {
            var response = await client.GetAsync($"msdyn_projectbuckets?$select=msdyn_projectbucketid&$filter={filter}&$top=1", ct).ConfigureAwait(false);
            if (response["value"] is JsonArray { Count: > 0 } values) return JsonHelpers.RequiredGuid(values[0]!.AsObject(), "msdyn_projectbucketid");
            await Task_Delay(5, ct).ConfigureAwait(false);
        }
        throw new InvalidOperationException($"El proyecto {projectId:D} no tiene bucket tras 3 minutos.");
    }
}
