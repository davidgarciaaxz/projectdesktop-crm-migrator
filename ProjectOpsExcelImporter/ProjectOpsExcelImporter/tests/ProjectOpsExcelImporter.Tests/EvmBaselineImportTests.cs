using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

public class EvmBaselineImportTests
{
    private const string SampleJson = """
    {
      "schemaVersion": 1, "sourceFile": "Proyecto.mpp", "projectName": "Proyecto", "generatedAt": "2026-12-01T10:00:00",
      "baselines": [ { "number": 1, "savedOn": "2026-03-15T08:30:00", "leafTasks": 2, "assignments": 3, "totalCost": 1450.50 } ],
      "evBaseline": { "number": 1, "selection": "latestWithData", "savedOn": "2026-03-15T08:30:00" },
      "controls": { "projectSummaryCost": 1450.50, "leafTasksCost": 1450.50, "assignmentsCost": 1300.00, "fixedCost": 200.00, "residualCost": -49.50, "monthsTotal": 1450.50 },
      "tasks": [
        {
          "taskUniqueId": 12, "taskId": 5, "outlineNumber": "1.2", "wbs": "1.2", "name": "Tarea A",
          "baselineStart": "2026-01-05T09:00:00", "baselineFinish": "2026-02-27T18:00:00",
          "bac": 1000.00, "baselineWork": 80.0, "baselineFixedCost": 200.00, "fixedCostAccrual": "Prorated",
          "assignmentsCost": 850.00, "residualCost": -50.00,
          "assignments": [
            { "resourceUniqueId": 1, "resourceName": "Ana", "resourceType": "Work", "workContour": "Flat", "baselineCost": 600.00, "baselineWork": 60.0, "baselineQuantity": 0,
              "months": [ { "period": "2026-01", "cost": 400.00, "work": 40.0 }, { "period": "2026-02", "cost": 200.00, "work": 20.0 } ] },
            { "resourceUniqueId": 2, "resourceName": "Cemento", "resourceType": "Material", "workContour": "Flat", "baselineCost": 150.00, "baselineWork": 0, "baselineQuantity": 10,
              "months": [ { "period": "2026-01", "cost": 150.00, "work": 0 } ] },
            { "resourceUniqueId": 3, "resourceName": "Viajes", "resourceType": "Cost", "workContour": "Flat", "baselineCost": 100.00, "baselineWork": 0, "baselineQuantity": 0,
              "months": [ { "period": "2026-02", "cost": 100.00, "work": 0 } ] }
          ],
          "months": [
            { "period": "2026-01", "assignmentsCost": 550.00, "fixedCost": 100.00, "residualCost": -25.00, "totalCost": 625.00, "work": 40.0 },
            { "period": "2026-02", "assignmentsCost": 300.00, "fixedCost": 100.00, "residualCost": -25.00, "totalCost": 375.00, "work": 20.0 }
          ],
          "warnings": [ "aviso de prueba" ]
        },
        {
          "taskUniqueId": 20, "taskId": 6, "wbs": "", "name": "Tarea B", "baselineStart": "2026-03-02T09:00:00", "baselineFinish": "2026-03-31T18:00:00",
          "bac": 450.50, "baselineWork": 0, "baselineFixedCost": 450.50, "fixedCostAccrual": "End", "assignmentsCost": 0, "residualCost": 0,
          "assignments": [], "months": [ { "period": "2026-03", "assignmentsCost": 0, "fixedCost": 450.50, "residualCost": 0, "totalCost": 450.50, "work": 0 } ]
        }
      ]
    }
    """;

    private static EvmBaselineFile Sample() => EvmBaselineFileReader.Parse(SampleJson);

    // ---- Lectura del JSON ----

