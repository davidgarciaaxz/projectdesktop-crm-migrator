using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ProjectOpsExcelImporter.Calendars;

// Modelo del fichero "<proyecto>.evm-actuals.json" generado por MppReader (--evm-actuals): coste real acumulado por tarea hoja a la fecha de corte.
// camelCase; solo se leen las propiedades que usa la fase --evmopening (las demás se ignoran).

public sealed record EvmActualsFile
{
    public int SchemaVersion { get; init; }
    public string? MppFile { get; init; }
    /// <summary>Fecha de corte "yyyy-MM-dd".</summary>
    public string? CutoffDate { get; init; }
    public List<EvmActualsTask> Tasks { get; init; } = [];
}

public sealed record EvmActualsTask
{
    public int? UniqueId { get; init; }
    /// <summary>Opcional: el volcado actual no lo trae (se usa Wbs como alternativa).</summary>
    public string? OutlineNumber { get; init; }
    public string? Wbs { get; init; }
    public string? Name { get; init; }
    public decimal PercentComplete { get; init; }
    /// <summary>% trabajo completado (0-100, "percentWorkComplete"); si el fichero no lo trae vale 0.</summary>
    public decimal PercentWorkComplete { get; init; }
    /// <summary>Horas.</summary>
    public decimal ActualWork { get; init; }
    public decimal ActualCost { get; init; }
    public decimal ActualLaborCost { get; init; }
    public decimal ActualMaterialCost { get; init; }
    public decimal ActualFixedCost { get; init; }
}

public static class EvmActualsFileReader
{
    public const int SupportedSchemaVersion = 1;

    private static readonly JsonSerializerOptions Options = CreateOptions();

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { NumberHandling = JsonNumberHandling.AllowReadingFromString };
        options.Converters.Add(new NullAsZeroDecimalConverter());
        return options;
    }

    public static EvmActualsFile ReadFile(string path)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"No se encuentra el fichero de saldo inicial EVM: {path}", path);
        return Parse(File.ReadAllText(path));
    }

    /// <summary>Lee y valida el JSON: versión de esquema, fecha de corte (yyyy-MM-dd) y UniqueId único por tarea.</summary>
    public static EvmActualsFile Parse(string json)
    {
        EvmActualsFile file;
        try { file = JsonSerializer.Deserialize<EvmActualsFile>(json, Options) ?? throw new InvalidDataException("El fichero de saldo inicial EVM está vacío."); }
        catch (JsonException ex) { throw new InvalidDataException($"El fichero de saldo inicial EVM no es válido: {ex.Message}", ex); }

        if (file.SchemaVersion != SupportedSchemaVersion)
            throw new InvalidDataException($"schemaVersion {file.SchemaVersion} no soportada (se esperaba {SupportedSchemaVersion}).");
        if (!DateOnly.TryParseExact(file.CutoffDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            throw new InvalidDataException($"cutoffDate '{file.CutoffDate}' no válida (se esperaba yyyy-MM-dd).");
        var duplicated = file.Tasks.Where(t => t.UniqueId is not null).GroupBy(t => t.UniqueId).FirstOrDefault(g => g.Count() > 1);
        if (duplicated is not null) throw new InvalidDataException($"uniqueId {duplicated.Key} repetido en tasks.");
        return file;
    }
}
