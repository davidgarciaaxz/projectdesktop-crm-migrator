using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

/// <summary>Planificador puro de la fase [AssignmentContour] (--assignment-contour): reparto mensual de las asignaciones, sin Dataverse.</summary>
public class AssignmentContourTests
{
    private static DateTime D(int year, int month, int day, int hour = 0) => new(year, month, day, hour, 0, 0);

    private static MppTimephasedSegment Seg(DateTime start, DateTime finish, decimal minutes) => new(start, finish, minutes);

    private static PlannedAssignment Assignment(int uid, DateTime start, DateTime finish, decimal? workHours, params MppTimephasedSegment[] remaining)
    {
        var resource = new MppResource { UniqueId = 1, Id = 1, Name = "INGENIERO DE SISTEMAS", Type = "Work" };
        var task = new MppTask { UniqueId = 1000 + uid, Id = 1000 + uid, Name = $"Tarea {uid}", OutlineLevel = 1, Start = start, Finish = finish };
        var timephased = new Dictionary<string, List<MppTimephasedSegment>>();
        if (remaining.Length > 0) timephased["RemainingRegularWork"] = remaining.ToList();
        var source = new MppResourceAssignment
        {
            UniqueId = uid, TaskUniqueId = task.UniqueId, TaskName = task.Name, ResourceUniqueId = resource.UniqueId, ResourceName = resource.Name, ResourceType = "Work",
            WorkHours = workHours, Start = start, Finish = finish, Timephased = timephased
        };
        var plannedResource = new PlannedResource(resource, "uid:1", Guid.NewGuid(), 1, Guid.NewGuid(), ResourceRoleResolver.ByDefault);
        var plannedTask = new PlannedTask(task, Guid.NewGuid(), null, 1m, false);
        return new PlannedAssignment(source, plannedResource, plannedTask, Guid.NewGuid());
    }

    private static string[] Starts(AssignmentContourItem item) => item.Contours.Select(c => AssignmentContourPlanner.Iso(c.Start)).ToArray();
    private static string[] Ends(AssignmentContourItem item) => item.Contours.Select(c => AssignmentContourPlanner.Iso(c.End)).ToArray();
    private static decimal[] Minutes(AssignmentContourItem item) => item.Contours.Select(c => c.Minutes).ToArray();

    [Fact]
    public void Tres_meses_con_10_50_40_horas_dan_tres_tramos_de_600_3000_y_2400_minutos_a_medianoche_de_Madrid()
    {
        var a = Assignment(1, D(2027, 2, 1, 8), D(2027, 4, 30, 17), 100m,
            Seg(D(2027, 2, 1, 8), D(2027, 2, 26, 17), 600m),
            Seg(D(2027, 3, 1, 8), D(2027, 3, 31, 17), 3000m),
            Seg(D(2027, 4, 1, 8), D(2027, 4, 30, 17), 2400m));

        var plan = AssignmentContourPlanner.Build([a]);

        var item = Assert.Single(plan.Items);
        Assert.Equal(new[] { 600m, 3000m, 2400m }, Minutes(item));
        // Fin exclusivo; abril ya en horario de verano (+02:00).
        Assert.Equal(new[] { "2027-02-01T00:00:00+01:00", "2027-03-01T00:00:00+01:00", "2027-04-01T00:00:00+02:00" }, Starts(item));
        Assert.Equal(new[] { "2027-03-01T00:00:00+01:00", "2027-04-01T00:00:00+02:00", "2027-05-01T00:00:00+02:00" }, Ends(item));
        Assert.Equal(6000m, item.TotalMinutes);
        Assert.Null(item.Note);
        var operation = Assert.Single(plan.Operations);
        Assert.Equal(a.AssignmentId, operation.Assignment.AssignmentId);
        var json = AssignmentContourPlanner.ContoursJson(operation.Contours);
        Assert.Contains("\"start\":\"2027-02-01T00:00:00+01:00\"", json);
        Assert.Contains("\"end\":\"2027-05-01T00:00:00+02:00\"", json);
        Assert.Contains("\"minutes\":2400", json);
    }

    [Fact]
    public void Una_asignacion_que_empieza_a_mitad_de_mes_empieza_el_tramo_ese_dia_y_termina_el_dia_siguiente_al_fin()
    {
        var a = Assignment(2, D(2027, 1, 18, 8), D(2027, 2, 10, 17), 140m,
            Seg(D(2027, 1, 18, 8), D(2027, 1, 29, 17), 4800m),
            Seg(D(2027, 2, 1, 8), D(2027, 2, 10, 17), 3600m));

        var item = Assert.Single(AssignmentContourPlanner.Build([a]).Items);

        Assert.Equal(new[] { 4800m, 3600m }, Minutes(item));
        Assert.Equal(new[] { "2027-01-18T00:00:00+01:00", "2027-02-01T00:00:00+01:00" }, Starts(item));
        Assert.Equal(new[] { "2027-02-01T00:00:00+01:00", "2027-02-11T00:00:00+01:00" }, Ends(item));
    }

