using ProjectOpsExcelImporter.Calendars;
using Xunit;
using static ProjectOpsExcelImporter.Tests.Dump;

namespace ProjectOpsExcelImporter.Tests;

internal sealed class FakePmProgress : IPmProgressService
{
    public bool DatesExist { get; set; } = true;
    public Dictionary<Guid, PmProgressCurrent> Current { get; } = [];
    public List<PmProgressUpdate> Sent { get; } = [];
    public bool? IncludeDatesRequested { get; private set; }

    public Task<bool> FieldExistsAsync(CancellationToken ct) => Task.FromResult(true);
    public Task<bool> DateFieldsExistAsync(CancellationToken ct) => Task.FromResult(DatesExist);
    public Task<IReadOnlyDictionary<Guid, PmProgressCurrent>> ReadValuesAsync(Guid projectId, bool includeDates, CancellationToken ct)
    {
        IncludeDatesRequested = includeDates;
        return Task.FromResult<IReadOnlyDictionary<Guid, PmProgressCurrent>>(Current);
    }
    public Task UpdateValuesAsync(Guid projectId, IReadOnlyList<PmProgressUpdate> updates, CancellationToken ct)
    {
        Sent.AddRange(updates);
        return Task.CompletedTask;
    }
}

public class PmProgressTests
{
    private static readonly Guid ProjectId = Guid.Parse("11111111-2222-3333-4444-555555555555");

    private static object Task(int uid, decimal? percent, string? actualStart, string? actualFinish, decimal? workPercent = null)
        => new
        {
            Id = uid, UniqueId = uid, Guid = $"00000000-0000-0000-0000-{uid:000000000000}", Name = $"Tarea {uid}", OutlineLevel = 2, ParentUniqueId = 1,
            IsSummary = false, IsMilestone = false, IsNull = false, IsProjectSummaryTask = false, IsActive = true,
            Start = "2026-11-16T09:00:00", Finish = "2026-11-17T09:00:00", Duration = new { Value = 1m, Units = "Days" },
            PercentComplete = percent, PercentWorkComplete = workPercent, ActualStart = actualStart, ActualFinish = actualFinish
        };

    private static MppProject Parse(params object[] leaves)
        => MppProjectReader.Parse(Build([Calendar(1, "A", WeekDays("09:00-13:00", "15:00-19:00"))],
            tasks: [TaskRow(1, "Fase", 1, 0, summary: true), .. leaves]));

    private static CalendarImportSettings Settings(PmProgressSourceKind source = PmProgressSourceKind.Duration)
        => new() { ImportTasks = true, PmProgressSource = source };

    private static Guid IdOf(MppProject project, int uid)
        => TaskImportPlanner.Build(project, Settings().DurationRules, new TaskSelection(), ProjectId).Tasks.First(t => t.Source.UniqueId == uid).TaskId;

    private static async Task<(FakePmProgress Service, PmProgressSummary Summary, string Output)> RunAsync(
        MppProject project, Action<FakePmProgress>? arrange = null, PmProgressSourceKind source = PmProgressSourceKind.Duration)
    {
        var service = new FakePmProgress();
        arrange?.Invoke(service);
        var writer = new StringWriter();
        var summary = await new ProjectPmProgressImporter(service, Settings(source), writer).RunAsync(ProjectId, project, false, CancellationToken.None);
        return (service, summary, writer.ToString());
    }

    private static void Exists(FakePmProgress s, MppProject p, int uid, decimal? percent = null, DateOnly? start = null, DateOnly? finish = null)
        => s.Current[IdOf(p, uid)] = new PmProgressCurrent(percent, start, finish);

    private static MppTask ParseTask(string? actualStart)
    {
        var project = Parse(Task(2, 0m, actualStart, null));
        return project.Tasks.First(t => t.UniqueId == 2);
    }

    [Theory]
    [InlineData("2026-09-28T09:00:00", "2026-09-28")]
    [InlineData("2026-09-28T23:30:00", "2026-09-28")]
    [InlineData(null, null)]
    [InlineData("texto", null)]
    [InlineData("", null)]
    public void Lectura_de_ActualStart_toma_solo_la_fecha_sin_desplazar_el_dia(string? json, string? expected)
    {
        var task = ParseTask(json);

        Assert.Equal(expected is null ? null : DateOnly.ParseExact(expected, "yyyy-MM-dd"), task.ActualStart);
        Assert.Null(task.ActualFinish);
    }

    [Fact]
    public void Lectura_con_ActualStart_ausente_en_el_JSON_da_null()
    {
        var project = Parse(TaskRow(2, "Sin campo", 2, 1, "2026-11-16T09:00:00", "2026-11-17T09:00:00", 1));

        Assert.Null(project.Tasks.First(t => t.UniqueId == 2).ActualStart);
    }

