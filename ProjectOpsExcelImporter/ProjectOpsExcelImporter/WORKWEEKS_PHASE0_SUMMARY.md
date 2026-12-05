# WorkWeeks Fase 0 - Resumen Completado

## Objetivo
Implementar un sistema modular para aplicar WorkWeeks (semanas de trabajo con horarios especiales) a calendarios de proyecto en Dataverse, calculando tramos de tiempo (TimeSlices) sin solapes y aplicándolos mediante `msdyn_SaveCalendar UseV2`.

## Archivos Creados/Modificados

### 1. **WorkWeekTimeSlices.cs** (Nuevo)
- **TimeSlice**: Record que representa un tramo de tiempo con:
  - `StartDate`, `EndDate` (nullable): rango del tramo
  - `ScheduleName`: "Base" o nombre de la WorkWeek
  - `Days`: IReadOnlyList<NormalizedCalendarDay> (horario de cada día de la semana)
  - `InnerCalendarId`: asignado por Dataverse tras aplicar
  - Propiedades:
    - `Display`: formato legible "2027-06-01..2027-09-30 Jornada intensiva (MON,TUE,WED,THU,FRI)"
    - `Key`: clave idempotencia (sin InnerCalendarId)

- **TimeSliceResult**: Record con resultado de cálculo:
  - `Slices`: lista de TimeSlices calculados
  - Contadores: `TotalWorkWeeks`, `DiscardedWorkWeeks`, `TrimmedWorkWeeks`
  - `Warnings`: avisos de solapamientos o anomalías

- **TimeSliceService**: Servicio estático para calcular tramos
  - `CalculateSlices()`: genera tramos a partir de horario base + WorkWeeks
  - Estrategia: horario base → 1ª WorkWeek → horario base → 2ª WorkWeek → ... → horario base sin fecha fin
  - Detecta solapamientos; la WorkWeek más específica (rango más corto) gana

### 2. **WorkWeekTimeSliceApplier.cs** (Nuevo)
- **WorkWeekTimeSliceApplier**: Orquestador Dataverse
  - Constructor: `DataverseClient`, `CalendarImportSettings`
  - `ApplyAsync(projectId, projectCalendarId, slices, timeZoneCode, cancellationToken)`
  
  Flujo:
  1. Lee reglas semanales existentes (rank 0, FREQ=WEEKLY)
  2. Limpia reglas semanales con `msdyn_DeleteCalendar`
  3. Aplica cada tramo con `msdyn_SaveCalendar UseV2`
  4. Verifica re-leyendo reglas (detección de fusiones/reescrituras por V2)

- **ApplyWorkWeeksResult**: Reporte de resultado
  - `ExistingRulesCount`, `DeletedRulesCount`, `AppliedSlicesCount`, `VerifiedRulesCount`
  - `VerificationFailed`: bool + `VerificationMessage`

- Métodos auxiliares:
  - `BuildCalendarEventInfo()`: construye payload CalendarEventInfo
  - `BuildRulesAndRecurrences()`: reglas de trabajo + pausas con BYDAY correcto
  - `LoadWeeklyRulesAsync()`: query expand calendar_calendar_rules
  - `DeleteWeeklyRuleAsync()`, `ApplyTimeSliceAsync()`: operaciones Dataverse

### 3. **WorkWeeksTestCommand.cs** (Nuevo)
- Comando de diagnóstico aislado para Fase 0
- Firma: `workweeks-test --config <cfg> --json <json> --project <guid> [--execute true] [--timezone <code>]`
  
  Flujo:
  1. Carga JSON del proyecto MPP con `MppProjectReader.ReadFile()`
  2. Resuelve calendario predeterminado con `MppCalendarResolver.Resolve()`
  3. Normaliza calendario base + WorkWeeks
  4. Filtra WorkWeeks por fecha inicio del proyecto
  5. Calcula TimeSlices
  6. Muestra tabla de tramos:
     ```
     ┌─ TABLA DE TRAMOS ───────────────────────────────────────────────────┐
     │ Desde      │ Hasta      │ Nombre                   │ Días laborables │
     ├────────────┼────────────┼──────────────────────────┼─────────────────┤
     │ 2027-01-01 │ 2027-05-31 │ Base                     │ L,M,X,J,V       │
     │ 2027-06-01 │ 2027-09-30 │ Jornada intensiva        │ L,M,X,J,V       │
     │ 2027-10-01 │ (indefinido)│ Base                     │ L,M,X,J,V       │
     └────────────┴────────────┴──────────────────────────┴─────────────────┘
     ```
  7. Si `--execute true`: obtiene calendarId del proyecto y aplica con WorkWeekTimeSliceApplier
  8. Si no: dry-run (muestra payloads sin enviar)

