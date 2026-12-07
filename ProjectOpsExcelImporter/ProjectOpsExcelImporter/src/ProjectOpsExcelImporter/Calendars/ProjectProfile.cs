using System.Globalization;
using System.Text;
using System.Text.Json;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Comando offline "profile": una fila por JSON de MppReader (perfil.csv) y un resumen de horarios (fingerprints.csv). No conecta a Dataverse.</summary>
public static class ProjectProfileCommand
{
    private static readonly CultureInfo Es = new("es-ES");
    private const string Sep = ";";

    private static readonly string[] Columns =
    [
        "Fichero", "Proyecto", "Inicio", "Fin", "StatusDate", "PctCompletado",
        "Tareas", "Hojas", "Resumenes", "Dependencias", "RecursosWork", "RecursosMaterial", "Asignaciones", "AsignacionesMaterial",
        "ViolacionesLimites", "TareasHojaMas1250", "CalendarioProyecto", "FingerprintProyecto",
        "CalendarioDominante", "FingerprintDominante", "PctHorasDominante", "NumCalendariosEfectivos", "HorasConCalendarioProyecto",
        "RecursosConExcepcionesPropias", "RecursosConSemanasPropias", "TareasConCalendarioPropio",
        "Restricciones", "RestriccionesPorTipo", "AsignacionesUnidadesMenor100",
        "DivididasProgress", "DivididasActualGap", "DivididasManual", "Estado", "Motivos"
    ];

    private sealed record CalendarInfo(int UniqueId, string Name, string? Fingerprint, string? Pattern);

    private sealed class FingerprintUse(string pattern, string example)
    {
        public string Pattern { get; } = pattern;
        public string Example { get; } = example;
        public HashSet<string> Names { get; } = [];
        public int Dominant { get; set; }
        public int Project { get; set; }
    }

    public static int Run(string inputDir, string outCsv)
    {
        if (!Directory.Exists(inputDir)) throw new ArgumentException($"La carpeta de entrada no existe: {inputDir}");
        var files = Directory.GetFiles(inputDir, "*.json").Where(f => !Path.GetFileName(f).Contains("schema", StringComparison.OrdinalIgnoreCase))
            .OrderBy(f => f, StringComparer.OrdinalIgnoreCase).ToList();
        var rows = new List<string[]>();
        var fingerprints = new Dictionary<string, FingerprintUse>(StringComparer.OrdinalIgnoreCase);

        foreach (var file in files)
        {
            var row = new string[Columns.Length];
            Array.Fill(row, string.Empty);
            row[0] = Path.GetFileName(file);
            try { ProfileFile(file, row, fingerprints); }
            catch (Exception ex)
            {
                var name = row[0];
                Array.Fill(row, string.Empty);
                row[0] = name;
                row[Array.IndexOf(Columns, "Estado")] = "Error";
                row[Array.IndexOf(Columns, "Motivos")] = ex.Message.Replace("\r", " ").Replace("\n", " ");
            }
            rows.Add(row);
        }

        var outFull = Path.GetFullPath(outCsv);
        Directory.CreateDirectory(Path.GetDirectoryName(outFull)!);
        WriteCsv(outFull, Columns, rows);
        var fpPath = Path.Combine(Path.GetDirectoryName(outFull)!, "fingerprints.csv");
        var fpRows = fingerprints.OrderByDescending(f => f.Value.Dominant).ThenByDescending(f => f.Value.Project)
            .Select(f => new[] { f.Key, f.Value.Pattern, string.Join(" | ", f.Value.Names.OrderBy(n => n)), f.Value.Dominant.ToString(), f.Value.Project.ToString(), f.Value.Example }).ToList();
        WriteCsv(fpPath, ["Fingerprint", "Horario", "NombresCalendario", "ProyectosComoDominante", "ProyectosComoCalendarioProyecto", "EjemploFichero"], fpRows);

        var estado = Array.IndexOf(Columns, "Estado");
        Console.WriteLine($"Perfil: {rows.Count} proyecto(s) -> {outFull}");
        Console.WriteLine($"Fingerprints: {fpRows.Count} -> {fpPath}");
        foreach (var g in rows.GroupBy(r => r[estado]).OrderBy(g => g.Key)) Console.WriteLine($"  {g.Key,-10}: {g.Count()}");
        return rows.Any(r => r[estado] == "Error") ? ImportExitCodes.Functional : ImportExitCodes.Ok;
    }

    private static void ProfileFile(string file, string[] row, Dictionary<string, FingerprintUse> fingerprints)
    {
        var json = File.ReadAllText(file);
        var project = MppProjectReader.Parse(json);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var extra = Extra.Read(root);
        string C(string name) => row[Array.IndexOf(Columns, name)];
        void Set(string name, object? value) => row[Array.IndexOf(Columns, name)] = Format(value);

        var settings = new CalendarImportSettings { ImportTasks = true, ImportDependencies = true, ImportResources = true };
        var rules = settings.DurationRules;
        var tasks = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).ToList();
        var leaves = tasks.Where(t => !t.IsSummary).ToList();
        var resourcesByUid = project.Resources.Where(r => !r.IsNull).ToDictionary(r => r.UniqueId);
        var workResources = project.Resources.Where(r => !r.IsNull && r.Type == ResourceImportPlanner.WorkType).ToList();
        var materialUids = EffectiveCalendarAnalyzer.NonWorkResourceUniqueIds(project);
        var assignments = project.ResourceAssignments.Where(a => !a.TaskMissing && !a.ResourceMissing).ToList();