    [Fact]
    public void Lectura_del_JSON_carga_cabecera_controles_tareas_asignaciones_y_meses()
    {
        var file = Sample();

        Assert.Equal(1, file.SchemaVersion);
        Assert.Equal("Proyecto.mpp", file.SourceFile);
        Assert.Equal(1, file.EvBaseline.Number);
        Assert.Equal("latestWithData", file.EvBaseline.Selection);
        Assert.Equal(new DateTime(2026, 3, 15, 8, 30, 0), file.EvBaseline.SavedOn);
        Assert.Equal(1450.50m, file.Controls.LeafTasksCost);
        Assert.Equal(-49.50m, file.Controls.ResidualCost);
        Assert.Equal(2, file.Tasks.Count);

        var task = file.Tasks[0];
        Assert.Equal((12, 5, "1.2"), (task.TaskUniqueId, task.TaskId, task.Wbs));
        Assert.Equal(new DateTime(2026, 1, 5, 9, 0, 0), task.BaselineStart);
        Assert.Equal((1000.00m, 80.0m, 200.00m, -50.00m), (task.Bac, task.BaselineWork, task.BaselineFixedCost, task.ResidualCost));
        Assert.Equal(3, task.Assignments.Count);
        Assert.Equal("Material", task.Assignments[1].ResourceType);
        Assert.Equal(2, task.Assignments[0].Months.Count);
        Assert.Equal(2, task.Months.Count);
        Assert.Equal(625.00m, task.Months[0].TotalCost);
        Assert.Single(task.Warnings!);
        Assert.Empty(file.Tasks[1].Assignments);
    }

    [Theory]
    [InlineData("""{ "schemaVersion": 2, "evBaseline": { "number": 1 }, "tasks": [] }""")]
    [InlineData("""{ "schemaVersion": 1, "evBaseline": { "number": 11 }, "tasks": [] }""")]
    [InlineData("""{ "schemaVersion": 1, "evBaseline": { "number": 0 }, "tasks": [ { "taskUniqueId": 1 }, { "taskUniqueId": 1 } ] }""")]
    [InlineData("""{ "schemaVersion": 1, "evBaseline": { "number": 0 }, "tasks": [ { "taskUniqueId": 1, "months": [ { "period": "2026-13" } ] } ] }""")]
    [InlineData("no es json")]
    public void Lectura_del_JSON_rechaza_version_numero_duplicados_y_periodos_no_validos(string json)
        => Assert.Throws<InvalidDataException>(() => EvmBaselineFileReader.Parse(json));

    [Fact]
    public void Lectura_del_JSON_acepta_linea_base_0_y_sin_fecha_de_guardado()
    {
        var file = EvmBaselineFileReader.Parse("""{ "schemaVersion": 1, "evBaseline": { "number": 0, "selection": "override", "savedOn": null }, "tasks": [] }""");

        Assert.Equal(0, file.EvBaseline.Number);
        Assert.Null(file.EvBaseline.SavedOn);
        Assert.Empty(file.Tasks);
    }

    [Fact]
    public void Lectura_del_JSON_acepta_campos_opcionales_a_null_e_importes_como_texto()
    {
        const string json = """
        {
          "schemaVersion": 1, "evBaseline": { "number": 1, "savedOn": null }, "warnings": null,
          "tasks": [
            {
              "taskUniqueId": 1, "taskId": 1, "name": "T", "baselineStart": null, "baselineFinish": null, "bac": "12.50", "baselineWork": null,
              "baselineFixedCost": null, "assignmentsCost": null, "residualCost": null, "warnings": null,
              "assignments": [
                { "resourceUniqueId": 1, "resourceType": "Work", "workContour": null, "baselineCost": 8.00, "baselineWork": 4.0, "baselineQuantity": null,
                  "months": [ { "period": "2026-01", "cost": "8.00", "work": 4.0 } ] },
                { "resourceUniqueId": 2, "resourceType": "Material", "workContour": null, "baselineCost": null, "baselineWork": null, "baselineQuantity": 3,
                  "months": [ { "period": "2026-01", "cost": "12.50", "work": null } ] }
              ],
              "months": [ { "period": "2026-01", "assignmentsCost": null, "fixedCost": null, "residualCost": null, "totalCost": "12.50", "work": null } ]
            }
          ]
        }
        """;

        var file = EvmBaselineFileReader.Parse(json);

        var task = Assert.Single(file.Tasks);
        Assert.Null(file.EvBaseline.SavedOn);
        Assert.Null(task.BaselineStart);
        Assert.Null(task.BaselineWork);
        Assert.Equal(12.50m, task.Bac);
        Assert.Equal(0m, task.BaselineFixedCost);
        Assert.Null(task.Assignments[0].BaselineQuantity);
        Assert.Null(task.Assignments[1].BaselineWork);
        Assert.Equal(0m, task.Assignments[1].BaselineCost);
        var row = Assert.Single(EvmBaselineMapper.MonthRows(task));
        Assert.Equal(new EvmMonthRow(new DateOnly(2026, 1, 1), 0m, 8.00m, 12.50m, 0m, 0m, 0m, 12.50m), row);
    }

