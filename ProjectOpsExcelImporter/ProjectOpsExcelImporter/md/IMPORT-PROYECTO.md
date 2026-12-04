# 📋 Importar Proyectos a Project Operations

Guía completa para importar proyectos desde ficheros MPP a través del pipeline:
**MPP → JSON → Plantilla de Calendario → Proyecto**

## 🚀 Flujo Completo

### 1️⃣ Generar JSON con MPPReader

Convierte el fichero `.mpp` a JSON (formato `project-dump.json`):

```powershell
# Ir a la carpeta de MPPReader
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader

# Generar JSON (solo el JSON por defecto)
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"

# Resultado:
# - archivo_project-dump.json (requerido para importar)
# - archivo.txt (opcional)
# - archivo.custom-fields.csv (opcional)
```

**Parámetros opcionales:**
- `--txt` → genera también el informe de texto
- `--csv` → genera también el CSV de campos
- `--all` → genera los tres ficheros
- `--no-dynamic` → mantiene valores sin formato dinámico
- `--dynamic-json` → aplica formato dinámico

**Resultado:**
- El JSON se genera en la carpeta de salida con el mismo nombre que el MPP
- Ejemplo: `C:\OESIA\archivo.mpp` → `C:\OESIA\JSON\archivo_project-dump.json`

---

### 2️⃣ Verificar/Crear Plantilla de Calendario

**IMPORTANTE:** Antes de importar, debe existir una plantilla de calendario con el mismo horario que el proyecto MPP. El importador se detiene si no encuentra la plantilla.

#### ✅ Paso A: Verificar (Dry-Run)

Ver el plan sin crear nada en Dataverse:

```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Verificar una plantilla individual
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"
```

**Salida esperada:**
```
✅ Encontrada por <GUID determinista|mapping|nombre>: MPP - Calendario 08-17 V08-13:30 (guid)
✅ Verificación: horario coincide
✅ Acción: ninguna (ya existe)
```

Posibles resultados:
- `Encontrada por mapping`: ya existe en `calendar-templates.json`
- `Encontrada por nombre`: existe una plantilla con ese nombre
- `Encontrada por GUID`: existe una plantilla con GUID determinista (menos probable)
- `No encontrada`: hay que crearla (paso B)

**Exit codes:**
- `0` = OK (plantilla existe y horario coincide)
- `4` = Error (horario distinto o plantilla sin reglas)

#### 📝 Paso B: Crear Plantilla (Si No Existe)

Si la verificación dice "No encontrada" o "horario distinto", crear la plantilla:

```powershell
# Crear plantilla individual
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true

# O si tiene pausas de comida (formato 09:00-13:00|15:00-19:00)
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true -AllowBreaks $true

# Ver las llamadas HTTP a Dataverse
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true -Trace $true
```

**Resultado:**
```
Plantilla creada: MPP - Calendario 08-17 V08-13:30 (UUID: 233b0788-7eb8-2759-89f5-fe927af70812)
Reglas vigentes desde 2020-01-01
```

---

### 3️⃣ Importar Proyecto Individual

Una vez que la plantilla existe, importar el proyecto:

```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Importar proyecto individual
dotnet src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll import `
  --json "C:\OESIA\JSON\archivo_project-dump.json" `
  --schema "project-dump.schema.json" `
  --config "appsettings.json" `
  --tasks true `
  --dependencies true `
  --progress false `
  --trace true
```

**Parámetros principales:**
| Parámetro | Valor | Descripción |
|-----------|-------|-------------|
| `--json` | ruta | Fichero `project-dump.json` (obligatorio) |
| `--schema` | ruta | Schema de validación (default: `project-dump.schema.json`) |
| `--config` | ruta | Credenciales Dataverse (default: `appsettings.json`) |
| `--state` | ruta | Estado de la importación (default: `import-state.json`) |
| `--tasks` | true/false | Crear tareas (default: false) |
| `--dependencies` | true/false | Crear dependencias (default: false) |
| `--progress` | true/false | Cargar avance de tareas (default: false) |
| `--resources` | ruta | Mapeo de recursos (opcional) |
| `--trace` | true/false | Ver llamadas HTTP (default: false) |

**Resultado:**
```
Importación enviada. ProjectId=550e8400-e29b-41d4-a716-446655440000; estado=import-state.json
```

**Exit codes:**
- `0` = Éxito
- `2` = Error de validación o config
- `3` = Error Dataverse
- `4` = Falla plantilla de calendario
- `5` = Otra error inesperado

---

### 4️⃣ Importar Lote Completo

Para importar múltiples proyectos en paralelo con un único script:

```powershell
# Importar todos los JSON
.\import-batch-parallel.ps1

# Con paralelismo personalizado
.\import-batch-parallel.ps1 -Parallel 2

# Solo ficheros específicos
.\import-batch-parallel.ps1 -Only @(3, 7, 15)

# Sin compilar (si ya está compilado)
.\import-batch-parallel.ps1 -NoBuild

# Ver también los logs de cada fichero
.\import-batch-parallel.ps1 | Get-Content logs/batch-*/resumen.csv
```

**El script:**
1. ✅ Recopila todos los `*.json` que empiezan con número (`01_`, `13_`, etc.)
2. ✅ Los ordena por tamaño (más grandes primero)
3. ✅ Los importa en paralelo (3 por defecto)
4. ✅ Genera un resumen en CSV con resultados
5. ✅ Reutiliza proyectos si ya existen (no duplica)

**Logs y Resumen:**
```
logs/batch-20261204-120000/
  ├── 01_proyecto.log          # Logs individuales
  ├── 13_proyecto.log
  ├── resumen.csv              # ✅ Resumen de resultados
  └── ...
