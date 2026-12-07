using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace ProjectOpsExcelImporter.Calendars;

// Fase [LaborCosts] (--labor-costs true), pasos 1-2: planificación sin Dataverse de los perfiles de tarifa (axz_mppcostrate) y de los precios por año.
// Un perfil es la serie normalizada (fecha efectiva, tarifa estándar) de la tabla de tarifas que usan las asignaciones de un recurso Work.

public sealed record LaborRateStep(DateOnly? From, decimal Rate);

public sealed record LaborProfile(string Name, string Hash, IReadOnlyList<LaborRateStep> Series, IReadOnlyList<MppResource> Resources, IReadOnlyDictionary<int, decimal> PriceByYear);

public sealed record LaborCostPlan(
    IReadOnlyList<LaborProfile> Profiles, IReadOnlyList<int> Years, IReadOnlyList<MppResource> ZeroRateResources, IReadOnlyList<string> Warnings,
    IReadOnlyDictionary<int, LaborProfile> ProfileByResource, IReadOnlyList<MppResource>? NegativeRateResources = null)
{
    /// <summary>Recursos Work con alguna tarifa negativa: sin perfil ni líneas de precio; su coste MPP lo absorbe --labor-adjust.</summary>
    public IReadOnlyList<MppResource> Negative => NegativeRateResources ?? [];
}

