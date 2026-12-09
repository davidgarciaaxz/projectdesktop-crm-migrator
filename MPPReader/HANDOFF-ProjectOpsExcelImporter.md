# HANDOFF – ProjectOpsExcelImporter (OESIA) – estado a 06/12/2026

> Documento de traspaso para continuar el trabajo con otro asistente de IA en VS Code.
> **Lee este fichero entero antes de tocar código.** Idioma de trabajo: español.

---

## 0. Reglas de trabajo (OBLIGATORIAS)

1. **Sin tests ni documentación** salvo que Javier lo pida. Solo código. Él valida con ejecuciones reales (dry-run + volcados), porque los tests "pasaban" y luego fallaba en real.
2. **Un cambio pequeño por vez.** Al terminar: lista de ficheros + métodos cambiados y confirmación de que compila. No declares "hecho" algo que no has cambiado.
3. **Nunca usar `--progress true`** en pruebas: crea actuals y el proyecto ya no se puede borrar.
4. **No cambiar el formato del fingerprint** del calendario (`CalendarCodes.Code()` = 3 letras MON..SUN). El fingerprint es un identificador interno estable.
   - Fingerprint actual: `EFC71866A6AAFC982E759C87FB6AABFD8737633750579B422B105EC9865DC5DE`
   - GUID determinista de la plantilla: `233b0788-7eb8-2759-89f5-fe927af70812`
   - Para BYDAY del payload se usa `CalendarCodes.ByDayCode()` (2 letras MO..SU), **solo** en `SaveCalendarPayloadBuilder`.
5. El **dry-run** está bloqueado de forma central en `DataverseClient` (POST/PATCH no se envían). No añadir lecturas de dry-run por etapa.
6. Validar siempre con: dry-run → revisar log → ejecución real → `calendar-dump` / consulta de registros.

---

## 1. Contexto

- Solución .NET 8, consola: `C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter`
- Objetivo: migrar proyectos de MS Project (.mpp → JSON con **MppReader**/MPXJ) a **Project Operations (Dataverse)**.
- Entorno DEV: `https://projectoperationscore.crm4.dynamics.com`
- Zona horaria: Madrid, `TimeZoneCode = 105` (ahora fija como constante en 3 sitios).
- JSON de prueba: `C:\OESIA\Salida\Test Importacion.json` (proyecto "LINPRO KSA BATCH 2", calendario MPP "TBT VALDEPEÑAS").
- Plantilla de calendario en DEV: "MPP - Calendario 08-17 V08-13:30" (`233b0788-…`). Base: L-J 08:00-17:00, V 08:00-13:30.

### Comandos

```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# Importación completa (cambiar --dry-run y --state según el caso)
dotnet run --project src\ProjectOpsExcelImporter --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "appsettings.json" `
  --state "import-state-<nombre>.json" `
  --workweeks true --tasks true --dependencies true --resources true --work true `
  --progress false --trace true `
  --dry-run true 2>&1 | Tee-Object "C:\OESIA\Salida\<log>.txt"

# Perfil offline de los JSON de MppReader (no conecta a Dataverse)
dotnet run --project src\ProjectOpsExcelImporter --configuration Release -- profile `
  --input "C:\OESIA\Salida\<carpeta>" --out "C:\OESIA\Salida\perfil.csv"

# Volcado de un calendario
dotnet run --project src\ProjectOpsExcelImporter --configuration Release -- calendar-dump `
  --config "appsettings.json" --calendar-id <id> --out "C:\OESIA\Salida\<fichero>.json"

# Plantilla de calendario (dry-run por defecto; --execute true para crear)
dotnet run --project src\ProjectOpsExcelImporter --configuration Release -- create-calendar-template `
  --json "C:\OESIA\Salida\Test Importacion.json" --config "appsettings.json"
