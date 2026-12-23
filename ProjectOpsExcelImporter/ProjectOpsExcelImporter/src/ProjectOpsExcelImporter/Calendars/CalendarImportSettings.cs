namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Nombres lógicos de Dataverse. Se dejan a null hasta confirmarlos con el comando calendar-metadata.
/// </summary>
public sealed class DataverseMetadataSettings
{
    public string? CalendarTemplateEntitySet { get; set; }
    public string? CalendarTemplateIdAttribute { get; set; }
    public string? CalendarTemplateNameAttribute { get; set; }
    public string? ProjectCalendarAttribute { get; set; }
    public string? ProjectCalendarTemplateAttribute { get; set; }
    /// <summary>Columna de msdyn_project (texto, máx. 100) donde se guarda el nombre del fichero importado. Opcional: null = no se escribe.</summary>
    public string? ProjectSourceFileAttribute { get; set; }
    /// <summary>
    /// Columna de msdyn_project (texto, mín. 36) donde se guarda el GUID del proyecto en Project Desktop. OBLIGATORIA: el proyecto se crea con un
    /// GUID propio de Project Operations y se localiza por este campo (un proyecto borrado no se puede recrear con el mismo msdyn_projectid).
    /// </summary>
    public string? ProjectSourceGuidAttribute { get; set; }
    /// <summary>Columna moneda de msdyn_project donde se guarda el importe "Sábana" del MPP. Cadena vacía = función desactivada. La variación la calcula Dataverse.</summary>
    public string? ProjectSabanaAmountAttribute { get; set; } = "axz_sabanaamount";
    public string? CalendarEntitySet { get; set; }
    public string? CalendarRuleEntitySet { get; set; }
}

/// <summary>
/// Asocia el fingerprint del horario base del MPP con una Calendar Template creada y mantenida manualmente
/// en Project Operations. El importador nunca crea ni modifica Calendar Templates.
/// </summary>
/// <summary>Una entrada de ResourceRoleMappings: al menos una de las tres claves del recurso del MPP y el rol de Project Operations (bookableresourcecategory).</summary>
public sealed class ResourceRoleMapping
{
    public Guid? MppResourceGuid { get; set; }
    public int? MppResourceUniqueId { get; set; }
    public string? MppResourceName { get; set; }
    public Guid ProjectOperationsRoleId { get; set; }
}

public sealed class CalendarTemplateMapping
{
    /// <summary>SHA-256 (64 hex) del horario semanal normalizado; el importador lo imprime en [2/8].</summary>
    public string Fingerprint { get; set; } = string.Empty;
    /// <summary>Nombre exacto de la plantilla manual. Opcional si se indica Id.</summary>
    public string? Name { get; set; }
    /// <summary>Id de la plantilla manual. Opcional si se indica Name; si se indican ambos deben coincidir.</summary>
    public Guid? Id { get; set; }
}

/// <summary>Campo del MPP que se usa como avance: Duration = % completado (PercentComplete), Work = % trabajo completado (PercentWorkComplete).</summary>
public enum PmProgressSourceKind
{
    Duration,
    Work
}

public sealed class CalendarImportSettings
{
    public const string ModeExpand = "Expand";
    public const string ModeFail = "Fail";
    public const string ModeSkipWithWarning = "SkipWithWarning";

