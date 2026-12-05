using System.Globalization;
using System.Text.Json;

namespace ProjectOpsExcelImporter.Calendars;

/// <summary>
/// Comando de diagnóstico y prueba: calcula los tramos de tiempo (TimeSlices) a partir de un JSON de proyecto MPP
/// y los aplica al calendario de un proyecto específico. Sin --execute es dry-run (no se escriben en Dataverse).
/// </summary>
public static class WorkWeeksTestCommand
{
    public static async Task<int> RunAsync(
        Dictionary<string, string> options,
        TextWriter output,
        CancellationToken cancellationToken)
    {
        // Validar argumentos obligatorios
        if (!options.TryGetValue("config", out var configPath))
        {
            output.WriteLine("❌ Error: --config es obligatorio");
            return ImportExitCodes.Configuration;
        }

        if (!options.TryGetValue("json", out var jsonPath))
        {
            output.WriteLine("❌ Error: --json es obligatorio");
            return ImportExitCodes.Configuration;
        }

        if (!options.TryGetValue("project", out var projectIdStr) || !Guid.TryParse(projectIdStr, out var projectId))
        {
            output.WriteLine("❌ Error: --project debe ser un GUID válido");
            return ImportExitCodes.Configuration;
        }

        var execute = options.TryGetValue("execute", out var execText) && execText.Equals("true", StringComparison.OrdinalIgnoreCase);
        var timeZoneCode = options.TryGetValue("timezone", out var tzText) && int.TryParse(tzText, out var tz) ? tz : 95;

        try
        {
            // Cargar configuración y conectar
            var settings = AppSettings.Load(configPath);
            settings.ValidateForImport();

            output.WriteLine("═══════════════════════════════════════════════════");
            output.WriteLine("WorkWeeks Test Command");
            output.WriteLine("═══════════════════════════════════════════════════");
            output.WriteLine();

            // Leer el JSON del proyecto MPP
            output.WriteLine($"📄 Leyendo proyecto MPP desde: {Path.GetFullPath(jsonPath)}");
            var mppProject = MppProjectReader.ReadFile(jsonPath);

            output.WriteLine($"   ✓ Proyecto cargado: '{mppProject.Title}'");
            output.WriteLine($"   ✓ Inicio: {mppProject.StartDate:yyyy-MM-dd}");
            output.WriteLine($"   ✓ Fin: {mppProject.FinishDate:yyyy-MM-dd}");
            output.WriteLine();

            // Resolver el calendario predeterminado
            output.WriteLine("📅 Resolviendo calendario predeterminado...");
            var defaultCalendar = MppCalendarResolver.Resolve(mppProject);

            // Normalizar el calendario base
            output.WriteLine("📅 Normalizando calendario...");
            var warnings = new List<string>();
            var normalizedCalendar = MppCalendarNormalizer.NormalizeBase(defaultCalendar);
            var normalizedWorkWeeks = MppCalendarNormalizer.NormalizeWorkWeeks(defaultCalendar, warnings);

            if (warnings.Count > 0)
            {
                output.WriteLine("   ⚠️  Avisos:");
                foreach (var w in warnings)
                    output.WriteLine($"      • {w}");
                output.WriteLine();
                warnings.Clear();
            }

            output.WriteLine($"   ✓ Horario base normalizado: {normalizedCalendar.DisplayPattern}");
            output.WriteLine($"   ✓ WorkWeeks normalizadas: {normalizedWorkWeeks.Count}");
            output.WriteLine();

            // Filtrar WorkWeeks por fecha de inicio del proyecto
            output.WriteLine("🔍 Filtrando WorkWeeks por fecha de inicio del proyecto...");
            var projectStartDate = DateOnly.FromDateTime(mppProject.StartDate ?? DateTime.Now);
            var filterResult = WorkWeekFilterService.Filter(normalizedWorkWeeks, projectStartDate, warnings);

            if (warnings.Count > 0)
            {
                output.WriteLine("   ℹ️  Cambios:");
                foreach (var w in warnings)
                    output.WriteLine($"      • {w}");
                output.WriteLine();
            }

            output.WriteLine($"   ✓ Total: {filterResult.TotalCount}");
            output.WriteLine($"   ✓ Descartadas: {filterResult.DiscardedCount}");
            output.WriteLine($"   ✓ Recortadas: {filterResult.TrimmedCount}");
            output.WriteLine($"   ✓ Filtradas restantes: {filterResult.Filtered.Count}");
            output.WriteLine();

            // Calcular TimeSlices
            output.WriteLine("⏱️  Calculando tramos de tiempo (TimeSlices)...");
            var projectEndDate = DateOnly.FromDateTime(mppProject.FinishDate ?? DateTime.Now.AddYears(1));
            var sliceResult = TimeSliceService.CalculateSlices(projectStartDate, projectEndDate, normalizedCalendar, filterResult.Filtered, warnings);

            if (warnings.Count > 0)
            {
                output.WriteLine("   ⚠️  Avisos:");
                foreach (var w in warnings)
                    output.WriteLine($"      • {w}");
                output.WriteLine();
            }

            output.WriteLine($"   ✓ Tramos calculados: {sliceResult.Slices.Count}");
            output.WriteLine();

            // Mostrar tabla de tramos
            output.WriteLine("┌─ TABLA DE TRAMOS ─────────────────────────────────────────────────────────┐");
            output.WriteLine("│ Desde      │ Hasta      │ Nombre                   │ Días laborables     │");
            output.WriteLine("├────────────┼────────────┼──────────────────────────┼─────────────────────┤");
            foreach (var slice in sliceResult.Slices)
            {
                var from = slice.StartDate.ToString("yyyy-MM-dd");
                var to = slice.EndDate?.ToString("yyyy-MM-dd") ?? "(indefinido)";
                var name = slice.ScheduleName.Length > 24 ? slice.ScheduleName[..21] + "..." : slice.ScheduleName;
                var days = GetWorkingDaysString(slice.Days);
                output.WriteLine($"│ {from} │ {to} │ {name,-24} │ {days,-19} │");
            }
            output.WriteLine("└────────────┴────────────┴──────────────────────────────────────────────────────────┘");
            output.WriteLine();

            // Si es dry-run, mostrar payloads
            if (!execute)
            {
                output.WriteLine("🔍 Modo DRY-RUN: Se mostrarían los siguientes payloads (sin aplicar):");
                output.WriteLine();
                // Aquí irían los payloads JSON de cada tramo si lo quisiéramos mostrar
                output.WriteLine("   (Payloads omitidos en esta versión de prueba)");
                output.WriteLine();
            }
            else
            {
                // Aplicar los tramos a Dataverse
                output.WriteLine("🚀 Aplicando tramos al calendario en Dataverse...");
                using var client = new DataverseClient(settings);

                // Obtener el calendario del proyecto
                output.WriteLine($"📌 Obteniendo calendario del proyecto {projectId:D}...");
                var projectRepository = new DataverseProjectCalendarRepository(client, settings.CalendarImport);
                var projectCalendarInfo = await projectRepository.TryGetProjectCalendarAsync(projectId, cancellationToken).ConfigureAwait(false);

                if (projectCalendarInfo is null)
                {
                    output.WriteLine("❌ Error: No se encontró el calendario del proyecto");
                    return ImportExitCodes.ProjectCalendar;
                }

                var projectCalendarId = projectCalendarInfo.CalendarId;
                output.WriteLine($"   ✓ Calendario encontrado: {projectCalendarId:D}");
                output.WriteLine();

                var applier = new WorkWeekTimeSliceApplier(client, settings.CalendarImport);
                var applyResult = await applier.ApplyAsync(projectId, projectCalendarId, sliceResult.Slices, timeZoneCode, cancellationToken).ConfigureAwait(false);

                if (!applyResult.VerificationFailed)
                {
                    output.WriteLine($"   ✓ Tramos aplicados exitosamente");
                    output.WriteLine($"   Reglas existentes: {applyResult.ExistingRulesCount}");
                    output.WriteLine($"   Reglas eliminadas: {applyResult.DeletedRulesCount}");
                    output.WriteLine($"   Tramos aplicados: {applyResult.AppliedSlicesCount}");
                    output.WriteLine($"   Reglas verificadas: {applyResult.VerifiedRulesCount}");
                }
                else
                {
                    output.WriteLine($"   ⚠️  Verificación fallida");
                    output.WriteLine($"   {applyResult.VerificationMessage}");
                    return ImportExitCodes.Functional;
                }
            }

            // Resumen
            output.WriteLine();
            output.WriteLine("═══════════════════════════════════════════════════");
            output.WriteLine("RESUMEN");
            output.WriteLine($"   WorkWeeks: total {sliceResult.TotalWorkWeeks}, descartadas {sliceResult.DiscardedWorkWeeks}, recortadas {sliceResult.TrimmedWorkWeeks}");
            output.WriteLine($"   Tramos aplicados: {sliceResult.Slices.Count}");
            output.WriteLine($"   Modo: {(execute ? "EJECUCIÓN REAL" : "DRY-RUN")}");
            output.WriteLine("═══════════════════════════════════════════════════");

            return 0;
        }
        catch (CalendarImportException ex)
        {
            output.WriteLine($"❌ Error: {ex.Message}");
            return ex.ExitCode;
        }
        catch (Exception ex)
        {
            output.WriteLine($"❌ Error inesperado: {ex.Message}");
            if (options.TryGetValue("trace", out var traceText) && traceText.Equals("true", StringComparison.OrdinalIgnoreCase))
                output.WriteLine(ex.StackTrace);
            return ImportExitCodes.Functional;
        }
    }

    private static string GetWorkingDaysString(IReadOnlyList<NormalizedCalendarDay> days)
    {
        var working = days
            .Where(d => d.Kind == DayScheduleKind.Working)
            .Select(d => d.Day switch
            {
                DayOfWeek.Monday => "L",
                DayOfWeek.Tuesday => "M",
                DayOfWeek.Wednesday => "X",
                DayOfWeek.Thursday => "J",
                DayOfWeek.Friday => "V",
                DayOfWeek.Saturday => "S",
                DayOfWeek.Sunday => "D",
                _ => "?"
            })
            .ToList();
        return string.Join(",", working);
    }
}
