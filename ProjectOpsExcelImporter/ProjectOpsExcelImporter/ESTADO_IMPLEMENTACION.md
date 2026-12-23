# Estado de la Implementación - Fase 1b WorkWeeks

## ✅ Completado

### 1. Estructura de datos
- ✅ **CalendarCodes.cs**: Code() (3 letras MON..SUN) y ByDayCode() (2 letras MO..SU)
- ✅ **CalendarSlice**: Representa un tramo de tiempo con días y horarios
- ✅ **DayGroup**: Agrupa días con el mismo horario para IsVaried
- ✅ **TimeBlock**: Bloque de horario con tipo (trabajo/pausa)

### 2. Normalización
- ✅ **CalendarDumpNormalizer**: Normaliza calendar-dumps de Dataverse a CalendarSnapshot
- ✅ **CalendarSnapshot**: Lista ordenada de tramos, sin GUID/versiones, comparable

### 3. Generación de snapshots esperados
- ✅ **ExpectedCalendarBuilder**: Genera CalendarSnapshot esperado desde horario base + WorkWeeks
  - Detecta IsVaried (días con distinto horario)
  - Agrupa días por horario
  - Genera BYDAY en RFC 5545 (MO,TU,WE,TH,FR)
  - Maneja días OFF correctamente (se omiten del BYDAY)

### 4. Payloads para Dataverse
- ✅ **SaveCalendarPayloadBuilder**: Construye payloads msdyn_SaveCalendar UseV2
  - En PascalCase (CalendarId, EntityLogicalName, TimeZoneCode, etc.)
  - Horas en formato UTC con Z
  - RecurrenceEndDate = último día INCLUIDO a T23:59:00Z (EffectiveIntervalEnd es EXCLUSIVO)
  - [JsonPropertyName] explícito en todas las propiedades
  - Doble serialización: CalendarEventInfo va como STRING en JSON externo

### 5. Orquestación e integración
- ✅ **WorkWeeksApplier**: Integrado en etapa [6/8] WorkWeeks del importador
  - Usa cliente HTTP existente (msdyn_SaveCalendar)
  - Autenticación y reintentos existentes
  - Verificación contra ExpectedCalendarBuilder
  - Detección de Reused (si WorkWeek ya existe)
  - Parada en primer error
  - Guardado de state con aplicadas hasta ese momento

### 6. Logging y debugging
- ✅ **Tabla de tramos**: Muestra desde/hasta/días/horario para dry-run
- ✅ **Payloads visualizados**: Para debugging con --trace
- ✅ **Distinción de errores**:
  - "Error enviando msdyn_SaveCalendar" (fallo del envío 400+)
  - "Verificación fallida" (mismatch contra esperado)

### 7. Manejo de casos especiales
- ✅ **Días OFF**: Se omiten del BYDAY (no se pueden representar en recurrencias)
- ✅ **Jornada partida**: Dos bloques de trabajo + pausa entre medias (WorkHourType 0/1/0)
- ✅ **IsVaried**: true solo si días tienen horarios distintos
- ✅ **Horario base NO se borra**: V2 lo parte solo (como demuestra el fixture)

## 📋 Decisiones de diseño

### Códigos de día
- **Code() = 3 letras (MON..SUN)**: Para canonical, fingerprint, keys (ESTABLE)
- **ByDayCode() = 2 letras (MO..SU)**: Solo en BYDAY del payload (RFC 5545)
- **Documento**: docs/CAMBIO_PATRON_CANONICO.md

### Formato de payload
- **CalendarEventInfo**: JSON string dentro del body del payload (como create-calendar-template)
- **PascalCase**: Todas las propiedades en PascalCase ([JsonPropertyName])
- **Horas UTC**: "2027-06-01T08:00:00Z" (hora local + Z, TimeZoneCode 105 lo interpreta)
- **RecurrenceEndDate**: Último día INCLUIDO a T23:59:00Z

### Verificación
- Después de aplicar WorkWeeks, se lee el calendario del proyecto
- Se normaliza y se compara tramo a tramo con ExpectedCalendarBuilder
- Si difiere → fallar con detalle del tramo problemático
- Excepciones (rank 1) se aplican DESPUÉS y no entran en la comparación

