using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

// Modelo del fichero "<proyecto>.evm-baseline.json" generado por MppReader (--evm-baseline): línea base del valor ganado (solo tareas hoja).
// camelCase; importes con 2 decimales; fechas ISO sin zona (hora local del MPP).

public sealed record EvmBaselineFile
{
    public int SchemaVersion { get; init; }
    public string? SourceFile { get; init; }
    public string? ProjectName { get; init; }
    public DateTime? GeneratedAt { get; init; }
    public List<EvmBaselineInfo> Baselines { get; init; } = [];
    public EvmBaselineSelection EvBaseline { get; init; } = new();
    public EvmControls Controls { get; init; } = new();
    public List<EvmTask> Tasks { get; init; } = [];
    public List<string>? Warnings { get; init; } = [];
}

public sealed record EvmBaselineInfo
{
    public int Number { get; init; }
    public DateTime? SavedOn { get; init; }
    public int LeafTasks { get; init; }
    public int Assignments { get; init; }
    public decimal TotalCost { get; init; }
}

public sealed record EvmBaselineSelection
{
    public int Number { get; init; }
    /// <summary>"latestWithData" o "override".</summary>
    public string? Selection { get; init; }
    public DateTime? SavedOn { get; init; }
}

public sealed record EvmControls
{
    public decimal ProjectSummaryCost { get; init; }
    public decimal LeafTasksCost { get; init; }
    public decimal AssignmentsCost { get; init; }
    public decimal FixedCost { get; init; }
    public decimal ResidualCost { get; init; }
    public decimal MonthsTotal { get; init; }
}

public sealed record EvmTask
{
    public int TaskUniqueId { get; init; }
    public int TaskId { get; init; }
    public string? OutlineNumber { get; init; }
    public string? Wbs { get; init; }
    public string? Name { get; init; }
    public DateTime? BaselineStart { get; init; }
    public DateTime? BaselineFinish { get; init; }
    public decimal Bac { get; init; }
    public decimal? BaselineWork { get; init; }
    public decimal BaselineFixedCost { get; init; }
    /// <summary>"Start", "Prorated" o "End".</summary>
    public string? FixedCostAccrual { get; init; }
    public decimal AssignmentsCost { get; init; }
    public decimal ResidualCost { get; init; }
    public List<EvmAssignment> Assignments { get; init; } = [];
    public List<EvmTaskMonth> Months { get; init; } = [];
    public List<string>? Warnings { get; init; } = [];
}

public sealed record EvmAssignment
{
    public int? ResourceUniqueId { get; init; }
    public string? ResourceName { get; init; }
    /// <summary>"Work", "Material" o "Cost".</summary>
    public string? ResourceType { get; init; }
    public string? WorkContour { get; init; }
    public decimal BaselineCost { get; init; }
    public decimal? BaselineWork { get; init; }
    public decimal? BaselineQuantity { get; init; }
    public List<EvmAssignmentMonth> Months { get; init; } = [];
}

public sealed record EvmAssignmentMonth
{
    /// <summary>"yyyy-MM".</summary>
    public string Period { get; init; } = string.Empty;
    public decimal Cost { get; init; }
    public decimal? Work { get; init; }
}

public sealed record EvmTaskMonth
{
    /// <summary>"yyyy-MM".</summary>
    public string Period { get; init; } = string.Empty;
    public decimal AssignmentsCost { get; init; }
    public decimal FixedCost { get; init; }
    public decimal ResidualCost { get; init; }
    public decimal TotalCost { get; init; }
    public decimal? Work { get; init; }
}

/// <summary>decimal no anulable: acepta null (lo lee como 0), números y números como texto ("12.50", cultura invariante).</summary>
public sealed class NullAsZeroDecimalConverter : JsonConverter<decimal>
{
    public override bool HandleNull => true;

    public override decimal Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.Null) return 0m;
        if (reader.TokenType == JsonTokenType.String
            && options.NumberHandling.HasFlag(JsonNumberHandling.AllowReadingFromString)
            && decimal.TryParse(reader.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed)) return parsed;
        return reader.GetDecimal();
    }

    public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options) => writer.WriteNumberValue(value);
}

public static class EvmBaselineFileReader
{
    public const int SupportedSchemaVersion = 1;

    private static readonly JsonSerializerOptions Options = CreateOptions();

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { NumberHandling = JsonNumberHandling.AllowReadingFromString };
        options.Converters.Add(new NullAsZeroDecimalConverter());
        return options;
    }

    public static EvmBaselineFile ReadFile(string path)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"No se encuentra el fichero de línea base EVM: {path}", path);
        return Parse(File.ReadAllText(path));
    }

    /// <summary>Lee y valida el JSON: versión de esquema, número de línea base (0-10), tareas con UniqueId único y periodos "yyyy-MM".</summary>
    public static EvmBaselineFile Parse(string json)
    {
        EvmBaselineFile file;
        try { file = JsonSerializer.Deserialize<EvmBaselineFile>(json, Options) ?? throw new InvalidDataException("El fichero de línea base EVM está vacío."); }
        catch (JsonException ex) { throw new InvalidDataException($"El fichero de línea base EVM no es válido: {ex.Message}", ex); }

        if (file.SchemaVersion != SupportedSchemaVersion)
            throw new InvalidDataException($"schemaVersion {file.SchemaVersion} no soportada (se esperaba {SupportedSchemaVersion}).");
        if (file.EvBaseline.Number is < 0 or > 10)
            throw new InvalidDataException($"evBaseline.number {file.EvBaseline.Number} fuera de rango (0-10).");
        var duplicated = file.Tasks.GroupBy(t => t.TaskUniqueId).FirstOrDefault(g => g.Count() > 1);
        if (duplicated is not null) throw new InvalidDataException($"taskUniqueId {duplicated.Key} repetido en tasks.");
        foreach (var period in file.Tasks.SelectMany(t => t.Months.Select(m => m.Period).Concat(t.Assignments.SelectMany(a => a.Months.Select(m => m.Period)))))
            EvmBaselineMapper.FirstDayOfMonth(period);
        return file;
    }
}
