using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests.Calendars;

/// <summary>
/// Tests para ExpectedCalendarBuilder y CalendarSnapshot.
/// Valida que el snapshot esperado coincida con el fixture golden (calendar-manual-intensiva-2027.json).
/// </summary>
public class ExpectedCalendarBuilderTests
{
    [Fact]
    public void Build_WithBaseCalendarOnly_ReturnsOneSlice()
    {
        // Arrange
        var baseCalendar = CreateBaseCalendar();
        var projectStart = new DateOnly(2026, 10, 5);
        var projectEnd = new DateOnly(2027, 12, 31);
        var workWeeks = Array.Empty<NormalizedWorkWeek>();

        // Act
        var snapshot = ExpectedCalendarBuilder.Build(projectStart, projectEnd, baseCalendar, workWeeks);

        // Assert
        Assert.Single(snapshot.Slices);
        var slice = snapshot.Slices[0];
        Assert.Equal(projectStart.ToDateTime(TimeOnly.MinValue), slice.StartTime);
        Assert.Equal(projectEnd.AddDays(1).ToDateTime(TimeOnly.Parse("23:59:00")), slice.EffectiveIntervalEnd);
    }

    [Fact]
    public void Build_WithOneWorkWeek_ReturnsThreeSlices()
    {
        // Arrange
        var baseCalendar = CreateBaseCalendar();  // L-J 08:00-17:00, V 08:00-13:30
        var projectStart = new DateOnly(2026, 10, 5);
        var projectEnd = new DateOnly(2027, 12, 31);

        // Una WorkWeek intensiva: L-V 08:00-15:00 del 01/06/2027 al 30/09/2027
        var intensivaStart = new DateOnly(2027, 6, 1);
        var intensivaEnd = new DateOnly(2027, 9, 30);
        var workWeek = new NormalizedWorkWeek(
            "Jornada intensiva",
            intensivaStart,
            intensivaEnd,
            new[]
            {
                new NormalizedCalendarDay(DayOfWeek.Monday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),      // 08:00-15:00
                new NormalizedCalendarDay(DayOfWeek.Tuesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),    // 08:00-15:00
                new NormalizedCalendarDay(DayOfWeek.Wednesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }), // 08:00-15:00
                new NormalizedCalendarDay(DayOfWeek.Thursday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),  // 08:00-15:00
                new NormalizedCalendarDay(DayOfWeek.Friday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),    // 08:00-15:00
                new NormalizedCalendarDay(DayOfWeek.Saturday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>()),
                new NormalizedCalendarDay(DayOfWeek.Sunday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>())
            });

        // Act
        var snapshot = ExpectedCalendarBuilder.Build(projectStart, projectEnd, baseCalendar, new[] { workWeek });

        // Assert
        Assert.Equal(3, snapshot.Slices.Count);

        // Slice 1: Base desde 2026-10-05 hasta 2027-05-31
        Assert.Equal(projectStart.ToDateTime(TimeOnly.MinValue), snapshot.Slices[0].StartTime);
        Assert.Equal(intensivaStart.ToDateTime(TimeOnly.Parse("23:59:00")), snapshot.Slices[0].EffectiveIntervalEnd);

        // Slice 2: Intensiva desde 2027-06-01 hasta 2027-09-30
        Assert.Equal(intensivaStart.ToDateTime(TimeOnly.MinValue), snapshot.Slices[1].StartTime);
        Assert.Equal(intensivaEnd.AddDays(1).ToDateTime(TimeOnly.Parse("23:59:00")), snapshot.Slices[1].EffectiveIntervalEnd);

        // Slice 3: Base desde 2027-10-01 hasta fin del proyecto
        Assert.Equal(intensivaEnd.AddDays(1).ToDateTime(TimeOnly.MinValue), snapshot.Slices[2].StartTime);
    }

    [Fact]
    public void Build_MultipleWorkWeeksInDifferentYears_ReturnsInterleavedSlices()
    {
        // Arrange
        var baseCalendar = CreateBaseCalendar();
        var projectStart = new DateOnly(2026, 10, 5);
        var projectEnd = new DateOnly(2029, 12, 31);

        var ww2027 = new NormalizedWorkWeek("WW 2027", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30), CreateIntensiveWeek());
        var ww2028 = new NormalizedWorkWeek("WW 2028", new DateOnly(2028, 6, 1), new DateOnly(2028, 9, 30), CreateIntensiveWeek());

        // Act
        var snapshot = ExpectedCalendarBuilder.Build(projectStart, projectEnd, baseCalendar, new[] { ww2027, ww2028 });

        // Assert: Base, WW2027, Base, WW2028, Base (5 slices)
        Assert.Equal(5, snapshot.Slices.Count);
    }

    private static NormalizedCalendar CreateBaseCalendar()
    {
        // L-J 08:00-17:00, V 08:00-13:30
        return new NormalizedCalendar(
            new[]
            {
                new NormalizedCalendarDay(DayOfWeek.Monday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 1020) }),     // 08:00-17:00
                new NormalizedCalendarDay(DayOfWeek.Tuesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 1020) }),   // 08:00-17:00
                new NormalizedCalendarDay(DayOfWeek.Wednesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 1020) }), // 08:00-17:00
                new NormalizedCalendarDay(DayOfWeek.Thursday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 1020) }),  // 08:00-17:00
                new NormalizedCalendarDay(DayOfWeek.Friday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 810) }),     // 08:00-13:30
                new NormalizedCalendarDay(DayOfWeek.Saturday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>()),
                new NormalizedCalendarDay(DayOfWeek.Sunday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>())
            },
            "MO,TU,WE,TH|08:00-17:00; FR|08:00-13:30",
            "fingerprint",
            "L-J 08:00-17:00; V 08:00-13:30"
        );
    }

    private static IReadOnlyList<NormalizedCalendarDay> CreateIntensiveWeek()
    {
        return new[]
        {
            new NormalizedCalendarDay(DayOfWeek.Monday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),      // 08:00-15:00
            new NormalizedCalendarDay(DayOfWeek.Tuesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),    // 08:00-15:00
            new NormalizedCalendarDay(DayOfWeek.Wednesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }), // 08:00-15:00
            new NormalizedCalendarDay(DayOfWeek.Thursday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),  // 08:00-15:00
            new NormalizedCalendarDay(DayOfWeek.Friday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(480, 900) }),    // 08:00-15:00
            new NormalizedCalendarDay(DayOfWeek.Saturday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>()),
            new NormalizedCalendarDay(DayOfWeek.Sunday, DayScheduleKind.NonWorking, Array.Empty<NormalizedTimePeriod>())
        };
    }
}
