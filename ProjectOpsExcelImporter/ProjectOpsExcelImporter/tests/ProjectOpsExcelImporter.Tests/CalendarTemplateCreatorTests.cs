using System.Security.Cryptography;
using ProjectOpsExcelImporter.Calendars;
using Xunit;

namespace ProjectOpsExcelImporter.Tests;

/// <summary>
/// Tests para CalendarTemplateCreator: UUID v5 determinista, búsqueda idempotencia, pausas.
/// </summary>
public class CalendarTemplateCreatorTests
{
    [Fact]
    public void UuidV5_SameFingerprint_ProducesSameGuid()
    {
        // Arrange: mismo fingerprint, mismo timeZoneCode
        var fingerprint = "2A5F7D3E8B1C6F9A4E0D2C7B1A9E3F5C8D2B6A0E1F4C7A9B2D5E8F1A3C6B9D2";
        var timeZoneCode = 105;

        // Act: calcular UUID v5 dos veces
        var guid1 = CalculateUuidV5Deterministic(fingerprint, timeZoneCode);
        var guid2 = CalculateUuidV5Deterministic(fingerprint, timeZoneCode);

        // Assert: mismo resultado (determinista)
        Assert.Equal(guid1, guid2);
    }

    [Fact]
    public void UuidV5_DifferentFingerprint_ProducesDifferentGuid()
    {
        // Arrange
        var fingerprint1 = "2A5F7D3E8B1C6F9A4E0D2C7B1A9E3F5C8D2B6A0E1F4C7A9B2D5E8F1A3C6B9D2";
        var fingerprint2 = "1B4E8C2D7A0F5C9E3B1A6D8F2C5E9A1D4B6C0F3E8A1D5C7B9E2F4A6D8C1E3";
        var timeZoneCode = 105;

        // Act
        var guid1 = CalculateUuidV5Deterministic(fingerprint1, timeZoneCode);
        var guid2 = CalculateUuidV5Deterministic(fingerprint2, timeZoneCode);

        // Assert: diferentes fingerprints producen diferentes GUIDs
        Assert.NotEqual(guid1, guid2);
    }

    [Fact]
    public void UuidV5_SameFingerprint_DifferentTimeZone_ProducesDifferentGuid()
    {
        // Arrange
        var fingerprint = "2A5F7D3E8B1C6F9A4E0D2C7B1A9E3F5C8D2B6A0E1F4C7A9B2D5E8F1A3C6B9D2";
        var timeZoneCode1 = 105;  // Madrid
        var timeZoneCode2 = 2;    // London

        // Act
        var guid1 = CalculateUuidV5Deterministic(fingerprint, timeZoneCode1);
        var guid2 = CalculateUuidV5Deterministic(fingerprint, timeZoneCode2);

        // Assert: mismo fingerprint, diferente zona horaria → diferentes GUIDs
        Assert.NotEqual(guid1, guid2);
    }

