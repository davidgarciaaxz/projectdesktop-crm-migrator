# Proceso: validación de JSON contra JSON Schema

Comando: `validate-schema "<json>" "<schema>" ["<log>"]`
Exit codes: 0 = válido, 1 = error (fichero/parsing/schema), 2 = no cumple el schema.
No se conecta a Dataverse.

## Validar todos los JSON de una carpeta

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$proj   = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$dir    = "C:\AXPROYECTOS\OESIA_ProjectEjemplos\JSON"
$schema = Join-Path $proj "project-dump.schema.json"
$log    = Join-Path $dir  "validation.log"

Get-Process ProjectOpsExcelImporter -ErrorAction SilentlyContinue | Stop-Process -Force
dotnet build "$proj\src\ProjectOpsExcelImporter" -c Debug -v q
if ($LASTEXITCODE -ne 0) { throw "Falló la compilación" }
$dll = "$proj\src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll"

Remove-Item $log -ErrorAction SilentlyContinue
$results = foreach ($f in Get-ChildItem $dir -Filter *.json | Where-Object { $_.Name -notlike "*.schema.json" }) {
    Write-Host "=== $($f.Name)" -ForegroundColor Cyan
    dotnet $dll validate-schema $f.FullName $schema $log | Out-Host
    [pscustomobject]@{ Fichero = $f.Name; ExitCode = $LASTEXITCODE }
}
$results | Format-Table -AutoSize
"Válidos: $(($results | ? ExitCode -eq 0).Count) / $($results.Count)   Log: $log"
```

Notas:
- `Stop-Process` cierra cualquier instancia de la herramienta: no lo lances con una importación en curso.
- Se compila en Debug porque Release falla si hay procesos bloqueando el `.exe`.
- El log se borra al empezar cada ejecución.

## Resumen del log por fichero

```powershell
Select-String -Path "C:\AXPROYECTOS\OESIA_ProjectEjemplos\JSON\validation.log" -Pattern "VÁLIDO|INVÁLIDO|ERROR \(" |
  ForEach-Object { ($_.Line -split ' \| ')[0] }
```

Formato de cada entrada del log:

```
[fecha] VÁLIDO: fichero.json | JSON=... SCHEMA=... EXIT=0
[fecha] INVÁLIDO (no cumple el schema): fichero.json | ... EXIT=2   (+ detalle: ruta, motivo, valor, schema)
[fecha] ERROR (no se pudo validar): fichero.json | ... EXIT=1
```

## Validar un solo fichero

```powershell
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
dotnet run --project "$proj\src\ProjectOpsExcelImporter" -- validate-schema "C:\ruta\fichero.json" "$proj\project-dump.schema.json" "C:\ruta\validation.log"
```

---

# Fase 0.2: `calendar-template-create-test` (EXPERIMENTAL)

## Propósito

Validar que `msdyn_SaveCalendar` puede crear plantillas de trabajo (`msdyn_workhourtemplate`) con sus calendarios automáticamente. Verifica:
- Si `msdyn_calendarid` se rellena solo tras crear la plantilla
- Si el resultado coincide con plantillas creadas manualmente en la UI
- Respuestas a preguntas abiertas antes de la fase 1

## Parámetros

| Parámetro | Obligatorio | Default | Descripción |
|-----------|:--:|---------|---|
| `--config <path>` | ✅ | - | appsettings.json con credenciales Dataverse |
| `--name "TEST - <desc>"` | ✅ | - | Nombre de la plantilla; **debe** empezar con `TEST -` (exit 2 si no) |
| `--start-date YYYY-MM-DD` | ❌ | 2020-01-01 | Inicio de las reglas semanales |
| `--execute true` | ❌ | - | Sin esto = dry-run (solo muestra payloads). Con esto = escribe en Dataverse |
| `--trace true` | ❌ | - | Muestra logs HTTP (`[Trace]` por línea) |
| `--compare <fichero>` | ❌ | - | Compara regla a regla con volcado de referencia (ignorando GUIDs, audit fields, etags) |

## Ejecución (sin Dataverse: dry-run)

```powershell
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$config = "$proj\appsettings.json"

dotnet run --project "$proj\src\ProjectOpsExcelImporter" -- `
  calendar-template-create-test `
  --config $config `
  --name "TEST - Plantilla 08-17" `
  --start-date 2020-01-01 `
  --trace true
```

Salida esperada (dry-run):
```
[DRY-RUN] Payloads que se enviarían a Dataverse:

=== 1. POST /msdyn_workhourtemplates ===
{"msdyn_name":"TEST - Plantilla 08-17","msdyn_description":"Creada por calendar-template-create-test"}

=== 2. POST /msdyn_SaveCalendar ===
{
  "CalendarEventInfo": "{...RulesAndRecurrences con 2 reglas (L–J 08:00–17:00 y V 08:00–13:30)...}"
}
```

## Ejecución (con Dataverse: `--execute true`)

```powershell
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$config = "$proj\appsettings.json"

dotnet run --project "$proj\src\ProjectOpsExcelImporter" -- `
  calendar-template-create-test `
  --config $config `
  --name "TEST - Plantilla 08-17" `
  --start-date 2020-01-01 `
  --execute true `
  --trace true
```