        Set("Fichero", Path.GetFileName(file));
        Set("Proyecto", project.Title);
        Set("Inicio", project.StartDate);
        Set("Fin", project.FinishDate);
        Set("StatusDate", extra.StatusDate);
        Set("PctCompletado", extra.ProjectPercent);
        Set("Tareas", tasks.Count);
        Set("Hojas", leaves.Count);
        Set("Resumenes", tasks.Count - leaves.Count);
        Set("Dependencias", project.Dependencies.Count);
        Set("RecursosWork", workResources.Count);
        Set("RecursosMaterial", materialUids.Count);
        Set("Asignaciones", assignments.Count);
        Set("AsignacionesMaterial", assignments.Count(a => a.ResourceUniqueId is { } r && materialUids.Contains(r)));

        var violations = PlatformLimits.Validate(project, settings);
        Set("ViolacionesLimites", violations.Count == 0 ? string.Empty : $"{violations.Count}: " + string.Join("; ", violations.GroupBy(v => v.Rule).Select(g => $"{g.Key}={g.Count()}")));
        Set("TareasHojaMas1250", leaves.Count(t => SafeDays(t, rules) > PlatformLimits.MaxLeafTaskDays));

        // Calendarios: por UniqueId; el fingerprint es el del horario semanal base (el mismo que usa la importación).
        var calendars = new Dictionary<int, CalendarInfo>();
        CalendarInfo Cal(int uid)
        {
            if (calendars.TryGetValue(uid, out var known)) return known;
            var mpp = project.Calendars.FirstOrDefault(c => c.UniqueId == uid);
            CalendarInfo info;
            if (mpp is null) info = new CalendarInfo(uid, $"(calendario {uid} no encontrado)", null, null);
            else
            {
                try { var n = MppCalendarNormalizer.NormalizeBase(mpp); info = new CalendarInfo(uid, mpp.Name, n.Fingerprint, n.DisplayPattern); }
                catch (Exception) { info = new CalendarInfo(uid, mpp.Name, null, null); }
            }
            return calendars[uid] = info;
        }
        var projectCalendar = Cal(MppCalendarResolver.Resolve(project).UniqueId);
        Set("CalendarioProyecto", projectCalendar.Name);
        Set("FingerprintProyecto", projectCalendar.Fingerprint);

        // Calendario efectivo de cada hoja, ponderado por horas de trabajo (Work): EffectiveCalendarAnalyzer (el mismo que usa import).
        var analysis = EffectiveCalendarAnalyzer.Analyze(project);
        var hoursByCalendar = analysis.HoursByCalendar;
        CalendarInfo? dominant = null;
        var dominantPct = analysis.DominantPercent;
        if (analysis.DominantUniqueId is { } dominantUid)
        {
            dominant = Cal(dominantUid);
            Set("CalendarioDominante", dominant.Name);
            Set("FingerprintDominante", dominant.Fingerprint);
            Set("PctHorasDominante", dominantPct);
        }
        Set("NumCalendariosEfectivos", hoursByCalendar.Count);
        Set("HorasConCalendarioProyecto", Math.Round(hoursByCalendar.GetValueOrDefault(projectCalendar.UniqueId), 1));

        Set("RecursosConExcepcionesPropias", workResources.Count(r => extra.ResourcesWithExceptions.Contains(r.UniqueId)));
        Set("RecursosConSemanasPropias", workResources.Count(r => extra.ResourcesWithWorkWeeks.Contains(r.UniqueId)));
        Set("TareasConCalendarioPropio", tasks.Count(t => t.CalendarUniqueId is not null));

        var constraints = tasks.Select(t => extra.TaskConstraint.GetValueOrDefault(t.UniqueId))
            .Where(c => !string.IsNullOrEmpty(c) && !c.Equals("AsSoonAsPossible", StringComparison.OrdinalIgnoreCase)).ToList();
        Set("Restricciones", constraints.Count);
        Set("RestriccionesPorTipo", string.Join("; ", constraints.GroupBy(c => c!).OrderByDescending(g => g.Count()).ThenBy(g => g.Key).Select(g => $"{g.Key}={g.Count()}")));
        Set("AsignacionesUnidadesMenor100", assignments.Count(a => a.ResourceUniqueId is { } r && !materialUids.Contains(r) && extra.AssignmentUnits.TryGetValue(a.UniqueId, out var u) && u < 100m));

