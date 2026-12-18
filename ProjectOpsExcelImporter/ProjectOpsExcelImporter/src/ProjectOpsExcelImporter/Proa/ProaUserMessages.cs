using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ProjectOpsExcelImporter.Calendars;

namespace ProjectOpsExcelImporter.Proa;

/// <summary>User-facing texts of the PROA import (what the operator sees in the log and in axz_errormessage).</summary>
public static class ProaUserMessages
{
    public const int DefaultMaxLength = 2000;

    public const int MaxListedTasks = 10;
    private const string NothingCreated = "No se ha creado nada en Project Operations.";

    /// <summary>
    /// Messages for the violations of the platform limits or of the link set found while mapping; nothing has been created yet.
    /// The tasks over the links-per-task limit go in a single message that lists the first <see cref="MaxListedTasks"/> and ends with "y N más".
    /// </summary>
    public static IReadOnlyList<string> FromViolations(IReadOnlyList<PlatformLimitViolation> violations)
    {
        var messages = violations.Where(v => v.Rule != LinksPerTaskRule).Select(v => v.Rule == ProaMapper.CycleRule
            ? $"Ciclo de dependencias en el conjunto final de vínculos (tras sustituir las tareas resumen por sus subtareas): {v.Value}. " +
              $"Project Operations no admite ciclos; corrige las dependencias en el plan. {NothingCreated}"
            : $"Límite de Project Operations: {PlatformLimits.Format(v)}. {NothingCreated}").ToList();

        var overLimit = violations.Where(v => v.Rule == LinksPerTaskRule).ToList();
        if (overLimit.Count > 0)
        {
            var listed = overLimit.Take(MaxListedTasks).Select(v => $"{v.UniqueId} \"{v.Name}\" ({v.Value})");
            var more = overLimit.Count > MaxListedTasks ? $" y {overLimit.Count - MaxListedTasks} más" : string.Empty;
            messages.Add($"Límite de Project Operations: {overLimit.Count} tarea(s) con más de {PlatformLimits.MaxLinksPerTask} vínculos (predecesoras + sucesoras): " +
                         $"{string.Join(", ", listed)}{more}. {NothingCreated}");
        }
        return messages;
    }

    private const string LinksPerTaskRule = "LinksPerTask";

    /// <summary>Cuts the text to at most <paramref name="max"/> characters (the last one is "…" when it was cut). Null gives an empty text.</summary>
    public static string Truncate(string? text, int max = DefaultMaxLength)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        if (max <= 0) return string.Empty;
        return text.Length <= max ? text : max == 1 ? "…" : text[..(max - 1)] + "…";
    }

    public const string UnreadableDataverseError = "Error de Project Operations (ver log)";
    private const string HalfCreatedHint = "Puede que el proyecto haya quedado creado a medias: bórralo antes de reintentar.";
    private const int MaxJsonDepth = 12;

    private sealed record DataverseErrorInfo(string? Key, string? Message, int? BatchIndex);

    /// <summary>
    /// Short message for the operator from the text of a failed Dataverse call (importer prefix + response body, whose "message" fields may be JSON nested in JSON).
    /// Recognises E_DUPPRED and E_LIMITEXCEEDED_LINKS_PER_TASK; any other errorKey gets a generic text. Never throws.
    /// </summary>
    public static string FromDataverseError(string? rawResponse)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(rawResponse)) return UnreadableDataverseError;
            var info = ReadJson(rawResponse) ?? ReadWithRegex(rawResponse);
            if (info?.Key is not { Length: > 0 } key) return UnreadableDataverseError;

            var batch = info.BatchIndex is { } n ? $" (lote {n.ToString(CultureInfo.InvariantCulture)})" : string.Empty;
            return key switch
            {
                "E_DUPPRED" => $"Project Operations rechazó un vínculo duplicado entre dos tareas{batch}. {HalfCreatedHint}",
                "E_LIMITEXCEEDED_LINKS_PER_TASK" => $"Una tarea supera los 20 vínculos permitidos por Project Operations{batch}. {HalfCreatedHint}",
                _ => $"Error de Project Operations: {key}{(string.IsNullOrWhiteSpace(info.Message) ? string.Empty : " - " + info.Message)}{batch}. {HalfCreatedHint}"
            };
        }
        catch (Exception)
        {
            return UnreadableDataverseError;
        }
    }

    /// <summary>Parses from the first "{" and walks every object and every string that is itself JSON; the errorKey of the deepest level wins.</summary>
    private static DataverseErrorInfo? ReadJson(string raw)
    {
        var start = raw.IndexOf('{');
        if (start < 0) return null;
        JsonNode? root;
        try { root = JsonNode.Parse(raw[start..], documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true }); }
        catch (JsonException) { return null; }

        (int Depth, string Key, string? Message)? best = null;
        int? batchIndex = null;
        void Walk(JsonNode? node, int depth)
        {
            if (depth > MaxJsonDepth || node is null) return;
            switch (node)
            {
                case JsonObject obj:
                    if (Prop(obj, "errorKey") is JsonValue keyValue && keyValue.TryGetValue<string>(out var key) && !string.IsNullOrEmpty(key) && (best is null || depth > best.Value.Depth))
                        best = (depth, key, Prop(obj, "ErrorMessage") is JsonValue messageValue && messageValue.TryGetValue<string>(out var message) ? message : null);
                    if (batchIndex is null && Prop(obj, "failedBatchRequestIndex") is JsonValue indexValue && indexValue.TryGetValue<int>(out var index)) batchIndex = index;
                    foreach (var child in obj.Select(p => p.Value).ToList()) Walk(child, depth + 1);
                    break;
                case JsonArray array:
                    foreach (var child in array.ToList()) Walk(child, depth + 1);
                    break;
                case JsonValue value when value.TryGetValue<string>(out var text) && text.TrimStart().StartsWith('{'):
                    try { Walk(JsonNode.Parse(text), depth + 1); }
                    catch (JsonException) { }
                    break;
            }
        }
        Walk(root, 0);
        return best is { } b ? new DataverseErrorInfo(b.Key, b.Message, batchIndex) : null;
    }

    private static JsonNode? Prop(JsonObject obj, string name) => obj.FirstOrDefault(p => string.Equals(p.Key, name, StringComparison.OrdinalIgnoreCase)).Value;

    /// <summary>Fallback when the JSON cannot be read: regular expressions tolerant to any number of backslashes and quotes between name and value.</summary>
    private static DataverseErrorInfo? ReadWithRegex(string raw)
    {
        var keys = Regex.Matches(raw, @"errorKey[\\""\s:]+([A-Za-z0-9_]+)", RegexOptions.IgnoreCase);
        if (keys.Count == 0) return null;
        var messages = Regex.Matches(raw, @"ErrorMessage[\\""\s:]+([^\\""]+)", RegexOptions.IgnoreCase);
        var index = Regex.Match(raw, @"failedBatchRequestIndex[\\""\s:]+(\d+)", RegexOptions.IgnoreCase);
        return new DataverseErrorInfo(keys[^1].Groups[1].Value, messages.Count > 0 ? messages[^1].Groups[1].Value.Trim() : null,
            index.Success && int.TryParse(index.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : null);
    }
}
