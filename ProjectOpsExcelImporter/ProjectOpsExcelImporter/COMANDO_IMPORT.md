# Comandos para ejecutar ProjectOpsExcelImporter

## Compilar
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
dotnet build --configuration Release
```

## Importar (DRY-RUN) con WorkWeeks
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --workweeks true `
  --trace true `
  --dry-run true
```

## Importar (REAL) con WorkWeeks
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --workweeks true `
  --trace true
```

## Reparto mensual de horas en las asignaciones (`--assignment-contour`, requisito A.13)
Petición de la PMO (22/12/2026): «el reparto mensual de horas no es lineal». Project Operations reparte las horas de cada asignación de forma lineal entre su inicio y su fin; con `--assignment-contour true` la fase **[AssignmentContour]** carga en `msdyn_plannedwork` de cada asignación el reparto **mensual** real del MPP (segmentos timephased *Regular*: `ActualRegularWork` + `RemainingRegularWork`).

- **Parámetro**: `--assignment-contour true|false` (por defecto `false`). Implica `--tasks true` y `--resources true` (las asignaciones tienen que existir; la fase de recursos es idempotente y reutiliza lo creado).
- **Dry-run**: el comando `import` usa `--dry-run true` (no `--execute`): planifica, lee de Project Operations el reparto actual y lo compara con el MPP, muestra un ejemplo de `UpdatedContours` y no envía nada. Sin `--dry-run` se carga.
- **Cómo**: acción `msdyn_PssUpdateResourceAssignmentContourV1` dentro de OperationSets (`msdyn_CreateOperationSetV1` → operaciones → `msdyn_ExecuteOperationSetV1`; si falla antes de ejecutar, `msdyn_AbandonOperationSetV1`). Un tramo por **mes natural** (hora de Madrid, con offset): `start` = máx(inicio de mes, inicio de la asignación) a medianoche; `end` = mín(inicio del mes siguiente, fin de la asignación + 1 día), exclusivo; `minutes` = minutos del mes en el MPP (2 decimales; el último mes con trabajo absorbe el redondeo, así la suma es exactamente el total del MPP). Los meses sin trabajo dentro de la asignación van con 0 minutos, para que no queden horas lineales (con la regla de fechas de PO, salvo los de los bordes; sin ella, también los días en que PO tenga horas fuera del rango del MPP). Con avance real y fechas de PO distintas se aplican las reglas de prevención (abajo).
- **Límites** (`PlatformLimits`): ≤ 100 tramos por operación (una asignación de más de 100 meses se envía en varias operaciones), ≤ 200 operaciones por OperationSet, ≤ 10 OperationSets abiertos por usuario (la fase abre uno cada vez y espera a que termine; timeout `CalendarImport.OperationSetTimeoutSeconds`).
- **No se tocan** (se informan como «Omitidas» con el motivo): asignaciones sin timephased *Regular* (quedan lineales), de partes de una tarea partida por `longLeafTaskPolicy = Split`, de tareas al 100 %, sin trabajo restante, sin rango editable o cuyas fechas del MPP no se solapan con las de PO (ver «Avance real y fechas de PO»).
- **Idempotente**: solo se envían las asignaciones cuyo reparto en PO difiere del MPP en algún mes (> 0,01 h), comparando solo el rango que la carga puede cambiar.
- **Rechazos**: un 400 en `msdyn_ExecuteOperationSetV1` (p. ej. `E_BATCHFAILED` > `E_FINISHEDITCONSCONFLICT`) o un error del servicio de planificación **no aborta la etapa**: el OperationSet se abandona si sigue abierto (`msdyn_AbandonOperationSetV1`) y el lote se parte en dos y se reintenta hasta aislar las asignaciones rechazadas (máximo 60 OperationSets de aislamiento por proyecto y ejecución; al llegar al máximo, las del lote quedan sin cargar). Las rechazadas salen como `AVISO` con el `errorKey` y conservan su reparto actual. El log nombra la operación probable a partir de `failedBatchRequestIndex` (índice exterior, base 0 supuesta; la API no documenta la base). Nunca hay más de un OperationSet abierto; si no se pudieran abandonar 9, la etapa para para no superar los 10 por usuario.
- **Verificación** (tras ejecutar): horas por mes de `msdyn_plannedwork` frente al MPP; informe con asignaciones actualizadas, sin timephased, meses con diferencia > 0,1 h (las 10 mayores) y total de horas MPP frente a PO. Un mes que no cuadra por días no laborables del recurso o de la plantilla en PO es un **aviso**, no un error.
- **Requisito**: el usuario que lanza el importador tiene que tener **licencia de Project Operations / Project** (las Project schedule APIs no admiten usuarios de aplicación). El importador ya usa autenticación delegada.

### Avance real y fechas de PO (prevención, por defecto activada)
Tras el error `E_FINISHEDITCONSCONFLICT` en proyectos con avance real (I-4025, I-9016, I-0053, SIVAE), la fase aplica tres reglas. Se desactivan juntas con `--assignment-contour-prevention false` o por separado en `appsettings.json` (`calendarImport`):