        var splitLeaves = leaves.Where(t => t.IsSplit).ToList();
        var progress = splitLeaves.Count(t => t.SplitReason == "Progress");
        var gap = splitLeaves.Count(t => t.SplitReason == "ActualGap");
        var manual = splitLeaves.Count - progress - gap;                              // sin motivo (JSON antiguo) = Manual
        Set("DivididasProgress", progress);
        Set("DivididasActualGap", gap);
        Set("DivididasManual", manual);

        var reasons = new List<string>();
        string state;
        if (violations.Count > 0)
        {
            state = "Bloqueado";
            reasons.AddRange(violations.Select(PlatformLimits.Format));
        }
        else
        {
            if (dominant is not null && dominantPct < 80m) reasons.Add($"Calendario dominante con solo {dominantPct.ToString("0.0", Es)}% de las horas");
            if (dominant is not null && dominant.UniqueId != projectCalendar.UniqueId) reasons.Add($"Calendario del proyecto ({projectCalendar.Name}) distinto del dominante ({dominant.Name})");
            if (manual > 0) reasons.Add($"{manual} tarea(s) hoja divididas manualmente");
            if (constraints.Count > 0) reasons.Add($"{constraints.Count} tarea(s) con restricciones");
            if (materialUids.Count > 0 || C("AsignacionesMaterial") != "0") reasons.Add($"Recursos Material ({materialUids.Count}) / asignaciones Material ({C("AsignacionesMaterial")})");
            state = reasons.Count > 0 ? "Revisar" : "Listo";
        }
        Set("Estado", state);
        Set("Motivos", string.Join(" | ", reasons));

        // fingerprints.csv: solo horarios del calendario del proyecto y del dominante.
        void Use(CalendarInfo cal, bool isDominant)
        {
            if (cal.Fingerprint is null) return;
            if (!fingerprints.TryGetValue(cal.Fingerprint, out var entry)) fingerprints[cal.Fingerprint] = entry = new FingerprintUse(cal.Pattern ?? string.Empty, Path.GetFileName(file));
            entry.Names.Add(cal.Name);
            if (isDominant) entry.Dominant++; else entry.Project++;
        }
        Use(projectCalendar, false);
        if (dominant is not null) Use(dominant, true);
    }

    private static decimal? SafeDays(MppTask task, TaskDurationRules rules)
    {
        try { return TaskImportPlanner.ToDays(task, rules); }
        catch (CalendarImportException) { return null; }
    }

    private static string Format(object? value) => value switch
    {
        null => string.Empty,
        DateTime d => d.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
        decimal m => m.ToString("0.0", Es),
        double f => f.ToString("0.0", Es),
        _ => value.ToString() ?? string.Empty
    };

    private static void WriteCsv(string path, IReadOnlyList<string> header, IEnumerable<string[]> rows)
    {
        static string Escape(string s) => s.IndexOfAny([';', '"', '\n', '\r']) >= 0 ? "\"" + s.Replace("\"", "\"\"") + "\"" : s;
        var sb = new StringBuilder();
        sb.AppendLine(string.Join(Sep, header.Select(Escape)));
        foreach (var r in rows) sb.AppendLine(string.Join(Sep, r.Select(Escape)));
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
    }

    /// <summary>Campos del JSON que el modelo del importador no lee (calendarios de recurso/tarea, restricciones, unidades, StatusDate).</summary>
    private sealed class Extra
    {
        public DateTime? StatusDate;
        public decimal? ProjectPercent;
        public Dictionary<int, string?> TaskConstraint = new();
        public HashSet<int> ResourcesWithExceptions = [];
        public HashSet<int> ResourcesWithWorkWeeks = [];
        public Dictionary<int, decimal> AssignmentUnits = new();

        public static Extra Read(JsonElement root)
        {
            var x = new Extra();
            if (root.TryGetProperty("Project", out var p) && p.TryGetProperty("StatusDate", out var sd) && sd.ValueKind == JsonValueKind.String
                && DateTime.TryParse(sd.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var status)) x.StatusDate = status;
            foreach (var t in Items(root, "Tasks"))
            {
                if (Int(t, "UniqueId") is not { } uid) continue;
                if (Bool(t, "IsProjectSummaryTask")) x.ProjectPercent = Num(t, "PercentComplete");
                x.TaskConstraint[uid] = t.TryGetProperty("ConstraintType", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null;
            }
            foreach (var r in Items(root, "Resources"))
            {
                if (Int(r, "UniqueId") is not { } uid) continue;
                if (Bool(r, "HasOwnExceptions")) x.ResourcesWithExceptions.Add(uid);
                if (Bool(r, "HasOwnWorkWeeks")) x.ResourcesWithWorkWeeks.Add(uid);
            }
            foreach (var a in Items(root, "ResourceAssignments"))
                if (Int(a, "UniqueId") is { } uid && Num(a, "Units") is { } units) x.AssignmentUnits[uid] = units;
            return x;
        }

        private static IEnumerable<JsonElement> Items(JsonElement root, string name)
            => root.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array ? a.EnumerateArray() : [];

        private static int? Int(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i) ? i : null;

        private static bool Bool(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

        private static decimal? Num(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var d) ? d : null;
    }
}