    [Fact]
    public async Task Con_30_por_ciento_y_ActualStart_envia_porcentaje_y_comienzo_pero_no_fin()
    {
        var project = Parse(Task(2, 30m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, summary, _) = await RunAsync(project, s => Exists(s, project, 2, 0m));

        var sent = Assert.Single(service.Sent);
        Assert.Equal(30m, sent.Percent);
        Assert.Equal(new DateOnly(2026, 9, 28), sent.ActualStart);
        Assert.Null(sent.ActualFinish);
        Assert.Equal((1, 1, 0), (summary.PercentUpdated, summary.StartUpdated, summary.FinishUpdated));
    }

    [Fact]
    public async Task Al_100_por_ciento_con_ambas_fechas_envia_porcentaje_y_las_dos_fechas()
    {
        var project = Parse(Task(2, 100m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, summary, _) = await RunAsync(project, s => Exists(s, project, 2, 0m));

        var sent = Assert.Single(service.Sent);
        Assert.Equal(100m, sent.Percent);
        Assert.Equal(new DateOnly(2026, 9, 28), sent.ActualStart);
        Assert.Equal(new DateOnly(2026, 10, 30), sent.ActualFinish);
        Assert.Equal((1, 1, 1), (summary.PercentUpdated, summary.StartUpdated, summary.FinishUpdated));
    }

    [Fact]
    public async Task ActualFinish_con_menos_de_100_por_ciento_no_se_envia()
    {
        var project = Parse(Task(2, 99.99m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, _, _) = await RunAsync(project, s => Exists(s, project, 2, 0m));

        Assert.Null(Assert.Single(service.Sent).ActualFinish);
    }

    [Fact]
    public async Task Sin_fechas_en_el_MPP_no_se_envian_campos_de_fecha_ni_se_vacian_las_de_PO()
    {
        var project = Parse(Task(2, 50m, null, null));
        var existing = new DateOnly(2026, 1, 5);
        var (service, _, _) = await RunAsync(project, s => Exists(s, project, 2, 0m, existing, existing));

        var sent = Assert.Single(service.Sent);
        Assert.Equal(50m, sent.Percent);
        Assert.Null(sent.ActualStart);
        Assert.Null(sent.ActualFinish);
    }

    [Fact]
    public async Task Idempotencia_porcentaje_y_fechas_iguales_a_PO_no_envia_la_tarea()
    {
        var project = Parse(Task(2, 100m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, summary, _) = await RunAsync(project, s => Exists(s, project, 2, 100m, new DateOnly(2026, 9, 28), new DateOnly(2026, 10, 30)));

        Assert.Empty(service.Sent);
        Assert.Equal(1, summary.Equal);
        Assert.Equal(0, summary.Updated);
    }

    [Fact]
    public async Task Idempotencia_si_solo_cambia_una_fecha_envia_la_tarea_solo_con_esa_fecha()
    {
        var project = Parse(Task(2, 100m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, summary, _) = await RunAsync(project, s => Exists(s, project, 2, 100m, new DateOnly(2026, 9, 28), new DateOnly(2026, 10, 29)));

        var sent = Assert.Single(service.Sent);
        Assert.Null(sent.Percent);
        Assert.Null(sent.ActualStart);
        Assert.Equal(new DateOnly(2026, 10, 30), sent.ActualFinish);
        Assert.Equal((0, 0, 1), (summary.PercentUpdated, summary.StartUpdated, summary.FinishUpdated));
    }

    [Fact]
    public async Task Con_origen_Work_se_escribe_PercentWorkComplete()
    {
        var project = Parse(Task(2, 61m, null, null, workPercent: 87m));
        var (service, _, _) = await RunAsync(project, s => Exists(s, project, 2, 0m), PmProgressSourceKind.Work);

        Assert.Equal(87m, Assert.Single(service.Sent).Percent);
    }

    [Fact]
    public async Task Con_origen_Duration_por_defecto_se_escribe_PercentComplete()
    {
        var project = Parse(Task(2, 61m, null, null, workPercent: 87m));
        var (service, _, _) = await RunAsync(project, s => Exists(s, project, 2, 0m));

        Assert.Equal(61m, Assert.Single(service.Sent).Percent);
    }

    [Fact]
    public void Tarea_parte_usa_porcentaje_y_fechas_de_la_tarea_original()
    {
        var project = Parse(Task(2, 100m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var original = project.Tasks.First(t => t.UniqueId == 2);
        var part = original with
        {
            UniqueId = 900, ParentUniqueId = 2, DurationLimitSplit = "part 1/2", PercentComplete = null, ActualStart = null, ActualFinish = null
        };
        var plan = new TaskPlan([new PlannedTask(part, Guid.NewGuid(), null, 1m, false)], []);

        var item = Assert.Single(PmProgressPlanner.Build(project, plan));

        Assert.Equal(100m, item.Value);
        Assert.Equal(new DateOnly(2026, 9, 28), item.ActualStart);
        Assert.Equal(new DateOnly(2026, 10, 30), item.ActualFinish);
    }

    [Fact]
    public async Task Columnas_de_fecha_inexistentes_avisa_y_solo_envia_el_porcentaje()
    {
        var project = Parse(Task(2, 100m, "2026-09-28T09:00:00", "2026-10-30T18:00:00"));
        var (service, summary, output) = await RunAsync(project, s => { s.DatesExist = false; Exists(s, project, 2, 0m); });

        var sent = Assert.Single(service.Sent);
        Assert.Equal(100m, sent.Percent);
        Assert.Null(sent.ActualStart);
        Assert.Null(sent.ActualFinish);
        Assert.False(service.IncludeDatesRequested);
        Assert.False(summary.Skipped);
        Assert.Contains("axz_actualstart", output);
        Assert.Contains("WARNING", output);
    }
}
