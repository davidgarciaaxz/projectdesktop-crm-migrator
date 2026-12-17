using Microsoft.Identity.Client;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ProjectOpsExcelImporter;

/// <summary>
/// Token delegado (usuario) con caché persistente de MSAL: %LOCALAPPDATA%\ProjectOpsExcelImporter\{tenantId}-{clientId}\msal.cache, cifrada con DPAPI
/// para el usuario de Windows (MsalCacheHelper). Primero silencioso con la cuenta guardada; solo si hace falta, login interactivo.
/// Una sola instancia por tenant+cliente y proceso: todas las etapas y clientes comparten el mismo token.
/// </summary>
public sealed class DelegatedTokenProvider
{
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, DelegatedTokenProvider> Shared = new();
    private readonly AppSettings _settings;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private IPublicClientApplication? _app;
    private AuthenticationResult? _current;
    private bool _announced;

    private DelegatedTokenProvider(AppSettings settings) => _settings = settings;

    public static DelegatedTokenProvider For(AppSettings settings)
        => Shared.GetOrAdd($"{settings.TenantId}|{settings.ClientId}".ToLowerInvariant(), _ => new DelegatedTokenProvider(settings));

    /// <summary>Carpeta de la caché de este tenant+cliente (fuera del repositorio, en el perfil local del usuario de Windows).</summary>
    public static string CacheDirectory(AppSettings settings)
        => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ProjectOpsExcelImporter", $"{settings.TenantId}-{settings.ClientId}");

    private const string CacheFileName = "msal.cache";
    private const string LastAccountFileName = "lastaccount.txt";

    private static async Task<(IPublicClientApplication App, bool Persistent)> BuildAppAsync(AppSettings settings)
    {
        var app = PublicClientApplicationBuilder.Create(settings.ClientId)
            .WithAuthority(AzureCloudInstance.AzurePublic, settings.TenantId)
            .WithRedirectUri(settings.RedirectUri)
            .Build();
        try
        {
            var directory = CacheDirectory(settings);
            Directory.CreateDirectory(directory);
            var properties = new Microsoft.Identity.Client.Extensions.Msal.StorageCreationPropertiesBuilder(CacheFileName, directory).Build();
            var helper = await Microsoft.Identity.Client.Extensions.Msal.MsalCacheHelper.CreateAsync(properties).ConfigureAwait(false);
            helper.RegisterCache(app.UserTokenCache);
            return (app, true);
        }
        catch (Exception ex) when (ex is Microsoft.Identity.Client.Extensions.Msal.MsalCachePersistenceException or IOException or UnauthorizedAccessException)
        {
            Console.WriteLine($"AVISO: no se pudo abrir la caché persistente de tokens ({ex.Message}); se usará solo la caché en memoria.");
            return (app, false);
        }
    }

    /// <summary>Borra la caché de tokens (cuentas y fichero) de este tenant+cliente.</summary>
    public static async Task LogoutAsync(AppSettings settings, TextWriter output)
    {
        var (app, _) = await BuildAppAsync(settings).ConfigureAwait(false);
        var accounts = (await app.GetAccountsAsync().ConfigureAwait(false)).ToList();
        foreach (var account in accounts) await app.RemoveAsync(account).ConfigureAwait(false);
        var directory = CacheDirectory(settings);
        var deleted = false;
        foreach (var name in new[] { CacheFileName, LastAccountFileName })
        {
            var path = Path.Combine(directory, name);
            if (File.Exists(path)) { File.Delete(path); deleted = deleted || name == CacheFileName; }
        }
        output.WriteLine($"Sesión cerrada: {accounts.Count} cuenta(s) eliminada(s) de la caché; fichero de caché {(deleted ? "borrado" : "no existía")} ({Path.Combine(directory, CacheFileName)}).");
    }