    /// <summary>Calendar Templates manuales que corresponden a cada horario base (por fingerprint).</summary>
    public List<CalendarTemplateMapping> CalendarTemplates { get; set; } = [];
    public bool ApplyWorkWeeks { get; set; } = true;
    public bool ApplyCalendarExceptions { get; set; } = true;
    /// <summary>Si es true, tras las excepciones se crean las tareas básicas (nombre, jerarquía, comienzo, duración) y la importación termina ahí.</summary>
    public bool ImportTasks { get; set; }
    /// <summary>Origen del calendario del proyecto: "ProjectCalendar" (predeterminado: el calendario del proyecto del MPP, fechas iguales a Project) o "DominantResourceBase" (calendario efectivo dominante ponderado por horas, como el comando profile).</summary>
    public string ProjectCalendarSource { get; set; } = Calendars.ProjectCalendarSource.ProjectCalendar;
    /// <summary>Tarea hoja de más de 1250 días: "Stop" (predeterminado, termina con el listado sin crear nada) o "Split" (se crea como resumen con partes de ≤ 1250 días).</summary>
    public string LongLeafTaskPolicy { get; set; } = Calendars.LongLeafTaskPolicy.Stop;
    /// <summary>Tareas con más de 20 vínculos: "Stop" (predeterminado; la prevalidación para) o "Bridge" (hitos puente de 0 días bajo el mismo padre).</summary>
    public string ManyLinksPolicy { get; set; } = Calendars.ManyLinksPolicy.Stop;
    /// <summary>Vínculos que no se cumplen por fechas en el MPP: "Keep" (predeterminado) o "SkipIfSuccessorCompleted" (no se crea el vínculo si la sucesora está al 100 %).</summary>
    public string UnmetLinkPolicy { get; set; } = Calendars.UnmetLinkPolicy.Keep;
    /// <summary>Retardo de los vínculos que no se cumplen en el MPP con la sucesora sin empezar (0 %): "AdjustToMppDates" (predeterminado; se envía el tiempo laborable real entre las fechas del MPP) o "Keep" (se envía el retardo del MPP).</summary>
    public string UnmetLinkLagPolicy { get; set; } = Calendars.UnmetLinkLagPolicy.AdjustToMppDates;
    /// <summary>Duración de las tareas hoja: "Off" (predeterminado; se envía la del MPP) o "Adjust" (si no es coherente con el tiempo laborable del calendario del proyecto entre Start y Finish, se envía la calculada con las fechas).</summary>
    public string DurationByDatesPolicy { get; set; } = Calendars.DurationByDatesPolicy.Off;
    /// <summary>Con DurationByDatesPolicy = Adjust: diferencia mínima en días (la diferencia debe ser MAYOR) entre la duración del MPP y la calculada por fechas. Predeterminado 1.</summary>
    public decimal DurationByDatesMinDiffDays { get; set; } = 1m;
    /// <summary>Con DurationByDatesPolicy = Adjust: diferencia mínima en % de la duración del MPP (debe ser MAYOR). Predeterminado 2.</summary>
    public decimal DurationByDatesMinDiffPercent { get; set; } = 2m;
    /// <summary>Limita la fase de tareas a las N primeras tareas del fichero (más sus ancestros). Vacío = todas.</summary>
    public int? TaskMaxCount { get; set; }
    /// <summary>Limita la fase de tareas a estos UniqueIds del MPP (más sus ancestros). Tiene prioridad sobre TaskMaxCount.</summary>
    public List<int>? TaskUniqueIds { get; set; }
    /// <summary>Si es true, tras las tareas se crean las dependencias entre ellas y la importación termina ahí (sin recursos, asignaciones, costes ni progreso).</summary>
    public bool ImportDependencies { get; set; }
    /// <summary>Limita la fase de dependencias a las N primeras (por RelationUniqueId) entre las tareas seleccionadas. Vacío = todas.</summary>
    public int? DependencyMaxCount { get; set; }
    /// <summary>Si es false (predeterminado) se omiten, con aviso, las dependencias cuya predecesora o sucesora es una tarea resumen (aún no verificado que Project Operations las admita).</summary>
    public bool IncludeSummaryDependencies { get; set; }
    /// <summary>Si es true (--convert-lags), el retardo se convierte a horas laborables del calendario de Project Operations (ver LagConverter). Por defecto false.</summary>
    public bool ConvertLags { get; set; }
    /// <summary>
    /// Columna del tipo de enlace que EXIGE el servicio de planificación (error ScheduleAPI-EV-0003: columnas obligatorias msdyn_linktype,
    /// msdyn_predecessortask, msdyn_project y msdyn_successortask). Es un conjunto de opciones global (msdyn_activitylinktype).
    /// </summary>
    public string DependencyLinkTypeAttribute { get; set; } = "msdyn_linktype";
    /// <summary>Columna nativa del retardo (entero, en SEGUNDOS; positivo = retardo, negativo = adelanto, según la descripción del metadato).</summary>
    public string DependencyLagAttribute { get; set; } = "msdyn_projecttaskdependencylinklag";
    /// <summary>
    /// Valores de msdyn_linktype leídos de los metadatos del entorno: Fin a comienzo 192350000, Comienzo a comienzo 192350001, Fin a fin 192350002,
    /// Comienzo a fin 192350004 (OJO: no es 192350003, como figura en la configuración del importador antiguo).
    /// </summary>
    public Dictionary<string, int> DependencyLinkTypeValues { get; set; } = new()
    {
        ["FinishToStart"] = 192350000, ["StartToStart"] = 192350001, ["FinishToFinish"] = 192350002, ["StartToFinish"] = 192350004
    };
    /// <summary>
    /// Si es true, tras las dependencias (o las tareas) se crea un MIEMBRO GENÉRICO del equipo del proyecto por cada recurso Work usado
    /// y se crean sus asignaciones (solo proyecto, tarea y miembro). La importación termina ahí. NO se crea ningún recurso reservable.
    /// </summary>
    public bool ImportResources { get; set; }
    /// <summary>
    /// Si es true (y ImportResources), tras crear las asignaciones se fija el ESFUERZO de cada tarea con la suma del Work de sus asignaciones en el MPP
    /// (msdyn_effort con msdyn_PssUpdateV2). La API no admite actualizar asignaciones ni msdyn_effortcompleted, y msdyn_progress fue rechazado en la prueba.
    /// </summary>
    public bool ImportWork { get; set; }
    /// <summary>
    /// Si es true (implica ImportWork), tras fijar el esfuerzo se envía el PercentComplete del MPP a las tareas hoja con avance (msdyn_progress con msdyn_PssUpdateV2,
    /// que recibe una FRACCIÓN 0-1 aunque la columna guarde 0-100). El trabajo completado y el restante los deriva la plataforma. Requiere
    /// msdyn_allowpercentcompleteupdate = true en el proyecto (valor comprobado; sin él no se ha probado).
    /// </summary>
    public bool ImportProgress { get; set; }
    /// <summary>--progresspm: escribe el PercentComplete del MPP (0-100) en axz_pmpercentcomplete, el ActualStart en axz_actualstart y el ActualFinish (solo con 100 %) en axz_actualfinish de msdyn_projecttask, sin vaciar fechas existentes. Independiente de ImportProgress.</summary>
    public bool ImportPmProgress { get; set; }
    /// <summary>--progresspm-source: Duration (predeterminado, PercentComplete del MPP) o Work (PercentWorkComplete, % trabajo completado). Afecta a --progresspm y a --evmopening.</summary>
    public PmProgressSourceKind PmProgressSource { get; set; } = PmProgressSourceKind.Duration;
    /// <summary>--evmbaseline: ruta del "&lt;proyecto&gt;.evm-baseline.json" con la línea base del valor ganado del MPP. Vacío = la fase [EVMbaseline] no se ejecuta.</summary>
    public string? EvmBaselinePath { get; set; }
    /// <summary>--materials: crea las líneas de estimación de coste de las asignaciones de recursos Material (una por mes). Por defecto false.</summary>
    public bool ImportMaterials { get; set; }
    /// <summary>--labor-costs: coste de mano de obra con la dimensión de precio axz_mppcostrateid (perfiles de tarifa del MPP). Por defecto false.</summary>
    public bool ImportLaborCosts { get; set; }
    /// <summary>--labor-adjust: líneas de estimación de coste (Expense, "Ajuste reparto MO MPP") que corrigen la diferencia de coste de trabajo por tarea. Implica ImportLaborCosts. Por defecto false.</summary>
    public bool ImportLaborAdjust { get; set; }
    /// <summary>--labor-adjust-granularity: Month (por tarea y mes), Year (por tarea y año natural; por defecto) o Task (una por tarea).</summary>
    public string LaborAdjustGranularity { get; set; } = Calendars.LaborAdjustGranularity.Year;
    /// <summary>
    /// --assignment-contour: carga el reparto MENSUAL de horas del MPP (timephased Regular) en msdyn_plannedwork de las asignaciones con
    /// msdyn_PssUpdateResourceAssignmentContourV1 (A.13). Va tras [Resources] y antes de [LaborAdjust]. Implica ImportTasks e ImportResources. Por defecto false.
    /// </summary>
    public bool ImportAssignmentContour { get; set; }
    /// <summary>--assignment-contour: lo realizado no se toca; solo se reparte el trabajo restante desde el día siguiente a máx(fecha de estado del MPP, último real de la asignación). Por defecto true.</summary>
    public bool AssignmentContourProtectActuals { get; set; } = true;
    /// <summary>--assignment-contour: se omiten las asignaciones de tareas al 100 % en el MPP. Por defecto true.</summary>
    public bool AssignmentContourSkipCompletedTasks { get; set; } = true;
    /// <summary>--assignment-contour: los tramos quedan dentro del inicio–fin actual de la asignación en PO (las horas de fuera se suman al primer/último mes de dentro; sin solape se omite). Por defecto true.</summary>
    public bool AssignmentContourClipToPoDates { get; set; } = true;
    /// <summary>--material-max-lines: solo para pruebas; limita las líneas de estimación que se crean en la ejecución.</summary>
    public int? MaterialMaxLines { get; set; }
    /// <summary>GUID del recurso reservable genérico que ya existe en Project Operations ("Recurso genérico"). Todos los miembros genéricos apuntan a él. Obligatorio con ImportResources.</summary>
    public Guid? GenericBookableResourceId { get; set; }
    /// <summary>Rol (bookableresourcecategory) de los recursos del MPP sin mapping específico. Opcional: sin él, esos recursos se registran como error y no se crean.</summary>
    public Guid? DefaultResourceRoleId { get; set; }
    /// <summary>Unidad de dotación de recursos (msdyn_organizationalunit) de los miembros genéricos. Obligatoria con ImportResources.</summary>
    public Guid? DefaultResourcingUnitId { get; set; }
    /// <summary>Mapping opcional recurso del MPP -> rol de Project Operations (por GUID, por UniqueId o por nombre exacto).</summary>
    public List<ResourceRoleMapping> ResourceRoleMappings { get; set; } = [];
    /// <summary>Propiedad de navegación del lookup al recurso reservable en msdyn_projectteam (la que usa el importador existente).</summary>
    public string TeamMemberBookableResourceBind { get; set; } = "msdyn_bookableresourceid";
    /// <summary>Propiedad de navegación del lookup "Rol" de msdyn_projectteam (metadato confirmado: msdyn_resourcecategory -> bookableresourcecategory).</summary>
    public string TeamMemberRoleBind { get; set; } = "msdyn_resourcecategory";
    /// <summary>Propiedad de navegación del lookup "Unidad de dotación de recursos" de msdyn_projectteam (metadato confirmado: msdyn_organizationalunit).</summary>
    public string TeamMemberResourcingUnitBind { get; set; } = "msdyn_organizationalunit";
    /// <summary>Espera máxima a que el servicio de planificación termine un lote (se corta antes si informa de un error).</summary>
    public int OperationTimeoutSeconds { get; set; } = 180;
    /// <summary>Espera máxima a un OperationSet (Tasks, Dependencies y Resources) y a los OperationSets Pending de una ejecución anterior al reanudar.</summary>
    public int OperationSetTimeoutSeconds { get; set; } = 900;
    public int TaskBatchSize { get; set; } = 100;
    public int TaskReadbackTimeoutSeconds { get; set; } = 60;
    /// <summary>Unidades de calendario para convertir duraciones; se rellenan desde AppSettings (HoursPerDay, DaysPerWeek, DaysPerMonth), no desde el JSON de configuración.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public TaskDurationRules DurationRules { get; set; } = new();
    /// <summary>Si es true (predeterminado) import termina tras configurar el calendario del proyecto.</summary>
    public bool StopAfterCalendar { get; set; } = true;
    public string RecurringExceptionsMode { get; set; } = ModeExpand;
    /// <summary>"ProjectStart" (1 de enero del año de inicio del proyecto) o una fecha ISO (yyyy-MM-dd). Solo afecta a las excepciones recurrentes; las simples no se filtran.</summary>
    public string RecurrenceExpansionStart { get; set; } = "ProjectStart";
    /// <summary>"ProjectFinish" (31 de diciembre del año de fin del proyecto + 2; sin fin, año de inicio + 5) o una fecha ISO (yyyy-MM-dd).</summary>
    public string RecurrenceExpansionEnd { get; set; } = "ProjectFinish";
    public int MaxExpandedOccurrencesPerRule { get; set; } = 1000;
    public int ProjectCalendarMaxRetries { get; set; } = 5;
    public int ProjectCalendarInitialDelaySeconds { get; set; } = 2;
    public DataverseMetadataSettings DataverseMetadata { get; set; } = new();
    /// <summary>Palabras (normalizadas: minúsculas, sin tildes) que identifican el alias del campo de coste "Sábana" del MPP. Hasta 3 letras = palabra completa; el resto, subcadena.</summary>
    public string[] SabanaAliasKeywords { get; set; } = ["sabana"];
    /// <summary>Palabras que, si aparecen en el alias, lo convierten en el campo de variación (y lo excluyen de Sábana). Mismas reglas de comparación.</summary>
    public string[] SabanaVarianceKeywords { get; set; } = ["variac", "vs", "respecto"];

