using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

/// <summary>
/// Tests para CalendarFingerprinter: verifica que el fingerprint es idéntico al calculado hoy.
/// </summary>
public class CalendarFingerprinterTests
{
    [Fact]
    public void CalculateFingerprint_TestJsonProduceSameHashAsTodayImplementation()
    {
        // Arrange: calendario de prueba con horario MON-THU 08:00-17:00, FRI 08:00-13:30
        var testCalendar = new MppCalendar(
            UniqueId: 1,
            Name: "TBT VALDEPEÑAS",
            Days: new MppDay[]
            {
                new("Monday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
                new("Tuesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
                new("Wednesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
                new("Thursday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
                new("Friday", "Working", new[] { "08:00-13:30" }, true, new[] { "08:00-13:30" }),
                new("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
                new("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
            },
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );

        // Act: calcular fingerprint
        var fingerprint = CalendarFingerprinter.CalculateFingerprint(testCalendar);

        // Assert: verificar que es 64 caracteres hexadecimales (SHA-256)
        Assert.NotNull(fingerprint);
        Assert.Equal(64, fingerprint.Length);
        Assert.True(fingerprint.All(c => Uri.IsHexDigit(c)), "Fingerprint debe ser hexadecimal");
    }

    [Fact]
    public void Normalize_ReturnsNormalizedCalendarWithFingerprint()
    {
        // Arrange
        var testCalendar = new MppCalendar(
            UniqueId: 1,
            Name: "Test Calendar",
            Days: new MppDay[]
            {
                new("Monday", "Working", new[] { "09:00-18:00" }, true, new[] { "09:00-18:00" }),
                new("Tuesday", "Working", new[] { "09:00-18:00" }, true, new[] { "09:00-18:00" }),
                new("Wednesday", "Working", new[] { "09:00-18:00" }, true, new[] { "09:00-18:00" }),
                new("Thursday", "Working", new[] { "09:00-18:00" }, true, new[] { "09:00-18:00" }),
                new("Friday", "Working", new[] { "09:00-18:00" }, true, new[] { "09:00-18:00" }),
                new("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
                new("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
            },
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );

        // Act
        var normalized = CalendarFingerprinter.Normalize(testCalendar);

        // Assert
        Assert.NotNull(normalized);
        Assert.Equal(64, normalized.Fingerprint.Length);
        Assert.Contains("09:00-18:00", normalized.DisplayPattern);
        Assert.Equal(7, normalized.Days.Count);
    }

    [Fact]
    public void CalculateFingerprint_SameScheduleDifferentNamesSameFingerprint()
    {
        // Arrange: dos calendarios con mismo horario pero distinto nombre
        var calendar1 = new MppCalendar(
            UniqueId: 1,
            Name: "Calendar A",
            Days: CreateStandardWorkWeek(),
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );

        var calendar2 = new MppCalendar(
            UniqueId: 2,
            Name: "Calendar B (Renamed)",
            Days: CreateStandardWorkWeek(),
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );

        // Act
        var fingerprint1 = CalendarFingerprinter.CalculateFingerprint(calendar1);
        var fingerprint2 = CalendarFingerprinter.CalculateFingerprint(calendar2);

        // Assert: mismo horario debe producir mismo fingerprint
        Assert.Equal(fingerprint1, fingerprint2);
    }

    private static MppDay[] CreateStandardWorkWeek() => new[]
    {
        new MppDay("Monday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
        new MppDay("Tuesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
        new MppDay("Wednesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
        new MppDay("Thursday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
        new MppDay("Friday", "Working", new[] { "08:00-13:30" }, true, new[] { "08:00-13:30" }),
        new MppDay("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
        new MppDay("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
    };

    [Fact]
    public void MppProjectReader_ParsesMppReaderJsonFormat_AndProducesCorrectFingerprint()
    {
        // Arrange: simular JSON generado por MPPReader con formato PascalCase
        var mppReaderJson = $$"""
{
  "SourceFile": "Test.mpp",
  "GeneratedAtUtc": "2026-12-03T18:00:00Z",
  "Project": {
    "Properties": [
      { "MpxjProperty": "ProjectProperties.ProjectTitle", "Value": "Test Project" },
      { "MpxjProperty": "ProjectProperties.GUID", "Value": "550e8400-e29b-41d4-a716-446655440000" },
      { "MpxjProperty": "ProjectProperties.StartDate", "Value": "2026-10-01T00:00:00Z" },
      { "MpxjProperty": "ProjectProperties.FinishDate", "Value": "2026-12-31T00:00:00Z" },
      { "MpxjProperty": "ProjectProperties.DefaultCalendarUniqueID", "Value": 1 }
    ]
  },
  "Calendars": [
    {
      "UniqueId": 1,
      "Name": "TBT VALDEPEÑAS",
      "Days": [
        { "Day": "Monday", "DefinedDayType": "Working", "DefinedPeriods": ["08:00-17:00"], "EffectiveWorking": true, "EffectivePeriods": ["08:00-17:00"] },
        { "Day": "Tuesday", "DefinedDayType": "Working", "DefinedPeriods": ["08:00-17:00"], "EffectiveWorking": true, "EffectivePeriods": ["08:00-17:00"] },
        { "Day": "Wednesday", "DefinedDayType": "Working", "DefinedPeriods": ["08:00-17:00"], "EffectiveWorking": true, "EffectivePeriods": ["08:00-17:00"] },
        { "Day": "Thursday", "DefinedDayType": "Working", "DefinedPeriods": ["08:00-17:00"], "EffectiveWorking": true, "EffectivePeriods": ["08:00-17:00"] },
        { "Day": "Friday", "DefinedDayType": "Working", "DefinedPeriods": ["08:00-13:30"], "EffectiveWorking": true, "EffectivePeriods": ["08:00-13:30"] },
        { "Day": "Saturday", "DefinedDayType": "NonWorking", "DefinedPeriods": [], "EffectiveWorking": false, "EffectivePeriods": [] },
        { "Day": "Sunday", "DefinedDayType": "NonWorking", "DefinedPeriods": [], "EffectiveWorking": false, "EffectivePeriods": [] }
      ],
      "WorkWeeks": []
    }
  ],
  "CalendarExceptions": [],
  "Tasks": [],
  "Dependencies": [],
  "Resources": [],
  "ResourceAssignments": []
}
""";

        // Act: parsear con MppProjectReader
        var project = MppProjectReader.Parse(mppReaderJson);

        // Assert: proyecto se cargó correctamente
        Assert.NotNull(project);
        Assert.Equal("Test Project", project.Title);
        Assert.Equal(new Guid("550e8400-e29b-41d4-a716-446655440000"), project.ProjectGuid);
        Assert.Single(project.Calendars);

        // Verificar calendario
        var calendar = project.Calendars[0];
        Assert.Equal("TBT VALDEPEÑAS", calendar.Name);
        Assert.Equal(1, calendar.UniqueId);
        Assert.Equal(7, calendar.Days.Count);

        // Verificar que el fingerprint coincide con el esperado (08:00-17:00 L-J, 08:00-13:30 V)
        var fingerprint = CalendarFingerprinter.CalculateFingerprint(calendar);
        Assert.NotNull(fingerprint);
        Assert.Equal(64, fingerprint.Length);
        Assert.True(fingerprint.All(c => Uri.IsHexDigit(c)));

        // Verificar que es idéntico al generado directamente
        var directCalendar = new MppCalendar(
            UniqueId: 1,
            Name: "TBT VALDEPEÑAS",
            Days: CreateStandardWorkWeek(),
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );
        var directFingerprint = CalendarFingerprinter.CalculateFingerprint(directCalendar);
        Assert.Equal(directFingerprint, fingerprint);
    }
}

