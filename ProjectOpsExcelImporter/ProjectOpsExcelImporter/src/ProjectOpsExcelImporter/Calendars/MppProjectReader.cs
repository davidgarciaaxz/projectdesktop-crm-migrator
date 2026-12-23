using System.Globalization;
using System.Text.Json;

namespace ProjectOpsExcelImporter.Calendars;

public sealed record MppDay(string Day, string? DefinedDayType, IReadOnlyList<string> DefinedPeriods, bool? EffectiveWorking, IReadOnlyList<string> EffectivePeriods);

public sealed record MppWorkWeek(string? Name, DateOnly From, DateOnly To, IReadOnlyList<MppDay> Days);

public sealed record MppCalendar(int UniqueId, string Name, IReadOnlyList<MppDay> Days, IReadOnlyList<MppWorkWeek> WorkWeeks, int? ParentUniqueId = null);

/// <summary>Un tramo de trabajo con escala de tiempo (Timephased) de una asignación: inicio, fin y minutos de trabajo.</summary>
public sealed record MppTimephasedSegment(DateTime Start, DateTime Finish, decimal Minutes);

/// <summary>Una fila de ResourceRateTables: un tramo de la tabla de tarifas (A-E) de un recurso. Solo lo usa --labor-costs.</summary>
public sealed record MppRateEntry(
    int ResourceUniqueId, string RateTable, bool TableIsPopulated, int EntryIndex, DateTime? EffectiveFrom, DateTime? EffectiveTo,
    bool EffectiveFromIsOpen, bool EffectiveToIsOpen, decimal StandardRate, decimal OvertimeRate, decimal CostPerUse);

public sealed record MppSplit(DateTime? Start, DateTime? Finish, double? WorkHours);

public sealed record MppException(
    int CalendarUniqueId, string? CalendarName, string? Name, DateOnly From, DateOnly To, bool Working,
    IReadOnlyList<string> Periods, bool IsRecurring, string? RecurrenceType, int? Frequency, int? Occurrences,
    bool UseEndDate, DateOnly? RecurrenceStart, DateOnly? RecurrenceFinish, bool Relative, string? DayOfWeek,
    int? DayNumber, int? MonthNumber, IReadOnlyList<string> WeeklyDays, string? RecurrenceDescription,
    int? ExpandedOccurrenceCount);

public sealed record MppProject
{
    public string? Title { get; init; }
    /// <summary>GUID del proyecto en Project Desktop (ProjectProperties.GUID); se usa como msdyn_projectid.</summary>
    public Guid? ProjectGuid { get; init; }
    public DateTime? StartDate { get; init; }
    public DateTime? FinishDate { get; init; }
    public DateTime? MaxTaskFinish { get; init; }
    /// <summary>Fecha de estado del MPP (Project.StatusDate; si falta, ProjectProperties.StatusDate), hora local. Solo la usa --assignment-contour.</summary>
    public DateTime? StatusDate { get; init; }
    public int? DefaultCalendarUniqueId { get; init; }
    public List<MppCalendar> Calendars { get; init; } = [];
    public List<MppException> Exceptions { get; init; } = [];
    public List<MppTask> Tasks { get; init; } = [];
    public List<MppDependency> Dependencies { get; init; } = [];
    public List<MppResource> Resources { get; init; } = [];
    public List<MppResourceAssignment> ResourceAssignments { get; init; } = [];
    public List<MppRateEntry> ResourceRateTables { get; init; } = [];
    /// <summary>Filas de CustomFieldValues del dump (solo las que tienen EntityType, EntityUniqueId, InternalName y Value).</summary>
    public List<MppCustomFieldValue> CustomFieldValues { get; init; } = [];
    /// <summary>Importe "Sábana" (valor de la tarea resumen del proyecto, UID 0) detectado con las palabras por defecto; el orquestador lo recalcula con la configuración.</summary>
    public decimal? SabanaAmount { get; init; }
    public string? SabanaField { get; init; }
    public string? SabanaAlias { get; init; }
    public List<string> SabanaWarnings { get; init; } = [];
    public string? SabanaVarianceField { get; init; }
    public string? SabanaVarianceAlias { get; init; }
    /// <summary>Valor de la variación en el MPP (UID 0); solo para el log: Project Operations la calcula.</summary>
    public decimal? SabanaVarianceMpp { get; init; }
    /// <summary>InternalName de todos los candidatos Sábana cuando hay más de uno (ambigüedad); vacío en el resto.</summary>
    public List<string> SabanaAmbiguousFields { get; init; } = [];
}

/// <summary>Una fila de CustomFieldValues: valor de un campo personalizado para una entidad (tarea, recurso...).</summary>
public sealed record MppCustomFieldValue(string EntityType, int EntityUniqueId, string InternalName, string? Alias, decimal? Value);

/// <summary>Resultado de la detección del importe Sábana en el MPP (sin Dataverse).</summary>
public sealed record MppSabanaInfo(
    decimal? Amount, string? Field, string? Alias, IReadOnlyList<string> Warnings, string? VarianceField, string? VarianceAlias, decimal? VarianceMpp,
    IReadOnlyList<string> AmbiguousFields);