## 🔧 Código clave

### CalendarCodes.cs (línea 129+)
```csharp
public static string Code(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MON", // ... (3 letras)
};

public static string ByDayCode(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MO", // ... (2 letras, RFC 5545)
};
```

### ExpectedCalendarBuilder.cs (línea 247+)
```csharp
public string BYDAYPattern
{
    get
    {
        var codes = Days.OrderBy(d => (int)d).Select(CalendarCodes.ByDayCode).ToList();
        return $"FREQ=WEEKLY;INTERVAL=1;BYDAY={string.Join(",", codes)}";
    }
}
```

### SaveCalendarPayloadBuilder.cs
- BuildPayload(): Construye SaveCalendarPayload con días agrupados
- SerializeForDataverse(): Serializa CalendarEventInfo como STRING en body exterior
- DataverseOptions: PropertyNamingPolicy = null (mantiene PascalCase)

### WorkWeeksApplier.cs
- Integrado en ImportOrchestrator.cs etapa [6/8] WorkWeeks
- Aplica WorkWeeks en orden cronológico
- Detecta Reused/Create por comparación de reglas existentes
- Verifica contra ExpectedCalendarBuilder
- Parada en primer error, guardado de state

## 🧪 Validación

### Test de regresión (manual en Dataverse)
- JSON: Test Importacion.json
- Canonical esperado: `MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF`
- Fingerprint: `EFC71866A6AAFC982E759C87FB6AABFD8737633750579B422B105EC9865DC5DE`
- GUID plantilla: `233b0788-7eb8-2759-89f5-fe927af70812`
- Payload WorkWeek 2027: BYDAY=MO,TU,WE,TH,FR (2 letras) ✓

### Compilación
```
Compilación correcta.
0 Advertencia(s)
0 Errores
```

### Ejecución en dry-run
Ver COMANDO_IMPORT.md para comandos exactos

## 📖 Documentación

- **docs/CAMBIO_PATRON_CANONICO.md**: Decisión de diseño (3 vs 2 letras)
- **docs/calendar-workweeks-format.md**: Formato de fixture (calendar-manual-intensiva-2027.json) y payload V2
- **COMANDO_IMPORT.md**: Comandos para compilar y ejecutar el importador

## ⚠️ Notas importantes

1. **State**: Si falla el import, el state queda guardado. Borra `state/` para reintentar desde cero.
2. **WorkWeeks solapadas**: Se registra un aviso en el log (la API no admite recurrencias no laborables).
3. **Horas en UTC**: Las horas del payload van en UTC con Z, pero TimeZoneCode 105 las interpreta como hora local.
4. **RecurrenceEndDate**: Es INCLUSIVO a T23:59:00Z, no T00:00:00Z (EffectiveIntervalEnd del fixture es EXCLUSIVO).
5. **BYDAY RFC 5545**: Códigos de 2 letras (MO,TU,WE,TH,FR,SA,SU), **NO** usar 3 letras.

## 🚀 Siguiente paso

Ejecutar el importador en Dataverse con:
```powershell
dotnet run --configuration Release -- import --json "C:\OESIA\Salida\Test Importacion.json" --config "..\..\appsettings.json" --workweeks true --trace true --dry-run true
```

Luego sin `--dry-run` para real.

## 23/12/2026 — Fase [AssignmentContour]: reparto mensual real de horas en las asignaciones (requisito A.13)

**Estado: implementado sin compilar; pendiente de probar en DEV.** (Escrito sin `dotnet` disponible: compilar, pasar los tests y probar en dry-run antes de la carga real.)