    [Fact]
    public void Un_mes_intermedio_sin_trabajo_en_el_MPP_lleva_un_tramo_de_0_minutos()
    {
        var a = Assignment(3, D(2027, 1, 4, 8), D(2027, 3, 31, 17), 50m,
            Seg(D(2027, 1, 4, 8), D(2027, 1, 29, 17), 1200m),
            Seg(D(2027, 3, 1, 8), D(2027, 3, 31, 17), 1800m));

        var item = Assert.Single(AssignmentContourPlanner.Build([a]).Items);

        Assert.Equal(new[] { 1200m, 0m, 1800m }, Minutes(item));
        Assert.Equal("2027-02-01T00:00:00+01:00", AssignmentContourPlanner.Iso(item.Contours[1].Start));
        Assert.Equal("2027-03-01T00:00:00+01:00", AssignmentContourPlanner.Iso(item.Contours[1].End));
        Assert.Equal(3000m, item.TotalMinutes);
    }

    [Fact]
    public void Una_asignacion_sin_timephased_se_omite_y_queda_lineal()
    {
        var a = Assignment(4, D(2027, 1, 4, 8), D(2027, 3, 31, 17), 80m);

        var plan = AssignmentContourPlanner.Build([a]);

        Assert.Empty(plan.Items);
        Assert.Empty(plan.Operations);
        Assert.Empty(plan.Batches);
        var skipped = Assert.Single(plan.Skipped);
        Assert.Equal(AssignmentContourPlanner.NoTimephasedReason, skipped.Reason);
    }

    [Fact]
    public void Las_operaciones_se_agrupan_en_OperationSets_de_200_como_maximo()
    {
        var assignments = Enumerable.Range(1, 201)
            .Select(i => Assignment(i, D(2027, 1, 4, 8), D(2027, 1, 29, 17), 10m, Seg(D(2027, 1, 4, 8), D(2027, 1, 29, 17), 600m)))
            .ToList();

        var plan = AssignmentContourPlanner.Build(assignments);

        Assert.Equal(201, plan.Operations.Count);
        Assert.Equal(new[] { 200, 1 }, plan.Batches.Select(b => b.Count).ToArray());
        Assert.Equal(PlatformLimits.MaxOperationsPerOperationSet, plan.Batches[0].Count);
    }

    [Fact]
    public void Una_asignacion_de_mas_de_100_meses_se_envia_en_dos_operaciones_y_la_suma_es_exacta()
    {
        // 2020-01 .. 2028-05 = 101 meses; un solo segmento repartido por tiempo natural (sin calendario).
        var a = Assignment(5, D(2020, 1, 1, 8), D(2028, 5, 31, 17), 1000m, Seg(D(2020, 1, 1, 8), D(2028, 5, 31, 17), 60000m));

        var plan = AssignmentContourPlanner.Build([a]);

        var item = Assert.Single(plan.Items);
        Assert.Equal(101, item.Contours.Count);
        Assert.Equal(2, plan.Operations.Count);
        Assert.Equal(new[] { 100, 1 }, plan.Operations.Select(o => o.Contours.Count).ToArray());
        Assert.Equal(new[] { 1, 2 }, plan.Operations.Select(o => o.Part).ToArray());
        Assert.All(plan.Operations, o => Assert.Equal(2, o.Parts));
        Assert.Single(plan.Batches);
        Assert.Equal(60000m, item.Contours.Sum(c => c.Minutes));
    }

    [Fact]
    public void El_redondeo_a_2_decimales_lo_absorbe_el_ultimo_mes_y_la_suma_coincide_con_el_total_del_MPP()
    {
        // 1000 minutos del 1 de enero al 1 de abril (fin a medianoche: abril no cuenta): 31/90, 28/90 y 31/90 por tiempo natural.
        var a = Assignment(6, D(2027, 1, 1), D(2027, 4, 1), null, Seg(D(2027, 1, 1), D(2027, 4, 1), 1000m));

        var item = Assert.Single(AssignmentContourPlanner.Build([a]).Items);

        Assert.Equal(new[] { 344.44m, 311.11m, 344.45m }, Minutes(item));
        Assert.Equal(1000m, item.Contours.Sum(c => c.Minutes));
        Assert.Equal(1000m, item.TotalMinutes);
        Assert.Equal("2027-04-01T00:00:00+02:00", AssignmentContourPlanner.Iso(item.Contours[^1].End));
    }

