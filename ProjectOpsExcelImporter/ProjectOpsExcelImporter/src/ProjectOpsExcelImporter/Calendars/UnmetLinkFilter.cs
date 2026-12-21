namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Política para vínculos que no se cumplen por fechas en el MPP: Keep (por defecto) o SkipIfSuccessorCompleted.</summary>
public static class UnmetLinkPolicy
{
    public const string Keep = "Keep";
    public const string SkipIfSuccessorCompleted = "SkipIfSuccessorCompleted";
}

/// <summary>
/// Política del retardo de los vínculos no cumplidos en el MPP cuya sucesora no ha empezado (PercentComplete = 0):
/// Keep envía el retardo del MPP; AdjustToMppDates (por defecto) envía el tiempo laborable real entre las fechas del MPP.
/// </summary>
public static class UnmetLinkLagPolicy
{
    public const string Keep = "Keep";
    public const string AdjustToMppDates = "AdjustToMppDates";
}

/// <summary>Un vínculo omitido y el detalle de por qué no se cumple en el MPP.</summary>
public sealed record OmittedUnmetLink(MppDependency Link, string Detail);

/// <summary>
/// Comprobación única de "vínculo no cumplido por fechas en el MPP" (la usan el informe "MPP unmet links", unmetLinkPolicy y unmetLinkLagPolicy).
/// FS: inicio de la sucesora contra fin de la predecesora + retardo; SS: inicio contra inicio; FF: fin contra fin; SF: fin de la sucesora contra inicio de la predecesora.
/// El retardo (o adelanto, si es negativo) se mide en tiempo laborable del calendario del proyecto (<see cref="ProjectWorkingTime"/>).
/// Sin calendario (workingTime = null) se conserva la aproximación antigua: solo los adelantos, en tiempo natural.
/// </summary>
public static class MppLinkChecker
{
    public const int ToleranceMinutes = 1;
    private const int MaxSearchMinutes = 60 * 24 * 366 * 30;

    /// <summary>Tiempo laborable del calendario del proyecto (el mismo que usa la duración por fechas). Null si el calendario no se puede resolver.</summary>
    public static ProjectWorkingTime? TryBuildWorkingTime(MppProject project, CalendarImportSettings settings)
    {
        try { return DurationByDatesAdjuster.BuildWorkingTime(project, settings); }
        catch (CalendarImportException) { return null; }
    }

    public static (string Label, DateTime Successor, DateTime Required)? Unmet(MppTask successor, MppTask predecessor, string linkTypeKey, long lagSeconds,
        int toleranceMinutes = ToleranceMinutes, ProjectWorkingTime? workingTime = null)
    {
        var (label, succ, pred) = Anchors(successor, predecessor, linkTypeKey);
        if (succ is not { } s || pred is not { } r) return null;
        if (workingTime is null)
        {
            var lead = lagSeconds < 0 ? TimeSpan.FromSeconds(lagSeconds) : TimeSpan.Zero;
            return (r + lead - s).TotalMinutes > toleranceMinutes ? (label, s, r + lead) : null;
        }
        var lagMinutes = lagSeconds / 60m;
        if (lagMinutes - SignedWorkingMinutes(workingTime, r, s) <= toleranceMinutes) return null;
        return (label, s, AddWorkingMinutes(workingTime, r, lagMinutes));
    }

    /// <summary>
    /// Retardo en segundos (con signo, redondeado a minutos) igual al tiempo laborable entre la fecha de la predecesora que corresponde al tipo
    /// (fin para FS/FF, inicio para SS/SF) y la de la sucesora (inicio para FS/SS, fin para FF/SF). Null si falta alguna fecha.
    /// </summary>
    public static long? WorkingLagSeconds(MppTask successor, MppTask predecessor, string linkTypeKey, ProjectWorkingTime workingTime)
    {
        var (_, succ, pred) = Anchors(successor, predecessor, linkTypeKey);
        if (succ is not { } s || pred is not { } r) return null;
        var minutes = Math.Round(SignedWorkingMinutes(workingTime, r, s), 0, MidpointRounding.AwayFromZero);
        return (long)minutes * 60;
    }