```

- PowerShell: en continuaciones con acento grave, sin espacios detrás ni líneas en blanco.
- `appsettings.json`: `CalendarImport.StopAfterCalendar` está ahora en **false** (copia previa: `appsettings.backup-20261205.json`). Claves nuevas de `calendarImport` del 06/12: `projectCalendarSource`, `longLeafTaskPolicy`, `operationSetTimeoutSeconds`, `manyLinksPolicy`, `unmetLinkPolicy`. Opción nueva de `import`: `--progresspm`.
- Un `--state` por proyecto. Si se borra el proyecto, usar un state nuevo.

---

## 2. Lo que está HECHO y VALIDADO (05/12/2026)

Último proyecto de prueba: **`3ed9c28a-c2f0-f111-84eb-70a8a581b563`**, state `import-state-test-limpio-3-20261205.json`. Resultado: SUCCESS en 2 min 26 s.

### 2.1 Calendario del proyecto
- Plantilla por fingerprint del horario semanal base (no por nombre del calendario MPP).
- **WorkWeeks** (jornadas intensivas con fechas): se filtran las anteriores al inicio del proyecto (aquí 2023-2026 descartadas; 2027-2031 aplicadas).
- Se aplican con `msdyn_SaveCalendar` (UseV2), **una llamada por WorkWeek**, sin reenviar el horario base (V2 lo parte solo).
- Payload de referencia (PascalCase, parámetro `CalendarEventInfo` como string JSON):
  ```json
  {"CalendarId":"<id>","EntityLogicalName":"msdyn_project","TimeZoneCode":105,"UseV2":true,"IsVaried":false,
   "StartTime":"2027-06-01T00:00:00Z","RecurrenceEndDate":"2027-09-30T23:59:00Z",
   "RulesAndRecurrences":[{"RecurrencePattern":"FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR",
     "Rules":[{"StartTime":"2027-06-01T08:00:00Z","EndTime":"2027-06-01T15:00:00Z","Effort":1,"WorkHourType":0}]}]}
  ```
  - Horas: hora local + "Z". `RecurrenceEndDate` = **último día incluido a las 23:59:00Z**. Días OFF se omiten del BYDAY.
- **Reused**: antes de enviar se lee el calendario real con `GetCalendarWithInnerCalendarsAsync` (DataverseClient) + `CalendarRuleReader`. Filtro rank 2 solo en el nivel principal; las reglas internas (rank 0, fechas null, timecode 0 con offset/duration) se leen sin filtrar. `SliceAlreadyExists` compara fechas, días con horario (`HoursByDay.Keys`) y offset/duration.
- Verificación posterior (solo en real) con el mismo lector.
- **Festivos (excepciones, rank 1)**: 74 en el MPP → 61 creados + 13 Reused (son días sueltos contenidos en rangos más largos: 25-dic dentro de 24-31 dic; 6 y 15 de agosto dentro de 1-22 agosto). Correcto.
- Volcado limpio validado: 18 reglas semanales + 61 excepciones; sin restos el 1 de octubre.
- Diferencia aceptada: vía API el verano termina en `09-30T23:59` (la UI lo deja en `10-01T00:00`).

### 2.2 Fechas de tareas (zona horaria)
- Antes se enviaba la hora local del MPP etiquetada como UTC (09:00 → `09:00Z` = 11:00 en Madrid).
- Corregido: `TimeZoneHelper.ConvertMppToUtc` en `TaskEntityBuilder.Build` y `msdyn_actualstart`. 09:00 en octubre → `07:00Z`; en enero → `08:00Z`.
- Informes (Tasks, Dependencies, Resources) comparan en hora local al minuto con tolerancia de 5 min y muestran "local (UTC)".
- Campos `msdyn_tzascheduledstart` / `msdyn_tzascheduledend` son estándar, calculados por PO (hora de Madrid con "Z"); no se escriben.

### 2.3 Dependencias
- **El campo que usa la planificación es `msdyn_projecttaskdependencylinktype`** (enum de MS Project: **FF = 0, FS = 1, SF = 2, SS = 3**), no `msdyn_linktype`.
- `msdyn_linktype` (se mantiene coherente): FS 192350000, SS 192350001, FF 192350002, SF 192350004 (**no existe 192350003**).
- El read-back lee el valor real del registro. Resultado: 29/29 MATCH; las FF 13→215/216 salen `FF (0)`.

### 2.4 Recursos, asignaciones, esfuerzo
- 15 miembros genéricos (recurso genérico `a2e41ad3-86d6-f111-a05b-000d3ad7ffbb`, rol Team Member `85e41ad3-…`).
- 32 asignaciones creadas; 23 omitidas (10 sin recurso, 13 de tipo Material, aún no soportado).
- Esfuerzo de tarea = suma del Work del MPP (7 actualizadas, 11 ya iguales).

### 2.5 Resultado frente al MPP
- Tareas: **55/61 MATCH** (antes de y tras dependencias).
- 6 diferencias conocidas, todas del MPP:
  - 108/109 "Instalación / Documentación técnica…": **tarea dividida** en el MPP (5 días de trabajo con interrupción hasta 03/11). PO no admite divisiones.
  - 510/512 "StW Buque 7 / Viajes": MPP fin viernes 13:30 vs PO lunes 08:02 (mismo instante laboral).
  - 531/533 "Ajustes PMO": resumen de duración 0 + recurso Material.

---

## 2.6 HECHO HOY (06/12/2026)

**Importador (`ProjectOpsExcelImporter`)**
- **Calendario del proyecto (`calendarImport.projectCalendarSource`)**: `ProjectCalendar` | `DominantResourceBase` (por defecto). El dominante es el calendario efectivo de las tareas hoja ponderado por horas de trabajo (calendario de tarea; si no, calendario base de los recursos ponderado por Work, salvo `IgnoreResourceCalendar`; si no, el del proyecto). Hereda WorkWeeks y excepciones de sus calendarios base. Lógica compartida con `profile` (`EffectiveCalendarAnalyzer`). En [2/8] se muestran calendario del MPP, elegido, % de horas y motivo; WARNING si el dominante cubre < 80 %.
- **Jornada partida**: el trabajo de la regla va de la primera hora de inicio a (última hora de fin − suma de pausas), porque Dataverse suma las pausas al guardar (`SaveCalendarPayloadBuilder`: `PlanGroup`, `ExpectedAfterSave`). `IsVaried` = más de un grupo de días. El dry-run de `create-calendar-template` y WorkWeeks muestra "Esperado tras guardar".
- **Verificación de WorkWeeks por grupos de días y pausas**: `WorkWeeksApplier.SliceAlreadyExists` compara por cada grupo de días (los mismos del payload) inicio, fin exclusivo, días exactos, offset/duration del trabajo y pausas (timecode 2 / subcode 4); `CalendarRuleReader` lee también las pausas. Al relanzar con el mismo `--state` las WorkWeeks ya aplicadas salen Reused (comprobado en dry-run de I-0053: 11 de 11).
- **`PlatformLimits` + `calendarImport.longLeafTaskPolicy` (`Stop` por defecto | `Split`)**: prevalidación offline en [1/8] (hoja ≤ 1250 días, resumen y proyecto ≤ 5475, ≤ 3000 tareas, ≤ 10 niveles, ≤ 20 vínculos por tarea, ≤ 2000 vínculos sucesores, ≤ 50 recursos por tarea, fechas 2000-01-01..2149-12-31; límites fuente: Microsoft Learn, 'Project and task limitations' (Project Operations), días de 8 h). Exit code 12. `Split` convierte la hoja larga en resumen + partes con vínculos FS y asignaciones repartidas; el informe [Tasks] las marca como "partida por límite de duración de Project Operations". Los demás límites siempre paran.
- **OperationSets**: `calendarImport.operationSetTimeoutSeconds` (900 s) en Tasks, Dependencies y Resources; estado por nombre en la traza (Open/Pending/Abandoned/Completed/Failed); cada OperationSet se guarda en el state (`OperationSets`); al reanudar se espera a los Pending antes de leer lo existente (si siguen Pending, para sin lanzar nada); ante `E_DUPLICATE_ID` se relee lo existente, se quita del lote y se reintenta una vez (`PssOperationSets.cs`).
- **Redondeo a 2 decimales** (`MidpointRounding.AwayFromZero`) de `msdyn_effort` (error `ScheduleAPI-AV-0012`) y de `msdyn_duration`; en el reparto de `Split` la última parte absorbe la diferencia; "already equal" con tolerancia 0,01 h; el informe muestra el valor enviado. `msdyn_progress` no se ha tocado (se envía como fracción).
- **Informe de tareas movidas por las dependencias**: por tarea PercentComplete, restricción y vínculos entrantes no cumplidos por fechas en el MPP; línea "Moved tasks: N (con avance X; con vínculo no cumplido Y; con restricción Z; sin explicación W)", cada tarea en una sola categoría por ese orden de prioridad.
- **Comando offline `profile`** (`profile --input <carpeta con JSON de MppReader> --out <perfil.csv>`; escribe también `fingerprints.csv`): estado Bloqueado / Revisar / Listo / Error por proyecto.

**MppReader**: campos opcionales nuevos en el JSON y en el esquema: en recursos `CalendarUniqueId`, `BaseCalendarUniqueId`, `BaseCalendarName`, `HasOwnExceptions`, `HasOwnWorkWeeks`; en calendarios `ParentUniqueId`; en tareas `CalendarUniqueId`, `IgnoreResourceCalendar`, `ConstraintType`, `ConstraintDate`, `TaskType`, `EffortDriven`; en asignaciones `Units` (%). Regenerar los JSON con esta versión.

**Resultado de `profile` en los 13 MPP**
- 4 horarios base distintos (4 fingerprints).
- 9 de 13 tienen el calendario de proyecto distinto del dominante.
- `LinksPerTask` > 20 bloquea 5 proyectos.

**I-0053** (proyecto `cfd59f08-71f1-f111-84e9-7ced8d47b14e`, state `import-state-i0053-v3-20261206.json`): importado con **SUCCESS**. **141 de 273 tareas** iguales al MPP; las diferencias restantes se deben principalmente al avance (Project Operations no recibe el avance de las tareas completadas y las empuja las dependencias). Calendario elegido: TBT VALDEPEÑAS (dominante, 98,6 %).

**Sin comprobar todavía**: verificación posterior real de WorkWeeks tras una creación desde cero, y la creación real en Dataverse de las partes de `Split` con sus vínculos y asignaciones repartidas fuera de I-0053.

---

### 2.7 HECHO Y VALIDADO (06/12/2026, segunda parte)

- **`calendarImport.manyLinksPolicy` (`Stop` por defecto | `Bridge`)**: límite de Project Operations de 20 vínculos (predecesoras + sucesoras) por tarea. Con `Bridge` se crean, antes de crear nada, hitos puente de 0 días bajo el mismo padre ("<nombre> (vínculos k/N)", UniqueId = 1.600.000.000 + UniqueId×100 + k, sin asignaciones): cada puente tiene 1 vínculo con la original y hasta 19 del lado grande. Sucesoras FS/FF cuelgan de un puente FS lag 0 desde la original; SS/SF, de un puente SS lag 0. Predecesoras FS/SS entran a un puente que enlaza FS lag 0 a la original; FF/SF, a uno que enlaza FF lag 0. Los vínculos movidos conservan tipo y retardo. Lo que no se puede puentear (resúmenes, UniqueId ≥ 5.000.000, demasiados vínculos en los dos lados) sigue siendo violación con su motivo. Se aplica antes de Split. Los informes [Tasks] y [Dependencies] marcan los puentes como "puente por límite de vínculos de Project Operations" y cuentan puentes y vínculos movidos. **Validado en I-0037 (proyecto `bfd6458b-…`): 7 puentes, 113 vínculos movidos, fechas iguales al MPP.** El lado de predecesoras (p. ej. tarea 10636 de I-4028) está implementado pero no se ha probado con datos reales.
- **`calendarImport.unmetLinkPolicy` (`Keep` por defecto | `SkipIfSuccessorCompleted`)**: antes de crear dependencias (y antes de Bridge) no se crea el vínculo que no se cumple por fechas en el MPP si la sucesora tiene PercentComplete = 100 (MS Project conserva las fechas reales; Project Operations, sin avance, retrasaba la sucesora y arrastraba todo). Se listan en [Dependencies] como "omitido: vínculo no cumplido en el MPP con sucesora completada" y se cuentan en el resumen. La comprobación es la misma que la del informe "MPP unmet links" (`MppLinkChecker`).
- **Categoría `cascade`** en [Tasks moved by the dependencies]: la tarea no tiene explicación propia pero una predecesora (directa o a través de su resumen) se ha movido. Prioridad: progress, unmet link, constraint, cascade, unexplained (cada tarea cuenta una vez). **Validado en I-9016 (proyecto `a701e4a1-…`) con `SkipIfSuccessorCompleted`: 64 vínculos omitidos; tareas iguales al MPP tras las dependencias 52 → 116.**
- **`create-calendar-template` elige el calendario igual que `import`** (`ProjectCalendarSelector`, usado también por la etapa [2/8]): `calendarImport.projectCalendarSource`, por defecto `DominantResourceBase`. La salida muestra calendario del proyecto en el MPP, elegido, % de horas, motivo, patrón, fingerprint, nombre propuesto y GUID. `--allow-breaks` y `--execute` sin cambios. **Plantilla TBT Valencia (I-9016): GUID `1a602b33-…`, fingerprint `C98728E4…`, "MPP - Calendario 08:30-17 V08:30-14:30"** (L-J 08:30-17:00; V 08:30-14:30). El nombre propuesto sigue el formato de `CalendarTemplateNaming.BuildName` (incluye el viernes si difiere, sin la etiqueta "L-J").
- **`--progresspm true|false`** (por defecto false, independiente de `--progress`; implica `--tasks true`): escribe el PercentComplete del MPP (0-100, 2 decimales, limitado a 0-100) en el campo personalizado `axz_pmpercentcomplete` de `msdyn_projecttask` con `msdyn_PssUpdateV2` en OperationSets (timeout y espera de pendientes de OperationSets). Hojas y resúmenes; las partes de Split llevan el % de la original; los puentes no se escriben. Idempotente (solo envía las tareas con diferencia > 0,01). Informe [PM progress] con resumen. No toca `msdyn_progress` ni crea reales; si el campo no existe en el entorno, avisa y omite la etapa. **Validado: 376 tareas escritas en `axz_pmpercentcomplete`, sin reales.**
- **Límites de plataforma**: fuente Microsoft Learn, "Project and task limitations" (Project Operations), días de 8 h (ver `PlatformLimits` en 2.6).

---

## 3. Tareas divididas — CERRADO (opción A) — ACTUALIZADO 05/12/2026

### 3.0 HECHO: detección de tareas divididas en **MppReader** e informe en el importador

Proyecto: `C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader\MppReaderTest\MppReaderTest.csproj` (MPXJ.Net).
Ficheros tocados por el asistente anterior: `ProjectInspector.Tasks.cs` (DetectSplits), `ProjectInspector.cs` (StatusDate, flag `--debug-splits`), `Program.cs` (flag), `TaskDump.cs` (Stop, Resume, ActualWorkDuration, RemainingWorkDuration, IsSplit, Splits), `ProjectDump.cs` (StatusDate), `project-dump.schema.json`. **El último cambio se quedó a medias: revisar primero que compila.**

**Hallazgo (caso real, I-0010 = mismo proyecto que Test Importacion, 62 tareas):** la tarea UniqueId 109 "Documentacion tecnica y documentacion de abastecimiento de usuario" está dividida **por el avance**, no a mano:
- Start 05/10/2026 09:00, Finish 03/11/2026 11:00, Duration 5 d, Work 80 h, 70 % completado, ActualWork 56 h, RemainingWork 24 h.
- **Stop = 08/10/2026 10:00, Resume = 02/11/2026 08:00**, StatusDate del proyecto = 31/10/2026 19:00.
- 2 asignaciones (INGENIERO DE SISTEMAS#1 - IS, SW2 ANALISTA - IJ). En MPXJ.Net: `RawTimephasedPlannedWork` = **vacío**; los datos están en `RawTimephasedActualRegularWork` (05/10 09:00–08/10 10:00, valor 1680) y `RawTimephasedRemainingRegularWork` (02/11 08:00–03/11 11:00, valor 720). **Las cantidades están en MINUTOS** (1680 = 28 h, 720 = 12 h por recurso).

**Estado:** implementado y compilando. La 109 de I-0010 sale `IsSplit = true`, `SplitReason = "Progress"`, tramos de 56 h y 24 h; `Project.StatusDate = 2026-10-31T19:00` (el StatusDate está en el nodo `Project`, no en la raíz del JSON). `IsSplit`, `SplitReason`, `Splits` son opcionales en el esquema (JSON antiguos = no dividida).

**Lo implementado (referencia):**
1. Detección, por orden:
   a. Si Stop y Resume tienen valor y entre ambos hay al menos un día laborable → `IsSplit = true`, `SplitReason = "Progress"`, `Splits = [{Start=Start, Finish=Stop, WorkHours=ActualWork h}, {Start=Resume, Finish=Finish, WorkHours=RemainingWork h}]`. No depender de timephased para este caso.
   b. Si no: unir tramos de `RawTimephasedActualRegularWork` + `RawTimephasedActualOvertimeWork` + `RawTimephasedRemainingRegularWork` + `RawTimephasedRemainingOvertimeWork` de todas las asignaciones (minutos / 60). Cortar tramo solo si entre dos rangos hay al menos un **día laborable** sin trabajo según el calendario de la tarea (o del proyecto) — fines de semana y festivos NO cortan. Más de un tramo → `IsSplit = true`, `SplitReason = "Manual"`.
   c. Tareas sin asignaciones/timephased → `IsSplit = false`.
2. Añadir `SplitReason` y `PercentComplete` al JSON y al esquema (opcionales). `StatusDate` en el nodo del proyecto.
3. Debug detallado solo con `--debug-splits`.
4. **Criterio de aceptación:** convertir I-0010 → tarea 109: `IsSplit = true`, `SplitReason = "Progress"`, 2 tramos de 56 h y 24 h; `StatusDate = 2026-10-31T19:00`.

Comprobación (PowerShell):
```powershell
$mppReader = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader\MppReaderTest\MppReaderTest.csproj"
$salida = "C:\OESIA\Salida\Ejemplos-split"
$mpp = Get-ChildItem "C:\AXPROYECTOS\OESIA_ProjectEjemplos" -Filter "*I-0010*.mpp" -Recurse | Select-Object -First 1
dotnet run --project $mppReader -c Release -- "$($mpp.FullName)" "$salida"
$j = Get-Content (Get-ChildItem $salida -Filter "*I-0010*.json").FullName -Raw -Encoding UTF8 | ConvertFrom-Json
$j.StatusDate
$j.Tasks | Where-Object { $_.UniqueId -eq 109 } | Select-Object UniqueId, IsSplit, SplitReason, Stop, Resume, PercentComplete, Splits | Format-List
```

Después: reconvertir los 13 MPP (script de abajo) y contar por motivo (Progress / Manual).
```powershell
$origen = "C:\AXPROYECTOS\OESIA_ProjectEjemplos"
dotnet build $mppReader -c Release
$resumen = foreach ($m in Get-ChildItem $origen -Filter *.mpp -Recurse) {
  dotnet run --project $mppReader -c Release --no-build -- "$($m.FullName)" "$salida" 2>&1 | Out-File "$salida\$($m.BaseName).log" -Encoding UTF8
  [pscustomobject]@{ MPP = $m.Name; ExitCode = $LASTEXITCODE } }
