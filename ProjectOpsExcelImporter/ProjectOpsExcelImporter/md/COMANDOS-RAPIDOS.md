# 🚀 Referencia Rápida de Comandos

## Localización de Archivos

```
Raíz: C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
JSON: C:\OESIA\JSON
MPPReader: C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
```

## 1️⃣ Generar JSON desde MPP

```powershell
# Ir a MPPReader
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader

# Generar JSON
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"

# Resultado:
#   ✓ C:\OESIA\JSON\archivo_project-dump.json
#   ✓ C:\OESIA\JSON\archivo.txt (opcional)
#   ✓ C:\OESIA\JSON\archivo.custom-fields.csv (opcional)
```

## 2️⃣ Verificar/Crear Plantilla (Dry-Run)

```powershell
# Ir al importador
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Solo verificar (sin conectar a Dataverse)
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# O con más detalles
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Trace $true
```

## 3️⃣ Crear Plantilla (Ejecutar)

```powershell
# Crear la plantilla en Dataverse
.\ps1\create-calendar-template.ps1 `
  -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" `
  -Execute $true

# Si tiene pausas (horarios complejos)
.\ps1\create-calendar-template.ps1 `
  -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" `
  -Execute $true `
  -AllowBreaks $true
```

## 4️⃣ Importar Un Proyecto (Dry-Run)

```powershell
# Solo verificar (sin crear nada)
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# Con detalles
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Trace $true
```

## 5️⃣ Importar Un Proyecto (Ejecutar)

```powershell
# Crear el proyecto en Dataverse
.\ps1\import.ps1 `
  -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" `
  -Execute $true
```

## 6️⃣ Crear Múltiples Plantillas (En Paralelo)

```powershell
# Verificar todas (dry-run)
.\ps1\create-calendar-template-batch.ps1 -JsonDir "C:\OESIA\JSON"

# Crear todas
.\ps1\create-calendar-template-batch.ps1 `
  -JsonDir "C:\OESIA\JSON" `
  -Execute $true `
  -Parallel 4
```

## 7️⃣ Importar Múltiples Proyectos (En Paralelo)

```powershell
# Verificar todos (dry-run)
.\ps1\import-batch-parallel.ps1 -JsonDir "C:\OESIA\JSON"

# Importar todos (sin plantillas que ya existan)
.\ps1\import-batch-parallel.ps1 `
  -JsonDir "C:\OESIA\JSON" `
  -Execute $true `
  -Parallel 4
```

## 🔄 Flujo Completo (1 Proyecto)

```powershell
# 1. Generar JSON
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
.\mpp-reader.exe "C:\OESIA\Test Importacion.mpp" "C:\OESIA\JSON"

# 2. Ir al importador
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# 3. Crear plantilla (dry-run)
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\Test Importacion_project-dump.json"

# 4. Crear plantilla (ejecutar)
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\Test Importacion_project-dump.json" -Execute $true

# 5. Importar (dry-run)
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\Test Importacion_project-dump.json"

# 6. Importar (ejecutar)
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\Test Importacion_project-dump.json" -Execute $true
```

## 🔄 Flujo Completo (Múltiples Proyectos)

```powershell
# 1. Generar todos los JSONs
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
# (Ejecutar mpp-reader.exe para cada .mpp en la carpeta)

# 2. Ir al importador
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# 3. Crear todas las plantillas
.\ps1\create-calendar-template-batch.ps1 -JsonDir "C:\OESIA\JSON" -Execute $true -Parallel 4

# 4. Importar todos los proyectos
.\ps1\import-batch-parallel.ps1 -JsonDir "C:\OESIA\JSON" -Execute $true -Parallel 4
```

## ⚙️ Parámetros Comunes

| Parámetro | Valor | Descripción |
|-----------|-------|-------------|
| `-JsonPath` | Ruta | Archivo .json obligatorio |
| `-JsonDir` | Carpeta | Carpeta con .json (batch) |
| `-Execute` | $true/$false | Crear en Dataverse (default: $false) |
| `-Trace` | $true/$false | Logs detallados (default: $false) |
| `-AllowBreaks` | $true/$false | Permitir pausas en calendario (default: auto) |
| `-Parallel` | 1-N | Número de tareas paralelas (default: 2) |
| `-SchemaPath` | Ruta | Custom schema (default: auto) |
| `-ConfigPath` | Ruta | Custom config (default: appsettings.json) |

## 📋 Exit Codes

| Código | Significado |
|--------|------------|
| 0 | ✓ Éxito |
| 1 | ✗ Parámetros inválidos o error inesperado |
| 2 | ✗ Archivo no encontrado o config inválida |
| 3 | ✗ Error conectando a Dataverse |
| 4 | ✗ Plantilla de calendario no existe o diverge |
| 5 | ✗ Error inesperado (contactar soporte) |

## 🐛 Troubleshooting

### "No se encuentra el archivo schema"
```powershell
# Especificar schema explícitamente
.\ps1\import.ps1 `
  -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" `
  -SchemaPath "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\project-dump.schema.json"
```

### "Error conectando a Dataverse"
1. Verificar appsettings.json tiene credenciales válidas
2. Verificar conexión de red
3. Verificar que el usuario tiene permisos en Dataverse

### "Plantilla de calendario no existe"
Crear primero con `create-calendar-template.ps1 -Execute $true`

---

📖 Documentación completa: [md/INICIO-RAPIDO.md](../md/INICIO-RAPIDO.md)