    // ---- Reparto por tipo de recurso ----

    [Fact]
    public void Coste_de_la_tarea_se_reparte_por_tipo_de_recurso()
    {
        var costs = EvmBaselineMapper.TaskCosts(Sample().Tasks[0]);

        Assert.Equal(new EvmTaskCosts(600.00m, 150.00m, 100.00m), costs);
    }

    [Fact]
    public void Tarea_sin_asignaciones_tiene_coste_por_tipo_cero()
        => Assert.Equal(new EvmTaskCosts(0m, 0m, 0m), EvmBaselineMapper.TaskCosts(Sample().Tasks[1]));

    [Theory]
    [InlineData("Work", EvmCostBucket.Labor)]
    [InlineData("work", EvmCostBucket.Labor)]
    [InlineData("Material", EvmCostBucket.Material)]
    [InlineData("Cost", EvmCostBucket.Expense)]
    [InlineData("Otro", EvmCostBucket.None)]
    [InlineData(null, EvmCostBucket.None)]
    public void Tipo_de_recurso_se_asigna_a_su_cubo(string? type, EvmCostBucket expected)
        => Assert.Equal(expected, EvmBaselineMapper.Bucket(type));

    [Fact]
    public void Asignaciones_de_tipo_desconocido_no_entran_en_el_reparto_y_se_cuentan()
    {
        var task = new EvmTask
        {
            Assignments = [new EvmAssignment { ResourceType = "Work", BaselineCost = 10m }, new EvmAssignment { ResourceType = "Raro", BaselineCost = 99m }]
        };

        Assert.Equal(new EvmTaskCosts(10m, 0m, 0m), EvmBaselineMapper.TaskCosts(task));
        Assert.Equal(1, EvmBaselineMapper.UnknownTypeAssignments(task));
    }

    // ---- Reparto por mes ----

    [Fact]
    public void Meses_de_la_tarea_reparten_el_coste_por_tipo_y_toman_fijo_residuo_total_y_esfuerzo_de_months()
    {
        var rows = EvmBaselineMapper.MonthRows(Sample().Tasks[0]);

        Assert.Equal(2, rows.Count);
        Assert.Equal(new EvmMonthRow(new DateOnly(2026, 1, 1), 40.0m, 400.00m, 150.00m, 0m, 100.00m, -25.00m, 625.00m), rows[0]);
        Assert.Equal(new EvmMonthRow(new DateOnly(2026, 2, 1), 20.0m, 200.00m, 0m, 100.00m, 100.00m, -25.00m, 375.00m), rows[1]);
    }

    [Fact]
    public void Meses_solo_con_coste_fijo_salen_sin_coste_por_tipo()
    {
        var row = Assert.Single(EvmBaselineMapper.MonthRows(Sample().Tasks[1]));

        Assert.Equal(new EvmMonthRow(new DateOnly(2026, 3, 1), 0m, 0m, 0m, 0m, 450.50m, 0m, 450.50m), row);
    }

    [Fact]
    public void Un_mes_que_solo_aparece_en_una_asignacion_se_incluye_ordenado_por_fecha()
    {
        var task = new EvmTask
        {
            Months = [new EvmTaskMonth { Period = "2026-05", TotalCost = 5m }],
            Assignments = [new EvmAssignment { ResourceType = "Cost", Months = [new EvmAssignmentMonth { Period = "2026-04", Cost = 7m }] }]
        };

        var rows = EvmBaselineMapper.MonthRows(task);

        Assert.Equal([new DateOnly(2026, 4, 1), new DateOnly(2026, 5, 1)], rows.Select(r => r.PeriodStart));
        Assert.Equal(7m, rows[0].Expense);
        Assert.Equal(0m, rows[0].Total);
    }

