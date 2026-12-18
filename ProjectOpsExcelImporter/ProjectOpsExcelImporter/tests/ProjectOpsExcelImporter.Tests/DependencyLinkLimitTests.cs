using ProjectOpsExcelImporter.Calendars;
using ProjectOpsExcelImporter.Proa;
using Xunit;
using static ProjectOpsExcelImporter.Tests.Dump;

namespace ProjectOpsExcelImporter.Tests;

/// <summary>Límite de 20 vínculos por tarea sobre el conjunto FINAL (tras sustituir resúmenes y deduplicar).</summary>
public class DependencyLinkLimitTests
{
    private static readonly TaskDurationRules Rules = new();
    private static readonly Guid ProjectId = Guid.Parse("11111111-2222-3333-4444-555555555555");

    private static MppTask MppTaskOf(int uid, int parent, bool summary = false)
        => new()
        {
            UniqueId = uid, Id = uid, Guid = Guid.NewGuid(), Name = $"T{uid}", OutlineLevel = parent == 0 ? 1 : 2, ParentUniqueId = parent, IsSummary = summary,
            DurationValue = summary ? null : 1m, DurationUnits = summary ? null : "Days"
        };

    private static MppDependency Link(int id, int pred, int succ)
        => new() { RelationUniqueId = id, PredecessorUniqueId = pred, SuccessorUniqueId = succ, RelationType = "FinishStart", LagValue = 0m, LagUnits = "Minutes" };

    /// <summary>G1 (resumen) > G2 (resumen) > L (hoja). 10 vínculos a G1, 10 a G2 y 5 a L: ninguna tarea pasa de 20, pero los tres extremos acaban en L (25).</summary>
    private static MppProject ConcentratedOnLeaf()
    {
        var tasks = new List<MppTask> { MppTaskOf(1, 0, true), MppTaskOf(2, 1, true), MppTaskOf(3, 2) };
        tasks.AddRange(Enumerable.Range(10, 25).Select(uid => MppTaskOf(uid, 0)));
        var links = new List<MppDependency>();
        for (var uid = 10; uid < 35; uid++) links.Add(Link(uid, uid, uid < 20 ? 1 : uid < 30 ? 2 : 3));
        return new MppProject { Title = "P", ProjectGuid = Guid.NewGuid(), Tasks = tasks, Dependencies = links };
    }

    private static int MaxLinksOnAnyTask(IEnumerable<MppDependency> links)
        => links.SelectMany(d => new[] { d.PredecessorUniqueId, d.SuccessorUniqueId }).GroupBy(u => u).Max(g => g.Count());

    [Fact]
    public void Sin_sustituir_el_puenteo_y_los_limites_no_ven_ninguna_violacion_el_hueco_que_se_cierra()
    {
        var project = ConcentratedOnLeaf();
        Assert.Empty(ManyLinksBridger.Apply(project).Bridged);
        Assert.DoesNotContain(PlatformLimits.Validate(project, new CalendarImportSettings { ImportTasks = true, ImportDependencies = true, DurationRules = Rules }),
            v => v.Rule == "LinksPerTask");
    }

    [Fact]
    public void Varios_vinculos_con_resumenes_que_dejan_una_hoja_con_mas_de_20_se_resuelven_con_puente_antes_de_enviar()
    {
        var warnings = new List<string>();
        var (final, bridged, violations) = ProaMapper.ResolveLinkLimits(ConcentratedOnLeaf(), Rules, warnings);

        Assert.Empty(violations);
        var bridge = Assert.Single(bridged);
        Assert.Equal(3, bridge.UniqueId);                                    // la hoja L concentraba 25 vínculos
        Assert.Equal(25, bridge.Predecessors);
        Assert.True(MaxLinksOnAnyTask(final.Dependencies) <= PlatformLimits.MaxLinksPerTask);
        Assert.Equal(25 + 1, final.Dependencies.Count);                      // los 25 originales + 1 vínculo L -> puente
        Assert.DoesNotContain(final.Dependencies, d => d.PredecessorUniqueId is 1 or 2 || d.SuccessorUniqueId is 1 or 2);    // ningún extremo es un resumen
        Assert.Contains(warnings, w => w.Contains("sustituida(s)") && w.StartsWith("20 ", StringComparison.Ordinal));
    }

