using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

public class WorkWeekTimeSlicesTests
{
    private static NormalizedCalendar CreateBaseCalendar()
    {
        // Horario base: L-J 08:00-17:00, V 08:00-13:30 (igual que la plantilla)
        var days = new List<NormalizedCalendarDay>
        {
            new(DayOfWeek.Monday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(8*60, 17*60) }),
            new(DayOfWeek.Tuesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(8*60, 17*60) }),
            new(DayOfWeek.Wednesday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(8*60, 17*60) }),
            new(DayOfWeek.Thursday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(8*60, 17*60) }),
            new(DayOfWeek.Friday, DayScheduleKind.Working, new[] { new NormalizedTimePeriod(8*60, 13*60+30) }),
            new(DayOfWeek.Saturday, DayScheduleKind.NonWorking, []),
            new(DayOfWeek.Sunday, DayScheduleKind.NonWorking, [])
        };
        return new NormalizedCalendar(days, "canonical", "fp", "L-J 08:00-17:00; V 08:00-13:30");
    }

    private static NormalizedWorkWeek CreateWorkWeek(string name, DateOnly from, DateOnly to, DayOfWeek[]? workingDays = null)
    {
        workingDays ??= new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday };
        var periods = new[] { new NormalizedTimePeriod(6 * 60, 14 * 60) };  // 06:00-14:00 (intensiva)
        var days = new List<NormalizedCalendarDay>
        {
            new(DayOfWeek.Monday, workingDays.Contains(DayOfWeek.Monday) ? DayScheduleKind.Working : DayScheduleKind.NonWorking, workingDays.Contains(DayOfWeek.Monday) ? periods : []),
            new(DayOfWeek.Tuesday, workingDays.Contains(DayOfWeek.Tuesday) ? DayScheduleKind.Working : DayScheduleKind.NonWorking, workingDays.Contains(DayOfWeek.Tuesday) ? periods : []),
            new(DayOfWeek.Wednesday, workingDays.Contains(DayOfWeek.Wednesday) ? DayScheduleKind.Working : DayScheduleKind.NonWorking, workingDays.Contains(DayOfWeek.Wednesday) ? periods : []),
            new(DayOfWeek.Thursday, workingDays.Contains(DayOfWeek.Thursday) ? DayScheduleKind.Working : DayScheduleKind.NonWorking, workingDays.Contains(DayOfWeek.Thursday) ? periods : []),
            new(DayOfWeek.Friday, workingDays.Contains(DayOfWeek.Friday) ? DayScheduleKind.Working : DayScheduleKind.NonWorking, workingDays.Contains(DayOfWeek.Friday) ? periods : []),
            new(DayOfWeek.Saturday, DayScheduleKind.NonWorking, []),
            new(DayOfWeek.Sunday, DayScheduleKind.NonWorking, [])
        };
        return new NormalizedWorkWeek(name, from, to, days);
    }

    [Fact]
    public void NoWorkWeeks_CreatesBaseSliceOnly()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 1, 1);
        var projectEnd = new DateOnly(2027, 12, 31);
        var baseCalendar = CreateBaseCalendar();

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, []);

        // Assert
        Assert.Single(result.Slices);
        Assert.Equal("Base", result.Slices[0].ScheduleName);
        Assert.Equal(projectStart, result.Slices[0].StartDate);
        Assert.Equal(projectEnd, result.Slices[0].EndDate);
        Assert.Equal(0, result.TotalWorkWeeks);
        Assert.Empty(result.Warnings);
    }

    [Fact]
    public void SingleWorkWeek_CreatesThreeSlices()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 1, 1);
        var projectEnd = new DateOnly(2028, 5, 31);
        var baseCalendar = CreateBaseCalendar();
        var workWeek = CreateWorkWeek("Jornada intensiva", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30));

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, [workWeek]);

        // Assert
        Assert.Equal(3, result.Slices.Count);
        
        // Slice 1: Base antes de WorkWeek
        Assert.Equal("Base", result.Slices[0].ScheduleName);
        Assert.Equal(projectStart, result.Slices[0].StartDate);
        Assert.Equal(new DateOnly(2027, 5, 31), result.Slices[0].EndDate);

        // Slice 2: WorkWeek
        Assert.Equal("Jornada intensiva", result.Slices[1].ScheduleName);
        Assert.Equal(new DateOnly(2027, 6, 1), result.Slices[1].StartDate);
        Assert.Equal(new DateOnly(2027, 9, 30), result.Slices[1].EndDate);

        // Slice 3: Base después de WorkWeek
        Assert.Equal("Base", result.Slices[2].ScheduleName);
        Assert.Equal(new DateOnly(2027, 10, 1), result.Slices[2].StartDate);
        Assert.Null(result.Slices[2].EndDate);  // Sin fecha de fin
    }

    [Fact]
    public void MultipleWorkWeeksWithGap_CreatesCorrectSlices()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 1, 1);
        var projectEnd = new DateOnly(2028, 12, 31);
        var baseCalendar = CreateBaseCalendar();
        var workWeeks = new[]
        {
            CreateWorkWeek("Jornada intensiva 2027", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30)),
            CreateWorkWeek("Jornada intensiva 2028", new DateOnly(2028, 6, 1), new DateOnly(2028, 9, 30))
        };

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, workWeeks);

        // Assert
        Assert.Equal(5, result.Slices.Count);
        
        // Slice 1: Base antes de 1ª WorkWeek
        Assert.Equal("Base", result.Slices[0].ScheduleName);
        Assert.Equal(new DateOnly(2027, 1, 1), result.Slices[0].StartDate);
        Assert.Equal(new DateOnly(2027, 5, 31), result.Slices[0].EndDate);

        // Slice 2: 1ª WorkWeek
        Assert.Equal("Jornada intensiva 2027", result.Slices[1].ScheduleName);
        Assert.Equal(new DateOnly(2027, 6, 1), result.Slices[1].StartDate);
        Assert.Equal(new DateOnly(2027, 9, 30), result.Slices[1].EndDate);

        // Slice 3: Base entre WorkWeeks
        Assert.Equal("Base", result.Slices[2].ScheduleName);
        Assert.Equal(new DateOnly(2027, 10, 1), result.Slices[2].StartDate);
        Assert.Equal(new DateOnly(2028, 5, 31), result.Slices[2].EndDate);

        // Slice 4: 2ª WorkWeek
        Assert.Equal("Jornada intensiva 2028", result.Slices[3].ScheduleName);
        Assert.Equal(new DateOnly(2028, 6, 1), result.Slices[3].StartDate);
        Assert.Equal(new DateOnly(2028, 9, 30), result.Slices[3].EndDate);

        // Slice 5: Base después de 2ª WorkWeek
        Assert.Equal("Base", result.Slices[4].ScheduleName);
        Assert.Equal(new DateOnly(2028, 10, 1), result.Slices[4].StartDate);
        Assert.Null(result.Slices[4].EndDate);
    }

    [Fact]
    public void WorkWeekStartsAtProjectStart_NoBaseSliceBeforeWorkWeek()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 6, 1);
        var projectEnd = new DateOnly(2027, 12, 31);
        var baseCalendar = CreateBaseCalendar();
        var workWeek = CreateWorkWeek("Jornada intensiva", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30));

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, [workWeek]);

        // Assert
        Assert.Equal(2, result.Slices.Count);
        
        // Slice 1: WorkWeek
        Assert.Equal("Jornada intensiva", result.Slices[0].ScheduleName);
        Assert.Equal(projectStart, result.Slices[0].StartDate);

        // Slice 2: Base después
        Assert.Equal("Base", result.Slices[1].ScheduleName);
    }

    [Fact]
    public void WorkWeekEndsAtProjectEnd_NoBaseSliceAfter()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 1, 1);
        var projectEnd = new DateOnly(2027, 9, 30);
        var baseCalendar = CreateBaseCalendar();
        var workWeek = CreateWorkWeek("Jornada intensiva", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30));

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, [workWeek]);

        // Assert
        Assert.Equal(2, result.Slices.Count);
        
        // Slice 2: Base antes
        Assert.Equal("Base", result.Slices[0].ScheduleName);

        // Slice 1: WorkWeek sin EndDate posterior
        Assert.Equal("Jornada intensiva", result.Slices[1].ScheduleName);
        Assert.Equal(projectEnd, result.Slices[1].EndDate);
    }

    [Fact]
    public void OverlappingWorkWeeks_RegistersWarning()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 1, 1);
        var projectEnd = new DateOnly(2028, 12, 31);
        var baseCalendar = CreateBaseCalendar();
        var workWeeks = new[]
        {
            CreateWorkWeek("Intensiva1", new DateOnly(2027, 6, 1), new DateOnly(2027, 10, 15)),
            CreateWorkWeek("Intensiva2", new DateOnly(2027, 9, 1), new DateOnly(2027, 11, 30))  // Solapamiento
        };
        var warnings = new List<string>();

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, workWeeks, warnings);

        // Assert
        Assert.True(warnings.Count > 0, "Se debe registrar un aviso de solapamiento");
        Assert.Contains("solapadas", warnings[0], StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void WorkWeekWithNonWorkingDay_ExcludesWeekendCorrectly()
    {
        // Arrange
        var projectStart = new DateOnly(2027, 6, 1);
        var projectEnd = new DateOnly(2027, 9, 30);
        var baseCalendar = CreateBaseCalendar();
        var workWeek = CreateWorkWeek("Intensiva sin viernes", new DateOnly(2027, 6, 1), new DateOnly(2027, 9, 30), 
            new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday });

        // Act
        var result = TimeSliceService.CalculateSlices(projectStart, projectEnd, baseCalendar, [workWeek]);

        // Assert
        Assert.Single(result.Slices);
        var slice = result.Slices[0];
        
        // Verificar que viernes es no laborable
        var friday = slice.Days.First(d => d.Day == DayOfWeek.Friday);
        Assert.Equal(DayScheduleKind.NonWorking, friday.Kind);
    }

    [Fact]
    public void TimeSliceDisplayFormat_ShowsCorrectInformation()
    {
        // Arrange
        var slice = new TimeSlice(
            new DateOnly(2027, 6, 1),
            new DateOnly(2027, 9, 30),
            "Jornada intensiva",
            CreateWorkWeek("test", DateOnly.MinValue, DateOnly.MinValue).Days);

        // Act
        var display = slice.Display;

        // Assert
        Assert.Contains("2027-06-01", display);
        Assert.Contains("2027-09-30", display);
        Assert.Contains("Jornada intensiva", display);
        Assert.Contains("MON", display);  // Lunes (código inglés de 3 letras)
        Assert.Contains("THU", display);  // Jueves
    }

    [Fact]
    public void TimeSliceKey_ProducesDeterministicValue()
    {
        // Arrange
        var slice1 = new TimeSlice(
            new DateOnly(2027, 6, 1),
            new DateOnly(2027, 9, 30),
            "Intensiva",
            CreateWorkWeek("test", DateOnly.MinValue, DateOnly.MinValue).Days);

        var slice2 = new TimeSlice(
            new DateOnly(2027, 6, 1),
            new DateOnly(2027, 9, 30),
            "Intensiva",
            CreateWorkWeek("test", DateOnly.MinValue, DateOnly.MinValue).Days);

        // Act
        var key1 = slice1.Key;
        var key2 = slice2.Key;

        // Assert
        Assert.Equal(key1, key2);
    }
}