    [Fact]
    public void Si_PO_tiene_horas_fuera_del_rango_del_MPP_se_anaden_tramos_de_0_minutos_en_esos_dias()
    {
        var a = Assignment(7, D(2027, 2, 1, 8), D(2027, 3, 31, 17), 50m,
            Seg(D(2027, 2, 1, 8), D(2027, 2, 26, 17), 1200m),
            Seg(D(2027, 3, 1, 8), D(2027, 3, 31, 17), 1800m));
        var item = Assert.Single(AssignmentContourPlanner.Build([a]).Items);
        var po = new List<AssignmentWorkSlice> { new(D(2027, 1, 20), 8m), new(D(2027, 1, 21), 8m), new(D(2027, 2, 2), 8m), new(D(2027, 4, 5), 8m) };

        var withPo = AssignmentContourPlanner.WithPoMonths(item, po);

        Assert.Equal(2, withPo.ZeroFromPo);
        Assert.Equal(new[] { "2027-01-20T00:00:00+01:00", "2027-02-01T00:00:00+01:00", "2027-03-01T00:00:00+01:00", "2027-04-05T00:00:00+02:00" }, Starts(withPo));
        Assert.Equal(new[] { "2027-01-22T00:00:00+01:00", "2027-03-01T00:00:00+01:00", "2027-04-01T00:00:00+02:00", "2027-04-06T00:00:00+02:00" }, Ends(withPo));
        Assert.Equal(new[] { 0m, 1200m, 1800m, 0m }, Minutes(withPo));
        var diffs = AssignmentContourPlanner.Compare(AssignmentContourPlanner.MppHoursByMonth(withPo.Contours), AssignmentContourPlanner.PoHoursByMonth(po),
            AssignmentContourPlanner.ReportThresholdHours);
        Assert.Equal(new[] { "2027-01", "2027-02", "2027-03", "2027-04" }, diffs.Select(d => d.Month).ToArray());
    }

    private static PlannedAssignment WithActuals(PlannedAssignment a, decimal actualHours, params MppTimephasedSegment[] actual)
    {
        var timephased = new Dictionary<string, List<MppTimephasedSegment>>(a.Source.Timephased) { ["ActualRegularWork"] = actual.ToList() };
        return a with { Source = a.Source with { Timephased = timephased, ActualWorkHours = actualHours } };
    }

    private static AssignmentPlannedWork Po(PlannedAssignment a, DateTime start, DateTime finish) => new(a.AssignmentId, start, finish, []);

    [Fact]
    public void Con_trabajo_real_solo_se_reparte_el_restante_desde_el_dia_siguiente_a_la_fecha_de_estado_y_los_meses_pasados_no_se_envian()
    {
        // Real: enero (20 h) y 1-15 de febrero (10 h); restante: 16-28 de febrero (10 h), marzo (40 h) y abril (30 h). Fecha de estado 15/02 17:00.
        var a = WithActuals(Assignment(9, D(2027, 1, 4, 8), D(2027, 4, 30, 17), 110m,
                Seg(D(2027, 2, 16, 8), D(2027, 2, 26, 17), 600m),
                Seg(D(2027, 3, 1, 8), D(2027, 3, 31, 17), 2400m),
                Seg(D(2027, 4, 1, 8), D(2027, 4, 30, 17), 1800m)),
            30m, Seg(D(2027, 1, 4, 8), D(2027, 1, 29, 17), 1200m), Seg(D(2027, 2, 1, 8), D(2027, 2, 15, 17), 600m));

        var plan = AssignmentContourPlanner.Build([a], context: new AssignmentContourContext(StatusDate: D(2027, 2, 15, 17)));

        var item = Assert.Single(plan.Items);
        Assert.Equal(new[] { 600m, 2400m, 1800m }, Minutes(item));
        Assert.Equal(new[] { "2027-02-16T00:00:00+01:00", "2027-03-01T00:00:00+01:00", "2027-04-01T00:00:00+02:00" }, Starts(item));
        Assert.Equal(4800m, item.TotalMinutes);                 // Work 110 h - real 30 h = 80 h
        Assert.Null(item.Note);
        Assert.Equal(D(2027, 2, 16), item.EditableFrom);
        // La verificación solo compara lo que se puede cambiar: los tramos de PO anteriores al 16/02 quedan fuera.
        var poSlices = new List<AssignmentWorkSlice> { new(D(2027, 1, 10), 8m), new(D(2027, 2, 10), 8m), new(D(2027, 2, 17), 8m) };
        Assert.Equal(new[] { D(2027, 2, 17) }, AssignmentContourPlanner.CoveredSlices(item, poSlices).Select(s => s.LocalStart).ToArray());
    }