/// <summary>Normalización y comparación de las palabras clave de los alias Sábana / variación.</summary>
public static class SabanaKeywords
{
    public static readonly string[] DefaultAlias = ["sabana"];
    public static readonly string[] DefaultVariance = ["variac", "vs", "respecto"];

    /// <summary>Minúsculas, sin tildes (NFD sin marcas diacríticas) y sin espacios en los extremos.</summary>
    public static string Normalize(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var decomposed = text.Trim().ToLowerInvariant().Normalize(System.Text.NormalizationForm.FormD);
        var sb = new System.Text.StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) sb.Append(c);
        return sb.ToString().Normalize(System.Text.NormalizationForm.FormC).Trim();
    }

    /// <summary>True si el alias normalizado contiene alguna palabra: las de 3 letras o menos como palabra completa; las demás como subcadena.</summary>
    public static bool ContainsAny(string normalizedAlias, IEnumerable<string> keywords)
    {
        foreach (var raw in keywords)
        {
            var word = Normalize(raw);
            if (word.Length == 0) continue;
            if (word.Length > 3)
            {
                if (normalizedAlias.Contains(word, StringComparison.Ordinal)) return true;
                continue;
            }
            for (var index = normalizedAlias.IndexOf(word, StringComparison.Ordinal); index >= 0; index = normalizedAlias.IndexOf(word, index + 1, StringComparison.Ordinal))
            {
                var before = index == 0 || !char.IsLetterOrDigit(normalizedAlias[index - 1]);
                var end = index + word.Length;
                var after = end >= normalizedAlias.Length || !char.IsLetterOrDigit(normalizedAlias[end]);
                if (before && after) return true;
            }
        }
        return false;
    }

    /// <summary>
    /// Detecta el campo Sábana (Task, InternalName "Cost*", alias con palabra Sábana y sin palabra de variación) y el de variación (mismo criterio
    /// pero con palabra de variación). El importe es el valor de la fila de la tarea resumen del proyecto (UID 0).
    /// </summary>
    public static MppSabanaInfo Detect(IReadOnlyList<MppCustomFieldValue> rows, IReadOnlyList<string> aliasKeywords, IReadOnlyList<string> varianceKeywords)
    {
        var sabanaRows = new List<MppCustomFieldValue>();
        var varianceRows = new List<MppCustomFieldValue>();
        foreach (var row in rows)
        {
            if (!row.EntityType.Equals("Task", StringComparison.OrdinalIgnoreCase) || !row.InternalName.StartsWith("Cost", StringComparison.OrdinalIgnoreCase)) continue;
            var alias = Normalize(row.Alias);
            if (!ContainsAny(alias, aliasKeywords)) continue;
            (ContainsAny(alias, varianceKeywords) ? varianceRows : sabanaRows).Add(row);
        }

        var warnings = new List<string>();
        var fields = sabanaRows.Select(r => r.InternalName).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        string? field = null, alias2 = null;
        decimal? amount = null;
        var ambiguous = new List<string>();
        if (fields.Count > 1)
        {
            ambiguous.AddRange(fields);
            warnings.Add($"Several MPP fields look like the Sabana amount ({string.Join(", ", fields)}); none was used.");
        }
        else if (fields.Count == 1)
        {
            field = fields[0];
            var fieldRows = sabanaRows.Where(r => r.InternalName.Equals(field, StringComparison.OrdinalIgnoreCase)).ToList();
            alias2 = fieldRows[0].Alias;
            amount = fieldRows.FirstOrDefault(r => r.EntityUniqueId == 0)?.Value is { } v && v != 0m ? v : null;
            var others = fieldRows.Where(r => r.EntityUniqueId != 0 && r.Value is { } x && x != 0m).Select(r => r.EntityUniqueId).Distinct().OrderBy(u => u).ToList();
            if (others.Count > 0)
                warnings.Add($"{others.Count} task(s) have a value in the Sabana field {field}: UniqueID {string.Join(", ", others.Take(10))}{(others.Count > 10 ? ", ..." : string.Empty)}.");
        }

        var varianceFields = varianceRows.Select(r => r.InternalName).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        string? varianceField = null, varianceAlias = null;
        decimal? varianceValue = null;
        if (varianceFields.Count == 1)
        {
            varianceField = varianceFields[0];
            var fieldRows = varianceRows.Where(r => r.InternalName.Equals(varianceField, StringComparison.OrdinalIgnoreCase)).ToList();
            varianceAlias = fieldRows[0].Alias;
            varianceValue = fieldRows.FirstOrDefault(r => r.EntityUniqueId == 0)?.Value;
        }
        return new MppSabanaInfo(amount, field, alias2, warnings, varianceField, varianceAlias, varianceValue, ambiguous);
    }
}

