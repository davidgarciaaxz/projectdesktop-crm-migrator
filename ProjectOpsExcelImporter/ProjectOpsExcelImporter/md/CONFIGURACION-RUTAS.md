# Configuración de Rutas para Scripts

## Rutas Base Automáticas

Los scripts detectan automáticamente las rutas si se ejecutan desde la carpeta del proyecto:

```powershell
# Desde la carpeta raíz del importador
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Los scripts encontrarán:
# - project-dump.schema.json (en la carpeta del proyecto)
# - appsettings.json (en la carpeta del proyecto)
# - Dataverse config (desde appsettings.json)
```

## Parámetros de los Scripts

### create-calendar-template.ps1

```powershell
# Requerido:
-JsonPath "C:\ruta\archivo_project-dump.json"

# Opcionales:
-SchemaPath "C:\ruta\custom-schema.json"      # Por defecto: project-dump.schema.json
-ConfigPath "C:\ruta\custom-config.json"      # Por defecto: appsettings.json
-Execute $true                                 # Por defecto: $false (dry-run)
-AllowBreaks $true                            # Por defecto: $false (detecta automáticamente)
-Trace $true                                  # Por defecto: $false (verbose logging)
```

### import.ps1

```powershell
# Requerido:
-JsonPath "C:\ruta\archivo_project-dump.json"

# Opcionales:
-SchemaPath "C:\ruta\custom-schema.json"      # Por defecto: project-dump.schema.json
-ConfigPath "C:\ruta\custom-config.json"      # Por defecto: appsettings.json
-StateFile "C:\ruta\state.json"               # Por defecto: import-state-{nombre}.json
-Execute $true                                 # Por defecto: $false (dry-run)
-LogPath "C:\ruta\logs"                       # Por defecto: ./logs
```

### import-batch-parallel.ps1

```powershell
# Requerido:
-JsonDir "C:\ruta\con\jsons"

# Opcionales:
-SchemaPath "C:\ruta\custom-schema.json"      # Por defecto: project-dump.schema.json
-ConfigPath "C:\ruta\custom-config.json"      # Por defecto: appsettings.json
-Execute $true                                 # Por defecto: $false (dry-run)
-Parallel 4                                    # Por defecto: 2 (máximo paralelo)
-LogPath "C:\ruta\logs"                       # Por defecto: ./logs
```

## Búsqueda Automática de Archivos

Los scripts buscan estos archivos en este orden:

### schema.json
1. Ruta indicada con `-SchemaPath`
2. `project-dump.schema.json` en la carpeta del script
3. `project-dump.schema.json` en la carpeta del proyecto
4. **Error exit 2** si no se encuentra

### appsettings.json
1. Ruta indicada con `-ConfigPath`
2. `appsettings.json` en la carpeta del script
3. `appsettings.json` en la carpeta del proyecto
4. **Error exit 2** si no se encuentra

### project-dump.json
1. Ruta indicada con `-JsonPath` (requerido)
2. **Error exit 2** si no existe

## Variables de Entorno (Opcionales)

Puedes usar variables de entorno para evitar escribir rutas largas:

```powershell
# PowerShell
$env:MPP_JSON_DIR = "C:\OESIA\JSON"
$env:IMPORTER_DIR = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"

# Luego usarlas en scripts
$env:MPP_JSON_DIR\archivo_project-dump.json
```

## Ejemplos de Uso

### Ejemplo 1: Usar valores por defecto

```powershell
cd "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"

# Crear plantilla (dry-run)
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json"

# Crear plantilla (ejecutar)
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json" -Execute $true

# Importar (dry-run)
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json"

# Importar (ejecutar)
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json" -Execute $true
```

### Ejemplo 2: Con rutas personalizadas

```powershell
cd "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"

.\ps1\create-calendar-template.ps1 `
  -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json" `
  -SchemaPath "C:\CUSTOM\project-dump.schema.json" `
  -ConfigPath "C:\CUSTOM\appsettings.json" `
  -Execute $true `
  -AllowBreaks $true
```

### Ejemplo 3: Importación por lotes

```powershell
cd "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"

# Crear todas las plantillas primero (dry-run)
.\ps1\create-calendar-template-batch.ps1 -JsonDir "C:\OESIA\JSON"

# Crear todas las plantillas (ejecutar)
.\ps1\create-calendar-template-batch.ps1 -JsonDir "C:\OESIA\JSON" -Execute $true

# Importar todos los proyectos en paralelo
.\ps1\import-batch-parallel.ps1 -JsonDir "C:\OESIA\JSON" -Execute $true -Parallel 4
```

---

Más información: [md/SCRIPTS-importacion.md](md/SCRIPTS-importacion.md)