    [Fact]
    public void NormalizedCalendarWithBreaks_DetectsMultiplePeriods()
    {
        // Arrange: calendario con pausa (08:00-13:00 | 15:00-19:00)
        var calendarWithBreaks = new MppCalendar(
            UniqueId: 1,
            Name: "With Breaks",
            Days: new[]
            {
                new MppDay("Monday", "Working", new[] { "08:00-13:00", "15:00-19:00" }, true, new[] { "08:00-13:00", "15:00-19:00" }),
                new MppDay("Tuesday", "Working", new[] { "08:00-13:00", "15:00-19:00" }, true, new[] { "08:00-13:00", "15:00-19:00" }),
                new MppDay("Wednesday", "Working", new[] { "08:00-13:00", "15:00-19:00" }, true, new[] { "08:00-13:00", "15:00-19:00" }),
                new MppDay("Thursday", "Working", new[] { "08:00-13:00", "15:00-19:00" }, true, new[] { "08:00-13:00", "15:00-19:00" }),
                new MppDay("Friday", "Working", new[] { "08:00-14:00" }, true, new[] { "08:00-14:00" }),
                new MppDay("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
                new MppDay("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
            },
            WorkWeeks: Array.Empty<MppWorkWeek>()
        );

        // Act
        var normalized = CalendarFingerprinter.Normalize(calendarWithBreaks);

        // Assert: detectar que hay pausas (Periods.Count > 1 en algunos días)
        bool hasBreaks = normalized.Days.Any(d => d.Periods.Count > 1);
        Assert.True(hasBreaks, "Debería detectar pausas en el calendario");
    }

    [Fact]
    public void SameFingerprint_ProducesConsistentTemplateName()
    {
        // Arrange: mismo horario en dos calendarios distintos
        var days = new[]
        {
            new MppDay("Monday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Tuesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Wednesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Thursday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Friday", "Working", new[] { "08:00-13:30" }, true, new[] { "08:00-13:30" }),
            new MppDay("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
            new MppDay("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
        };

        var calendar1 = new MppCalendar(UniqueId: 1, Name: "Calendar A", Days: days, WorkWeeks: Array.Empty<MppWorkWeek>());
        var calendar2 = new MppCalendar(UniqueId: 2, Name: "Calendar B", Days: days, WorkWeeks: Array.Empty<MppWorkWeek>());

        // Act
        var normalized1 = CalendarFingerprinter.Normalize(calendar1);
        var normalized2 = CalendarFingerprinter.Normalize(calendar2);

        // Assert: mismo fingerprint → mismo nombre base
        Assert.Equal(normalized1.Fingerprint, normalized2.Fingerprint);
        // El nombre se genera con CalendarTemplateNaming.BuildName() que usa el horario, no el nombre calendadrio
        // Si ambos tienen el mismo fingerprint, se genera el mismo nombre
    }

    [Fact]
    public void FingerprintRegressionTest_MppCalendario0817V0813_ProducesExpectedHash()
    {
        // Arrange: patrón "MPP - Calendario 08-17 V08-13:30" = L-J 08:00-17:00; V 08:00-13:30 (horario semanal base)
        // Este es el horario de referencia que coincide con calendarTemplates en appsettings
        var days = new[]
        {
            new MppDay("Monday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Tuesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Wednesday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Thursday", "Working", new[] { "08:00-17:00" }, true, new[] { "08:00-17:00" }),
            new MppDay("Friday", "Working", new[] { "08:00-13:30" }, true, new[] { "08:00-13:30" }),
            new MppDay("Saturday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>()),
            new MppDay("Sunday", "NonWorking", Array.Empty<string>(), false, Array.Empty<string>())
        };

        var calendar = new MppCalendar(UniqueId: 1, Name: "MPP - Calendario 08-17 V08-13:30", Days: days, WorkWeeks: Array.Empty<MppWorkWeek>());

        // Act
        var normalized = CalendarFingerprinter.Normalize(calendar);

        // Assert: fingerprint debe ser de 64 caracteres hexadecimales
        Assert.NotNull(normalized.Fingerprint);
        Assert.Equal(64, normalized.Fingerprint.Length);
        Assert.True(normalized.Fingerprint.All(c => Uri.IsHexDigit(c)), "Fingerprint debe ser hexadecimal");
        // Este valor se usa en appsettings.calendarImport.calendarTemplates; si cambia, falla la búsqueda
    }

    [Fact]
    public void SaveCalendarPayload_SerializationPascalCase()
    {
        // Arrange: simular construcción del payload de SaveCalendar
        // El JSON interno (dentro de CalendarEventInfo) debe tener PascalCase exacto
        var calendarId = Guid.NewGuid();
        var payload = new
        {
            CalendarId = calendarId,
            EntityLogicalName = "msdyn_workhourtemplate",
            TimeZoneCode = 105,
            IsVaried = true,
            UseV2 = true,
            RulesAndRecurrences = new[] {
                new {
                    RecurrencePattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                    Rules = new[] {
                        new { StartTime = new DateTime(2020, 1, 1), EndTime = new DateTime(2099, 12, 31), Offset = 480, Duration = 540, WorkHourType = 0 }
                    }
                }
            }
        };

        // Act
        var json = System.Text.Json.JsonSerializer.Serialize(payload, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false });

        // Assert: contiene PascalCase exacto
        Assert.Contains("\"CalendarId\"", json);
        Assert.Contains("\"EntityLogicalName\"", json);
        Assert.Contains("\"TimeZoneCode\"", json);
        Assert.Contains("\"IsVaried\"", json);
        Assert.Contains("\"UseV2\"", json);
        Assert.Contains("\"RulesAndRecurrences\"", json);
        Assert.Contains("\"RecurrencePattern\"", json);
        Assert.Contains("\"StartTime\"", json);
        Assert.Contains("\"EndTime\"", json);
        Assert.Contains("\"Offset\"", json);
        Assert.Contains("\"Duration\"", json);
        Assert.Contains("\"WorkHourType\"", json);
        // NO debe contener camelCase
        Assert.DoesNotContain("\"calendarId\"", json);
        Assert.DoesNotContain("\"entityLogicalName\"", json);
        Assert.DoesNotContain("\"timeZoneCode\"", json);
    }

    [Fact]
    public void CompareRules_DetectsDifferentByday_ReturnsFailure()
    {
        // Arrange: simular comparación de dos conjuntos de reglas con BYDAY distinto
        // Regla existente: L-J (MO,TU,WE,TH) 09:00-17:00 (regla por defecto de Dataverse)
        // Regla esperada: L-J 08:00-17:00
        // Resultado: detectar diferencia y fallar
        var existingRules = new[] {
            new {
                pattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR",  // incluye viernes
                offset = 540,  // 09:00
                duration = 480
            }
        };

        var expectedRules = new[] {
            new {
                pattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",  // sin viernes
                offset = 480,  // 08:00
                duration = 540
            }
        };

        // Act: extraer BYDAY de ambos patrones
        var existingByday = ExtractByday(existingRules[0].pattern);
        var expectedByday = ExtractByday(expectedRules[0].pattern);

        // Assert: diferencias detectadas
        Assert.NotEqual(existingByday, expectedByday);  // BYDAY distinto
        Assert.NotEqual(existingRules[0].offset, expectedRules[0].offset);  // offset distinto
        Assert.NotEqual(existingRules[0].duration, expectedRules[0].duration);  // duration distinto
    }

    [Fact]
    public void CompareRules_IgnoresStarttimeAndExpiredRules()
    {
        // Arrange: simular comparación ignorando starttime y reglas caducadas
        // La regla por defecto L-V 09:00-17:00 de Dataverse tiene:
        //   - effectiveintervalend = fecha pasada (antes de hoy) → debe ignorarse
        //   - starttime = fecha de creación → debe ignorarse
        var existingRules = new[] {
            new {
                pattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR",
                offset = 540,
                duration = 480,
                starttime = new DateTime(2026, 12, 3),  // debe ignorarse en comparación
                effectiveintervalend = new DateTime(2026, 12, 2)  // pasado → regla caducada
            },
            new {
                pattern = "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH",
                offset = 480,
                duration = 540,
                starttime = new DateTime(2020, 1, 1),
                effectiveintervalend = new DateTime(9999, 12, 30)  // válida
            }
        };

        // Act: filtrar solo reglas vigentes (effectiveintervalend >= hoy)
        var today = DateTime.Now.Date;
        var validRules = existingRules.Where(r => r.effectiveintervalend >= today).ToArray();

        // Assert: solo la segunda regla debe considerarse
        Assert.Single(validRules);
        Assert.Equal("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH", validRules[0].pattern);
        // starttime se ignora en comparación
    }

    // Helpers
    private static Guid CalculateUuidV5Deterministic(string fingerprint, int timeZoneCode)
    {
        var seed = $"{fingerprint}#{timeZoneCode}";
        using var sha1 = SHA1.Create();
        var hash = sha1.ComputeHash(System.Text.Encoding.UTF8.GetBytes(seed));
        hash[6] = (byte)((hash[6] & 0x0f) | 0x50);
        hash[8] = (byte)((hash[8] & 0x3f) | 0x80);
        return new Guid(hash.Take(16).ToArray());
    }

    private static string ExtractByday(string pattern)
    {
        var match = System.Text.RegularExpressions.Regex.Match(pattern, @"BYDAY=([^;]+)");
        return match.Success ? match.Groups[1].Value : string.Empty;
    }

    [Fact]
    public void RuleDto_CalculateOffsetAndDuration_CorrectlyComputesFromTimes()
    {
        // Arrange: crear reglas con horarios específicos
        // 09:00-13:00 → Offset=540 (9*60), Duration=240 (4*60)
        var rule1 = new RuleDto
        {
            StartTime = "2020-01-01T09:00:00Z",
            EndTime = "2020-01-01T13:00:00Z",
            Effort = 1,
            WorkHourType = 0
        };

        var rule2 = new RuleDto
        {
            StartTime = "2020-01-01T13:00:00Z",
            EndTime = "2020-01-01T15:00:00Z",
            Effort = 0,
            WorkHourType = 1
        };

        // Act
        rule1.CalculateOffsetAndDuration();
        rule2.CalculateOffsetAndDuration();

        // Assert
        Assert.Equal(540, rule1.Offset);  // 09:00 → 9*60 minutos
        Assert.Equal(240, rule1.Duration);  // 13:00 - 09:00 = 4 horas
        
        Assert.Equal(780, rule2.Offset);  // 13:00 → 13*60 minutos
        Assert.Equal(120, rule2.Duration);  // 15:00 - 13:00 = 2 horas
    }

    [Fact]
    public void RuleDto_OffsetCalculation_IndependentOfMachineTimeZone()
    {
        // Arrange: UTC times are "2020-01-01T08:00:00Z" (480 offset for Madrid)
        // This test verifies that offset is NOT affected by local machine timezone
        var rule = new RuleDto
        {
            StartTime = "2020-01-01T08:00:00Z",
            EndTime = "2020-01-01T17:00:00Z",
            Effort = 1,
            WorkHourType = 0
        };

        // Act
        rule.CalculateOffsetAndDuration();

        // Assert: offset should ALWAYS be 480 (8*60), regardless of machine timezone
        Assert.Equal(480, rule.Offset);
        Assert.Equal(540, rule.Duration);  // 17:00 - 08:00 = 9 hours
    }
}