/// <summary>Un recurso de Resources[]: identidad y tipo. La tarifa estándar se lee SOLO para el informe de roles; nunca se envía a Project Operations.</summary>
public sealed class MppResource
{
    /// <summary>Tarifa estándar del MPP (solo informe, no se importa) y su unidad.</summary>
    public decimal? StandardRate { get; init; }
    public string? StandardRateUnits { get; init; }
    /// <summary>Start, End o Prorated (solo lo usa --materials cuando una asignación no tiene escala de tiempo).</summary>
    public string? AccrueAt { get; init; }
    public int UniqueId { get; init; }
    public int Id { get; init; }
    /// <summary>UniqueId del calendario base del que hereda el calendario del recurso (null si no consta).</summary>
    public int? BaseCalendarUniqueId { get; init; }
    /// <summary>Guid del recurso en Project Desktop: identidad de origen.</summary>
    public Guid? Guid { get; init; }
    public string? Name { get; init; }
    /// <summary>Work o Material.</summary>
    public string Type { get; init; } = string.Empty;
    public bool IsNull { get; init; }
}

/// <summary>Una asignación de ResourceAssignments[] (solo las referencias a tarea y recurso).</summary>
public sealed record MppResourceAssignment
{
    public int UniqueId { get; init; }
    public Guid? Guid { get; init; }
    public int? TaskUniqueId { get; init; }
    public string? TaskName { get; init; }
    public bool TaskMissing { get; init; }
    public int? ResourceUniqueId { get; init; }
    public Guid? ResourceGuid { get; init; }
    public string? ResourceName { get; init; }
    public bool ResourceMissing { get; init; }
    /// <summary>Work, Material o Cost (ResourceType del JSON; null si falta).</summary>
    public string? ResourceType { get; init; }
    /// <summary>Trabajo de la asignación en horas (Work, ActualWork, RemainingWork). Solo lo usa la prueba assignment-work-test; la importación no lo envía.</summary>
    public decimal? WorkHours { get; init; }
    public decimal? ActualWorkHours { get; init; }
    public decimal? RemainingWorkHours { get; init; }
    /// <summary>Solo lo usa --materials: coste de la asignación en el MPP, fechas y escala de tiempo por nombre (PlannedWork, ActualRegularWork, RemainingRegularWork...).</summary>
    public decimal? Cost { get; init; }
    public DateTime? Start { get; init; }
    public DateTime? Finish { get; init; }
    public Dictionary<string, List<MppTimephasedSegment>> Timephased { get; init; } = [];
    /// <summary>UniqueId de la asignación original cuando Split la ha repartido en partes (null si no se ha repartido).</summary>
    public int? OriginalUniqueId { get; init; }
    /// <summary>Tabla de tarifas de coste de la asignación (A-E); solo lo usa --labor-costs.</summary>
    public string? CostRateTable { get; init; }
    /// <summary>Solo --labor-costs: costes reales y restantes del MPP, tarifa manual (OverrideRate) y origen de la tarifa (RateSource).</summary>
    public decimal? ActualCost { get; init; }
    public decimal? RemainingCost { get; init; }
    public decimal? OverrideRate { get; init; }
    public string? RateSource { get; init; }
}

/// <summary>Una relación de Dependencies[] del project-dump.json (predecesora y sucesora por UniqueId).</summary>
public sealed record MppDependency
{
    public int RelationUniqueId { get; init; }
    public int PredecessorUniqueId { get; init; }
    public int SuccessorUniqueId { get; init; }
    /// <summary>FinishStart, StartStart, FinishFinish o StartFinish.</summary>
    public string RelationType { get; init; } = string.Empty;
    /// <summary>Positivo = retardo; negativo = adelanto.</summary>
    public decimal LagValue { get; init; }
    public string LagUnits { get; init; } = "Days";
    public string? LagText { get; init; }
    /// <summary>Solo lo rellena manyLinksPolicy=Bridge: "moved: ..." (vínculo original reenganchado a un puente) o "added: ..." (vínculo creado entre la original y el puente).</summary>
    public string? LinkLimitBridge { get; init; }
}