    private static (string Label, DateTime? Successor, DateTime? Predecessor) Anchors(MppTask successor, MppTask predecessor, string linkTypeKey) => linkTypeKey switch
    {
        "FinishToStart" => ("FS: successor starts before predecessor finish", successor.Start, predecessor.Finish),
        "StartToStart" => ("SS: successor starts before predecessor start", successor.Start, predecessor.Start),
        "FinishToFinish" => ("FF: successor finishes before predecessor finish", successor.Finish, predecessor.Finish),
        "StartToFinish" => ("SF: successor finishes before predecessor start", successor.Finish, predecessor.Start),
        _ => (string.Empty, null, null)
    };

    private static decimal SignedWorkingMinutes(ProjectWorkingTime workingTime, DateTime from, DateTime to)
        => to >= from ? workingTime.WorkingMinutes(from, to) : -workingTime.WorkingMinutes(to, from);

    /// <summary>Fecha a la que se llega desde <paramref name="from"/> tras (o antes de, si es negativo) <paramref name="minutes"/> minutos laborables. Búsqueda por bisección al minuto.</summary>
    private static DateTime AddWorkingMinutes(ProjectWorkingTime workingTime, DateTime from, decimal minutes)
    {
        if (minutes == 0m) return from;
        var forward = minutes > 0m;
        var target = Math.Abs(minutes);
        decimal Worked(int offset) => forward ? workingTime.WorkingMinutes(from, from.AddMinutes(offset)) : workingTime.WorkingMinutes(from.AddMinutes(-offset), from);
        var hi = 1440;
        while (Worked(hi) < target)
        {
            if (hi >= MaxSearchMinutes) return from.AddMinutes(forward ? hi : -hi);       // calendario sin tiempo laborable suficiente: tope de búsqueda
            hi = Math.Min(hi * 2, MaxSearchMinutes);
        }
        var lo = 0;
        while (hi - lo > 1)
        {
            var mid = lo + (hi - lo) / 2;
            if (Worked(mid) >= target) hi = mid; else lo = mid;
        }
        return from.AddMinutes(forward ? hi : -hi);
    }
}

/// <summary>
/// unmetLinkPolicy = SkipIfSuccessorCompleted: se quita del JSON, antes de crear nada, el vínculo que no se cumple en el MPP cuando la sucesora está
/// completada (PercentComplete = 100). MS Project conserva las fechas reales aunque el vínculo no se cumpla; Project Operations, sin avance, retrasaría la
/// sucesora y arrastraría lo que cuelga de ella. Va antes de ManyLinksBridger para no crear puentes innecesarios.
/// </summary>
public static class UnmetLinkFilter
{
    public static (MppProject Project, List<OmittedUnmetLink> Omitted) Apply(MppProject project, TaskDurationRules rules, ProjectWorkingTime? workingTime = null)
    {
        var tasks = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var kept = new List<MppDependency>();
        var omitted = new List<OmittedUnmetLink>();
        foreach (var d in project.Dependencies)
        {
            if (tasks.TryGetValue(d.SuccessorUniqueId, out var successor) && successor.PercentComplete is >= 100m
                && tasks.TryGetValue(d.PredecessorUniqueId, out var predecessor)
                && Check(d, successor, predecessor, rules, workingTime) is { } unmet)
            {
                omitted.Add(new OmittedUnmetLink(d, $"{unmet.Label} ({unmet.Successor:yyyy-MM-dd HH:mm} < {unmet.Required:yyyy-MM-dd HH:mm}); successor 100 % complete"));
                continue;
            }
            kept.Add(d);
        }
        return omitted.Count == 0 ? (project, omitted) : (project with { Dependencies = kept }, omitted);
    }

    private static (string Label, DateTime Successor, DateTime Required)? Check(MppDependency d, MppTask successor, MppTask predecessor, TaskDurationRules rules,
        ProjectWorkingTime? workingTime)
    {
        try
        {
            var lagSeconds = DependencyImportPlanner.LagSeconds(d, rules);
            return MppLinkChecker.Unmet(successor, predecessor, DependencyImportPlanner.LinkTypeKey(d.RelationType), lagSeconds, MppLinkChecker.ToleranceMinutes, workingTime);
        }
        catch (CalendarImportException) { return null; }       // tipo o retardo no soportados: se conserva y ya fallará la fase de dependencias con su mensaje
    }
}
