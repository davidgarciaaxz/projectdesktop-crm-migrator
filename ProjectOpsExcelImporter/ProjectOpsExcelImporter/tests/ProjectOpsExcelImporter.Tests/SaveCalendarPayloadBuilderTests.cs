using ProjectOpsExcelImporter.Calendars;
using System.Text.Json;
using Xunit;

namespace ProjectOpsExcelImporter.Tests.Calendars;

/// <summary>
/// Tests para SaveCalendarPayloadBuilder.
/// Valida que los payloads se construyen correctamente según IsVaried y estructura de horarios.
/// </summary>
public class SaveCalendarPayloadBuilderTests
{
    [Fact]
    public void BuildPayload_AllDaysSameHours_IsVariedFalse()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var slice = new CalendarSlice(
            new DateTime(2027, 6, 1),
            new DateTime(2027, 10, 1, 23, 59, 0),
            new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday },
            new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>
            {
                { DayOfWeek.Monday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } },
                { DayOfWeek.Tuesday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } },
                { DayOfWeek.Wednesday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } },
                { DayOfWeek.Thursday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } },
                { DayOfWeek.Friday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } }
            });

        // Act
        var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, calendarId);

        // Assert
        Assert.False(payload.IsVaried);
        Assert.Single(payload.CalendarEventInfo.RulesAndRecurrences);
        Assert.Contains("MO,TU,WE,TH,FR", payload.CalendarEventInfo.RulesAndRecurrences[0].RecurrencePattern);
    }

    [Fact]
    public void BuildPayload_DifferentHoursByDay_IsVariedTrue()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var slice = new CalendarSlice(
            new DateTime(2027, 6, 1),
            new DateTime(2027, 10, 1, 23, 59, 0),
            new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday },
            new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>
            {
                { DayOfWeek.Monday, new[] { new TimeBlock(480, 540, WorkHourType.Work) } },     // 08:00-17:00
                { DayOfWeek.Tuesday, new[] { new TimeBlock(480, 540, WorkHourType.Work) } },    // 08:00-17:00
                { DayOfWeek.Wednesday, new[] { new TimeBlock(480, 540, WorkHourType.Work) } },  // 08:00-17:00
                { DayOfWeek.Thursday, new[] { new TimeBlock(480, 540, WorkHourType.Work) } },   // 08:00-17:00
                { DayOfWeek.Friday, new[] { new TimeBlock(480, 330, WorkHourType.Work) } }      // 08:00-13:30 (diferente)
            });

        // Act
        var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, calendarId);

        // Assert
        Assert.True(payload.IsVaried);
        Assert.Equal(2, payload.CalendarEventInfo.RulesAndRecurrences.Count);  // L-J y V
    }

    [Fact]
    public void BuildPayload_SplitWorkdayWithBreak_CreatesMultipleRules()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var slice = new CalendarSlice(
            new DateTime(2027, 6, 1),
            new DateTime(2027, 10, 1, 23, 59, 0),
            new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday },
            new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>
            {
                // 08:00-12:00 (trabajo) + 12:00-13:00 (pausa) + 13:00-17:00 (trabajo) = 8h
                { DayOfWeek.Monday, new[] { 
                    new TimeBlock(480, 240, WorkHourType.Work),   // 08:00-12:00
                    new TimeBlock(720, 60, WorkHourType.Break),   // 12:00-13:00
                    new TimeBlock(780, 240, WorkHourType.Work) }  // 13:00-17:00
                },
                { DayOfWeek.Tuesday, new[] { 
                    new TimeBlock(480, 240, WorkHourType.Work),
                    new TimeBlock(720, 60, WorkHourType.Break),
                    new TimeBlock(780, 240, WorkHourType.Work) }
                },
                { DayOfWeek.Wednesday, new[] { 
                    new TimeBlock(480, 240, WorkHourType.Work),
                    new TimeBlock(720, 60, WorkHourType.Break),
                    new TimeBlock(780, 240, WorkHourType.Work) }
                },
                { DayOfWeek.Thursday, new[] { 
                    new TimeBlock(480, 240, WorkHourType.Work),
                    new TimeBlock(720, 60, WorkHourType.Break),
                    new TimeBlock(780, 240, WorkHourType.Work) }
                },
                { DayOfWeek.Friday, new[] { 
                    new TimeBlock(480, 240, WorkHourType.Work),
                    new TimeBlock(720, 60, WorkHourType.Break),
                    new TimeBlock(780, 240, WorkHourType.Work) }
                }
            });

        // Act
        var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, calendarId);

        // Assert
        Assert.False(payload.IsVaried);  // Todos los días iguales
        var ruleGroup = payload.CalendarEventInfo.RulesAndRecurrences[0];
        // Dataverse suma la pausa al bloque de trabajo: el trabajo se envía 08:00-16:00 (17:00 menos 1 h de pausa) y la pausa 12:00-13:00
        Assert.Equal(2, ruleGroup.Rules.Count);
        Assert.Equal(0, ruleGroup.Rules[0].WorkHourType);  // Trabajo
        Assert.Equal("2027-06-01T08:00:00Z", ruleGroup.Rules[0].StartTime);
        Assert.Equal("2027-06-01T16:00:00Z", ruleGroup.Rules[0].EndTime);
        Assert.Equal(1, ruleGroup.Rules[1].WorkHourType);  // Pausa
        Assert.Equal("2027-06-01T12:00:00Z", ruleGroup.Rules[1].StartTime);
        Assert.Equal("2027-06-01T13:00:00Z", ruleGroup.Rules[1].EndTime);
    }

    [Fact]
    public void BuildPayload_SerializesCorrectly()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var slice = new CalendarSlice(
            new DateTime(2027, 6, 1),
            new DateTime(2027, 10, 1, 23, 59, 0),
            new[] { DayOfWeek.Monday, DayOfWeek.Tuesday },
            new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>
            {
                { DayOfWeek.Monday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } },
                { DayOfWeek.Tuesday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } }
            });

        // Act
        var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, calendarId);
        var json = JsonSerializer.Serialize(payload, new JsonSerializerOptions { PropertyNamingPolicy = null });

        // Assert
        // El objeto tiene [JsonPropertyName] en PascalCase, así que sin PolicyNaming Policy los valores vienen como están
        Assert.Contains("\"EntityLogicalName\":\"msdyn_project\"", json);
        Assert.Contains("\"UseV2\":true", json);
        Assert.Contains("\"IsVaried\":false", json);
    }

    [Fact]
    public void SerializeForDataverse_ProducesCorrectDoubleSerializationWithPascalCase()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var slice = new CalendarSlice(
            new DateTime(2027, 6, 1),
            new DateTime(2027, 10, 1, 23, 59, 0),
            new[] { DayOfWeek.Monday },
            new Dictionary<DayOfWeek, IReadOnlyList<TimeBlock>>
            {
                { DayOfWeek.Monday, new[] { new TimeBlock(480, 420, WorkHourType.Work) } }
            });
        
        var payload = SaveCalendarPayloadBuilder.BuildPayload(slice, calendarId);

        // Act
        var serialized = SaveCalendarPayloadBuilder.SerializeForDataverse(payload);

        // Assert
        // Verificar que es un JSON válido con estructura { ... }
        Assert.True(serialized.StartsWith("{") && serialized.EndsWith("}"), "Debe ser un JSON válido");
        
        // Parsear el JSON externo para validar su estructura
        var json = System.Text.Json.JsonDocument.Parse(serialized);
        var root = json.RootElement;
        Assert.True(root.TryGetProperty("CalendarEventInfo", out var calEventInfoProp), 
            "Debe tener propiedad CalendarEventInfo en el nivel exterior");
        
        // El valor debe ser un string (JSON escapado)
        var innerJson = calEventInfoProp.GetString();
        Assert.NotNull(innerJson);
        Assert.NotEmpty(innerJson);
        
        // Parsear el JSON interno para validar que tiene las claves esperadas
        var innerDoc = System.Text.Json.JsonDocument.Parse(innerJson);
        var innerRoot = innerDoc.RootElement;
        Assert.True(innerRoot.TryGetProperty("CalendarId", out _), "Debe tener CalendarId en el JSON interno");
        Assert.True(innerRoot.TryGetProperty("EntityLogicalName", out _), "Debe tener EntityLogicalName en el JSON interno");
        Assert.True(innerRoot.TryGetProperty("TimeZoneCode", out _), "Debe tener TimeZoneCode en el JSON interno");
        Assert.True(innerRoot.TryGetProperty("UseV2", out _), "Debe tener UseV2 en el JSON interno");
        Assert.True(innerRoot.TryGetProperty("IsVaried", out _), "Debe tener IsVaried en el JSON interno");
        Assert.True(innerRoot.TryGetProperty("RulesAndRecurrences", out _), "Debe tener RulesAndRecurrences en el JSON interno");
    }
}

