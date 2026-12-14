using Xunit;
using ProjectOpsExcelImporter.Calendars;
using static ProjectOpsExcelImporter.Tests.Dump;

namespace ProjectOpsExcelImporter.Tests;

public class DurationByDatesTests
{
    private static readonly TaskDurationRules Rules = new();

    private static CalendarImportSettings Settings(string policy = DurationByDatesPolicy.Adjust, decimal? minPercent = null)
    {
        var settings = new CalendarImportSettings { ImportTasks = true, DurationByDatesPolicy = policy };
        if (minPercent is { } percent) settings.DurationByDatesMinDiffPercent = percent;
        return settings;
    }

    /// <summary>Calendario L-V de 8 h (08:00-12:00 y 13:00-17:00).</summary>
    private static DurationByDatesResult Run(object[] tasks, object[]? exceptions = null, object[]? workWeeks = null, CalendarImportSettings? settings = null,
        Func<MppTask, MppTask>? edit = null)
    {
        settings ??= Settings();
        var json = Build([Calendar(1, "A", WeekDays("08:00-12:00", "13:00-17:00"), workWeeks)], exceptions, tasks: tasks);
        var project = MppProjectReader.Parse(json);
        if (edit is not null) project = project with { Tasks = project.Tasks.Select(edit).ToList() };
        return DurationByDatesAdjuster.Apply(project, settings, DurationByDatesAdjuster.BuildWorkingTime(project, settings));
    }

    private static MppTask Find(DurationByDatesResult result, int uid) => result.Project.Tasks.Single(t => t.UniqueId == uid);

