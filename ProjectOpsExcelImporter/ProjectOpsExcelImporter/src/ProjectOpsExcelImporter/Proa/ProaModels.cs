using System.Text.Json;

namespace ProjectOpsExcelImporter.Proa;

/// <summary>Root of the JSON exported by the "PROA Import" PCF control (camelCase; unknown properties are ignored).</summary>
public sealed record ProaPayload
{
    public string? Source { get; init; }
    public string? File { get; init; }
    public string? Template { get; init; }
    public ProaProject? Project { get; init; }
    public List<ProaTask>? Tasks { get; init; }
    public List<ProaDependency>? Dependencies { get; init; }
}

public sealed record ProaProject
{
    public string? Name { get; init; }
    public string? Code { get; init; }
    /// <summary>yyyy-MM-dd.</summary>
    public string? StartDate { get; init; }
    public string? ProjectManagerId { get; init; }
    public string? ProjectManagerLogin { get; init; }
    public string? ProjectManagerName { get; init; }
    public string? TechnicalLeadId { get; init; }
    public string? TechnicalLeadLogin { get; init; }
    public string? TechnicalLeadName { get; init; }
    public string? WorkHourTemplateId { get; init; }
    public string? WorkHourTemplateName { get; init; }
    public string? PortfolioId { get; init; }
    public string? PortfolioName { get; init; }
    public string? Description { get; init; }
    public ProaOptions? Options { get; init; }
    /// <summary>SHA-256 (hex) of the exported file; base of the deterministic GUIDs.</summary>
    public string? FileHash { get; init; }
    /// <summary>Raw PROA header fields, keyed by their original (Spanish, upper case) names.</summary>
    public Dictionary<string, string?>? Proa { get; init; }
}

public sealed record ProaOptions
{
    public bool Milestones { get; init; } = true;
    public bool NotesToDescription { get; init; } = true;
    /// <summary>"import" (default) or "skip".</summary>
    public string? SummaryLinks { get; init; } = "import";
}

public sealed record ProaTask
{
    public int Uid { get; init; }
    public int? ParentUid { get; init; }
    public int Level { get; init; }
    public string? Name { get; init; }
    public bool Summary { get; init; }
    public bool Milestone { get; init; }
    public string? Notes { get; init; }
}

public sealed record ProaDependency
{
    public int PredecessorUid { get; init; }
    public int SuccessorUid { get; init; }
    public string? Type { get; init; }
    public decimal LagMinutes { get; init; }
}

public static class ProaPayloadReader
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true
    };

    public static ProaPayload Read(string path)
    {
        if (!System.IO.File.Exists(path)) throw new FileNotFoundException($"No se encuentra el fichero JSON: {path}");
        return Parse(System.IO.File.ReadAllText(path));
    }

    /// <summary>Deserializes the payload from JSON text (same options as <see cref="Read"/>).</summary>
    public static ProaPayload Parse(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<ProaPayload>(json.TrimStart('﻿'), Options)
                   ?? throw new InvalidDataException("El JSON está vacío.");
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException($"JSON no válido: {ex.Message}", ex);
        }
    }
}