```

---

## 📊 Formato de Resumen (CSV)

Los resultados se escriben en `logs/batch-*/resumen.csv`:

```csv
Fichero,Exit,Estado,Segundos,Tareas,Dependencias,Asignaciones,Error
01_proyecto.json,0,OK,45.3,120,85,200
13_proyecto.json,0,OK,67.2,180,120,300
15_proyecto.json,4,ERROR,12.1,,,Plantilla no encontrada
```

Columnas:
- **Fichero**: Nombre del JSON
- **Exit**: Código de salida (0=OK, >0=error)
- **Estado**: "OK" o "ERROR"
- **Segundos**: Tiempo total de importación
- **Tareas**: Número de tareas creadas
- **Dependencias**: Número de dependencias
- **Asignaciones**: Número de asignaciones
- **Error**: Mensaje de error (si Estado=ERROR)

---

## 🔄 Reanudación

Cada proyecto se puede relanzar sin crear duplicados:

```powershell
# Si una importación falla a mitad, relanzar con el mismo JSON y --state
dotnet ... import --json "archivo.json" --config "appsettings.json" --state "import-state.json"

# El importador:
# - Localiza el proyecto ya creado por su axz_mppguid
# - Reutiliza el registro existente
# - Continúa desde donde se paró
```

**Para el lote:**
```powershell
# El script batch borra el state antes de cada run, así que cada lote es independiente
# Si quieres mantener el state entre ejecuciones:
.\import-batch-parallel.ps1 -KeepState
```

---

## ⚙️ Configuración (appsettings.json)

Debe existir un fichero `appsettings.json` con las credenciales de Dataverse:

```json
{
  "DataverseEnvironmentUrl": "https://projectoperationscore.crm4.dynamics.com",
  "CalendarImport": {
    "TimeZoneCode": 105,
    "MaxTaskCount": 1000,
    "TaskUniqueIds": null
  }
}
```

**TimeZoneCode:** Código de zona horaria del proyecto
- `95` = UTC
- `105` = Romance Standard Time (Madrid)
- Ver https://en.wikipedia.org/wiki/Windows_timezone_identifier

---

## 🛠️ Troubleshooting

### ❌ "No se encontró plantilla de calendario"
```
ERROR: No existe plantilla de calendario para "TBT VALDEPEÑAS"
```
**Solución:** Crear primero la plantilla con `create-calendar-template.ps1 --Execute $true`

### ❌ "JSON no válido contra schema"
```
ERROR: JSON inválido: ...
```
**Solución:** Validar el JSON con `validate-schema`:
```powershell
dotnet ... validate-schema "archivo.json" "project-dump.schema.json"
```

### ❌ "Plantilla con horario distinto"
```
ERROR: Plantilla existe pero horario difiere:
  Esperado: MON-FRI 08:00-18:00
  Encontrado: MON-FRI 09:00-17:00
```
**Solución:** Usar una plantilla diferente, o actualizar la existente manualmente en Dataverse

### ❌ "Error de conexión a Dataverse"
```
ERROR: Unable to connect to Dataverse
```
**Solución:**
1. Verificar credenciales en `appsettings.json`
2. Verificar acceso a Dataverse: `dotnet ... whoami --config appsettings.json`
3. Verificar conexión de red

### ⏱️ Importación lenta
Usar `--trace false` (por defecto) para acelerar. Con `--trace true` se ralentiza mucho.

---

## 📝 Workflow Completo Ejemplo

```powershell
# 1. Generar JSON
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
.\mpp-reader.exe "C:\OESIA\Proyectos\Proyecto1.mpp" "C:\OESIA\JSON"

# 2. Cambiar a importador
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# 3. Verificar plantilla
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\Proyecto1_project-dump.json"

# 4. Crear plantilla si falta
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\Proyecto1_project-dump.json" -Execute $true

# 5. Importar proyecto
dotnet src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll import `
  --json "C:\OESIA\JSON\Proyecto1_project-dump.json" `
  --config "appsettings.json" `
  --tasks true `
  --dependencies true `
  --progress true

# 6. Ver resultado en Dataverse
# - Acceder a https://projectoperationscore.crm4.dynamics.com
# - Proyecto > "Proyecto1"
```

---

## 📚 Documentación Relacionada

- [CREATE-CALENDAR-TEMPLATE.md](CREATE-CALENDAR-TEMPLATE.md) — Crear plantillas de calendario individuales o en lote
- [SCRIPTS-importacion.md](SCRIPTS-importacion.md) — Detalles de scripts de importación
- [PROCESO-MPPREADER.md](PROCESO-MPPREADER.md) — Detalles de MPPReader

---

## ✅ Checklist Pre-Importación

- [ ] JSON generado con `mpp-reader.exe`
- [ ] JSON validado contra schema (`project-dump.schema.json`)
- [ ] Plantilla de calendario existe y horario coincide
- [ ] `appsettings.json` con credenciales correctas
- [ ] Conexión a Dataverse verificada (`whoami`)
- [ ] Parámetros de importación (`--tasks`, `--dependencies`, etc.) configurados
- [ ] Logs configurados (carpeta `logs/` con permisos de escritura)

---

**Última actualización:** 2026-12-04  
**Versión:** 1.0
