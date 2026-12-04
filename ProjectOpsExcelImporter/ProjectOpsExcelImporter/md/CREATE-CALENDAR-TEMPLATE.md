# Scripts de Creación de Plantillas de Calendario

Dos scripts PowerShell para crear plantillas de calendario basadas en ficheros `project-dump.json` generados por MPPReader.

## `create-calendar-template.ps1` - Crear una plantilla individual

### Uso básico
```powershell
# Dry-run: solo muestra el plan sin crear nada
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json"

# Crear la plantilla en Dataverse
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true

# Crear permitiendo pausas de comida
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true -AllowBreaks $true

# Ver las llamadas HTTP a Dataverse
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true -Trace $true
```

### Parámetros
- `-JsonPath` (obligatorio): Ruta del `project-dump.json`
- `-SchemaPath` (opcional): Ruta de `project-dump.schema.json` para validar el JSON
  - Por defecto: se busca junto al JSON (mismo directorio)
- `-ConfigPath` (opcional): Ruta de `appsettings.json` con credenciales Dataverse
  - Por defecto: `ProjectOpsExcelImporter/appsettings.json`
- `-Execute` (default $false): Si $true, crea la plantilla; si $false, solo muestra el plan (dry-run)
- `-AllowBreaks` (default $false): Si $true, permite pausas de comida (formato: 09:00-13:00|15:00-19:00)
- `-Trace` (default $false): Si $true, imprime llamadas HTTP (GET/POST)
- `-NoBuild` (switch): Usa los binarios compilados sin recompilar

### Exit Codes
| Código | Significado |
|--------|-------------|
| 0 | Éxito (plantilla creada o ya existía) |
| 1 | Error en parámetros o JSON inválido |
| 2 | Plantilla o JSON no encontrados |
| 3 | Error de conexión a Dataverse |
| 4 | Verificación fallida (horario distinto de la plantilla existente, pausas no validadas, etc.) |
| 5 | Error inesperado |

### Ejemplo: Crear plantilla del JSON 13
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true
```

---

## `create-calendar-template-batch.ps1` - Crear múltiples plantillas en lote

### Uso básico
```powershell
# Dry-run de los 3 primeros JSON (paralelismo por defecto)
.\create-calendar-template-batch.ps1

# Crear plantillas con paralelismo 2
.\create-calendar-template-batch.ps1 -Parallel 2 -Execute $true

# Crear solo los JSON 13 y 15, permitiendo pausas
.\create-calendar-template-batch.ps1 -Only @(13, 15) -Execute $true -AllowBreaks $true

# Crear todas con traza de HTTP
.\create-calendar-template-batch.ps1 -Execute $true -Trace $true
```

### Parámetros
- `-JsonDir` (default C:\AXPROYECTOS\OESIA_ProjectEjemplos\JSON): Carpeta con los ficheros *.json
- `-SchemaPath` (opcional): Ruta de `project-dump.schema.json` (por defecto se busca en JsonDir)
- `-ConfigPath` (opcional): Ruta de `appsettings.json`
- `-Parallel` (default 3): Número de plantillas a crear en paralelo
- `-Only` (opcional): Array de números. Ej: `@(3, 4, 6)` solo crea los que empiezan con `03_`, `04_`, `06_`
- `-Execute` (default $false): Si $true, crea las plantillas; si $false, solo muestra planes
- `-AllowBreaks` (default $false): Si $true, permite pausas
- `-Trace` (default $false): Si $true, imprime llamadas HTTP
- `-NoBuild` (switch): Usa los binarios compilados sin recompilar
- `-KeepLogs` (switch): Por defecto crea una carpeta nueva para logs; con este flag reutiliza la anterior

### Salida
Genera un resumen en CSV (`logs/calendar-batch-*/resumen.csv`) con:
- Fichero: nombre del JSON
- Exit: código de salida
- Estado: OK o ERROR
- Segundos: tiempo de ejecución
- Error: mensaje de error (si exit ≠ 0)

### Paralelismo
- Cada fichero se procesa en su propio proceso PowerShell
- Los ficheros más grandes se lanzan primero para evitar que el más lento termine último
- "Duración real del lote" < "Suma de tiempos" porque se ejecutan en paralelo

### Ejemplo: Crear todas las plantillas en paralelo
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
.\create-calendar-template-batch.ps1 -Parallel 4 -Execute $true
```