$resumen | Format-Table -AutoSize

Get-ChildItem $salida -Filter *.json | Where-Object { $_.Name -notlike "*schema*" } | ForEach-Object {
  $j = Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
  $t = @($j.Tasks); $s = @($t | Where-Object { $_.IsSplit -eq $true })
  [pscustomobject]@{ Proyecto = $_.BaseName -replace '^202610 Planificación ', ''; Tareas = $t.Count
    PorAvance = @($s | Where-Object { $_.SplitReason -eq 'Progress' }).Count
    Manuales = @($s | Where-Object { $_.SplitReason -eq 'Manual' }).Count
    EjManuales = ($s | Where-Object { $_.SplitReason -eq 'Manual' } | Select-Object -First 3 | ForEach-Object { "$($_.UniqueId) $($_.Name)" }) -join " | " }
} | Format-Table -AutoSize -Wrap | Tee-Object "C:\OESIA\Salida\tareas-divididas.txt"
```

**Clasificación de `SplitReason` (MppReader, `DetectSplits`):**
- `Progress`: Stop y Resume con valor y al menos un día laborable entre ambos (tiene prioridad).
- `ActualGap`: huecos del timephased que empiezan en o antes de `Project.StatusDate` (periodos sin horas imputadas dentro del trabajo real; comprobado en Project con la 359 de I-0022).
- `Manual`: algún hueco empieza después de `StatusDate`, o no hay `StatusDate`.

**Importador:** `MppTask.SplitReason`; en `[Tasks]` la diferencia de una tarea dividida muestra "DIFFERENCE (tarea dividida en el MPP: <SplitReason>; Project Operations no admite divisiones) [motivos técnicos]"; `[Tasks summary]` añade "Split tasks: N (Progress X, ActualGap Y, Manual Z); differences explained by splits: W" (cuenta toda tarea dividida con DIFFERENCE, aunque el motivo sea otro). El esquema actualizado se copió a `C:\OESIA\Salida\`.

**CERRADO. DECISIÓN (05/12/2026): opción A (keep).** Recuento de los 13 MPP de ejemplo: **Progress 111, ActualGap 1.370, Manual 27**. Informe `[Tasks]` validado en el proyecto `c0c9c346-f6f0-f111-84e9-7ced8d47b14e`. Las tareas se siguen creando con la duración del MPP; la fecha fin distinta se marca como diferencia conocida en el informe. Las opciones B/C no se implementan (los "Manual", únicos candidatos a dividirse de verdad en el plan, son pocos: 27).



### 3.1 Medir tareas divididas en los 13 MPP de ejemplo
1. En **MppReader** (exportación a JSON):
   - Añadir a cada tarea `IsSplit` (true si tiene más de un tramo de trabajo; MPXJ `task.getSplits()`, ignorando tramos de no trabajo).
   - Añadir `Splits`: `[{ "Start", "Finish", "WorkHours" }]` solo si `IsSplit`, fechas en hora local del MPP.
   - Ambos campos opcionales en `project-dump.schema.json` (los JSON antiguos deben seguir validando). No cambiar nada más.
2. Regenerar los JSON de `C:\AXPROYECTOS\OESIA_ProjectEjemplos` en una carpeta nueva (`C:\OESIA\Salida\Ejemplos-split`).
3. Contar:
   ```powershell
   Get-ChildItem "C:\OESIA\Salida\Ejemplos-split" -Filter *.json |
     Where-Object { $_.Name -notlike "*schema*" } |
     ForEach-Object {
       $j = Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
       $tasks  = @($j.Tasks)
       $splits = @($tasks | Where-Object { $_.IsSplit -eq $true })
       [pscustomobject]@{ Proyecto=$_.BaseName; Tareas=$tasks.Count; Divididas=$splits.Count;
         Ejemplos=($splits | Select-Object -First 3 | ForEach-Object { "$($_.UniqueId) $($_.Name)" }) -join " | " }
     } | Format-Table -AutoSize -Wrap | Tee-Object "C:\OESIA\Salida\tareas-divididas.txt"
   ```
   (Ajustar `Tasks`, `UniqueId`, `Name` a los nombres reales del JSON.)

### 3.2 Decisión según el resultado
| Opción | Qué hace | Cuándo |
|---|---|---|
| **A. keep (ELEGIDA, 05/12/2026)** | Se crea con la duración del MPP; fecha fin distinta | Pocas tareas divididas |
| B. stretch | Duración hasta el fin del MPP; esfuerzo fijado a las horas del MPP (se reparte en todo el periodo) | Si importa más la fecha fin que la carga |
| C. segments | Tarea convertida en resumen + una subtarea por tramo, con sus horas y asignaciones; predecesoras al primer tramo, sucesoras desde el último; id estable UniqueId+nº tramo | Muchas divididas o importa la carga por fechas |

- Idea: ajuste de configuración `splitTaskMode = keep | stretch | segments`.
- En cualquier caso, el informe [Tasks] debe marcar: "DIFFERENCE (tarea dividida en el MPP; Project Operations no admite divisiones)" y contarlas aparte.

---

## 4. PENDIENTE (backlog)

### 4.0 Prioridades (06/12/2026, actualizadas)
1. **Avance real** (`--progress`): crea actuals y el proyecto ya no se puede borrar (regla 3). `--progresspm` ya guarda el % del MPP en `axz_pmpercentcomplete` sin reales; falta decidir cómo llevar el avance real a Project Operations.
2. **Importación masiva** de los 13 MPP (tras `profile`; con `Bridge`, `Split` y `SkipIfSuccessorCompleted` según el proyecto; un `--state` por proyecto).
3. **Material / Coste**: recursos Material y asignaciones de coste, hoy omitidos.
4. **I-0167 (NIGRÁN)**: el calendario dominante `TBT NIGRÁN` cubre solo el 72,2 % de las horas de trabajo (< 80 %); decidir si es la plantilla adecuada antes de crearla.
5. **Restricciones y unidades**: `ConstraintType`/`ConstraintDate` (p. ej. tarea 564 de I-0053, FinishNoEarlierThan 31/12/2031) y `Units` de las asignaciones (en I-0053 salen 2,02 %, no redondeado).
6. **Error de presentación 08:30-16:60** en el resumen de reglas de `create-calendar-template` (la hora final se calcula mal al imprimir; el payload es correcto: offset 510, duration 510).
7. **Dry-run de Tasks** (ver punto 1 de la lista siguiente; también falla en la actualización de notas de tareas ya existentes).
8. **Limpieza de DEV** (ver punto 6 de la lista siguiente).

### 4.1 Backlog general

1. **Dry-run de Tasks** falla: "La respuesta no contiene un GUID en: OperationSetId" (la respuesta simulada es `{}`). En dry-run, Tasks/Dependencies/Resources/Assignments no deben llamar a `msdyn_CreateOperationSetV1` / `PssCreate` / `msdyn_ExecuteOperationSetV1`; construir operaciones, imprimir "DRY-RUN: N operaciones…, 0 enviadas", usar GUID simulados, no llamar a `saveState()`.
2. **Recursos Material**: no se importan (13 asignaciones omitidas en el ejemplo).
3. **TimeZoneCode 105** fijo en 3 constantes → leer de configuración.
4. **Probar otro MPP** con otra jornada (jornada partida, viernes distinto) y con tareas divididas.
5. Etapa de excepciones: el motivo de Reused por solapamiento debería mostrarse como "contenido en otro festivo" (ahora a veces dice "ya en state").
6. Limpieza DEV: borrar proyectos de prueba antiguos (81965350-…, 939993cd-…, 3eae783d-…, e63caae4-… si existen). Plantilla "TEST - Validación 08-17" pendiente de borrar.
7. **Esquema `DynamicFields.NonNullValuesByEntity`**: el JSON generado con la parte dinámica no valida contra `project-dump.schema.json`. Mientras no se corrija el esquema, generar los JSON con `--no-dynamic` en MppReader.
8. **Ubicación del esquema**: `project-dump.schema.json` debe estar junto al JSON de entrada o pasarse con `--schema` al comando `import`.
9. **Regenerar los JSON** con la versión actual de MppReader (incluye `IsSplit`, `SplitReason`, `Splits`, `Stop`, `Resume`, `Project.StatusDate`) antes de migrar; los JSON antiguos siguen siendo válidos pero se tratan como "no divididas".
10. Futuro (acordado): mover la lógica a una biblioteca Core y ejecutar como Azure Function disparada al subir el .mpp a SharePoint.

---

## 5. Lecciones aprendidas (para no repetir errores)

- `msdyn_SaveCalendar`: parámetro `CalendarEventInfo` (PascalCase) con JSON interno también en PascalCase; requiere `CalendarId` y `EntityLogicalName`.
- Un `GET calendars(id)?$expand=calendar_calendar_rules` **no trae las horas**: están en el inner calendar de cada regla (`_innercalendarid_value`).
- En las reglas internas no aplicar los filtros de rank/fechas de las reglas principales.
- Comparar días con la misma lista que genera el BYDAY (solo días con horario).
- Las fechas de tareas del MPP son hora local: convertir a UTC con la zona del proyecto (con horario de verano).
- El tipo de dependencia real está en `msdyn_projecttaskdependencylinktype`.
- Un informe que compara el valor **enviado** en vez del **leído** da falsos MATCH: leer siempre el registro real.
- Verificar con datos reales (volcados/consultas) en lugar de fiarse del resumen del asistente.