    public void Validate()
    {
        if (!string.IsNullOrWhiteSpace(DataverseMetadata.ProjectSabanaAmountAttribute) && (SabanaAliasKeywords is null || SabanaAliasKeywords.All(string.IsNullOrWhiteSpace)))
            throw new InvalidOperationException("CalendarImport.SabanaAliasKeywords no puede estar vacía si DataverseMetadata.ProjectSabanaAmountAttribute está informado.");
        SabanaVarianceKeywords ??= [];
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var mapping in CalendarTemplates)
        {
            var fp = mapping.Fingerprint?.Trim() ?? string.Empty;
            if (fp.Length != 64 || !fp.All(Uri.IsHexDigit))
                throw new InvalidOperationException($"CalendarImport.CalendarTemplates: fingerprint '{mapping.Fingerprint}' no válido (se esperan 64 caracteres hexadecimales).");
            if (string.IsNullOrWhiteSpace(mapping.Name) && mapping.Id is null)
                throw new InvalidOperationException($"CalendarImport.CalendarTemplates: el fingerprint {fp} requiere Name o Id.");
            if (!seen.Add(fp))
                throw new InvalidOperationException($"CalendarImport.CalendarTemplates: fingerprint {fp} duplicado.");
        }
        if (!new[] { ModeExpand, ModeFail, ModeSkipWithWarning }.Contains(RecurringExceptionsMode, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.RecurringExceptionsMode '{RecurringExceptionsMode}' no válido. Valores: {ModeExpand}, {ModeFail}, {ModeSkipWithWarning}.");
        _ = Calendars.LaborAdjustGranularity.Normalize(LaborAdjustGranularity);
        if (!new[] { Calendars.LongLeafTaskPolicy.Stop, Calendars.LongLeafTaskPolicy.Split }.Contains(LongLeafTaskPolicy, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.LongLeafTaskPolicy '{LongLeafTaskPolicy}' no válido. Valores: Stop, Split.");
        if (!new[] { Calendars.UnmetLinkPolicy.Keep, Calendars.UnmetLinkPolicy.SkipIfSuccessorCompleted }.Contains(UnmetLinkPolicy, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.UnmetLinkPolicy '{UnmetLinkPolicy}' no válido. Valores: Keep, SkipIfSuccessorCompleted.");
        if (!new[] { Calendars.UnmetLinkLagPolicy.Keep, Calendars.UnmetLinkLagPolicy.AdjustToMppDates }.Contains(UnmetLinkLagPolicy, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.UnmetLinkLagPolicy '{UnmetLinkLagPolicy}' no válido. Valores: Keep, AdjustToMppDates.");
        if (!new[] { Calendars.ManyLinksPolicy.Stop, Calendars.ManyLinksPolicy.Bridge }.Contains(ManyLinksPolicy, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.ManyLinksPolicy '{ManyLinksPolicy}' no válido. Valores: Stop, Bridge.");
        if (!new[] { Calendars.ProjectCalendarSource.ProjectCalendar, Calendars.ProjectCalendarSource.DominantResourceBase }.Contains(ProjectCalendarSource, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.ProjectCalendarSource '{ProjectCalendarSource}' no válido. Valores: ProjectCalendar, DominantResourceBase.");
        if (!new[] { Calendars.DurationByDatesPolicy.Off, Calendars.DurationByDatesPolicy.Adjust }.Contains(DurationByDatesPolicy, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException($"CalendarImport.DurationByDatesPolicy '{DurationByDatesPolicy}' no válido. Valores: Off, Adjust.");
        if (DurationByDatesMinDiffDays < 0) throw new InvalidOperationException("CalendarImport.DurationByDatesMinDiffDays debe ser >= 0.");
        if (DurationByDatesMinDiffPercent < 0) throw new InvalidOperationException("CalendarImport.DurationByDatesMinDiffPercent debe ser >= 0.");
        if (TaskMaxCount is < 1) throw new InvalidOperationException("CalendarImport.TaskMaxCount debe ser >= 1.");
        if (DependencyMaxCount is < 1) throw new InvalidOperationException("CalendarImport.DependencyMaxCount debe ser >= 1.");
        if (OperationTimeoutSeconds < 10) throw new InvalidOperationException("CalendarImport.OperationTimeoutSeconds debe ser >= 10.");
        if (OperationSetTimeoutSeconds < 10) throw new InvalidOperationException("CalendarImport.OperationSetTimeoutSeconds debe ser >= 10.");
        foreach (var key in new[] { "FinishToFinish", "FinishToStart", "StartToFinish", "StartToStart" })
            if (!DependencyLinkTypeValues.ContainsKey(key)) throw new InvalidOperationException($"CalendarImport.DependencyLinkTypeValues no contiene '{key}'.");
        if (string.IsNullOrWhiteSpace(DependencyLinkTypeAttribute) || string.IsNullOrWhiteSpace(DependencyLagAttribute))
            throw new InvalidOperationException("CalendarImport.DependencyLinkTypeAttribute y DependencyLagAttribute no pueden estar vacíos.");
        if (TaskBatchSize is < 1 or > 200) throw new InvalidOperationException("CalendarImport.TaskBatchSize debe estar entre 1 y 200.");
        if (TaskReadbackTimeoutSeconds < 0) throw new InvalidOperationException("CalendarImport.TaskReadbackTimeoutSeconds debe ser >= 0.");
        if (MaxExpandedOccurrencesPerRule < 1)
            throw new InvalidOperationException("CalendarImport.MaxExpandedOccurrencesPerRule debe ser >= 1.");
        if (ProjectCalendarMaxRetries < 1)
            throw new InvalidOperationException("CalendarImport.ProjectCalendarMaxRetries debe ser >= 1.");
        if (ProjectCalendarInitialDelaySeconds < 0)
            throw new InvalidOperationException("CalendarImport.ProjectCalendarInitialDelaySeconds debe ser >= 0.");
        ValidateBoundary(RecurrenceExpansionStart, "ProjectStart", nameof(RecurrenceExpansionStart));
        ValidateBoundary(RecurrenceExpansionEnd, "ProjectFinish", nameof(RecurrenceExpansionEnd));
    }

    private static void ValidateBoundary(string value, string keyword, string name)
    {
        if (!value.Equals(keyword, StringComparison.OrdinalIgnoreCase) && !DateOnly.TryParseExact(value, "yyyy-MM-dd", out _))
            throw new InvalidOperationException($"CalendarImport.{name} debe ser '{keyword}' o una fecha yyyy-MM-dd.");
    }
}