    [Fact]
    public void Una_asignacion_de_una_tarea_completada_al_100_se_omite()
    {
        var a = Assignment(10, D(2027, 1, 4, 8), D(2027, 1, 29, 17), 10m, Seg(D(2027, 1, 4, 8), D(2027, 1, 29, 17), 600m));
        a = a with { Task = a.Task with { Source = a.Task.Source with { PercentComplete = 100m } } };

        var plan = AssignmentContourPlanner.Build([a]);

        Assert.Empty(plan.Items);
        Assert.Equal(AssignmentContourPlanner.CompletedReason, Assert.Single(plan.Skipped).Reason);
        Assert.Single(AssignmentContourPlanner.Build([a], context: new AssignmentContourContext(SkipCompletedTasks: false)).Items);
    }

    [Fact]
    public void Si_las_fechas_de_PO_difieren_los_tramos_quedan_dentro_del_rango_de_PO_con_las_horas_de_fuera_en_el_borde_y_el_total_del_MPP()
    {
        var a = Assignment(11, D(2027, 2, 1, 8), D(2027, 4, 30, 17), 100m,
            Seg(D(2027, 2, 1, 8), D(2027, 2, 26, 17), 600m),
            Seg(D(2027, 3, 1, 8), D(2027, 3, 31, 17), 3000m),
            Seg(D(2027, 4, 1, 8), D(2027, 4, 30, 17), 2400m));
        var po = new Dictionary<Guid, AssignmentPlannedWork> { [a.AssignmentId] = Po(a, D(2027, 3, 1, 8), D(2027, 5, 14, 17)) };

        var item = Assert.Single(AssignmentContourPlanner.Build([a], context: new AssignmentContourContext(Po: po)).Items);

        // Febrero (fuera de PO) se suma a marzo; mayo (dentro de PO, sin trabajo en el MPP, en el borde) no se envía para no mover el fin.
        Assert.Equal(new[] { 3600m, 2400m }, Minutes(item));
        Assert.Equal(new[] { "2027-03-01T08:00:00+01:00", "2027-04-01T00:00:00+02:00" }, Starts(item));
        Assert.Equal(new[] { "2027-04-01T00:00:00+02:00", "2027-05-01T00:00:00+02:00" }, Ends(item));
        Assert.Equal(6000m, item.Contours.Sum(c => c.Minutes));
        Assert.Contains("fechas en PO 2027-03-01..2027-05-14", item.Note);
        Assert.Equal(D(2027, 5, 14, 17), item.EditableTo);
    }

    [Fact]
    public void Si_el_rango_del_MPP_no_se_solapa_con_el_de_PO_la_asignacion_se_omite()
    {
        var a = Assignment(12, D(2027, 2, 1, 8), D(2027, 2, 26, 17), 10m, Seg(D(2027, 2, 1, 8), D(2027, 2, 26, 17), 600m));
        var po = new Dictionary<Guid, AssignmentPlannedWork> { [a.AssignmentId] = Po(a, D(2027, 6, 1, 8), D(2027, 7, 30, 17)) };

        var plan = AssignmentContourPlanner.Build([a], context: new AssignmentContourContext(Po: po));

        Assert.Empty(plan.Items);
        Assert.Equal(AssignmentContourPlanner.NoOverlapReason, Assert.Single(plan.Skipped).Reason);
    }

    [Fact]
    public void El_error_anidado_de_ExecuteOperationSet_da_el_errorKey_interno_y_los_indices()
    {
        const string body = @"Dataverse devolvió 400 Bad Request en POST msdyn_ExecuteOperationSetV1. Respuesta: {""error"":{""code"":""0x80040224"",""message"":""{\""code\"":\""-1945829329\"",\""message\"":\""{\\\""errorId\\\"":-1945829329,\\\""errorKey\\\"":\\\""E_BATCHFAILED\\\"",\\\""failedBatchRequestIndex\\\"":8,\\\""failedBatchRequestError\\\"":{\\\""errorKey\\\"":\\\""E_BATCHFAILED\\\"",\\\""failedBatchRequestIndex\\\"":5,\\\""failedBatchRequestError\\\"":{\\\""errorKey\\\"":\\\""E_FINISHEDITCONSCONFLICT\\\""}}}\""}}";

        var (key, indexes) = AssignmentContourErrors.Parse(body);

        Assert.Equal("E_FINISHEDITCONSCONFLICT", key);
        Assert.Equal(new[] { 8, 5 }, indexes.ToArray());
    }
}
