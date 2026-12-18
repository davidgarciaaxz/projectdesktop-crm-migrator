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
        // Fase (1, resumen) con A (2), B (3), C (4) y una tarea externa (5); vínculos 2->3 y 1->5 (el segundo se sustituye por 4->5).
        var project = new MppProject
        {
            Title = "P", ProjectGuid = Guid.NewGuid(),
            Tasks = [MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 1), MppTaskOf(5, 0)],
            Dependencies = [Link(1, 2, 3), Link(2, 1, 5)]
        };
        var taskPlan = TaskImportPlanner.Build(project, Rules, new TaskSelection(), ProjectId);
        var before = DependencyImportPlanner.Build(project, taskPlan, Rules, new CalendarImportSettings(), ProjectId);

        var warnings = new List<string>();
        var (final, bridged, violations) = ProaMapper.ResolveLinkLimits(project, Rules, warnings);
        Assert.Empty(bridged);
        Assert.Empty(violations);
        Assert.Equal([(2, 3), (4, 5)], final.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));
        Assert.Equal(before.Dependencies.Select(d => (d.Predecessor.Source.UniqueId, d.Successor.Source.UniqueId)),
            final.Dependencies.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)));

        var finalPlan = DependencyImportPlanner.Build(final, TaskImportPlanner.Build(final, Rules, new TaskSelection(), ProjectId), Rules, new CalendarImportSettings(), ProjectId);
        Assert.Equal(before.Dependencies.Select(d => d.DependencyId), finalPlan.Dependencies.Select(d => d.DependencyId));      // mismos ids deterministas
    }

    [Fact]
    public void Un_vinculo_que_tras_sustituir_queda_de_una_tarea_consigo_misma_se_descarta_y_los_duplicados_se_unen()
    {
        // Fase (1) con A (2) y B (3); X (4) fuera. 4->1 pasa a 4->2 y duplica a 4->2. Las autodependencias solo salían de vínculos resumen-subtarea, que ya se descartan antes.
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0) };
        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [Link(1, 4, 1), Link(2, 4, 2)]);
        Assert.Equal(0, result.SelfLinks);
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

    private static MppDependency TypedLink(int id, int pred, int succ, string type, decimal lag = 0m, string units = "Days")
        => new() { RelationUniqueId = id, PredecessorUniqueId = pred, SuccessorUniqueId = succ, RelationType = type, LagValue = lag, LagUnits = units };

    [Fact]
    public void Dos_vinculos_a_resumenes_distintos_que_quedan_como_el_mismo_par_con_FS_y_SS_conservan_solo_FS_y_avisan()
    {
        // G1 (2, 3) y G2 (5, 6) son resúmenes: G1 -> G2 (FS) y A (3) -> G2 ... ambos acaban en 3 -> 5 tras sustituir (3 final de G1, 5 inicial de G2).
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0, true), MppTaskOf(5, 4), MppTaskOf(6, 4) };
        var links = new[] { TypedLink(1, 1, 5, "StartStart"), TypedLink(2, 3, 4, "FinishStart"), TypedLink(3, 2, 3, "FinishStart"), TypedLink(4, 5, 6, "FinishStart") };

        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, links);

        Assert.Equal(1, result.PairDuplicates);
        var kept = Assert.Single(result.Dependencies, d => d.PredecessorUniqueId == 3 && d.SuccessorUniqueId == 5);
        Assert.Equal("FinishStart", kept.RelationType);
        var warning = Assert.Single(result.Warnings);
        Assert.Contains("3 \"T3\" → 5 \"T5\"", warning);
        Assert.Contains("se conserva FS con retardo 0 días", warning);
        Assert.Contains("se descarta SS con retardo 0 días", warning);
    }

    [Fact]
    public void Mismo_par_y_mismo_tipo_con_retardos_0_y_2_dias_conserva_el_de_2_dias()
    {
        var tasks = new[] { MppTaskOf(1, 0), MppTaskOf(2, 0) };

        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [TypedLink(1, 1, 2, "FinishStart", 0m), TypedLink(2, 1, 2, "FinishStart", 2m)]);

        var kept = Assert.Single(result.Dependencies);
        Assert.Equal(2m, kept.LagValue);
        Assert.Single(result.Warnings);
    }

    [Fact]
    public void A_igualdad_de_tipo_y_retardo_conserva_el_primero_y_la_prioridad_de_tipo_es_FS_SS_FF_SF()
    {
        var tasks = new[] { MppTaskOf(1, 0), MppTaskOf(2, 0) };

        var tie = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [TypedLink(7, 1, 2, "FinishStart"), TypedLink(3, 1, 2, "FinishStart")]);
        Assert.Equal(3, Assert.Single(tie.Dependencies).RelationUniqueId);       // el primero en orden de RelationUniqueId

        var types = DependencyImportPlanner.SubstituteSummaryLinks(tasks,
            [TypedLink(1, 1, 2, "StartFinish", 9m), TypedLink(2, 1, 2, "FinishFinish", 5m), TypedLink(3, 1, 2, "StartStart", 1m)]);
        Assert.Equal("StartStart", Assert.Single(types.Dependencies).RelationType);
        Assert.Equal(2, types.Warnings.Count);
    }

    [Fact]
    public void Deduplicar_por_par_es_idempotente()
    {
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0, true), MppTaskOf(5, 4), MppTaskOf(6, 4) };
        var links = new[] { TypedLink(1, 1, 5, "StartStart"), TypedLink(2, 3, 4, "FinishStart", 2m), TypedLink(3, 3, 5, "FinishStart"), TypedLink(4, 2, 3, "FinishStart") };

        var first = DependencyImportPlanner.SubstituteSummaryLinks(tasks, links);
        var second = DependencyImportPlanner.SubstituteSummaryLinks(tasks, first.Dependencies);

        Assert.Equal(first.Dependencies, second.Dependencies);
        Assert.Equal(0, second.PairDuplicates);
        Assert.Empty(second.Warnings);
        Assert.Empty(second.Substituted);
    }

    [Fact]
    public void Una_sustitucion_que_crea_un_ciclo_es_un_error_de_validacion_que_lista_las_tareas()
    {
        // Fase (1) con A (2) -> B (3); B -> X (4) y X -> Fase. Tras sustituir, X -> A cierra el ciclo A -> B -> X -> A.
        var project = new MppProject
        {
            Title = "P", ProjectGuid = Guid.NewGuid(),
            Tasks = [MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0)],
            Dependencies = [Link(1, 2, 3), Link(2, 3, 4), Link(3, 4, 1)]
        };
        var warnings = new List<string>();

        var (_, _, violations) = ProaMapper.ResolveLinkLimits(project, Rules, warnings);

        var cycle = Assert.Single(violations, v => v.Rule == "DependencyCycle");
        Assert.Contains("2 \"T2\"", cycle.Value);
        Assert.Contains("3 \"T3\"", cycle.Value);
        Assert.Contains("4 \"T4\"", cycle.Value);
        Assert.Contains(warnings, w => w.StartsWith("Error de validación: ciclo", StringComparison.Ordinal) && w.Contains("\"T4\""));
    }

    [Fact]
    public void Sin_ciclos_FindCycle_devuelve_null_y_detecta_autociclos()
    {
        Assert.Null(DependencyImportPlanner.FindCycle([(1, 2), (2, 3), (1, 3)]));
        Assert.Equal([5, 5], DependencyImportPlanner.FindCycle([(5, 5)]));
    }

    /// <summary>722 (resumen) > 723 (resumen: 724, 725, 726 DDP) y 727 (resumen: 729, 728 DDP); 716 y 750 fuera. Vínculos del caso real PROA CDS_RPA.</summary>
    private static MppProject RealCase()
    {
        var tasks = new List<MppTask>
        {
            MppTaskOf(716, 0), MppTaskOf(722, 0, true), MppTaskOf(723, 722, true), MppTaskOf(724, 723), MppTaskOf(725, 723), MppTaskOf(726, 723),
            MppTaskOf(727, 722, true), MppTaskOf(729, 727), MppTaskOf(728, 727), MppTaskOf(750, 0)
        };
        var links = new List<MppDependency>
        {
            Link(1, 723, 726), Link(2, 727, 726), Link(3, 723, 728), Link(4, 727, 728), Link(5, 726, 750), Link(6, 728, 750), Link(7, 716, 722)
        };
        return new MppProject { Title = "P", ProjectGuid = Guid.NewGuid(), Tasks = tasks, Dependencies = links };
    }

    private static List<(int Pred, int Succ)> Pairs(IEnumerable<MppDependency> links) => links.Select(d => (d.PredecessorUniqueId, d.SuccessorUniqueId)).ToList();

    [Fact]
    public void Caso_real_PROA_un_resumen_y_su_propia_subtarea_no_generan_ciclo_y_cada_DDP_espera_a_las_pruebas_de_la_otra_fase()
    {
        var project = RealCase();

        var result = DependencyImportPlanner.SubstituteSummaryLinks(project.Tasks, project.Dependencies);

        var pairs = Pairs(result.Dependencies);
        Assert.Null(DependencyImportPlanner.FindCycle(pairs));
        Assert.DoesNotContain(pairs, p => p.Pred == p.Succ);
        Assert.DoesNotContain((726, 728), pairs);
        Assert.DoesNotContain((728, 726), pairs);
        Assert.Contains((729, 726), pairs);                         // última prueba de 727 -> DDP 726
        Assert.Contains((725, 728), pairs);                         // última prueba de 723 -> DDP 728
        Assert.Contains((726, 750), pairs);
        Assert.Contains((728, 750), pairs);
        Assert.Contains((716, 724), pairs);                         // 716 -> 722 sigue entrando por la primera subtarea
        Assert.Equal(5, pairs.Count);
        Assert.Equal(2, result.DiscardedSummaryLinks);
        var discarded = result.Warnings.Where(w => w.StartsWith("Vínculo descartado", StringComparison.Ordinal)).ToList();
        Assert.Equal(2, discarded.Count);
        Assert.Contains("Vínculo descartado 723 \"T723\" → 726 \"T726\": un resumen no puede vincularse con su propia subtarea; 726 se trata como tarea de cierre de 723.", discarded);
        Assert.Contains("Vínculo descartado 727 \"T727\" → 728 \"T728\": un resumen no puede vincularse con su propia subtarea; 728 se trata como tarea de cierre de 727.", discarded);
    }

    [Fact]
    public void Caso_real_PROA_pasa_el_mapeo_sin_violaciones_y_el_importador_no_lo_transforma_otra_vez()
    {
        var warnings = new List<string>();
        var (final, _, violations) = ProaMapper.ResolveLinkLimits(RealCase(), Rules, warnings);

        Assert.Empty(violations);
        Assert.Equal(2, warnings.Count(w => w.StartsWith("Vínculo descartado", StringComparison.Ordinal)));
        var taskPlan = TaskImportPlanner.Build(final, Rules, new TaskSelection(), ProjectId);
        var plan = DependencyImportPlanner.Build(final, taskPlan, Rules, new CalendarImportSettings(), ProjectId);
        Assert.Empty(plan.Substituted);
        Assert.Empty(plan.Skipped);
        Assert.Equal(final.Dependencies.Count, plan.Dependencies.Count);
    }

    [Fact]
    public void Un_vinculo_de_descendiente_a_ancestro_se_descarta_con_aviso_y_no_marca_tarea_de_cierre()
    {
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 0) };

        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [Link(1, 3, 1), Link(2, 1, 4)]);

        var warning = Assert.Single(result.Warnings);
        Assert.Equal("Vínculo descartado 3 \"T3\" → 1 \"T1\": un resumen no puede vincularse con su propia subtarea.", warning);
        Assert.Equal([(3, 4)], Pairs(result.Dependencies));                    // sin tarea de cierre: 1 se sustituye por su última subtarea (3)
    }

    [Fact]
    public void El_resultado_del_caso_real_es_idempotente()
    {
        var project = RealCase();

        var first = DependencyImportPlanner.SubstituteSummaryLinks(project.Tasks, project.Dependencies);
        var second = DependencyImportPlanner.SubstituteSummaryLinks(project.Tasks, first.Dependencies);

        Assert.Equal(first.Dependencies, second.Dependencies);
        Assert.Empty(second.Substituted);
        Assert.Empty(second.Warnings);
        Assert.Equal(0, second.DiscardedSummaryLinks);
        Assert.Equal(first.Dependencies, DependencyImportPlanner.SubstituteSummaryLinks(project.Tasks, project.Dependencies).Dependencies);      // determinista
    }

    [Fact]
    public void Un_resumen_con_solo_su_tarea_de_cierre_usa_el_comportamiento_anterior_y_avisa()
    {
        var tasks = new[] { MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 0) };

        var result = DependencyImportPlanner.SubstituteSummaryLinks(tasks, [Link(1, 1, 2), Link(2, 1, 3)]);

        Assert.Equal([(2, 3)], Pairs(result.Dependencies));
        Assert.Contains(result.Warnings, w => w.StartsWith("Resumen 1 \"T1\" sin subtareas distintas de sus tareas de cierre", StringComparison.Ordinal));
    }

    [Fact]
    public void Sin_vinculos_entre_resumen_y_descendiente_el_resultado_es_el_de_antes_y_no_hay_avisos()
    {
        // Fase (1) con A (2) -> B (3) y C (4); 5 antes de la fase y 6 después: 5 -> 1 entra por A, 1 -> 6 sale por C.
        var project = new MppProject
        {
            Title = "P", ProjectGuid = Guid.NewGuid(),
            Tasks = [MppTaskOf(1, 0, true), MppTaskOf(2, 1), MppTaskOf(3, 1), MppTaskOf(4, 1), MppTaskOf(5, 0), MppTaskOf(6, 0)],
            Dependencies = [Link(1, 2, 3), Link(2, 5, 1), Link(3, 1, 6)]
        };

        var result = DependencyImportPlanner.SubstituteSummaryLinks(project.Tasks, project.Dependencies);

        Assert.Equal([(2, 3), (5, 2), (4, 6)], Pairs(result.Dependencies));
        Assert.Empty(result.Warnings);
        Assert.Equal(0, result.DiscardedSummaryLinks);
        Assert.Equal(2, result.Substituted.Count);
    }

    private static async Task<(FakeTasks Tasks, MppProject Project)> ProjectWithLinksAsync(int taskCount, params object[] dependencies)
    {
        var rows = Enumerable.Range(1, taskCount).Select(uid => TaskRow(uid, $"T{uid}", 1, 0, "2026-11-16T09:00:00", "2026-11-16T17:00:00")).ToArray();
        var project = MppProjectReader.Parse(Build([Calendar(1, "A", WeekDays("09:00-13:00", "15:00-19:00"))], tasks: rows, dependencies: dependencies));
        var tasks = new FakeTasks();
        var plan = TaskImportPlanner.Build(project, Rules, new TaskSelection(), ProjectId);
        await tasks.CreateTasksAsync(ProjectId, plan.Tasks.Select(t => TaskEntityBuilder.Build(t, ProjectId, tasks.Bucket, 105)).ToList(), CancellationToken.None);
        return (tasks, project);
    }

    [Fact]
    public async Task El_importador_aborta_antes_del_primer_lote_si_el_conjunto_final_tiene_un_ciclo()
    {
        var (tasks, project) = await ProjectWithLinksAsync(3, Dependency(1, 1, 2), Dependency(2, 2, 3), Dependency(3, 3, 1));
        var deps = new FakeDependencies();
        var importer = new ProjectDependencyImporter(deps, tasks, new CalendarImportSettings { ImportDependencies = true, TaskReadbackTimeoutSeconds = 0 },
            new StringWriter(), (_, _) => Task.CompletedTask);

        var ex = await Assert.ThrowsAsync<CalendarImportException>(() => importer.RunAsync(ProjectId, project, new ImportState(), () => { }, CancellationToken.None));

        Assert.Equal(ImportExitCodes.PlatformLimits, ex.ExitCode);
        Assert.Contains("Ciclo de dependencias", ex.Message);
        Assert.Contains("1 \"T1\"", ex.Message);
        Assert.Contains("2 \"T2\"", ex.Message);
        Assert.Contains("3 \"T3\"", ex.Message);
        Assert.Empty(deps.BatchSizes);
        Assert.Empty(deps.CreatedEntities);
    }

    [Fact]
    public async Task El_importador_aborta_antes_del_primer_lote_si_hay_un_par_duplicado()
    {
        var (tasks, project) = await ProjectWithLinksAsync(2, Dependency(1, 1, 2), Dependency(2, 1, 2, "StartStart"));
        var deps = new FakeDependencies();
        var importer = new ProjectDependencyImporter(deps, tasks, new CalendarImportSettings { ImportDependencies = true, TaskReadbackTimeoutSeconds = 0 },
            new StringWriter(), (_, _) => Task.CompletedTask);

        var ex = await Assert.ThrowsAsync<CalendarImportException>(() => importer.RunAsync(ProjectId, project, new ImportState(), () => { }, CancellationToken.None));

        Assert.Equal(ImportExitCodes.PlatformLimits, ex.ExitCode);
        Assert.Contains("Par duplicado 1 \"T1\" → 2 \"T2\"", ex.Message);
        Assert.Empty(deps.BatchSizes);
    }

    private static ProaPayload CyclePayload(int cycleLinkCount = 1)
        => new()
        {
            Project = new ProaProject { Name = "P", FileHash = "hash-cycle" },
            Tasks =
            [
                new ProaTask { Uid = 1, Level = 1, Name = "Fase", Summary = true },
                new ProaTask { Uid = 2, ParentUid = 1, Level = 2, Name = "DDP A" },
                new ProaTask { Uid = 3, ParentUid = 1, Level = 2, Name = "DDP B" },
                new ProaTask { Uid = 4, Level = 1, Name = "DDP C" }
            ],
            Dependencies =
            [
                new ProaDependency { PredecessorUid = 2, SuccessorUid = 3, Type = "FS" },
                new ProaDependency { PredecessorUid = 3, SuccessorUid = 4, Type = "FS" },
                new ProaDependency { PredecessorUid = 4, SuccessorUid = 1, Type = "FS" }
            ]
        };

    [Fact]
    public void El_mapeo_PROA_con_un_ciclo_tras_sustituir_lanza_ProaValidationException_antes_de_tocar_Dataverse()
    {
        // MapOrThrow no recibe cliente de Dataverse: es el punto que RunAsync ejecuta antes de EnsureProjectAsync (RunAsync necesita un DataverseClient real).
        var log = new List<string>();

        var ex = Assert.Throws<ProaValidationException>(() => ProaMappingGuard.MapOrThrow(CyclePayload(), Rules, log.Add));

        var message = Assert.Single(ex.Errors);
        Assert.Contains("Ciclo de dependencias", message);
        Assert.Contains("2 \"DDP A\" → 3 \"DDP B\" → 4 \"DDP C\" → 2 \"DDP A\"", message);
        Assert.Contains("No se ha creado nada en Project Operations", message);
        Assert.StartsWith("[mapeo] ERROR", log[0], StringComparison.Ordinal);
        Assert.Contains(log, l => l.StartsWith("[mapeo] violación:", StringComparison.Ordinal));
    }

    [Fact]
    public void El_mapeo_PROA_sin_violaciones_devuelve_el_resultado_y_el_log_limita_los_avisos_a_50()
    {
        var payload = CyclePayload() with { Dependencies = [new ProaDependency { PredecessorUid = 2, SuccessorUid = 3, Type = "FS" }] };
        var log = new List<string>();
        var map = ProaMappingGuard.MapOrThrow(payload, Rules, log.Add);
        Assert.Empty(map.LimitViolations);
        Assert.Equal("[mapeo] OK", log[0]);

        var many = new ProaMapResult(map.Project, map.ProjectGuid, Enumerable.Range(1, 60).Select(i => $"w{i}").ToList(), 0, 0, 0, 0, 0, 0, 0, []);
        var lines = ProaMappingGuard.Lines(many);
        Assert.Equal(51, lines.Count);
        Assert.Equal("[mapeo] y 10 más", lines[^1]);
    }
}