    private static int Weekdays(DateTime from, DateTime to)
    {
        var count = 0;
        for (var d = from.Date; d <= to.Date; d = d.AddDays(1))
            if (d.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday)) count++;
        return count;
    }

    [Fact]
    public void Una_tarea_como_la_564_se_envia_con_la_duracion_por_fechas_y_se_parte_con_esa_duracion()
    {
        var start = new DateTime(2025, 5, 5, 8, 0, 0);
        var finish = new DateTime(2032, 2, 2, 17, 0, 0);
        var expected = (decimal)Weekdays(start, finish);        // días completos L-V de 8 h: 1 día = 480 min
        var result = Run([TaskRow(564, "Engineering support package", 1, 0, "2025-05-05T08:00:00", "2032-02-02T17:00:00", 2004.11875m)]);

        var adjustment = Assert.Single(result.Adjusted);
        Assert.Equal(564, adjustment.UniqueId);
        Assert.Equal(2004.11875m, adjustment.MppValue);
        Assert.Equal(2004.11m, adjustment.MppDays);        // ToDays trunca a 2 decimales
        Assert.Equal(expected, adjustment.DatesDays);
        Assert.Equal(expected, Find(result, 564).DurationValue);
        Assert.Equal("Days", Find(result, 564).DurationUnits);
        Assert.Equal(1, result.Evaluated);

        var (split, splits) = LongLeafTaskSplitter.Apply(result.Project, Rules);
        var info = Assert.Single(splits);
        Assert.Equal(expected, info.TotalDays);
        Assert.Equal(2, info.Parts);
        var parts = split.Tasks.Where(t => t.DurationLimitSplit?.StartsWith("part", StringComparison.Ordinal) == true).ToList();
        Assert.Equal(2, parts.Count);
        Assert.Equal(expected, parts.Sum(p => p.DurationValue!.Value));
        Assert.All(parts, p => Assert.True(p.DurationValue <= PlatformLimits.MaxLeafTaskDays));
    }

    [Fact]
    public void Una_tarea_coherente_conserva_la_duracion_del_MPP()
    {
        var result = Run([TaskRow(1, "Normal", 1, 0, "2026-03-02T08:00:00", "2026-03-06T17:00:00", 5)]);
        Assert.Empty(result.Adjusted);
        Assert.Equal(1, result.Evaluated);
        Assert.Equal(5m, Find(result, 1).DurationValue);
    }

    [Fact]
    public void Hitos_resumenes_y_duracion_cero_no_se_tocan_ni_se_evaluan()
    {
        var result = Run(
        [
            TaskRow(1, "Hito", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 0, milestone: true),
            TaskRow(2, "Resumen", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 99, summary: true),
            TaskRow(3, "Duracion cero", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 0)
        ]);
        Assert.Empty(result.Adjusted);
        Assert.Equal(0, result.Evaluated);
        Assert.Equal(0, result.Skipped);
        Assert.Equal(99m, Find(result, 2).DurationValue);
        Assert.Equal(0m, Find(result, 1).DurationValue);
        Assert.Equal(0m, Find(result, 3).DurationValue);
    }

    [Fact]
    public void Una_excepcion_no_laborable_resta_tiempo()
    {
        // 03-02 (lun) a 03-20 (vie) = 15 días L-V; el 10 y el 11 son festivo: 13 días. El MPP lleva 15.
        var result = Run([TaskRow(1, "Cruza festivo", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 15)],
            [Exception(1, "Festivo", "2026-03-10", "2026-03-11")]);
        Assert.Equal(13m, Assert.Single(result.Adjusted).DatesDays);
        Assert.Equal(13m, Find(result, 1).DurationValue);
    }

    [Fact]
    public void Una_excepcion_laborable_en_sabado_suma_tiempo()
    {
        // 03-02 (lun) a 03-14 (sáb) = 10 días L-V + 2 sábados laborables de 8 h = 12 días. El MPP lleva 10.
        var result = Run([TaskRow(1, "Con sabados", 1, 0, "2026-03-02T08:00:00", "2026-03-14T17:00:00", 10)],
        [
            Exception(1, "Sabado 1", "2026-03-07", "2026-03-07", working: true, periods: P("08:00-12:00", "13:00-17:00")),
            Exception(1, "Sabado 2", "2026-03-14", "2026-03-14", working: true, periods: P("08:00-12:00", "13:00-17:00"))
        ]);
        Assert.Equal(12m, Assert.Single(result.Adjusted).DatesDays);
    }

    [Fact]
    public void Una_WorkWeek_con_otras_horas_se_cuenta_con_sus_horas()
    {
        // Semana del 2 al 6 de marzo: 4 h/día (20 h); la siguiente, 8 h/día (40 h). 60 h / 8 = 7,5 días. El MPP lleva 10.
        var workWeeks = new object[] { new { Name = "Media jornada", From = "2026-03-02", To = "2026-03-06", Days = WeekDays("08:00-12:00") } };
        var result = Run([TaskRow(1, "Con semana corta", 1, 0, "2026-03-02T08:00:00", "2026-03-13T17:00:00", 10)], workWeeks: workWeeks);
        Assert.Equal(7.5m, Assert.Single(result.Adjusted).DatesDays);
    }

    [Fact]
    public void Las_tareas_con_tramos_calendario_propio_o_unidades_elapsed_se_omiten()
    {
        var rows = new[]
        {
            TaskRow(1, "Partida", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 3),
            TaskRow(2, "Calendario propio", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 3),
            TaskRow(3, "Elapsed", 1, 0, "2026-03-02T08:00:00", "2026-03-20T17:00:00", 3, "ElapsedDays")
        };
        var result = Run(rows, edit: t => t.UniqueId switch
        {
            1 => t with { IsSplit = true },
            2 => t with { CalendarUniqueId = 1 },
            _ => t
        });
        Assert.Empty(result.Adjusted);
        Assert.Equal(0, result.Evaluated);
        Assert.Equal((1, 1, 1), (result.SkippedSplit, result.SkippedTaskCalendar, result.SkippedElapsed));
        Assert.All(result.Project.Tasks.Where(t => t.UniqueId is 1 or 2 or 3), t => Assert.Equal(3m, t.DurationValue));
        Assert.Equal("ElapsedDays", Find(result, 3).DurationUnits);
        Assert.True(DurationByDatesAdjuster.IsElapsed("ElapsedHours"));
        Assert.False(DurationByDatesAdjuster.IsElapsed("Days"));
    }

    [Fact]
    public void Los_umbrales_exigen_diferencia_mayor_de_1_dia_y_mayor_del_2_por_ciento()
    {
        // Exactamente 1 día de diferencia: no se ajusta (debe ser mayor).
        var oneDay = Run([TaskRow(1, "Un dia", 1, 0, "2026-03-02T08:00:00", "2026-03-06T17:00:00", 6)]);
        Assert.Empty(oneDay.Adjusted);

        // Más de 1 día pero por debajo del 2 %: tarea larga con 2 días de diferencia.
        var weekdays = Weekdays(new DateTime(2026, 3, 2), new DateTime(2027, 2, 26));
        var longTask = TaskRow(1, "Larga", 1, 0, "2026-03-02T08:00:00", "2027-02-26T17:00:00", weekdays + 2);
        Assert.Empty(Run([longTask]).Adjusted);

        // Con el umbral del porcentaje a 0 la misma tarea sí se ajusta: la configuración se respeta.
        var adjusted = Run([longTask], settings: Settings(minPercent: 0m));
        Assert.Equal(weekdays, Assert.Single(adjusted.Adjusted).DatesDays);
    }

    [Fact]
    public void Por_defecto_la_politica_es_Off_con_umbrales_1_y_2_y_se_valida_como_las_otras_politicas()
    {
        var settings = new CalendarImportSettings();
        Assert.Equal("Off", settings.DurationByDatesPolicy);
        Assert.Equal(1m, settings.DurationByDatesMinDiffDays);
        Assert.Equal(2m, settings.DurationByDatesMinDiffPercent);
        settings.Validate();

        settings.DurationByDatesPolicy = "adjust";
        settings.Validate();
        settings.DurationByDatesPolicy = "Maybe";
        Assert.Throws<InvalidOperationException>(settings.Validate);
        settings.DurationByDatesPolicy = "Off";
        settings.DurationByDatesMinDiffPercent = -1m;
        Assert.Throws<InvalidOperationException>(settings.Validate);
    }

    private static async Task<string> RunOrchestratorAsync(string policy)
    {
        var json = Build([Calendar(1, "A", WeekDays("08:00-12:00", "13:00-17:00"))], tasks:
        [
            TaskRow(0, "PROYECTO", 0, 0, summary: true, projectSummary: true),
            TaskRow(564, "Larga", 1, 0, "2026-01-05T08:00:00", "2031-12-26T17:00:00", 1700m),
            TaskRow(565, "Normal", 1, 0, "2026-03-02T08:00:00", "2026-03-06T17:00:00", 5)
        ]);
        var parsed = MppProjectReader.Parse(json);
        var normalized = MppCalendarNormalizer.NormalizeBase(MppCalendarResolver.Resolve(parsed));
        var templates = new FakeTemplates();
        templates.Items.Add(new CalendarTemplateRecord(Guid.NewGuid(), "Plantilla"));
        var settings = new CalendarImportSettings
        {
            ImportTasks = true, TaskReadbackTimeoutSeconds = 0, DurationByDatesPolicy = policy, LongLeafTaskPolicy = LongLeafTaskPolicy.Split,
            CalendarTemplates = [new CalendarTemplateMapping { Fingerprint = normalized.Fingerprint, Name = "Plantilla" }]
        };
        var writer = new StringWriter();
        var orchestrator = new ProjectImportOrchestrator(settings, templates, new FakeProjects(), new FakeCalendars { Pattern = normalized.CanonicalPattern },
            new ImportStateService(), writer, (_, _) => Task.CompletedTask, new FakeTasks());
        var statePath = Path.Combine(Files.TempDir(), "state.json");
        await orchestrator.RunAsync(new CalendarImportRequest("x.json", "x.schema.json", statePath, new string('A', 64), parsed), CancellationToken.None);
        return writer.ToString();
    }

    [Fact]
    public async Task Con_Off_el_registro_solo_dice_Off_y_no_hay_lineas_por_tarea()
    {
        var text = await RunOrchestratorAsync(DurationByDatesPolicy.Off);
        Assert.Contains("Duration by dates: Off", text);
        Assert.DoesNotContain("project working time between Start and Finish", text);
        Assert.Contains("MPP Duration        : 1700 Days", text);
    }

    [Fact]
    public async Task Con_Adjust_el_registro_tiene_una_linea_por_tarea_ajustada_y_el_contador_y_el_detalle_muestra_lo_enviado()
    {
        var weekdays = Weekdays(new DateTime(2026, 1, 5), new DateTime(2031, 12, 26));
        var text = await RunOrchestratorAsync(DurationByDatesPolicy.Adjust);
        Assert.Contains($"UniqueId 564 \"Larga\": MPP 1700 days -> {weekdays} days", text);
        Assert.Contains("Duration by dates: 1 adjusted / 2 evaluated / 0 skipped (split 0, task calendar 0, elapsed 0)", text);
        Assert.Contains($"1700 Days (by dates: {weekdays} Days, sent in parts)", text);     // la tarea 564 pasa a resumen: se envía en partes
    }
}
