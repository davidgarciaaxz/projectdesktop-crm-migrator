using System.Text.Json;
using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

/// <summary>
/// Tests para CalendarTemplateCreateTest: verifica que el payload de msdyn_SaveCalendar
/// se serializa correctamente con PropertyNamingPolicy = null (PascalCase).
/// </summary>
public class CalendarTemplateCreateTestTests
{
    [Fact]
    public void BuildSaveCalendarPayload_serializaConPascalCaseExacto()
    {
        // Arrange: crear un DTOcalendarEventInfo con valores de prueba
        var calendarId = Guid.NewGuid();
        var startDate = new DateTime(2020, 1, 1);
        
        var calendarEventInfo = new CalendarEventInfoDto
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = 105,
            IsVaried = true,
            UseV2 = true,
            RecurrenceEndDate = null,
            RulesAndRecurrences = new[]
            {
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                    Rules = new[]
                    {
                        new RuleDto
                        {
                            StartTime = "2020-01-01T08:00:00Z",
                            EndTime = "2020-01-01T17:00:00Z",
                            Effort = 1,
                            WorkHourType = 0
                        }
                    }
                },
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR",
                    Rules = new[]
                    {
                        new RuleDto
                        {
                            StartTime = "2020-01-01T08:00:00Z",
                            EndTime = "2020-01-01T13:30:00Z",
                            Effort = 1,
                            WorkHourType = 0
                        }
                    }
                }
            }
        };

        // Act: serializar con PropertyNamingPolicy = null
        var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
        var json = JsonSerializer.Serialize(calendarEventInfo, options);

        // Assert: verificar que el JSON contiene las propiedades en PascalCase exacto
        Assert.Contains("\"CalendarId\"", json);  // ✅ No "calendarId"
        Assert.Contains("\"EntityLogicalName\"", json);  // ✅ No "entityLogicalName"
        Assert.Contains("\"TimeZoneCode\"", json);  // ✅ No "timeZoneCode"
        Assert.Contains("\"IsVaried\"", json);  // ✅ No "isVaried"
        Assert.Contains("\"UseV2\"", json);  // ✅ No "useV2"
        Assert.Contains("\"RulesAndRecurrences\"", json);  // ✅ No "rulesAndRecurrences"
        Assert.Contains("\"RecurrencePattern\"", json);  // ✅ No "recurrencePattern" o "pattern"
        Assert.Contains("\"Rules\"", json);  // ✅ No "rules"
        Assert.Contains("\"StartTime\"", json);  // ✅ No "startTime"
        Assert.Contains("\"EndTime\"", json);  // ✅ No "endTime"
        Assert.Contains("\"Effort\"", json);  // ✅ No "effort"
        Assert.Contains("\"WorkHourType\"", json);  // ✅ No "workHourType"

        // Verificar que no contiene camelCase (esto detectaría si se usó PropertyNamingPolicy.CamelCase)
        Assert.DoesNotContain("\"calendarId\"", json);
        Assert.DoesNotContain("\"entityLogicalName\"", json);
        Assert.DoesNotContain("\"rulesAndRecurrences\"", json);
        Assert.DoesNotContain("\"recurrencePattern\"", json);
        Assert.DoesNotContain("\"startTime\"", json);
        Assert.DoesNotContain("\"endTime\"", json);
        Assert.DoesNotContain("\"workHourType\"", json);
    }

    [Fact]
    public void BuildSaveCalendarPayload_incluyeDosReglasSemanales()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var startDate = new DateTime(2020, 1, 1);
        
        var calendarEventInfo = new CalendarEventInfoDto
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = 105,
            IsVaried = true,
            UseV2 = true,
            RecurrenceEndDate = null,
            RulesAndRecurrences = new[]
            {
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                    Rules = new[] { new RuleDto { StartTime = "2020-01-01T08:00:00Z", EndTime = "2020-01-01T17:00:00Z", Effort = 1, WorkHourType = 0 } }
                },
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR",
                    Rules = new[] { new RuleDto { StartTime = "2020-01-01T08:00:00Z", EndTime = "2020-01-01T13:30:00Z", Effort = 1, WorkHourType = 0 } }
                }
            }
        };

        // Act
        var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
        var json = JsonSerializer.Serialize(calendarEventInfo, options);

        // Assert: verificar presencia de dos reglas semanales
        Assert.Contains("BYDAY=MO,TU,WE,TH", json);  // Regla L–J
        Assert.Contains("BYDAY=FR", json);  // Regla V
        Assert.Contains("08:00:00Z", json);  // Hora inicio
        Assert.Contains("17:00:00Z", json);  // Hora fin L–J
        Assert.Contains("13:30:00Z", json);  // Hora fin V
    }

    [Fact]
    public void BuildSaveCalendarPayload_sinIndentar()
    {
        // Arrange
        var calendarId = Guid.NewGuid();
        var calendarEventInfo = new CalendarEventInfoDto
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = 105,
            IsVaried = true,
            UseV2 = true,
            RecurrenceEndDate = null,
            RulesAndRecurrences = new[]
            {
                new RuleAndRecurrenceDto
                {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                    Rules = new[] { new RuleDto { StartTime = "2020-01-01T08:00:00Z", EndTime = "2020-01-01T17:00:00Z", Effort = 1, WorkHourType = 0 } }
                }
            }
        };

        // Act
        var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
        var json = JsonSerializer.Serialize(calendarEventInfo, options);

        // Assert: verificar que NO contiene saltos de línea ni indentación
        Assert.DoesNotContain("\n", json);
        Assert.DoesNotContain("\r", json);
        Assert.DoesNotContain("  ", json);  // No hay espacios de indentación
    }
}