### 4. **Program.cs** (Modificado)
- Agregado comando workweeks-test después de calendar-save-test:
  ```csharp
  if (command == "workweeks-test")
  {
      return await WorkWeeksTestCommand.RunAsync(options, Console.Out, cts.Token).ConfigureAwait(false);
  }
  ```

### 5. **WorkWeekTimeSlicesTests.cs** (Nuevo - 9 tests)
- `NoWorkWeeks_CreatesBaseSliceOnly`: sin WorkWeeks → 1 tramo base
- `SingleWorkWeek_CreatesThreeSlices`: 1 WW → 3 tramos (base, WW, base)
- `MultipleWorkWeeksWithGap_CreatesCorrectSlices`: 2+ WW con gaps → tramos alternados
- `WorkWeekStartsAtProjectStart_NoBaseSliceBeforeWorkWeek`: optimización (sin base si coincide inicio)
- `WorkWeekEndsAtProjectEnd_NoBaseSliceAfter`: optimización (sin base posterior si coincide fin)
- `OverlappingWorkWeeks_RegistersWarning`: detección + aviso de solapamientos
- `WorkWeekWithNonWorkingDay_ExcludesWeekendCorrectly`: exclusión de días no laborables
- `TimeSliceDisplayFormat_ShowsCorrectInformation`: validación de formato Display
- `TimeSliceKey_ProducesDeterministicValue`: idempotencia del Key

**Resultado**: 176/176 tests pasaron (incluye estos 9 nuevos)

## Cambios Pendientes (Fase 1 e integración)

1. **Implementar EnsureWorkWeekAsync en DataverseProjectCalendarRepository**
   - Reemplazar `NotSupportedException` por lógica que:
     - Calcule TimeSlices desde WorkWeeks filtradas
     - Invoque WorkWeekTimeSliceApplier.ApplyAsync()

2. **Integrar en ProjectWorkWeekImporter (etapa [6/8] WorkWeeks)**
   - Orquestar normalización → filtrado → cálculo → aplicación
   - Manejar state/idempotencia

3. **Crear tests de integración**
   - Flujo completo: MPP → Dataverse
   - Validación post-aplicación (calendar-dump + verificación de horas)

4. **Documentar cambios de hora (DST)**
   - Validar que cambios de hora (marzo/octubre) no desplazan las horas

## Uso del Comando workweeks-test

### Dry-run (diagnóstico):
```bash
dotnet run workweeks-test \
  --config settings.json \
  --json "C:\OESIA\Salida\Test Importacion.json" \
  --project "e63caae4-f4ef-f111-84e9-70a8a581b157"
```

### Ejecución real:
```bash
dotnet run workweeks-test \
  --config settings.json \
  --json "C:\OESIA\Salida\Test Importacion.json" \
  --project "e63caae4-f4ef-f111-84e9-70a8a581b157" \
  --execute true \
  --timezone 105
```

## Resumen Técnico

| Aspecto | Detalles |
|---------|----------|
| **Tramos** | Intervalos sin solapes; horario base intercalado con WorkWeeks |
| **Idempotencia** | Clave TimeSlice.Key; guarda InnerCalendarIds en state |
| **RecurrenceEndDate** | T23:59:00Z del último día del tramo (V2 interpreta hora ≤ 08:00:00 como día anterior) |
| **Limpieza** | Borra rank 0 (semanas permanentes); preserva rank 1 (excepciones) |
| **Verificación** | Re-lee reglas tras aplicar; aviso si V2 fusionó/reescribió |
| **Formato** | CalendarEventInfo en PascalCase; RulesAndRecurrences con BYDAY correcto |

## Notas Importantes

- WorkWeeks solapadas: registra aviso; la más específica gana
- TimeSlice sin EndDate: se aplica hasta el final del proyecto
- DisplayPattern del calendario base: se mantiene durante cálculo
- Cambios de hora (DST): fuera del scope de Fase 0; validar tras aplicar