| Regla | Clave (por defecto `true`) | Qué hace |
|---|---|---|
| Lo realizado no se toca | `assignmentContourProtectActuals` | Corte = máx(fecha de estado del MPP `Project.StatusDate`, fin del último tramo `ActualRegularWork` de la asignación). Solo se reparte el trabajo **restante** (`RemainingRegularWork`) desde el día siguiente al corte; los meses (y días) anteriores quedan como estén en PO. Total enviado = Work − ActualWork del MPP. El restante atrasado (programado antes del corte) se suma al primer mes editable. |
| Tareas completadas | `assignmentContourSkipCompletedTasks` | Se omiten las asignaciones de tareas con `PercentComplete` = 100 en el MPP. |
| Dentro de las fechas de PO | `assignmentContourClipToPoDates` | Los tramos van del inicio al fin **actuales** de la asignación en PO (`msdyn_start` / `msdyn_finish`, hora exacta en los bordes): no se cambian ni el inicio ni el fin. Si las fechas del MPP difieren (tarea movida por dependencias), los meses del MPP dentro del rango de PO conservan sus horas y las horas de los meses de fuera se suman al primer / último mes de dentro (total del MPP intacto); los meses sin trabajo en los bordes no se envían (PO conserva sus horas ahí, se informa en «Notas»). Sin solape entre los dos rangos, la asignación se omite. |

Decisión: **recortar al rango de PO y sumar lo de fuera al borde** (no reescalar): reescalar deformaría el reparto mensual del MPP en todos los meses; así coinciden los meses comunes y solo los bordes acumulan la diferencia. La verificación compara solo el rango cargado (lo realizado y los bordes no enviados quedan fuera); los totales de horas son los cargados (restante).

### Orden de las fases
`[Tasks]` → `[Dependencies]` → `[Resources]` (miembros, asignaciones y `--work`) → **`[AssignmentContour]`** → `[LaborCosts validation]` → `[PM progress]` → `[EVMbaseline]` → `[EVMopening]` → `[Materials]` → `[LaborAdjust]`.

`[AssignmentContour]` va **antes de `--labor-adjust`**: al cambiar el reparto mensual cambia el coste planificado (`msdyn_plannedcost`) y las líneas de ajuste se tienen que calcular después. Si se usa `--labor-adjust true`, lanzarlo en la misma ejecución (se ejecuta solo después de los contornos). Al relanzar con `--work true`, incluir también `--assignment-contour true`: si `--work` vuelve a fijar el esfuerzo de una tarea, Project Operations reparte de nuevo en lineal y la fase de contornos lo corrige a continuación.

Para volver al comportamiento de la primera versión (sin reglas): añadir `--assignment-contour-prevention false`.

### Dry-run (proyecto ya importado; mismo `--state`)
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --state "..\..\import-state-<proyecto>.json" `
  --workweeks true --tasks true --dependencies true --resources true --work true `
  --assignment-contour true `
  --trace true `
  --dry-run true 2>&1 | Tee-Object "C:\OESIA\Salida\<proyecto>-contornos-dry.log"
```

### Ejecución (carga real)
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --state "..\..\import-state-<proyecto>.json" `
  --workweeks true --tasks true --dependencies true --resources true --work true `
  --assignment-contour true `
  --trace true 2>&1 | Tee-Object "C:\OESIA\Salida\<proyecto>-contornos-run.log"
```
Con ajuste de coste en la misma ejecución, añadir `--labor-adjust true` (implica `--labor-costs`). En el registro, revisar los bloques `[AssignmentContour verificación]` y `[AssignmentContour summary]`.

## Limpiar el state (si falla y necesitas reintentar)
Borra la carpeta de state para empezar de nuevo:
```powershell
Remove-Item "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter\state" -Recurse -Force
```

## Notas importantes
1. **State**: El importador guarda el progreso en `state/` entre intentos. Si falla, verás "El proyecto guardado en state ya no existe". En ese caso, borra el state.
2. **WorkWeeks**: Con `--workweeks true` se aplican TODAS las WorkWeeks (si las hay en el JSON).
3. **Trace**: Con `--trace true` se muestran los payloads enviados a Dataverse (útil para debugging).
4. **Dry-run**: Con `--dry-run true` se muestran los payloads pero no se envían a Dataverse.
5. **Fingerprint**: Las plantillas se identifican por fingerprint (SHA-256 del patrón horario), no por nombre.

## Patrón canónico esperado para Test Importacion.json
```
MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF
```

Fingerprint esperado:
```
EFC71866A6AAFC982E759C87FB6AABFD8737633750579B422B105EC9865DC5DE
```

GUID plantilla esperado:
```
233b0788-7eb8-2759-89f5-fe927af70812
```

## Resultado esperado
Si el import es exitoso, verás:
- ✅ Fase 1 (Template): Plantilla encontrada o creada
- ✅ Fase 2 (ProjectCreation): Proyecto creado
- ✅ Fase 3 (ProjectCalendar): Calendario asociado
- ✅ Fase 4 (WorkWeeks): WorkWeeks aplicadas (si hay en JSON)
- ✅ Fase 5+ (Exceptions, Tasks, etc.): El resto de los datos

## Parámetros de help
```powershell
dotnet run --configuration Release -- import --help
```