- Petición de la PMO (22/12/2026): «el reparto mensual de horas no es lineal». Parámetro nuevo `--assignment-contour true` (por defecto false; implica `--tasks` y `--resources`; dry-run con `--dry-run true`, como el resto de fases de `import`). Comandos y orden en `COMANDO_IMPORT.md`.
- ✅ **AssignmentContour.cs** (nuevo, carpeta Calendars):
  - `AssignmentContourPlanner` (puro, sin Dataverse): por asignación Work del plan de `ResourceImportPlanner` con segmentos timephased *Regular*, un tramo por mes natural en hora de Madrid (`TimeZoneHelper`): `start` = máx(inicio de mes, inicio de la asignación) a medianoche con offset, `end` = mín(inicio del mes siguiente, fin + 1 día) exclusivo, `minutes` con 2 decimales (el último mes con trabajo absorbe el redondeo); 0 minutos en los meses sin trabajo y en los días en que PO tenga horas fuera del rango del MPP; > 100 meses → varias operaciones; lotes de ≤ 200 operaciones. Sin timephased o partes de `Split`: no se tocan (quedan lineales) y se informan.
  - `IAssignmentContourService` / `DataverseAssignmentContourService`: `msdyn_CreateOperationSetV1`, `msdyn_PssUpdateResourceAssignmentContourV1` (ResourceAssignmentId, UpdatedContours, OperationSetId), `msdyn_ExecuteOperationSetV1`, `msdyn_AbandonOperationSetV1`, espera de `msdyn_operationsets(id).msdyn_status` con registro de error y timeout (`OperationSetTimeoutSeconds`), lectura de `msdyn_plannedwork` (mismo parseo que `LaborAdjust`).
  - `ProjectAssignmentContourImporter`: idempotente (solo envía lo que difiere), un OperationSet abierto cada vez, reintento si el proyecto está ocupado (`PssBusyRetry`), aislamiento por mitades de las asignaciones rechazadas, verificación mes a mes y resumen en consola.
- ✅ Orquestador: etapa `AssignmentContour` tras `[Resources]` y antes de la validación de costes y de `[LaborAdjust]`; avisos en el resultado si hay rechazadas o meses con diferencia > 0,1 h.
- ✅ `PlatformLimits`: `MaxOperationsPerOperationSet` 200, `MaxContoursPerUpdate` 100, `MaxOpenOperationSetsPerUser` 10.
- ✅ `CalendarImportSettings.ImportAssignmentContour`, opción `--assignment-contour` en `Program.cs` (y en la ayuda), servicio en `CalendarImportServices`.
- ✅ Tests xunit del planificador: `tests/ProjectOpsExcelImporter.Tests/AssignmentContourTests.cs` (8 casos).
- ⏳ Pendiente: compilar, `dotnet test`, dry-run y carga real en DEV con un proyecto con reparto no lineal; comprobar en DEV que la acción acepta los tramos de 0 minutos y los tramos fuera de las fechas de la asignación en PO.

### 23/12/2026 (tarde) — [AssignmentContour] e2: avance real y rechazos

**Estado: implementado sin compilar; pendiente de probar en DEV.** La e1 funcionó en LINPRO KSA BATCH 2 (8 asignaciones, 0 meses distintos; merge 3f8b3317) y falló en I-4025, I-9016, I-0053 y SIVAE: `msdyn_ExecuteOperationSetV1` → 400 `E_BATCHFAILED` > `E_FINISHEDITCONSCONFLICT` y la etapa abortaba.

- ✅ Un 400 al ejecutar (o un error del servicio) ya no aborta: se abandona el OperationSet si sigue abierto, se parte el lote en dos hasta aislar las asignaciones rechazadas (máximo 60 OperationSets de aislamiento; nunca más de uno abierto) y las rechazadas salen como aviso con el `errorKey` y la operación probable (`failedBatchRequestIndex`).
- ✅ Prevención (por defecto activada; `--assignment-contour-prevention false` o `calendarImport.assignmentContourProtectActuals` / `assignmentContourSkipCompletedTasks` / `assignmentContourClipToPoDates`): lo realizado no se toca (solo el restante desde el día siguiente a máx(fecha de estado, último real)), tareas al 100 % omitidas y tramos dentro del inicio–fin actual de la asignación en PO (lo de fuera se suma al borde; bordes sin trabajo no se envían; sin solape se omite).
- ✅ `MppProject.StatusDate` (lectura de `Project.StatusDate`, como `profile`).
- ✅ Tests nuevos: trabajo real (solo restante), tarea completada, rango de PO distinto, sin solape y lectura del error anidado (13 casos en `AssignmentContourTests.cs`).
- ⏳ Pendiente: compilar, `dotnet test`, dry-run y carga real en I-4025; confirmar cuál de las reglas evita `E_FINISHEDITCONSCONFLICT` y la base de `failedBatchRequestIndex`.