    [Fact]
    public void La_suma_de_los_meses_de_las_tareas_coincide_con_el_total_de_control_del_ejemplo()
    {
        var file = Sample();

        var total = file.Tasks.SelectMany(EvmBaselineMapper.MonthRows).Sum(r => r.Total);

        Assert.Equal(file.Controls.LeafTasksCost, total);
    }

    // ---- fixedCostAccrual ----

    [Theory]
    [InlineData("Start", 1)]
    [InlineData("Prorated", 2)]
    [InlineData("End", 3)]
    [InlineData("end", 3)]
    [InlineData(" Prorated ", 2)]
    [InlineData("Otro", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Reparto_del_coste_fijo_se_mapea_a_la_opcion(string? accrual, int? expected)
        => Assert.Equal(expected, EvmBaselineMapper.FixedCostAccrualCode(accrual));

    // ---- Cabecera ----

    [Fact]
    public void Nombre_de_la_cabecera_lleva_la_fecha_de_guardado_si_existe()
        => Assert.Equal("MPP LB1 2026-03-15", EvmBaselineMapper.HeaderName(1, new DateTime(2026, 3, 15, 8, 30, 0)));

    [Fact]
    public void Nombre_de_la_cabecera_sin_fecha_es_solo_el_numero()
        => Assert.Equal("MPP LB0", EvmBaselineMapper.HeaderName(0, null));

    [Fact]
    public void Plan_de_la_cabecera_calcula_fechas_minima_y_maxima_recuentos_y_descripcion()
    {
        var plan = EvmBaselineMapper.HeaderPlan(Sample());

        Assert.Equal("MPP LB1 2026-03-15", plan.Name);
        Assert.Equal(1, plan.Number);
        Assert.Equal(new DateTime(2026, 1, 5, 9, 0, 0), plan.Start);
        Assert.Equal(new DateTime(2026, 3, 31, 18, 0, 0), plan.Finish);
        Assert.Equal(2, plan.TaskCount);
        Assert.Equal(3, plan.AssignmentCount);
        Assert.Equal(1450.50m, plan.ProjectCost);
        Assert.Equal("Importada de Proyecto.mpp (latestWithData)", plan.Description);
    }

    [Fact]
    public void Plan_de_la_cabecera_sin_tareas_no_tiene_fechas()
    {
        var plan = EvmBaselineMapper.HeaderPlan(new EvmBaselineFile());

        Assert.Null(plan.Start);
        Assert.Null(plan.Finish);
        Assert.Equal(0, plan.TaskCount);
    }

    // ---- Primer día del mes y axz_periodstart ----

    [Theory]
    [InlineData("2026-01", 2026, 1, 1)]
    [InlineData("2026-12", 2026, 12, 1)]
    [InlineData("2028-02", 2028, 2, 1)]
    public void Primer_dia_del_mes_de_un_periodo(string period, int year, int month, int day)
        => Assert.Equal(new DateOnly(year, month, day), EvmBaselineMapper.FirstDayOfMonth(period));

    [Theory]
    [InlineData("2026-13")]
    [InlineData("2026-1")]
    [InlineData("26-01")]
    [InlineData("")]
    public void Periodo_no_valido_lanza_excepcion(string period)
        => Assert.Throws<InvalidDataException>(() => EvmBaselineMapper.FirstDayOfMonth(period));

    [Theory]
    [InlineData("DateOnly", "2026-03-01")]
    [InlineData("TimeZoneIndependent", "2026-03-01T00:00:00")]
    [InlineData("UserLocal", "2026-02-28T23:00:00Z")]       // invierno: Romance Standard Time = UTC+1
    public void Inicio_de_periodo_se_escribe_segun_el_DateTimeBehavior(string behavior, string expected)
        => Assert.Equal(expected, EvmBaselineMapper.FormatPeriodStart(new DateOnly(2026, 3, 1), behavior));

    [Fact]
    public void Inicio_de_periodo_UserLocal_en_verano_resta_dos_horas()
        => Assert.Equal("2026-06-30T22:00:00Z", EvmBaselineMapper.FormatPeriodStart(new DateOnly(2026, 7, 1), "UserLocal"));

    [Theory]
    [InlineData("2026-03-01", "DateOnly", 2026, 3, 1)]
    [InlineData("2026-03-01T00:00:00Z", "TimeZoneIndependent", 2026, 3, 1)]
    [InlineData("2026-02-28T23:00:00Z", "UserLocal", 2026, 3, 1)]
    [InlineData("2026-06-30T22:00:00Z", "UserLocal", 2026, 7, 1)]
    public void Inicio_de_periodo_leido_de_Dataverse_se_normaliza_al_dia_1(string raw, string behavior, int year, int month, int day)
        => Assert.Equal(new DateOnly(year, month, day), EvmBaselineMapper.NormalizePeriodStart(raw, behavior));

    [Theory]
    [InlineData("DateOnly")]
    [InlineData("TimeZoneIndependent")]
    [InlineData("UserLocal")]
    public void Inicio_de_periodo_escrito_y_leido_da_el_mismo_dia(string behavior)
    {
        foreach (var day in new[] { new DateOnly(2026, 1, 1), new DateOnly(2026, 3, 1), new DateOnly(2026, 7, 1), new DateOnly(2026, 10, 1) })
            Assert.Equal(day, EvmBaselineMapper.NormalizePeriodStart(EvmBaselineMapper.FormatPeriodStart(day, behavior), behavior));
    }

    [Fact]
    public void Resumen_calcula_meses_upsert_y_diferencia_con_el_control()
    {
        var summary = new EvmBaselineSummary(1, true, 2, 0, 0, 0, 3, 1, 4, 2, 0, 0, 1450.00m, 1450.50m, 1450.50m);

        Assert.Equal(4, summary.PeriodsUpserted);
        Assert.Equal(-0.50m, summary.Difference);
        Assert.Null(new EvmBaselineSummary(1, true, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, null, 0m, 10m).Difference);
    }

    // ---- Decisión de cabecera (crear / reutilizar) ----

    private static readonly Guid HeaderId = Guid.Parse("1c1a6c2a-2a85-422e-a6fa-7c07b1f18922");

    private static EvmExistingHeader Header(int? source = 2, int? mppNumber = 1, string? date = "2026-03-15T07:30:00Z", int? status = 4, Guid? id = null)
        => new(id ?? HeaderId, "MPP LB1 2026-03-15", source, mppNumber, 1, status, date);

    [Fact]
    public void Cabecera_se_reutiliza_si_coinciden_numero_source_y_fecha_al_minuto()
    {
        // 2026-03-15 08:30 hora local (UTC+1 en invierno) = 07:30 UTC; los segundos no cuentan.
        var decision = EvmBaselineMapper.DecideHeader([Header(date: "2026-03-15T07:30:45Z")], 1, new DateTime(2026, 3, 15, 8, 30, 0), EvmBaselineMapper.UserLocal);

        Assert.Equal(EvmHeaderAction.Reuse, decision.Action);
        Assert.Equal(HeaderId, decision.Existing!.Id);
    }

    [Fact]
    public void Cabecera_se_crea_si_la_fecha_difiere_en_un_minuto()
    {
        var decision = EvmBaselineMapper.DecideHeader([Header(date: "2026-03-15T07:31:00Z")], 1, new DateTime(2026, 3, 15, 8, 30, 0), EvmBaselineMapper.UserLocal);

        Assert.Equal(EvmHeaderAction.Create, decision.Action);
        Assert.Null(decision.Existing);
    }

    [Fact]
    public void Cabecera_en_verano_compara_la_fecha_convertida_a_UTC()
    {
        var decision = EvmBaselineMapper.DecideHeader([Header(date: "2026-07-15T06:30:00Z")], 1, new DateTime(2026, 7, 15, 8, 30, 0), EvmBaselineMapper.UserLocal);

        Assert.Equal(EvmHeaderAction.Reuse, decision.Action);
    }

    [Theory]
    [InlineData(1, 1)]      // source distinto de MPP Migration
    [InlineData(null, 1)]   // source vacío
    [InlineData(2, 2)]      // número MPP distinto
    [InlineData(2, null)]   // número MPP vacío
    public void Cabecera_se_crea_si_el_source_o_el_numero_no_coinciden(int? source, int? mppNumber)
    {
        var decision = EvmBaselineMapper.DecideHeader([Header(source: source, mppNumber: mppNumber)], 1, new DateTime(2026, 3, 15, 8, 30, 0), EvmBaselineMapper.UserLocal);

        Assert.Equal(EvmHeaderAction.Create, decision.Action);
    }

    [Fact]
    public void Cabecera_con_savedOn_null_se_reutiliza_solo_por_numero_y_source()
    {
        var decision = EvmBaselineMapper.DecideHeader([Header(date: "1999-01-01T00:00:00Z")], 1, null, EvmBaselineMapper.UserLocal);

        Assert.Equal(EvmHeaderAction.Reuse, decision.Action);
        Assert.Equal(EvmHeaderAction.Create, EvmBaselineMapper.DecideHeader([Header(source: 1)], 1, null, EvmBaselineMapper.UserLocal).Action);
        Assert.Equal(EvmHeaderAction.Create, EvmBaselineMapper.DecideHeader([Header(mppNumber: 3)], 1, null, EvmBaselineMapper.UserLocal).Action);
    }

    [Fact]
    public void Cabecera_sin_cabeceras_existentes_se_crea_y_el_siguiente_numero_es_el_maximo_mas_uno()
    {
        Assert.Equal(EvmHeaderAction.Create, EvmBaselineMapper.DecideHeader([], 1, null, EvmBaselineMapper.UserLocal).Action);
        Assert.Equal(1, EvmBaselineMapper.NextBaselineNumber([]));
        Assert.Equal(8, EvmBaselineMapper.NextBaselineNumber([Header() with { BaselineNumber = 3 }, Header(id: Guid.NewGuid()) with { BaselineNumber = 7 }]));
    }

    [Theory]
    [InlineData("DateOnly", "2026-03-15")]
    [InlineData("TimeZoneIndependent", "2026-03-15T08:30:00Z")]
    [InlineData("UserLocal", "2026-03-15T07:30:00Z")]
    public void Fecha_de_la_cabecera_se_compara_segun_el_DateTimeBehavior(string behavior, string existing)
    {
        var savedOn = new DateTime(2026, 3, 15, 8, 30, 0);

        Assert.True(EvmBaselineMapper.HeaderDateMatches(existing, savedOn, behavior));
        Assert.False(EvmBaselineMapper.HeaderDateMatches(null, savedOn, behavior));
        Assert.False(EvmBaselineMapper.HeaderDateMatches("no es una fecha", savedOn, behavior));
    }

    // ---- Clasificación de tareas ----

    [Fact]
    public void Tareas_se_clasifican_en_a_crear_existentes_y_existentes_con_diferencias()
    {
        var file = Sample();   // tarea 12 (bac 1000.00) y tarea 20 (bac 450.50)
        var existing = new Dictionary<string, EvmExistingTask> { ["12"] = new(Guid.NewGuid(), 1000.00m) };

        var result = EvmBaselineMapper.ClassifyTasks(file.Tasks, existing);

        Assert.Equal([20], result.ToCreate.Select(t => t.TaskUniqueId));
        Assert.Equal([12], result.Existing.Select(m => m.Task.TaskUniqueId));
        Assert.Empty(result.WithDifferences);
    }

    [Theory]
    [InlineData(1000.00, false)]
    [InlineData(1000.01, false)]   // 0,01 exacto: dentro de la tolerancia
    [InlineData(999.99, false)]
    [InlineData(1000.02, true)]
    [InlineData(900.00, true)]
    public void Tarea_existente_tiene_diferencias_si_axz_totalcost_difiere_en_mas_de_un_centimo(double existingCost, bool hasDifference)
    {
        var file = Sample();
        var existing = new Dictionary<string, EvmExistingTask> { ["12"] = new(Guid.NewGuid(), (decimal)existingCost) };

        var result = EvmBaselineMapper.ClassifyTasks(file.Tasks, existing);

        Assert.Equal(hasDifference, Assert.Single(result.Existing).HasDifference);
        Assert.Equal(hasDifference ? 1 : 0, result.WithDifferences.Count);
    }

    [Fact]
    public void Tareas_sin_ninguna_existente_se_crean_todas_y_con_todas_existentes_no_se_crea_ninguna()
    {
        var file = Sample();
        var all = file.Tasks.ToDictionary(t => t.TaskUniqueId.ToString(), t => new EvmExistingTask(Guid.NewGuid(), t.Bac));

        Assert.Equal(2, EvmBaselineMapper.ClassifyTasks(file.Tasks, new Dictionary<string, EvmExistingTask>()).ToCreate.Count);
        var second = EvmBaselineMapper.ClassifyTasks(file.Tasks, all);
        Assert.Empty(second.ToCreate);
        Assert.Equal(2, second.Existing.Count);
        Assert.Empty(second.WithDifferences);
    }

    // ---- Tag de mantenimiento de líneas base ----

    [Theory]
    [InlineData("axz_projecttaskbaselineperiod", "axz_projecttaskbaselineperiods", "axz_projecttaskbaselineperiods?tag=axz-baseline-maintenance")]
    [InlineData("axz_projecttaskbaselineperiod", "axz_projecttaskbaselineperiods(1c1a6c2a)", "axz_projecttaskbaselineperiods(1c1a6c2a)?tag=axz-baseline-maintenance")]
    [InlineData("axz_projecttaskbaselineperiod", "x?$select=a", "x?$select=a&tag=axz-baseline-maintenance")]
    [InlineData("axz_projectbaseline", "axz_projectbaselines(1c1a6c2a)", "axz_projectbaselines(1c1a6c2a)")]
    [InlineData("axz_projecttaskbaseline", "axz_projecttaskbaselines", "axz_projecttaskbaselines")]
    public void El_tag_de_mantenimiento_solo_se_envia_en_los_meses(string entity, string url, string expected)
    {
        Assert.Equal("axz-baseline-maintenance", EvmBaselineMapper.BaselineMaintenanceTag);
        Assert.Equal(expected, EvmBaselineMapper.WithMaintenanceTag(entity, url));
    }

    // ---- Error de inmutabilidad ----

    [Theory]
    [InlineData(400, """Dataverse devolvió 400 Bad Request en PATCH https://x/api/data/v9.2/axz_projectbaselines(1c1a6c2a). Respuesta: {"error":{"code":"0x80040265","message":"La Project Baseline completada no se puede modificar."}}""")]
    [InlineData(400, "La Project Baseline completada no se puede modificar.")]
    [InlineData(400, "LA PROJECT BASELINE COMPLETADA NO SE PUEDE MODIFICAR.")]
    [InlineData(null, """{"error":{"code":"0x80040265","message":"blocked"}}""")]
    [InlineData(500, """{"error":{"code":"0x80040265"}}""")]
    public void Error_de_inmutabilidad_se_detecta_por_codigo_o_por_texto(int? status, string message)
        => Assert.True(EvmBaselineMapper.IsImmutabilityError((System.Net.HttpStatusCode?)status, message));

    [Theory]
    [InlineData(400, """{"error":{"code":"0x80040203","message":"Invalid property 'axz_foo'."}}""")]
    [InlineData(400, "Bad Request")]
    [InlineData(500, "La Project Baseline completada no se puede modificar.")]
    [InlineData(null, "no se puede modificar")]
    [InlineData(400, "")]
    [InlineData(400, null)]
    [InlineData(401, "Unauthorized")]
    public void Otros_errores_no_son_de_inmutabilidad_y_deben_fallar(int? status, string? message)
        => Assert.False(EvmBaselineMapper.IsImmutabilityError((System.Net.HttpStatusCode?)status, message));
}