/// <summary>Datos de una tarea de Tasks[] de project-dump.json necesarios para la fase de tareas (nada de costes, recursos ni dependencias).</summary>
public sealed record MppTask
{
    public int UniqueId { get; init; }
    public int Id { get; init; }
    /// <summary>Guid de la tarea en Project Desktop; base del GUID determinista que ya usa el importador.</summary>
    public Guid? Guid { get; init; }
    public string Name { get; init; } = string.Empty;
    public int OutlineLevel { get; init; }
    /// <summary>UniqueId de la tarea padre; 0 = tarea resumen del proyecto (no se importa), es decir, tarea raíz.</summary>
    public int ParentUniqueId { get; init; }
    public bool IsSummary { get; init; }
    public bool IsMilestone { get; init; }
    public bool IsNull { get; init; }
    public bool IsProjectSummaryTask { get; init; }
    public bool IsActive { get; init; } = true;
    public DateTime? Start { get; init; }
    /// <summary>Solo para comparación y registro: nunca se envía a Project Operations.</summary>
    public DateTime? Finish { get; init; }
    public decimal? DurationValue { get; init; }
    public string? DurationUnits { get; init; }
    /// <summary>PercentComplete del MPP (0-100, % completado por duración). Lo usa --progresspm (por defecto) y assignment-work-test.</summary>
    public decimal? PercentComplete { get; init; }
    /// <summary>PercentWorkComplete del MPP (0-100, % trabajo completado). Lo usa --progresspm con --progresspm-source work.</summary>
    public decimal? PercentWorkComplete { get; init; }
    /// <summary>ActualStart del MPP: solo la fecha (yyyy-MM-dd), sin conversión de zona horaria. Lo usa --progresspm.</summary>
    public DateOnly? ActualStart { get; init; }
    /// <summary>ActualFinish del MPP: solo la fecha (yyyy-MM-dd), sin conversión de zona horaria. Lo usa --progresspm.</summary>
    public DateOnly? ActualFinish { get; init; }
    /// <summary>ActualWork (horas) y ActualCost del MPP; solo los usa la regla del inicio real del proyecto.</summary>
    public decimal? ActualWorkHours { get; init; }
    public decimal? ActualCost { get; init; }
    /// <summary>Calendario propio de la tarea (null si no tiene).</summary>
    public int? CalendarUniqueId { get; init; }
    public bool IgnoreResourceCalendar { get; init; }
    /// <summary>Tipo de restricción del MPP tal cual viene en el JSON (null si falta); ConstraintDate es su fecha.</summary>
    public string? ConstraintType { get; init; }
    public DateTime? ConstraintDate { get; init; }
    /// <summary>Trabajo (Work) de la tarea en horas; unidades Hours/Minutes/Days(8 h)/Weeks(40 h). Null si falta.</summary>
    public decimal? WorkHours { get; init; }
    /// <summary>Notas de la tarea en el MPP (texto tal cual, con sus tabuladores y saltos de línea). Va a msdyn_descriptionplaintext.</summary>
    public string? Notes { get; init; }
    /// <summary>True si la tarea tiene interrupciones (más de un tramo de trabajo; ignora los huecos).</summary>
    public bool IsSplit { get; init; }
    /// <summary>Motivo de la división: Progress, ActualGap o Manual. Null si no está dividida o el JSON es antiguo.</summary>
    public string? SplitReason { get; init; }
    /// <summary>Solo lo rellena longLeafTaskPolicy=Split: "summary of N parts" (tarea original convertida en resumen) o "part k/N". Null en el resto.</summary>
    public string? DurationLimitSplit { get; init; }
    /// <summary>Solo lo rellena manyLinksPolicy=Bridge: la tarea es un hito puente por límite de vínculos ("successors of N; moves M links"). Null en el resto.</summary>
    public string? LinkLimitBridge { get; init; }
    /// <summary>Lista de tramos de trabajo cuando IsSplit = true. Contiene Start, Finish y WorkHours.</summary>
    public List<MppSplit> Splits { get; init; } = [];
}

/// <summary>Lee de project-dump.json únicamente lo necesario para proyecto y calendarios.</summary>
public static class MppProjectReader
{
    public const string PropTitle = "ProjectProperties.ProjectTitle";
    public const string PropGuid = "ProjectProperties.GUID";
    public const string PropStart = "ProjectProperties.StartDate";
    public const string PropFinish = "ProjectProperties.FinishDate";
    public const string PropDefaultCalendar = "ProjectProperties.DefaultCalendarUniqueID";
    public const string PropStatusDate = "ProjectProperties.StatusDate";

    public static MppProject ReadFile(string path, IReadOnlyList<string>? sabanaAliasKeywords = null, IReadOnlyList<string>? sabanaVarianceKeywords = null)
        => Parse(File.ReadAllText(path), sabanaAliasKeywords, sabanaVarianceKeywords);