    private static void PrintTokenDiagnostics(AuthenticationResult result)
    {
        Console.WriteLine("Identidad autenticada:");
        Console.WriteLine($"  Username: {result.Account?.Username}");
        Console.WriteLine($"  HomeAccountId: {result.Account?.HomeAccountId?.Identifier}");
        Console.WriteLine($"  TenantId: {result.TenantId}");
        Console.WriteLine($"  ExpiresOn: {result.ExpiresOn:O}");

        var parts = result.AccessToken.Split('.');
        if (parts.Length < 2)
        {
            Console.WriteLine("  No se pudo interpretar el access token como JWT.");
            return;
        }

        var payload = parts[1].Replace('-', '+').Replace('_', '/');
        payload = payload.PadRight(payload.Length + ((4 - payload.Length % 4) % 4), '=');
        var json = Encoding.UTF8.GetString(Convert.FromBase64String(payload));
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        foreach (var claim in new[] { "aud", "tid", "oid", "preferred_username", "upn", "scp" }) PrintClaim(root, claim);
    }

    private static void PrintClaim(JsonElement root, string claimName)
        => Console.WriteLine($"  {claimName}: {(root.TryGetProperty(claimName, out var claim) ? claim.ToString() : "(no presente)")}");

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        if (_current is { } c && c.ExpiresOn > DateTimeOffset.UtcNow.AddMinutes(5)) return c.AccessToken;
        await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_current is { } again && again.ExpiresOn > DateTimeOffset.UtcNow.AddMinutes(5)) return again.AccessToken;
            var persistent = true;
            if (_app is null) (_app, persistent) = await BuildAppAsync(_settings).ConfigureAwait(false);

            var scopes = new[] { $"{_settings.EnvironmentUrl.TrimEnd('/')}/user_impersonation" };
            var directory = CacheDirectory(_settings);
            var account = await PickAccountAsync(_app, directory).ConfigureAwait(false);
            AuthenticationResult? result = null;
            string origin;
            if (account is not null)
            {
                try
                {
                    result = await _app.AcquireTokenSilent(scopes, account).ExecuteAsync(cancellationToken).ConfigureAwait(false);
                    origin = result.AuthenticationResultMetadata.TokenSource == TokenSource.Cache
                        ? "caché de tokens (sin login)"
                        : "renovado en silencio con el refresh token de la caché (sin login)";
                }
                catch (MsalUiRequiredException ex)
                {
                    Console.WriteLine($"La caché no sirve para {account.Username} ({ex.ErrorCode}); hace falta login interactivo.");
                    origin = string.Empty;
                }
            }
            else origin = string.Empty;

            if (result is null)
            {
                if (_settings.AuthMode.Equals("DeviceCode", StringComparison.OrdinalIgnoreCase))
                    result = await _app.AcquireTokenWithDeviceCode(scopes, code => { Console.WriteLine(code.Message); return Task.CompletedTask; })
                        .ExecuteAsync(cancellationToken).ConfigureAwait(false);
                else
                    result = await _app.AcquireTokenInteractive(scopes).WithPrompt(Prompt.SelectAccount).ExecuteAsync(cancellationToken).ConfigureAwait(false);
                origin = "login interactivo";
                if (result.Account is { } used) await SaveLastAccountAsync(directory, used).ConfigureAwait(false);
            }

            _current = result;
            if (!_announced)
            {
                _announced = true;
                Console.WriteLine($"Autenticación: token obtenido de {origin}{(persistent ? string.Empty : " [caché persistente no disponible]")}.");
                PrintTokenDiagnostics(result);
            }
            else Console.WriteLine($"Autenticación: token renovado ({origin}).");
            return result.AccessToken;
        }
        finally { _gate.Release(); }
    }

    /// <summary>La cuenta de appsettings (UserName) si está en la caché; si no, la última usada; si no, la primera.</summary>
    private async Task<IAccount?> PickAccountAsync(IPublicClientApplication app, string directory)
    {
        var accounts = (await app.GetAccountsAsync().ConfigureAwait(false)).ToList();
        if (accounts.Count == 0) return null;
        if (!string.IsNullOrWhiteSpace(_settings.UserName)
            && accounts.FirstOrDefault(a => string.Equals(a.Username, _settings.UserName, StringComparison.OrdinalIgnoreCase)) is { } configured) return configured;
        var path = Path.Combine(directory, LastAccountFileName);
        if (File.Exists(path))
        {
            var last = (await File.ReadAllTextAsync(path).ConfigureAwait(false)).Trim();
            if (accounts.FirstOrDefault(a => a.HomeAccountId.Identifier == last) is { } remembered) return remembered;
        }
        return accounts[0];
    }

    private static async Task SaveLastAccountAsync(string directory, IAccount account)
    {
        try
        {
            Directory.CreateDirectory(directory);
            await File.WriteAllTextAsync(Path.Combine(directory, LastAccountFileName), account.HomeAccountId.Identifier).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
}

public sealed class DataverseClient : IDisposable
{
    private readonly DelegatedTokenProvider _tokens;
    private readonly HttpClient _http;
    private readonly AppSettings _settings;
    private readonly bool _dryRun;

    public bool IsDryRun => _dryRun;

    /// <summary>URL base de la Web API (termina en "/"), para los @odata.id de las asociaciones.</summary>
    public string ApiBase => _http.BaseAddress!.ToString();

    public DataverseClient(AppSettings settings, bool dryRun = false)
    {
        _settings = settings;
        _dryRun = dryRun;
        _tokens = DelegatedTokenProvider.For(settings);
        _http = new HttpClient { BaseAddress = new Uri($"{settings.EnvironmentUrl.TrimEnd('/')}/api/data/{settings.ApiVersion.Trim('/')}/") };
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        _http.DefaultRequestHeaders.TryAddWithoutValidation("OData-Version", "4.0");
        _http.DefaultRequestHeaders.TryAddWithoutValidation("OData-MaxVersion", "4.0");
    }

    public async Task<JsonObject> PostActionAsync(string action, JsonObject body, CancellationToken cancellationToken)
    {
        if (_dryRun)
        {
            Console.WriteLine($"[DRY-RUN] Se omite POST {action}");
            return new JsonObject();
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, action)
        {
            Content = new StringContent(body.ToJsonString(JsonDefaults.Options), Encoding.UTF8, "application/json")
        };
        return await SendJsonAsync(request, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// POST con cuerpo ya serializado que devuelve el código HTTP y el cuerpo completo sin lanzar excepción en errores 4xx/5xx
    /// (para diagnóstico de acciones experimentales).
    /// En dry-run, simula HTTP 200 sin enviar.
    /// </summary>
    public async Task<(int StatusCode, string Body)> PostRawAsync(string action, string jsonBody, CancellationToken cancellationToken)
    {
        if (_dryRun)
        {
            Console.WriteLine($"[DRY-RUN] Se omite POST {action}");
            return (200, "{}");
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, action)
        {
            Content = new StringContent(jsonBody, Encoding.UTF8, "application/json")
        };
        var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        LogHttp(request.Method.Method, request.RequestUri, (int)response.StatusCode, watch.ElapsedMilliseconds);
        var body = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        return ((int)response.StatusCode, body);
    }

    /// <summary>
    /// POST $batch (multipart/mixed) de creaciones (POST a un conjunto de entidades), dentro de un changeset atómico o como peticiones sueltas.
    /// Devuelve el código HTTP del lote y el cuerpo completo (el estado de cada petición va dentro) sin lanzar excepción. En dry-run, se omite.
    /// </summary>
    public async Task<(int StatusCode, string Body)> PostBatchAsync(
        IReadOnlyList<(string EntitySet, JsonObject Body)> requests, bool changeSet, CancellationToken cancellationToken)
    {
        if (_dryRun)
        {
            Console.WriteLine($"[DRY-RUN] Se omite POST $batch ({requests.Count} peticiones)");
            return (200, string.Empty);
        }

        const string Crlf = "\r\n";
        var batchId = $"batch_{Guid.NewGuid():N}";
        var changeSetId = $"changeset_{Guid.NewGuid():N}";
        var text = new StringBuilder();
        void Part(int contentId, string entitySet, JsonObject body)
        {
            text.Append("Content-Type: application/http").Append(Crlf).Append("Content-Transfer-Encoding: binary").Append(Crlf);
            if (changeSet) text.Append($"Content-ID: {contentId}").Append(Crlf);
            text.Append(Crlf).Append($"POST {_http.BaseAddress}{entitySet} HTTP/1.1").Append(Crlf);
            text.Append("Content-Type: application/json; type=entry").Append(Crlf).Append(Crlf);
            text.Append(body.ToJsonString(JsonDefaults.Options)).Append(Crlf);
        }
        text.Append($"--{batchId}").Append(Crlf);
        if (changeSet) text.Append($"Content-Type: multipart/mixed; boundary={changeSetId}").Append(Crlf).Append(Crlf);
        for (var i = 0; i < requests.Count; i++)
        {
            if (changeSet) text.Append($"--{changeSetId}").Append(Crlf);
            else if (i > 0) text.Append($"--{batchId}").Append(Crlf);
            Part(i + 1, requests[i].EntitySet, requests[i].Body);
        }
        if (changeSet) text.Append($"--{changeSetId}--").Append(Crlf);
        text.Append($"--{batchId}--").Append(Crlf);

        using var request = new HttpRequestMessage(HttpMethod.Post, "$batch") { Content = new StringContent(text.ToString(), Encoding.UTF8) };
        request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse($"multipart/mixed; boundary={batchId}");
        var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        LogHttp(request.Method.Method, request.RequestUri, (int)response.StatusCode, watch.ElapsedMilliseconds);
        return ((int)response.StatusCode, await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
    }

    /// <summary>PATCH sobre un registro existente (If-Match: * evita que actúe como upsert/creación). En dry-run, se omite.</summary>
    public async Task PatchAsync(string relativeUrl, JsonObject body, CancellationToken cancellationToken, string? ifMatch = null)
    {
        if (_dryRun)
        {
            Console.WriteLine($"[DRY-RUN] Se omite PATCH {relativeUrl}");
            return;
        }

        using var request = new HttpRequestMessage(HttpMethod.Patch, relativeUrl)
        {
            Content = new StringContent(body.ToJsonString(JsonDefaults.Options), Encoding.UTF8, "application/json")
        };
        request.Headers.TryAddWithoutValidation("If-Match", ifMatch ?? "*");   // ifMatch = @odata.etag leído: 412 si el registro cambió
        await SendJsonAsync(request, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>DELETE de un registro (un 404 se considera ya borrado). En dry-run, se omite.</summary>
    public async Task DeleteAsync(string relativeUrl, CancellationToken cancellationToken)
    {
        if (_dryRun)
        {
            Console.WriteLine($"[DRY-RUN] Se omite DELETE {relativeUrl}");
            return;
        }

        using var request = new HttpRequestMessage(HttpMethod.Delete, relativeUrl);
        var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        LogHttp(request.Method.Method, request.RequestUri, (int)response.StatusCode, watch.ElapsedMilliseconds);
        if (response.StatusCode == HttpStatusCode.NotFound) return;
        await EnsureSuccessAsync(response, request, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>GET de solo lectura que devuelve el cuerpo como texto (p. ej. $metadata en XML).</summary>
    public async Task<string> GetRawAsync(string relativeUrl, string accept, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, relativeUrl);
        request.Headers.Accept.Clear();
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(accept));
        var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        await EnsureSuccessAsync(response, request, cancellationToken).ConfigureAwait(false);
        return await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<JsonObject> GetAsync(string relativeUrl, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, relativeUrl);
        return await SendJsonAsync(request, cancellationToken).ConfigureAwait(false);
    }

    // public async Task<bool> RecordExistsAsync(string entitySet, Guid id, CancellationToken cancellationToken)
    // {
    //     using var request = new HttpRequestMessage(HttpMethod.Get, $"{entitySet}({id:D})?$select={PrimaryKeyFor(entitySet)}");
    //     var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
    //     request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    //     using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
    //     if (response.StatusCode == HttpStatusCode.NotFound) return false;
    //     await EnsureSuccessAsync(response, request, cancellationToken).ConfigureAwait(false);
    //     return true;
    // }

        public async Task<bool> RecordExistsAsync(
        string entitySet,
        Guid id,
        CancellationToken cancellationToken)
    {
        var relativeUrl =
            $"{entitySet}({id:D})?$select={PrimaryKeyFor(entitySet)}";

        for (var attempt = 1; attempt <= 3; attempt++)
        {
            using var request =
                new HttpRequestMessage(HttpMethod.Get, relativeUrl);

            var token = await _tokens
                .GetTokenAsync(cancellationToken)
                .ConfigureAwait(false);

            request.Headers.Authorization =
                new AuthenticationHeaderValue("Bearer", token);

            var watch = System.Diagnostics.Stopwatch.StartNew();
            using var response = await _http
                .SendAsync(request, cancellationToken)
                .ConfigureAwait(false);
            LogHttp(request.Method.Method, request.RequestUri, (int)response.StatusCode, watch.ElapsedMilliseconds);

            if (response.StatusCode == HttpStatusCode.NotFound)
                return false;

            if (response.IsSuccessStatusCode)
                return true;

            var transient =
                response.StatusCode == HttpStatusCode.InternalServerError ||
                response.StatusCode == HttpStatusCode.BadGateway ||
                response.StatusCode == HttpStatusCode.ServiceUnavailable ||
                response.StatusCode == HttpStatusCode.GatewayTimeout ||
                (int)response.StatusCode == 429;

            if (!transient || attempt == 3)
            {
                await EnsureSuccessAsync(
                    response,
                    request,
                    cancellationToken).ConfigureAwait(false);

                return false;
            }

            var seconds = attempt * 5;

            Console.WriteLine(
                $"Dataverse devolvió {(int)response.StatusCode} " +
                $"consultando {entitySet}({id:D}). " +
                $"Reintento {attempt}/3 en {seconds}s...");

            await Task.Delay(
                TimeSpan.FromSeconds(seconds),
                cancellationToken);
        }

        return false;
    }

    public async Task WaitForRecordAsync(string entitySet, Guid id, CancellationToken cancellationToken)
    {
        var deadline = DateTimeOffset.UtcNow.AddSeconds(_settings.PersistTimeoutSeconds);
        while (DateTimeOffset.UtcNow < deadline)
        {
            if (await RecordExistsAsync(entitySet, id, cancellationToken).ConfigureAwait(false)) return;
            await Task.Delay(TimeSpan.FromSeconds(_settings.PersistPollSeconds), cancellationToken).ConfigureAwait(false);
        }
        throw new TimeoutException($"El registro {entitySet}({id:D}) no se confirmó antes del timeout.");
    }

    /// <summary>Si no es null, cada llamada HTTP a Dataverse escribe una línea (hora, método, destino, estado y duración). Se activa con --trace true.</summary>
    public static TextWriter? Trace { get; set; }

    /// <summary>
    /// Lee un calendario con sus reglas y expande recursivamente los inner calendars.
    /// Reutiliza la lógica de CalendarTemplateDumper para obtener el JSON completo necesario para CalendarRuleReader.
    /// </summary>
    public async Task<JsonObject> GetCalendarWithInnerCalendarsAsync(Guid calendarId, CancellationToken cancellationToken)
    {
        var visited = new HashSet<Guid>();
        var node = await ReadCalendarRecursiveAsync(calendarId, 0, visited, cancellationToken).ConfigureAwait(false);
        return new JsonObject { ["Calendar"] = node };
    }

    private async Task<JsonObject> ReadCalendarRecursiveAsync(Guid calendarId, int depth, HashSet<Guid> visited, CancellationToken cancellationToken)
    {
        const int MaxDepth = 4;
        var node = new JsonObject { ["CalendarId"] = calendarId.ToString("D") };
        if (!visited.Add(calendarId) || depth > MaxDepth) 
        { 
            node["Skipped"] = "ya visitado o profundidad máxima"; 
            return node; 
        }

        try
        {
            var calendar = await GetAsync($"calendars({calendarId:D})?$expand=calendar_calendar_rules", cancellationToken).ConfigureAwait(false);
            var ruleArray = calendar["calendar_calendar_rules"] as JsonArray ?? [];
            calendar.Remove("calendar_calendar_rules");
            node["Calendar"] = calendar;

            var rulesOut = new JsonArray();
            foreach (var rule in ruleArray)
            {
                // Solo en el nivel raíz (depth=0), filtrar por rank=2 (recurrencias semanales)
                // En niveles internos (InnerCalendar), incluir todas las reglas sin filtrar
                if (depth == 0)
                {
                    if (rule is JsonObject ruleObj && ruleObj.TryGetPropertyValue("rank", out var rankVal) && rankVal is JsonValue rankJsonVal)
                    {
                        if (int.TryParse(rankJsonVal.ToString(), out var rank) && rank != 2)
                            continue; // Ignorar si no es rank=2
                    }
                }

                var copy = rule!.DeepClone().AsObject();
                var inner = rule["_innercalendarid_value"]?.GetValue<string>();
                if (Guid.TryParse(inner, out var innerId))
                    copy["InnerCalendar"] = await ReadCalendarRecursiveAsync(innerId, depth + 1, visited, cancellationToken).ConfigureAwait(false);
                rulesOut.Add(copy);
            }
            node["Rules"] = rulesOut;
        }
        catch (Exception ex)
        {
            node["CalendarError"] = ex.Message;
        }

        return node;
    }

    private static void LogHttp(string method, Uri? uri, int status, long milliseconds)
    {
        if (Trace is null) return;
        var target = uri is null ? string.Empty : uri.IsAbsoluteUri ? uri.PathAndQuery : uri.ToString();
        var marker = target.IndexOf("/api/data/", StringComparison.OrdinalIgnoreCase);
        if (marker >= 0) target = target[(target.IndexOf('/', marker + 10) + 1)..];
        target = Uri.UnescapeDataString(target);
        if (target.Length > 150) target = target[..150] + "…";
        Trace.WriteLine($"      [{DateTime.Now:HH:mm:ss.fff}] HTTP {method,-5} {target} -> {status} ({milliseconds} ms)");
    }

    private async Task<JsonObject> SendJsonAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var token = await _tokens.GetTokenAsync(cancellationToken).ConfigureAwait(false);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        LogHttp(request.Method.Method, request.RequestUri, (int)response.StatusCode, watch.ElapsedMilliseconds);
        await EnsureSuccessAsync(response, request, cancellationToken).ConfigureAwait(false);
        var text = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(text)) return new JsonObject();
        return JsonNode.Parse(text)?.AsObject() ?? new JsonObject();
    }

    private static async Task EnsureSuccessAsync(HttpResponseMessage response, HttpRequestMessage request, CancellationToken cancellationToken)
    {
        if (response.IsSuccessStatusCode) return;
        var body = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        throw new HttpRequestException($"Dataverse devolvió {(int)response.StatusCode} {response.ReasonPhrase} en {request.Method} {request.RequestUri}. Respuesta: {body}", null, response.StatusCode);
    }

    private static string PrimaryKeyFor(string entitySet) => entitySet switch
    {
        "msdyn_projecttasks" => "msdyn_projecttaskid",
        "msdyn_projecttaskdependencies" => "msdyn_projecttaskdependencyid",
        "msdyn_resourceassignments" => "msdyn_resourceassignmentid",
        "msdyn_projectteams" => "msdyn_projectteamid",
        "msdyn_projects" => "msdyn_projectid",
        _ => throw new ArgumentOutOfRangeException(nameof(entitySet), entitySet, "Entity set no reconocido.")
    };

    public void Dispose() => _http.Dispose();
}

public static class JsonHelpers
{
    public static Guid RequiredGuid(JsonObject obj, params string[] names)
    {
        foreach (var name in names)
        {
            var property = obj.FirstOrDefault(p => p.Key.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (property.Value is not null && Guid.TryParse(property.Value.ToString(), out var guid)) return guid;
        }
        throw new InvalidDataException($"La respuesta no contiene un GUID en: {string.Join(", ", names)}. Respuesta: {obj.ToJsonString()}");
    }

    public static JsonNode? ToNode(object? value) => value switch
    {
        null => null,
        DateTime dt => JsonValue.Create(dt.ToString("O")),
        DateTimeOffset dto => JsonValue.Create(dto.ToString("O")),
        DateOnly date => JsonValue.Create(date.ToString("yyyy-MM-dd")),
        bool b => JsonValue.Create(b),
        byte b => JsonValue.Create(b),
        short s => JsonValue.Create(s),
        int i => JsonValue.Create(i),
        long l => JsonValue.Create(l),
        float f => JsonValue.Create(f),
        double d => JsonValue.Create(d),
        decimal d => JsonValue.Create(d),
        Guid g => JsonValue.Create(g.ToString("D")),
        _ => JsonValue.Create(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture))
    };
}