Pasos internos:
1. ✅ Crear `msdyn_workhourtemplate` (msdyn_name + msdyn_description)
2. ✅ Obtener `msdyn_calendarid` (3 reintentos, 2s de espera)
3. ✅ Llamar `msdyn_SaveCalendar` con 2 `RulesAndRecurrences`:
   - Lunes–Jueves: 08:00–17:00 (`WorkHourType=0`, laboral)
   - Viernes: 08:00–13:30 (`WorkHourType=0`, laboral)
4. ✅ Volcar resultado a `calendar-dump-test-plantilla-08-17.json`
5. ⚠️ Optionally comparar con `--compare`

Salida esperada:
```
[1/5] Creando msdyn_workhourtemplate: TEST - Plantilla 08-17
[Trace] POST msdyn_workhourtemplates | 123 bytes
✅ Plantilla creada: <guid>

[2/5] Obteniendo msdyn_calendarid (reintentos hasta 3)
[Trace] GET msdyn_workhourtemplates(<guid>) - intento 1
✅ msdyn_calendarid obtenido: <guid>

[3/5] Llamando msdyn_SaveCalendar
[Trace] POST msdyn_SaveCalendar | 456 bytes
✅ msdyn_SaveCalendar completado (HTTP 200)

[4/5] Volcando resultado
✅ Volcado escrito en: C:\...\calendar-dump-test-plantilla-08-17.json

✅ Proceso completado exitosamente
```

Exit codes:
- `0`: éxito
- `1`: error (Dataverse, formato, etc.)
- `2`: `--name` inválido (no comienza con "TEST -")
- `4`: plantilla ya existe (idempotencia)

## Con referencia: comparar regla a regla

```powershell
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$config = "$proj\appsettings.json"
$ref = "C:\Users\JavierLlorens\Downloads\sanitized-calendar-dump-mpp-08-17.json"  # Volcado de la plantilla manual

dotnet run --project "$proj\src\ProjectOpsExcelImporter" -- `
  calendar-template-create-test `
  --config $config `
  --name "TEST - Comparación" `
  --execute true `
  --compare $ref
```

Salida esperada (fragmento):
```
=== Comparación de Reglas ===
Volcado actual: 2 reglas
Referencia: 2 reglas

--- Regla 1 ---
  ✅ pattern: FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH
  ✅ offset: 480
  ✅ duration: 540
  ✅ rank: 2
  ✅ timezonecode: 105
  ✅ isvaried: true
  ⚠️  starttime: '2020-01-01T00:00:00Z' vs '2026-12-03T00:00:00Z'  (esperado: distinto si --start-date != creación manual)
```

## Eliminar la plantilla de prueba después

```powershell
# 1) Encontrar la plantilla (ej. por nombre)
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$config = "$proj\appsettings.json"

# 2) Leer ID desde el volcado o mediante query
$dumpPath = "calendar-dump-test-plantilla-08-17.json"
$template = Get-Content $dumpPath -Raw | ConvertFrom-Json
$templateId = $template.Template.msdyn_workhourtemplateid

# 3) Eliminar (solo soportado manualmente en la UI; con API requiere DELETE pero la plantilla debe estar sin referencias)
Write-Host "Para eliminar, ve a Project Operations > Administración > Configuración > Plantillas de horas de trabajo"
Write-Host "Busca por nombre: TEST - ..."
Write-Host "ID de la plantilla: $templateId"
Write-Host "Nota: si está enlazada a un proyecto, debe desenlazarse primero"
```

---

# Preguntas Abiertas (fase 0.2)

Estas preguntas **deben responderse** con esta prueba antes de implementar `create-calendar-template` (fase 1):

1. **¿Se rellena `msdyn_calendarid` automáticamente?**
   - Hipótesis: sí, el sistema lo genera al crear la plantilla.
   - Validar: esperar ~2-3s y releer la plantilla.
   - Riesgo: si no se rellena, habrá que crear el calendar a mano.

2. **¿`groupdesignator` es un valor fijo del sistema?**
   - Observación: todas las reglas de la plantilla manual tienen `groupdesignator = "FC5769FC-4DE9-445d-8F4E-6E9869E60857"`.
   - Validar: si el resultado de `msdyn_SaveCalendar` tiene el mismo valor.
   - Riesgo: si es variable, no se puede hardcodearlo en la fase 1.

3. **¿El resultado es idéntico al de la UI?**
   - Comparar la prueba (`calendar-template-create-test --execute true --compare ref.json`) con la plantilla manual.
   - Campos a verificar: pattern, offset, duration, rank, timecode, subcode, timezonecode, isvaried, **starttime**, effectiveintervalend.
   - Riesgo: si hay diferencias, ajustar la lógica de creación.

4. **¿Hace falta `msdyn_bookableresourceid`?**
   - Observación: la plantilla manual quedó enlazada al recurso del usuario (se creó desde su perfil).
   - Validar: si es obligatorio rellenarla al crear por API, o si es opcional.
   - Riesgo: si es obligatorio, necesitamos decidir qué recurso o si dejar vacío.

5. **¿Cómo programa un proyecto que empieza antes del `starttime` de las reglas?**
   - Riesgo: proyecto con `msdyn_scheduledstart = 2026-10-05`, pero las reglas semanales comienzan `starttime = 2020-01-01`.
   - Validar: si Project Operations usa el `starttime` más antiguo o si falla la programación.
   - Mitigación: usar `--start-date 2020-01-01` en la prueba para anticipar este escenario.