---

## Workflow típico

### 1. Verificación sin modificar nada (Dry-run)
```powershell
# Individual
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json"

# O en lote
.\create-calendar-template-batch.ps1 -Only @(13) -Execute $false
```

### 2. Crear plantilla individual
```powershell
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true
```

### 3. Si hay pausas de comida, permitirlas
```powershell
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true -AllowBreaks $true
```

### 4. Crear todas las plantillas en paralelo
```powershell
.\create-calendar-template-batch.ps1 -Parallel 4 -Execute $true
```

### 5. Crear algunas concretas
```powershell
.\create-calendar-template-batch.ps1 -Only @(3, 7, 13) -Parallel 2 -Execute $true
```

---

## Integración con `import`

Una vez las plantillas estén creadas, el importador de proyectos (`import`) verificará que existan:

```powershell
# En el futuro (cuando import esté integrado)
dotnet run -- import --json "C:\OESIA\13_project-dump.json" --execute true
# El importador verificará la plantilla antes de crear el proyecto
```

Si falta la plantilla, el importador te mostrará el comando exacto para crearla:
```
❌ No existe plantilla de calendario para "Mi Calendario" (09:00-13:00|15:00-19:00).
   Créala con:
   dotnet run --project "..." -- create-calendar-template --json "C:\OESIA\13_project-dump.json" --schema "..." --config "..." --execute true [--allow-breaks true]
   y vuelve a lanzar el import.
```

---

## Troubleshooting

### Error: "No existe $dll"
- Lanza el script sin `-NoBuild` la primera vez
- O compila manualmente: `dotnet build src\ProjectOpsExcelImporter -c Debug`

### Error: "El fichero JSON no existe"
- Verifica que la ruta es correcta
- Usa rutas absolutas, no relativas

### Error exit 4: "horario distinto"
- La plantilla ya existe pero su horario es diferente
- Revisa `project-dump.json`: ¿su calendario tiene el horario correcto?
- Si la plantilla es incorrecta, bórrala de Dataverse y vuelve a crearla

### Error exit 4: "Pausas no validadas todavía"
- El calendario tiene pausas de comida (formato: 09:00-13:00|15:00-19:00)
- Usa `-AllowBreaks $true` para permitirlas
- O adapta el calendario del MPP

### Error exit 3: "conexión a Dataverse"
- Verifica las credenciales en `appsettings.json`
- Comprueba que tienes conectividad a Dataverse
- Asegúrate de que la cuenta tiene permisos de administrador

---

## Logs

Cada ejecución (individual o batch) genera logs en:
```
ProjectOpsExcelImporter/logs/batch-YYYYMMDD-HHMMSS/
```

Dentro encontrarás:
- `13_project-dump.log`: salida completa de crear la plantilla del JSON 13
- `resumen.csv`: tabla con fichero, exit, estado, segundos, error
- `fases.csv`: (en batch) tiempo de cada fase de procesamiento

---

## Notas técnicas

### Formato de horario con pausas
Un calendario de 09:00-13:00 con pausa 13:00-15:00 y luego 15:00-19:00 se modela así:
- **UNA entrada RulesAndRecurrences** con `RecurrencePattern: FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR`
- **Rules**:
  - Trabajo: 09:00-19:00, WorkHourType=0 (tipo trabajo), Effort=1
  - Pausa: 13:00-15:00, WorkHourType=1 (tipo pausa)
- **Resultado en calendarrules internas**:
  - Trabajo offset 540, duration 600, timecode 0, subcode 1
  - Pausa offset 780, duration 120, timecode 2, subcode 4

### GUID v5 de la plantilla
Se calcula como: `UUID5(namespace_constante, fingerprint + timeZoneCode)`
- Namespace: constante en código
- Fingerprint: hash del horario canónico
- TimeZoneCode: 105 (Madrid), u otro según el calendario

### Búsqueda de plantillas existentes
1. GUID determinista (si coincide exactamente)
2. Mapping (en `calendarTemplates` de appsettings + `calendar-templates.json`)
3. Nombre generado (patrón canónico: "MPP - Calendario 09-17 L-V 540/480...")

Si encuentra una plantilla, verifica su horario. Si coincide → exit 0. Si difiere → exit 4.