    [Fact]
    public void El_importador_no_vuelve_a_transformar_lo_que_ya_llega_sustituido_y_puenteado()
    {
        var (final, _, _) = ProaMapper.ResolveLinkLimits(ConcentratedOnLeaf(), Rules, []);

        var again = DependencyImportPlanner.SubstituteSummaryLinks(final.Tasks, final.Dependencies);
        Assert.Empty(again.Substituted);
        Assert.Equal(0, again.Duplicates);
        Assert.Equal(final.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)), again.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));

        var taskPlan = TaskImportPlanner.Build(final, Rules, new TaskSelection(), ProjectId);
        var plan = DependencyImportPlanner.Build(final, taskPlan, Rules, new CalendarImportSettings(), ProjectId);
        Assert.Empty(plan.Substituted);
        Assert.Empty(plan.Skipped);
        Assert.Equal(final.Dependencies.Count, plan.Dependencies.Count);
        Assert.True(MaxLinksOnAnyTask(plan.Dependencies.Select(d => d.Source)) <= PlatformLimits.MaxLinksPerTask);
    }

    [Fact]
    public void Sin_violaciones_el_resultado_es_el_mismo_que_antes()
    {
        // Fase (1, resumen) con A (2), B (3), C (4); vínculos 2->3 y 1->3 (el segundo se sustituye por 4->3).
        var project = new MppProject
        {
            Title = "P", ProjectGuid = Guid.NewGuid(),
            Tasks = [MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 1)],
            Dependencies = [Link(1, 2, 3), Link(2, 1, 3)]
        };
        var taskPlan = TaskImportPlanner.Build(project, Rules, new TaskSelection(), ProjectId);
        var before = DependencyImportPlanner.Build(project, taskPlan, Rules, new CalendarImportSettings(), ProjectId);

        var warnings = new List<string>();
        var (final, bridged, violations) = ProaMapper.ResolveLinkLimits(project, Rules, warnings);
        Assert.Empty(bridged);
        Assert.Empty(violations);
        Assert.Equal([(2, 3), (4, 3)], final.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));
        Assert.Equal(before.Dependencies.Select(d => (d.Predecessor.Source.UniqueId, d.Successor.Source.UniqueId)),
            final.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));

        var finalPlan = DependencyImportPlanner.Build(final, TaskImportPlanner.Build(final, Rules, new TaskSelection(), ProjectId), Rules, new CalendarImportSettings(), ProjectId);
        Assert.Equal(before.Dependencies.Select(d => d.DependencyId), finalPlan.Dependencies.Select(d => d.DependencyId));      // mismos ids deterministas
    }

    [Fact]
    public void Un_vinculo_que_tras_sustituir_queda_de_una_tarea_consigo_misma_se_descarta_y_los_duplicados_se_unen()
    {
        // Fase (1) con A (2) y B (3). 3->1: la sucesora Fase pasa a A (2) y 3->2 es válido; 2->1 pasaría a 2->2 (autodependencia).
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0) };
        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [Link(1, 2, 1), Link(2, 4, 1), Link(3, 4, 2)]);
        Assert.Equal(1, result.SelfLinks);
        Assert.Equal(1, result.Duplicates);                                   // 4->1 (=> 4->2) y 4->2
        Assert.Equal([(4, 2)], result.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));
    }

    private static async Task<(FakeTasks Tasks, MppProject Project)> HubProjectAsync(int predecessors)
    {
        var rows = Enumerable.Range(1, predecessors + 1)
            .Select(uid => TaskRow(uid, $"T{uid}", 1, 0, "2026-11-16T09:00:00", "2026-11-16T17:00:00")).ToArray();
        var hub = predecessors + 1;
        var project = MppProjectReader.Parse(Build([Calendar(1, "A", WeekDays("09:00-13:00", "15:00-19:00"))], tasks: rows,
            dependencies: Enumerable.Range(1, predecessors).Select(uid => (object)Dependency(uid, uid, hub)).ToArray()));
        var tasks = new FakeTasks();
        var plan = TaskImportPlanner.Build(project, Rules, new TaskSelection(), ProjectId);
        await tasks.CreateTasksAsync(ProjectId, plan.Tasks.Select(t => TaskEntityBuilder.Build(t, ProjectId, tasks.Bucket, 105)).ToList(), CancellationToken.None);
        return (tasks, project);
    }

    [Fact]
    public async Task El_importador_aborta_antes_del_primer_lote_si_una_tarea_supera_20_vinculos_y_las_lista()
    {
        var (tasks, project) = await HubProjectAsync(predecessors: 21);
        var deps = new FakeDependencies();
        var importer = new ProjectDependencyImporter(deps, tasks, new CalendarImportSettings { ImportDependencies = true, TaskReadbackTimeoutSeconds = 0 },
            new StringWriter(), (_, _) => Task.CompletedTask);

        var ex = await Assert.ThrowsAsync<CalendarImportException>(() => importer.RunAsync(ProjectId, project, new ImportState(), () => { }, CancellationToken.None));

        Assert.Equal(ImportExitCodes.PlatformLimits, ex.ExitCode);
        Assert.Contains("UniqueId 22", ex.Message);
        Assert.Contains("\"T22\"", ex.Message);
        Assert.Contains("21 predecesoras + 0 sucesoras = 21", ex.Message);
        Assert.Empty(deps.BatchSizes);                                        // no se ha enviado ningún lote
        Assert.Empty(deps.CreatedEntities);
    }

    [Fact]
    public async Task El_importador_envia_normalmente_una_tarea_con_exactamente_20_vinculos()
    {
        var (tasks, project) = await HubProjectAsync(predecessors: 20);
        var deps = new FakeDependencies();
        var importer = new ProjectDependencyImporter(deps, tasks, new CalendarImportSettings { ImportDependencies = true, TaskReadbackTimeoutSeconds = 0 },
            new StringWriter(), (_, _) => Task.CompletedTask);

        var summary = await importer.RunAsync(ProjectId, project, new ImportState(), () => { }, CancellationToken.None);

        Assert.Equal(20, summary.Created);
        Assert.Equal(20, deps.CreatedEntities.Count);
    }
}