    /// <summary>Las listas de palabras Sábana / variación vienen de la configuración; null = valores por defecto. El lector no lee configuración global.</summary>
    public static MppProject Parse(string json, IReadOnlyList<string>? sabanaAliasKeywords = null, IReadOnlyList<string>? sabanaVarianceKeywords = null)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var props = ReadProperties(root);
            var customFields = Array(root, "CustomFieldValues").Select(ReadCustomFieldValue).OfType<MppCustomFieldValue>().ToList();
            var sabana = SabanaKeywords.Detect(customFields, sabanaAliasKeywords ?? SabanaKeywords.DefaultAlias, sabanaVarianceKeywords ?? SabanaKeywords.DefaultVariance);
            return new MppProject
            {
                CustomFieldValues = customFields,
                SabanaAmount = sabana.Amount,
                SabanaField = sabana.Field,
                SabanaAlias = sabana.Alias,
                SabanaWarnings = sabana.Warnings.ToList(),
                SabanaVarianceField = sabana.VarianceField,
                SabanaVarianceAlias = sabana.VarianceAlias,
                SabanaVarianceMpp = sabana.VarianceMpp,
                SabanaAmbiguousFields = sabana.AmbiguousFields.ToList(),
                Title = props.GetValueOrDefault(PropTitle) is { ValueKind: JsonValueKind.String } t ? t.GetString() : null,
                ProjectGuid = props.GetValueOrDefault(PropGuid) is { ValueKind: JsonValueKind.String } g && Guid.TryParse(g.GetString(), out var projectGuid) ? projectGuid : null,
                StartDate = ToDateTime(props.GetValueOrDefault(PropStart)),
                FinishDate = ToDateTime(props.GetValueOrDefault(PropFinish)),
                MaxTaskFinish = ReadMaxTaskFinish(root),
                StatusDate = ReadStatusDate(root, props),
                DefaultCalendarUniqueId = ToInt(props.GetValueOrDefault(PropDefaultCalendar)),
                Calendars = Array(root, "Calendars").Select(ReadCalendar).ToList(),
                Exceptions = Array(root, "CalendarExceptions").Select(ReadException).ToList(),
                Tasks = Array(root, "Tasks").Select(ReadTask).ToList(),
                Dependencies = Array(root, "Dependencies").Select(ReadDependency).ToList(),
                Resources = Array(root, "Resources").Select(ReadResource).ToList(),
                ResourceAssignments = Array(root, "ResourceAssignments").Select(ReadAssignment).ToList(),
                ResourceRateTables = Array(root, "ResourceRateTables").Select(ReadRateEntry).ToList()
            };
        }
        catch (CalendarImportException) { throw; }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException or KeyNotFoundException)
        {
            throw new CalendarImportException(ImportExitCodes.Functional, "CalendarResolution", $"No se pudo interpretar project-dump.json: {ex.Message}", ex);
        }
    }

    private static Dictionary<string, JsonElement> ReadProperties(JsonElement root)
    {
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        if (root.TryGetProperty("Project", out var project) && project.TryGetProperty("Properties", out var props) && props.ValueKind == JsonValueKind.Array)
            foreach (var p in props.EnumerateArray())
                if (p.TryGetProperty("MpxjProperty", out var key) && key.GetString() is { } k && p.TryGetProperty("Value", out var v))
                    result[k] = v.Clone();
        return result;
    }

    /// <summary>Project.StatusDate (como lo lee el comando profile); si falta, la propiedad ProjectProperties.StatusDate.</summary>
    private static DateTime? ReadStatusDate(JsonElement root, Dictionary<string, JsonElement> props)
    {
        if (root.TryGetProperty("Project", out var project) && project.TryGetProperty("StatusDate", out var statusDate) && ToDateTime(statusDate) is { } status) return status;
        return ToDateTime(props.GetValueOrDefault(PropStatusDate));
    }

    private static DateTime? ReadMaxTaskFinish(JsonElement root)
    {
        DateTime? max = null;
        foreach (var task in Array(root, "Tasks"))
        {
            if (task.TryGetProperty("Finish", out var f) && ToDateTime(f) is { } d && (max is null || d > max)) max = d;
        }
        return max;
    }

    private static MppCustomFieldValue? ReadCustomFieldValue(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Object || Str(e, "EntityType") is not { } type || Str(e, "InternalName") is not { } name
            || !e.TryGetProperty("EntityUniqueId", out var uid) || ToInt(uid) is not { } uniqueId) return null;
        decimal? value = null;
        if (e.TryGetProperty("Value", out var v))
        {
            if (v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var d)) value = d;
            else if (v.ValueKind == JsonValueKind.String && decimal.TryParse(v.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)) value = parsed;
        }
        return new MppCustomFieldValue(type, uniqueId, name, Str(e, "Alias"), value);
    }

    private static MppCalendar ReadCalendar(JsonElement c) => new(
        c.GetProperty("UniqueId").GetInt32(),
        Str(c, "Name") ?? string.Empty,
        Array(c, "Days").Select(ReadDay).ToList(),
        Array(c, "WorkWeeks").Select(w => new MppWorkWeek(
            Str(w, "Name"), Date(w, "From") ?? throw Missing("WorkWeeks.From"), Date(w, "To") ?? throw Missing("WorkWeeks.To"),
            Array(w, "Days").Select(ReadDay).ToList())).ToList(),
        Int(c, "ParentUniqueId"));

    private static MppDay ReadDay(JsonElement d) => new(
        Str(d, "Day") ?? string.Empty, Str(d, "DefinedDayType"), Strings(d, "DefinedPeriods"),
        d.TryGetProperty("EffectiveWorking", out var ew) && ew.ValueKind is JsonValueKind.True or JsonValueKind.False ? ew.GetBoolean() : null,
        Strings(d, "EffectivePeriods"));

    private static MppException ReadException(JsonElement e) => new(
        e.GetProperty("CalendarUniqueId").GetInt32(), Str(e, "CalendarName"), Str(e, "Name"),
        Date(e, "FromDate") ?? throw Missing("CalendarExceptions.FromDate"), Date(e, "ToDate") ?? throw Missing("CalendarExceptions.ToDate"),
        Bool(e, "Working"), Strings(e, "Periods"), Bool(e, "IsRecurring"), Str(e, "RecurrenceType"), Int(e, "Frequency"),
        Int(e, "Occurrences"), Bool(e, "UseEndDate"), Date(e, "RecurrenceStart"), Date(e, "RecurrenceFinish"),
        Bool(e, "Relative"), Str(e, "DayOfWeek"), Int(e, "DayNumber"), Int(e, "MonthNumber"), Strings(e, "WeeklyDays"),
        Str(e, "RecurrenceDescription"), Int(e, "ExpandedOccurrenceCount"));

    private static MppTask ReadTask(JsonElement t)
    {
        decimal? durationValue = null;
        string? durationUnits = null;
        if (t.TryGetProperty("Duration", out var d) && d.ValueKind == JsonValueKind.Object)
        {
            if (d.TryGetProperty("Value", out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var dec)) durationValue = dec;
            durationUnits = Str(d, "Units");
        }
        
        var splits = new List<MppSplit>();
        if (t.TryGetProperty("Splits", out var splitsArr) && splitsArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var split in splitsArr.EnumerateArray())
            {
                var startTime = split.TryGetProperty("Start", out var startElem) ? ToDateTime(startElem) : null;
                var finishTime = split.TryGetProperty("Finish", out var finishElem) ? ToDateTime(finishElem) : null;
                double? workHours = null;
                if (split.TryGetProperty("WorkHours", out var wh) && wh.ValueKind == JsonValueKind.Number && wh.TryGetDouble(out var whValue))
                {
                    workHours = whValue;
                }
                splits.Add(new MppSplit(startTime, finishTime, workHours));
            }
        }
        
        return new MppTask
        {
            UniqueId = Int(t, "UniqueId") ?? throw Missing("Tasks.UniqueId"),
            Id = Int(t, "Id") ?? 0,
            Guid = Str(t, "Guid") is { } g && System.Guid.TryParse(g, out var guid) ? guid : null,
            Name = Str(t, "Name") ?? string.Empty,
            OutlineLevel = Int(t, "OutlineLevel") ?? 0,
            ParentUniqueId = Int(t, "ParentUniqueId") ?? 0,
            IsSummary = Bool(t, "IsSummary"),
            IsMilestone = Bool(t, "IsMilestone"),
            IsNull = Bool(t, "IsNull"),
            IsProjectSummaryTask = Bool(t, "IsProjectSummaryTask"),
            IsActive = !t.TryGetProperty("IsActive", out var active) || active.ValueKind != JsonValueKind.False,
            Start = t.TryGetProperty("Start", out var s) ? ToDateTime(s) : null,
            Finish = t.TryGetProperty("Finish", out var f) ? ToDateTime(f) : null,
            DurationValue = durationValue,
            DurationUnits = durationUnits,
            PercentComplete = t.TryGetProperty("PercentComplete", out var pc) && pc.ValueKind == JsonValueKind.Number && pc.TryGetDecimal(out var pcValue) ? pcValue : null,
            PercentWorkComplete = t.TryGetProperty("PercentWorkComplete", out var pwc) && pwc.ValueKind == JsonValueKind.Number && pwc.TryGetDecimal(out var pwcValue) ? pwcValue : null,
            ActualStart = DatePart(t, "ActualStart"),
            ActualFinish = DatePart(t, "ActualFinish"),
            ActualWorkHours = AnyHours(t, "ActualWork"),
            ActualCost = NumberOf(t, "ActualCost"),
            Notes = Str(t, "Notes"),
            CalendarUniqueId = Int(t, "CalendarUniqueId"),
            IgnoreResourceCalendar = Bool(t, "IgnoreResourceCalendar"),
            ConstraintType = Str(t, "ConstraintType"),
            ConstraintDate = t.TryGetProperty("ConstraintDate", out var cd) ? ToDateTime(cd) : null,
            WorkHours = AnyHours(t, "Work"),
            IsSplit = t.TryGetProperty("IsSplit", out var isSplit) && isSplit.ValueKind == JsonValueKind.True,
            SplitReason = Str(t, "SplitReason"),
            Splits = splits
        };
    }

    private static MppResource ReadResource(JsonElement r) => new()
    {
        UniqueId = Int(r, "UniqueId") ?? throw Missing("Resources.UniqueId"),
        Id = Int(r, "Id") ?? 0,
        BaseCalendarUniqueId = Int(r, "BaseCalendarUniqueId"),
        Guid = Str(r, "Guid") is { } g && System.Guid.TryParse(g, out var guid) ? guid : null,
        Name = Str(r, "Name"),
        Type = Str(r, "Type") ?? string.Empty,
        IsNull = Bool(r, "IsNull"),
        StandardRate = r.TryGetProperty("StandardRate", out var rate) && rate.ValueKind == JsonValueKind.Object
                       && rate.TryGetProperty("Amount", out var amount) && amount.ValueKind == JsonValueKind.Number && amount.TryGetDecimal(out var dec) ? dec : null,
        StandardRateUnits = r.TryGetProperty("StandardRate", out var rateUnits) && rateUnits.ValueKind == JsonValueKind.Object ? Str(rateUnits, "Units") : null,
        AccrueAt = Str(r, "AccrueAt")
    };

    private static MppResourceAssignment ReadAssignment(JsonElement a) => new()
    {
        UniqueId = Int(a, "UniqueId") ?? 0,
        Guid = Str(a, "Guid") is { } g && System.Guid.TryParse(g, out var guid) ? guid : null,
        TaskUniqueId = Int(a, "TaskUniqueId"),
        TaskName = Str(a, "TaskName"),
        TaskMissing = Bool(a, "TaskMissing"),
        ResourceUniqueId = Int(a, "ResourceUniqueId"),
        ResourceGuid = Str(a, "ResourceGuid") is { } rg && System.Guid.TryParse(rg, out var resourceGuid) ? resourceGuid : null,
        ResourceName = Str(a, "ResourceName"),
        ResourceMissing = Bool(a, "ResourceMissing"),
        ResourceType = Str(a, "ResourceType"),
        WorkHours = Hours(a, "Work"),
        ActualWorkHours = Hours(a, "ActualWork"),
        RemainingWorkHours = Hours(a, "RemainingWork"),
        Cost = a.TryGetProperty("Cost", out var cost) && cost.ValueKind == JsonValueKind.Number && cost.TryGetDecimal(out var costValue) ? costValue : null,
        Start = a.TryGetProperty("Start", out var aStart) ? ToDateTime(aStart) : null,
        Finish = a.TryGetProperty("Finish", out var aFinish) ? ToDateTime(aFinish) : null,
        Timephased = ReadTimephased(a),
        CostRateTable = Str(a, "CostRateTable"),
        ActualCost = NumberOf(a, "ActualCost"),
        RemainingCost = NumberOf(a, "RemainingCost"),
        OverrideRate = a.TryGetProperty("OverrideRate", out var overrideRate) && overrideRate.ValueKind == JsonValueKind.Object ? RateAmount(a, "OverrideRate") : NumberOf(a, "OverrideRate"),
        RateSource = Str(a, "RateSource")
    };

    private static decimal? NumberOf(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var d) ? d : null;

    private static MppRateEntry ReadRateEntry(JsonElement r) => new(
        Int(r, "ResourceUniqueId") ?? 0, Str(r, "RateTable") ?? "A", r.TryGetProperty("TableIsPopulated", out var populated) && populated.ValueKind == JsonValueKind.True,
        Int(r, "EntryIndex") ?? 0, r.TryGetProperty("EffectiveFrom", out var from) ? ToDateTime(from) : null, r.TryGetProperty("EffectiveTo", out var to) ? ToDateTime(to) : null,
        Bool(r, "EffectiveFromIsOpen"), Bool(r, "EffectiveToIsOpen"), RateAmount(r, "StandardRate"), RateAmount(r, "OvertimeRate"),
        r.TryGetProperty("CostPerUse", out var cpu) && cpu.ValueKind == JsonValueKind.Number && cpu.TryGetDecimal(out var cpuValue) ? cpuValue : 0m);

    private static decimal RateAmount(JsonElement r, string name)
        => r.TryGetProperty(name, out var rate) && rate.ValueKind == JsonValueKind.Object && rate.TryGetProperty("Amount", out var amount)
           && amount.ValueKind == JsonValueKind.Number && amount.TryGetDecimal(out var value) ? value : 0m;

    /// <summary>Lee Timephased: cada clave con un array de tramos { Start, Finish, TotalAmount "123.4 m" }. Los tramos sin fechas o sin cantidad en minutos/horas se ignoran.</summary>
    private static Dictionary<string, List<MppTimephasedSegment>> ReadTimephased(JsonElement a)
    {
        var result = new Dictionary<string, List<MppTimephasedSegment>>();
        if (!a.TryGetProperty("Timephased", out var t) || t.ValueKind != JsonValueKind.Object) return result;
        foreach (var property in t.EnumerateObject())
        {
            if (property.Value.ValueKind != JsonValueKind.Array) continue;
            var list = new List<MppTimephasedSegment>();
            foreach (var s in property.Value.EnumerateArray())
            {
                if (!s.TryGetProperty("Start", out var st) || ToDateTime(st) is not { } start || !s.TryGetProperty("Finish", out var fi) || ToDateTime(fi) is not { } finish) continue;
                if (Minutes(Str(s, "TotalAmount")) is { } minutes) list.Add(new MppTimephasedSegment(start, finish, minutes));
            }
            result[property.Name] = list;
        }
        return result;
    }

    /// <summary>"279479.4 m" -> 279479.4; "10 h" -> 600; otro formato -> null.</summary>
    private static decimal? Minutes(string? text)
    {
        var parts = (text ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length != 2 || !decimal.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var value)) return null;
        return parts[1] switch { "m" => value, "h" => value * 60m, _ => null };
    }

    /// <summary>Lee un objeto { Value, Units } de trabajo y lo devuelve en horas; null si falta o la unidad no es Hours/Minutes.</summary>
    private static decimal? Hours(JsonElement p, string name)
    {
        if (!p.TryGetProperty(name, out var w) || w.ValueKind != JsonValueKind.Object
            || !w.TryGetProperty("Value", out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetDecimal(out var d)) return null;
        return Str(w, "Units") switch { "Hours" => d, "Minutes" => d / 60m, _ => null };
    }

    /// <summary>Como Hours pero también admite Days (8 h) y Weeks (40 h); lo usa el cálculo del calendario dominante (mismo criterio que el comando profile).</summary>
    private static decimal? AnyHours(JsonElement p, string name)
    {
        if (!p.TryGetProperty(name, out var w) || w.ValueKind != JsonValueKind.Object
            || !w.TryGetProperty("Value", out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetDecimal(out var d)) return null;
        return Str(w, "Units") switch { "Hours" => d, "Minutes" => d / 60m, "Days" => d * 8m, "Weeks" => d * 40m, _ => null };
    }

    private static MppDependency ReadDependency(JsonElement d) => new()
    {
        RelationUniqueId = Int(d, "RelationUniqueId") ?? 0,
        PredecessorUniqueId = Int(d, "PredecessorUniqueId") ?? throw Missing("Dependencies.PredecessorUniqueId"),
        SuccessorUniqueId = Int(d, "SuccessorUniqueId") ?? throw Missing("Dependencies.SuccessorUniqueId"),
        RelationType = Str(d, "RelationType") ?? throw Missing("Dependencies.RelationType"),
        LagValue = d.TryGetProperty("LagValue", out var lag) && lag.ValueKind == JsonValueKind.Number && lag.TryGetDecimal(out var lagValue) ? lagValue : 0m,
        LagUnits = Str(d, "LagUnits") ?? "Days",
        LagText = Str(d, "LagText")
    };

    private static Exception Missing(string what) => new FormatException($"Falta el campo obligatorio {what}.");

    private static IEnumerable<JsonElement> Array(JsonElement parent, string name)
        => parent.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array ? a.EnumerateArray() : [];

    private static List<string> Strings(JsonElement parent, string name)
        => Array(parent, name).Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToList();

    private static string? Str(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static bool Bool(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    private static int? Int(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) ? ToInt(v) : null;

    private static DateOnly? Date(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
           && DateOnly.TryParse(v.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>Solo los 10 primeros caracteres (yyyy-MM-dd) de un texto de fecha; sin zona horaria ni conversión. Ausente, vacío o no parseable: null.</summary>
    internal static DateOnly? DatePart(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? ParseDatePart(v.GetString()) : null;

    internal static DateOnly? ParseDatePart(string? text)
        => !string.IsNullOrWhiteSpace(text) && text.Trim() is { Length: >= 10 } t
           && DateOnly.TryParseExact(t[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    private static int? ToInt(JsonElement v) => v.ValueKind switch
    {
        JsonValueKind.Number when v.TryGetInt32(out var i) => i,
        JsonValueKind.String when int.TryParse(v.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) => i,
        _ => null
    };

    private static DateTime? ToDateTime(JsonElement v)
        => v.ValueKind == JsonValueKind.String
           && DateTime.TryParse(v.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}

/// <summary>Resuelve el calendario por DefaultCalendarUniqueID (nunca por nombre).</summary>
public static class MppCalendarResolver
{
    /// <summary>
    /// Calendario con lo que hereda de su cadena de calendarios base: las WorkWeeks propias más las de los padres que no se solapen con las ya recogidas,
    /// y las excepciones de toda la cadena reasignadas al calendario elegido (la del calendario más específico prevalece si coincide el rango).
    /// </summary>
    public static (MppCalendar Calendar, List<MppException> Exceptions) ResolveWithInheritance(MppProject project, int uniqueId)
    {
        var chain = new List<MppCalendar>();
        var next = project.Calendars.FirstOrDefault(c => c.UniqueId == uniqueId)
            ?? throw new CalendarImportException(ImportExitCodes.Functional, "CalendarResolution", $"El calendario UniqueId={uniqueId} no aparece en Calendars[].");
        while (next is not null && chain.All(c => c.UniqueId != next.UniqueId))
        {
            chain.Add(next);
            next = next.ParentUniqueId is { } parent ? project.Calendars.FirstOrDefault(c => c.UniqueId == parent) : null;
        }

        var weeks = new List<MppWorkWeek>();
        var exceptions = new List<MppException>();
        foreach (var calendar in chain)
        {
            foreach (var ww in calendar.WorkWeeks)
                if (!weeks.Any(w => w.From <= ww.To && ww.From <= w.To)) weeks.Add(ww);
            foreach (var e in project.Exceptions.Where(x => x.CalendarUniqueId == calendar.UniqueId))
                if (!exceptions.Any(x => x.From == e.From && x.To == e.To)) exceptions.Add(e with { CalendarUniqueId = uniqueId });
        }
        return (chain[0] with { WorkWeeks = weeks }, exceptions);
    }

    public static MppCalendar Resolve(MppProject project)
    {
        if (project.DefaultCalendarUniqueId is not { } id)
            throw new CalendarImportException(ImportExitCodes.Functional, "CalendarResolution",
                $"Project.Properties no contiene un valor válido para {MppProjectReader.PropDefaultCalendar}. No se puede determinar el calendario base del proyecto.");
        return project.Calendars.FirstOrDefault(c => c.UniqueId == id)
            ?? throw new CalendarImportException(ImportExitCodes.Functional, "CalendarResolution",
                $"El calendario predeterminado UniqueId={id} no aparece en Calendars[].");
    }
}
