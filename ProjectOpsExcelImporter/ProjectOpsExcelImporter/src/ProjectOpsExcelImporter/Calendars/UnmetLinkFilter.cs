namespace ProjectOpsExcelImporter.Calendars;

/// <summary>Política para vínculos que no se cumplen por fechas en el MPP: Keep (por defecto) o SkipIfSuccessorCompleted.</summary>
public static class UnmetLinkPolicy
{
    public const string Keep = "Keep";
    public const string SkipIfSuccessorCompleted = "SkipIfSuccessorCompleted";
}

/// <summary>Un vínculo omitido y el detalle de por qué no se cumple en el MPP.</summary>
public sealed record OmittedUnmetLink(MppDependency Link, string Detail);

/// <summary>
/// Comprobación única de "vínculo no cumplido por fechas en el MPP" (la usan el informe "MPP unmet links" y unmetLinkPolicy).
/// FS: la sucesora empieza antes del fin de la predecesora; SS: empieza antes del inicio; FF: acaba antes del fin; SF: acaba antes del inicio.
/// El retardo solo se aplica si es un adelanto (negativo; aproximación en tiempo natural).
/// </summary>
public static class MppLinkChecker
{
    public const int ToleranceMinutes = 5;

    public static (string Label, DateTime Successor, DateTime Required)? Unmet(MppTask successor, MppTask predecessor, string linkTypeKey, long lagSeconds, int toleranceMinutes = ToleranceMinutes)
    {
        var lead = lagSeconds < 0 ? TimeSpan.FromSeconds(lagSeconds) : TimeSpan.Zero;
        var (succ, pred, label) = linkTypeKey switch
        {
            "FinishToStart" => (successor.Start, predecessor.Finish, "FS: successor starts before predecessor finish"),
            "StartToStart" => (successor.Start, predecessor.Start, "SS: successor starts before predecessor start"),
            "FinishToFinish" => (successor.Finish, predecessor.Finish, "FF: successor finishes before predecessor finish"),
            "StartToFinish" => (successor.Finish, predecessor.Start, "SF: successor finishes before predecessor start"),
            _ => ((DateTime?)null, (DateTime?)null, string.Empty)
        };
        if (succ is not { } s || pred is not { } r) return null;
        return (r + lead - s).TotalMinutes > toleranceMinutes ? (label, s, r + lead) : null;
    }
}

/// <summary>
/// unmetLinkPolicy = SkipIfSuccessorCompleted: se quita del JSON, antes de crear nada, el vínculo que no se cumple en el MPP cuando la sucesora está
/// completada (PercentComplete = 100). MS Project conserva las fechas reales aunque el vínculo no se cumpla; Project Operations, sin avance, retrasaría la
/// sucesora y arrastraría lo que cuelga de ella. Va antes de ManyLinksBridger para no crear puentes innecesarios.
/// </summary>
public static class UnmetLinkFilter
{
    public static (MppProject Project, List<OmittedUnmetLink> Omitted) Apply(MppProject project, TaskDurationRules rules)
    {
        var tasks = project.Tasks.Where(t => !t.IsNull && !t.IsProjectSummaryTask).GroupBy(t => t.UniqueId).ToDictionary(g => g.Key, g => g.First());
        var kept = new List<MppDependency>();
        var omitted = new List<OmittedUnmetLink>();
        foreach (var d in project.Dependencies)
        {
            if (tasks.TryGetValue(d.SuccessorUniqueId, out var successor) && successor.PercentComplete is >= 100m
                && tasks.TryGetValue(d.PredecessorUniqueId, out var predecessor)
                && Check(d, successor, predecessor, rules) is { } unmet)
            {
                omitted.Add(new OmittedUnmetLink(d, $"{unmet.Label} ({unmet.Successor:yyyy-MM-dd HH:mm} < {unmet.Required:yyyy-MM-dd HH:mm}); successor 100 % complete"));
                continue;
            }
            kept.Add(d);
        }
        return omitted.Count == 0 ? (project, omitted) : (project with { Dependencies = kept }, omitted);
    }

    private static (string Label, DateTime Successor, DateTime Required)? Check(MppDependency d, MppTask successor, MppTask predecessor, TaskDurationRules rules)
    {
        try { return MppLinkChecker.Unmet(successor, predecessor, DependencyImportPlanner.LinkTypeKey(d.RelationType), DependencyImportPlanner.LagSeconds(d, rules)); }
        catch (CalendarImportException) { return null; }       // tipo o retardo no soportados: se conserva y ya fallará la fase de dependencias con su mensaje
    }
}
