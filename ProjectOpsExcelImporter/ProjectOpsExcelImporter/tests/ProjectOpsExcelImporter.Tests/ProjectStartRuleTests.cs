using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

public sealed class ProjectStartRuleTests
{
    private static readonly object[] Calendars = [Dump.Calendar(1, "Estándar", Dump.WeekDays("08:00-17:00"))];

    private static object InactiveTask(int uid, string name, string start)
        => new
        {
            Id = uid, UniqueId = uid, Guid = $"00000000-0000-0000-0000-{uid:000000000000}", Name = name, OutlineLevel = 1, ParentUniqueId = 0,
            IsSummary = false, IsMilestone = false, IsNull = false, IsProjectSummaryTask = false, IsActive = false,
            Start = start, Finish = start, Duration = new { Value = 1m, Units = "Days" }
        };

    private static MppProject Project(string start, params object[] tasks) => MppProjectReader.Parse(Dump.Build(Calendars, start: start, tasks: tasks));

    [Fact]
    public void Start_is_earliest_active_task_and_ignores_inactive_tasks()
    {
        var project = Project(
            "2025-05-02T08:00:00",
            Dump.TaskRow(0, "PROYECTO", 0, -1, "2024-01-01T08:00:00", "2025-12-31T17:00:00", summary: true, projectSummary: true),
            Dump.TaskRow(1, "Análisis", 1, 0, "2024-11-12T08:00:00", "2024-11-29T17:00:00"),
            Dump.TaskRow(2, "Construcción", 1, 0, "2025-05-02T08:00:00", "2025-06-30T17:00:00"),
            InactiveTask(3, "Tarea inactiva", "2024-01-01T08:00:00"));

        var result = ProjectStartRule.Evaluate(project);

        Assert.Equal(new DateOnly(2024, 11, 12), result.Date);
        Assert.Equal("Análisis", result.FirstTask?.Name);
        Assert.Equal(new DateOnly(2025, 5, 2), result.MppStartDate);
        Assert.Equal("Inicio del proyecto = comienzo de la primera tarea (12/11/2024, «Análisis»); la Fecha de comienzo del MPP era 02/05/2025", ProjectStartRule.LogLine(result));
    }

    [Fact]
    public void Start_falls_back_to_mpp_start_date_when_no_task_has_start()
    {
        var project = Project("2025-05-02T08:00:00", Dump.TaskRow(1, "Sin fechas", 1, 0));

        var result = ProjectStartRule.Evaluate(project);

        Assert.Equal(new DateOnly(2025, 5, 2), result.Date);
        Assert.Null(result.FirstTask);
        Assert.Null(ProjectStartRule.LogLine(result));
    }

    [Fact]
    public void Start_at_half_past_midnight_in_madrid_keeps_the_same_day()
    {
        var project = Project("2025-05-02T08:00:00", Dump.TaskRow(1, "Arranque", 1, 0, "2025-03-03T00:30:00", "2025-03-03T17:00:00"));

        var result = ProjectStartRule.Evaluate(project);

        Assert.Equal(new DateOnly(2025, 3, 3), result.Date);
        // El valor que recibe CreateProjectAsync conserva el día; la conversión previa a UTC lo pasaba al día anterior.
        Assert.Equal("2025-03-03", $"{result.Date!.Value.ToDateTime(TimeOnly.MinValue):yyyy-MM-dd}");
        Assert.Equal("2025-03-02", $"{TimeZoneHelper.ConvertMppToUtc(new DateTime(2025, 3, 3, 0, 30, 0), 105):yyyy-MM-dd}");
    }
}