public static class LaborCostPlanner
{
    public static LaborCostPlan Build(MppProject project)
    {
        var warnings = new List<string>();
        var workResources = project.Resources.Where(r => !r.IsNull && string.Equals(r.Type, "Work", StringComparison.OrdinalIgnoreCase)).GroupBy(r => r.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var assignments = project.ResourceAssignments.Where(a => a.ResourceUniqueId is { } u && workResources.ContainsKey(u)).ToList();
        var used = assignments.GroupBy(a => a.OriginalUniqueId ?? a.UniqueId).Select(g => g.First()).ToList();

        var years = new List<int>();
        var starts = used.Select(a => a.Start).OfType<DateTime>().ToList();
        var finishes = used.Select(a => a.Finish).OfType<DateTime>().ToList();
        if (starts.Count > 0 && finishes.Count > 0)
            for (var y = starts.Min().Year; y <= Math.Max(finishes.Max().Year, starts.Min().Year); y++) years.Add(y);

        var entriesByResourceTable = project.ResourceRateTables.GroupBy(e => (e.ResourceUniqueId, Table: e.RateTable.ToUpperInvariant())).ToDictionary(g => g.Key, g => g.OrderBy(e => e.EntryIndex).ToList());
        var zero = new List<MppResource>();
        var negative = new List<MppResource>();
        var seriesByResource = new Dictionary<int, (List<LaborRateStep> Series, MppResource Resource)>();
        foreach (var group in used.GroupBy(a => a.ResourceUniqueId!.Value).OrderBy(g => workResources[g.Key].Id))
        {
            var resource = workResources[group.Key];
            var tables = group.Select(a => string.IsNullOrWhiteSpace(a.CostRateTable) ? "A" : a.CostRateTable!.ToUpperInvariant()).GroupBy(t => t).OrderByDescending(g => g.Count()).ToList();
            var table = tables[0].Key;
            if (tables.Count > 1) warnings.Add($"Resource {resource.UniqueId} '{resource.Name}' uses several cost rate tables ({string.Join(", ", tables.Select(t => t.Key))}); the most used ({table}) is taken.");
            if (table != "A") warnings.Add($"Resource {resource.UniqueId} '{resource.Name}' uses cost rate table {table} (not A).");
            if (!entriesByResourceTable.TryGetValue((resource.UniqueId, table), out var entries) || entries.All(e => !e.TableIsPopulated) || entries.All(e => e.StandardRate == 0m))
            {
                zero.Add(resource);
                continue;
            }
            if (entries.Any(e => e.TableIsPopulated && e.StandardRate < 0m))
            {
                negative.Add(resource);
                continue;
            }
            if (entries.Any(e => e.OvertimeRate != 0m || e.CostPerUse != 0m))
                warnings.Add($"Resource {resource.UniqueId} '{resource.Name}' table {table}: overtime rate or cost per use is not 0 (not imported).");

            var series = new List<LaborRateStep>();
            for (var i = 0; i < entries.Count; i++)
            {
                var e = entries[i];
                var from = i == 0 || e.EffectiveFromIsOpen || e.EffectiveFrom is null ? (DateOnly?)null : DateOnly.FromDateTime(e.EffectiveFrom.Value);
                if (from is { } f && (f.Month != 1 || f.Day != 1))
                    warnings.Add($"Resource {resource.UniqueId} '{resource.Name}' table {table}: the rate step starting {f:yyyy-MM-dd} does not start on 1 January.");
                series.Add(new LaborRateStep(from, Math.Round(e.StandardRate, 2, MidpointRounding.AwayFromZero)));
            }
            seriesByResource[resource.UniqueId] = (series, resource);
        }

        var profiles = new List<LaborProfile>();
        var profileByResource = new Dictionary<int, LaborProfile>();
        foreach (var g in seriesByResource.Values.GroupBy(v => Canonical(v.Series)).OrderBy(g => g.Min(v => v.Resource.Id)))
        {
            var series = g.First().Series;
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(g.Key)));
            var es = CultureInfo.GetCultureInfo("es-ES");
            var name = $"MPP {series.Min(s => s.Rate).ToString("0.00", es)}-{series.Max(s => s.Rate).ToString("0.00", es)} #{hash[..8]}";
            var prices = years.ToDictionary(y => y, y => PriceOn(series, y));
            var profile = new LaborProfile(name, hash, series, g.Select(v => v.Resource).ToList(), prices);
            profiles.Add(profile);
            foreach (var v in g) profileByResource[v.Resource.UniqueId] = profile;
        }
        return new LaborCostPlan(profiles, years, zero, warnings, profileByResource, negative);
    }

    /// <summary>Tarifa vigente el 1 de enero del año: la del último tramo cuya fecha efectiva es anterior o igual (el primer tramo, de inicio abierto, vale desde siempre).</summary>
    public static decimal PriceOn(IReadOnlyList<LaborRateStep> series, int year)
    {
        var day = new DateOnly(year, 1, 1);
        return series.Last(s => s.From is null || s.From <= day).Rate;
    }

    public static string Canonical(IEnumerable<LaborRateStep> series)
        => string.Join(";", series.Select(s => $"{(s.From is { } f ? f.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "open")}={s.Rate.ToString("0.00", CultureInfo.InvariantCulture)}"));

    public static void Print(LaborCostPlan plan, TextWriter output)
    {
        var inv = CultureInfo.InvariantCulture;
        output.WriteLine();
        output.WriteLine("[LaborCosts] Plan (offline, nothing is created): rate profiles (axz_mppcostrate) and cost price per year");
        output.WriteLine($"      Years needed          : {(plan.Years.Count == 0 ? "-" : $"{plan.Years[0]}-{plan.Years[^1]} ({plan.Years.Count})")}");
        output.WriteLine($"      Profiles              : {plan.Profiles.Count} (for {plan.ProfileByResource.Count} Work resources)");
        output.WriteLine($"      Without profile (0)   : {plan.ZeroRateResources.Count} Work resources with all rates at 0");
        output.WriteLine($"      Negative rate         : {plan.Negative.Count} Work resources without profile (cost via adjustment)");
        foreach (var p in plan.Profiles)
        {
            output.WriteLine();
            output.WriteLine($"      Profile {p.Name}");
            output.WriteLine($"         hash     : {p.Hash}");
            output.WriteLine($"         series   : {Canonical(p.Series)}");
            output.WriteLine($"         resources: {p.Resources.Count} ({string.Join(", ", p.Resources.Take(6).Select(r => r.Name))}{(p.Resources.Count > 6 ? ", ..." : string.Empty)})");
            output.WriteLine($"         price/h  : {string.Join("  ", p.PriceByYear.OrderBy(k => k.Key).Select(k => $"{k.Key}={k.Value.ToString("0.00", inv)}"))}");
        }
        if (plan.ZeroRateResources.Count > 0)
        {
            output.WriteLine();
            output.WriteLine($"      Resources without profile: {string.Join(", ", plan.ZeroRateResources.Select(r => $"{r.UniqueId} {r.Name}"))}");
        }
        foreach (var w in plan.Warnings) output.WriteLine($"      WARNING: {w}");
        output.WriteLine($"      Price lists needed: {string.Join(", ", plan.Years.Select(y => $"MPP Coste {y}"))}; price lines: {plan.Profiles.Count * plan.Years.Count}");
    }

    public sealed record LaborValidationRow(
        MppResourceAssignment Assignment, string Resource, decimal MppCost, decimal PlanCost, bool NoTimephased, decimal PlanActual, decimal PlanRemaining)
    {
        public decimal Difference => PlanCost - MppCost;
        public decimal ActualDifference => PlanActual - (Assignment.ActualCost ?? 0m);
        public decimal RemainingDifference => PlanRemaining - (Assignment.RemainingCost ?? 0m);

        /// <summary>Motivo si la diferencia (> 0,01) no se explica por horas x tarifa; null si es reproducible.</summary>
        public string? NotReproducible
        {
            get
            {
                if (Math.Abs(Difference) <= 0.01m) return null;
                if (Assignment.OverrideRate is { } o && o != 0m) return $"manual rate (OverrideRate {o.ToString("0.00", CultureInfo.InvariantCulture)})";
                if (!string.IsNullOrWhiteSpace(Assignment.RateSource) && !Assignment.RateSource.Equals("Resource", StringComparison.OrdinalIgnoreCase)) return $"rate source {Assignment.RateSource}";
                if (!string.IsNullOrWhiteSpace(Assignment.CostRateTable) && !Assignment.CostRateTable.Equals("A", StringComparison.OrdinalIgnoreCase)) return $"cost rate table {Assignment.CostRateTable}";
                var a = Math.Abs(ActualDifference) > 0.01m;
                var r = Math.Abs(RemainingDifference) > 0.01m;
                if (r && !a) return $"RemainingCost does not match hours x rate (diff {RemainingDifference.ToString("0.00", CultureInfo.InvariantCulture)}); ActualCost matches: cost entered by hand or another MPP rule";
                if (a && !r) return $"ActualCost does not match hours x rate (diff {ActualDifference.ToString("0.00", CultureInfo.InvariantCulture)}); RemainingCost matches: actual cost entered by hand or another MPP rule";
                return null;
            }
        }
    }

    /// <summary>
    /// Validación offline: coste esperado de cada asignación Work = horas de cada segmento (ActualRegularWork + RemainingRegularWork, minutos / 60) x precio
    /// del perfil en el año del segmento (un segmento que cruza de año se reparte por el calendario, como en materiales), frente al Cost del MPP.
    /// Sin escala de tiempo se reparte el Work de la asignación entre su inicio y su fin.
    /// </summary>
    public static List<LaborValidationRow> Validate(MppProject project, LaborCostPlan plan, ProjectWorkingTime workingTime)
    {
        var resources = project.Resources.Where(r => !r.IsNull && string.Equals(r.Type, "Work", StringComparison.OrdinalIgnoreCase)).GroupBy(r => r.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var rows = new List<LaborValidationRow>();
        foreach (var group in project.ResourceAssignments.GroupBy(a => a.OriginalUniqueId ?? a.UniqueId).OrderBy(g => g.Key))
        {
            var a = group.First();
            if (a.ResourceUniqueId is not { } uid || !resources.TryGetValue(uid, out var resource)) continue;
            if (plan.Negative.Any(n => n.UniqueId == uid)) continue;      // coste vía ajuste: no se valida contra un perfil
            var segments = a.Timephased.Where(kv => kv.Key.Contains("Regular", StringComparison.OrdinalIgnoreCase)).SelectMany(kv => kv.Value).Where(s => s.Minutes > 0m).ToList();
            var noTimephased = segments.Count == 0;
            if (noTimephased && a.WorkHours is > 0m && a.Start is { } start && a.Finish is { } finish) segments.Add(new MppTimephasedSegment(start, finish, a.WorkHours.Value * 60m));
            decimal expectedActual = 0m, expectedRemaining = 0m;
            if (plan.ProfileByResource.TryGetValue(resource.UniqueId, out var profile))
                foreach (var kv in a.Timephased.Where(kv => kv.Key.Contains("Regular", StringComparison.OrdinalIgnoreCase)))
                    foreach (var segment in kv.Value.Where(s => s.Minutes > 0m))
                        foreach (var piece in MaterialPlanner.SplitSegment(segment, workingTime))
                        {
                            var amount = piece.Units * PriceOn(profile.Series, piece.Date.Year);
                            if (kv.Key.Contains("Actual", StringComparison.OrdinalIgnoreCase)) expectedActual += amount; else expectedRemaining += amount;
                        }
            if (noTimephased && plan.ProfileByResource.TryGetValue(resource.UniqueId, out var spreadProfile))
                foreach (var segment in segments)
                    foreach (var piece in MaterialPlanner.SplitSegment(segment, workingTime))
                        expectedRemaining += piece.Units * PriceOn(spreadProfile.Series, piece.Date.Year);
            rows.Add(new LaborValidationRow(
                a, resource.Name ?? string.Empty, a.Cost ?? 0m, Math.Round(expectedActual + expectedRemaining, 2, MidpointRounding.AwayFromZero), noTimephased,
                Math.Round(expectedActual, 2, MidpointRounding.AwayFromZero), Math.Round(expectedRemaining, 2, MidpointRounding.AwayFromZero)));
        }
        return rows;
    }

    public static void PrintValidation(IReadOnlyList<LaborValidationRow> rows, TextWriter output)
    {
        var inv = CultureInfo.InvariantCulture;
        var different = rows.Where(r => Math.Abs(r.Difference) > 0.01m).ToList();
        output.WriteLine();
        output.WriteLine("[LaborCosts] Offline validation: expected cost (timephased hours x profile price of the year) vs MPP assignment Cost (no Dataverse)");
        output.WriteLine($"      Work assignments      : {rows.Count} ({rows.Count(r => r.NoTimephased)} without timephased: Work spread between start and finish)");
        output.WriteLine($"      MPP total             : {rows.Sum(r => r.MppCost).ToString("0.00", inv)}");
        output.WriteLine($"      Plan total            : {rows.Sum(r => r.PlanCost).ToString("0.00", inv)}");
        output.WriteLine($"      Difference            : {(rows.Sum(r => r.PlanCost) - rows.Sum(r => r.MppCost)).ToString("0.00", inv)}");
        output.WriteLine($"      With difference > 0.01: {different.Count}");
        foreach (var r in different.OrderByDescending(r => Math.Abs(r.Difference)).Take(10))
            output.WriteLine($"         assignment {r.Assignment.UniqueId,-7} {Cut(r.Resource, 30),-30} task {r.Assignment.TaskUniqueId,-6} {Cut(r.Assignment.TaskName, 30),-30} MPP {r.MppCost.ToString("0.00", inv),10}  plan {r.PlanCost.ToString("0.00", inv),10}  diff {r.Difference.ToString("0.00", inv),10}{(r.NoTimephased ? "  (no timephased)" : string.Empty)}");
    }

    /// <summary>Categoría "Diferencia MPP no reproducible": asignaciones cuya diferencia no sale de horas x tarifa (coste introducido a mano, otra tarifa u otra regla).</summary>
    public static void PrintNotReproducible(IReadOnlyList<LaborValidationRow> rows, TextWriter output)
    {
        var list = rows.Where(r => r.NotReproducible is not null).OrderByDescending(r => Math.Abs(r.Difference)).ToList();
        output.WriteLine();
        output.WriteLine("[LaborCosts] MPP difference not reproducible (not explained by hours x rate)");
        output.WriteLine($"      Assignments           : {list.Count} (sum of differences {list.Sum(r => r.Difference).ToString("0.00", CultureInfo.InvariantCulture)})");
        foreach (var r in list)
            output.WriteLine($"         assignment {r.Assignment.UniqueId,-7} {Cut(r.Resource, 30),-30} diff {r.Difference.ToString("0.00", CultureInfo.InvariantCulture),8}: {r.NotReproducible}");
    }

    /// <summary>Categoría "Tarifa negativa (coste vía ajuste)": recursos Work sin perfil cuyo coste MPP lo corrige --labor-adjust en la tarea.</summary>
    public static void PrintNegative(LaborCostPlan plan, MppProject project, TextWriter output)
    {
        if (plan.Negative.Count == 0) return;
        var inv = CultureInfo.InvariantCulture;
        var tasksByUid = project.Tasks.GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        output.WriteLine();
        output.WriteLine("[LaborCosts] Negative rate (cost via adjustment): no profile and no price lines; the team member is created without profile (cost 0 in PO)");
        foreach (var r in plan.Negative)
        {
            var own = project.ResourceAssignments.Where(a => a.ResourceUniqueId == r.UniqueId).GroupBy(a => a.OriginalUniqueId ?? a.UniqueId).Select(g => g.First()).ToList();
            var tasks = own.Where(a => a.TaskUniqueId is not null).Select(a => LaborCostMath.Root(tasksByUid, a.TaskUniqueId!.Value)).Distinct().Count();
            output.WriteLine($"      Resource {r.UniqueId} '{r.Name}': assignments {own.Count}, tasks {tasks}, hours {own.Sum(a => a.WorkHours ?? 0m).ToString("0.##", inv)}, MPP cost {own.Sum(a => a.Cost ?? 0m).ToString("0.00", inv)}");
            foreach (var a in own.OrderByDescending(a => Math.Abs(a.Cost ?? 0m)).Take(10))
                output.WriteLine($"         assignment {a.UniqueId,-7} task {a.TaskUniqueId,-6} {Cut(a.TaskName, 40),-40} hours {(a.WorkHours ?? 0m).ToString("0.##", inv),8}  MPP cost {(a.Cost ?? 0m).ToString("0.00", inv),14}");
        }
    }

    private static string Cut(string? text, int length) => (text ?? string.Empty).Length <= length ? text ?? string.Empty : text![..(length - 3)] + "...";
}
