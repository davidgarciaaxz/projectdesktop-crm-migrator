# 🚀 Flujo de Importación de Proyectos

Guía paso a paso para importar un proyecto desde MPP a Project Operations.

## 📊 Diagrama del Proceso

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                                                                               │
│  PASO 1: Generar JSON con MPPReader                                         │
│  ════════════════════════════════════════                                   │
│  archivo.mpp  ──────────┐                                                   │
│                         │                                                    │
│         C:\OESIA\       └──> archivo_project-dump.json                      │
│         MPPReader.exe        (requerido para importar)                      │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                                                                               │
│  PASO 2: Verificar/Crear Plantilla de Calendario                           │
│  ═══════════════════════════════════════════════                           │
│                                                                              │
│  archivo_project-dump.json  ──────┐                                         │
│                                   │                                          │
│         create-calendar-            ├──> ¿Existe plantilla?                │
│         template.ps1                │                                        │
│                                   │                                          │
│  appsettings.json  ───────────────┘    ┌─────────────────┐                │
│                                        │   RESULTADO 1    │                │
│                                        │ ✅ Encontrada    │                │
│                                        │ Horario OK       │                │
│                                        │ Exit: 0 ✓        │                │
│                                        └─────────────────┘                │
│                                             │                              │
│                                        RESULTADO 2                         │
│                                        ❌ No encontrada                     │
│                                        O horario distinto                   │
│                                        Exit: 4                             │
│                                             │                              │
│                                             └──> Crear con:               │
│                                                 --Execute $true            │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                        (IMPORTANTE: debe exist)
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                                                                               │
│  PASO 3: Importar Proyecto a Dataverse                                     │
│  ════════════════════════════════════════                                  │
│                                                                              │
│  archivo_project-dump.json  ──────┐                                         │
│  appsettings.json  ───────────────┤                                         │
│  project-dump.schema.json  ────────┤                                         │
│                                    │                                         │
│         import.ps1  ───────────────┤──> Crear Proyecto en Dataverse        │
│         o dotnet ... import        │                                        │
│                                    │    - Proyecto                          │
│         Parámetros:                │    - Tareas (si --tasks true)         │
│         --tasks true (default)     │    - Dependencias                     │
│         --dependencies true        │    - Asignaciones                     │
│         --progress true            │    - Avance                           │
│         --workweeks true           │    - Horas de trabajo                 │
│                                    │    - Excepciones del calendario       │
│                                    │                                         │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
                            ┌─────────────────┐
                            │  RESULTADO      │
                            │ ✅ Importado OK │
                            │ ProjectId: ... │
                            │ Exit: 0 ✓       │
                            └─────────────────┘
                                    │
                                    ▼
                    📱 Dataverse (Project Operations)
                    ─────────────────────────────
                    - Proyecto creado
                    - Tareas visibles
                    - Dependencias activas
                    - Equipo configurado
```

---

## 🎯 Resumen de Comandos

### 1️⃣ Generar JSON
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"
```

### 2️⃣ Verificar Plantilla (Dry-Run)
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"
```

### 3️⃣ Crear Plantilla (si falta)
```powershell
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true
```

### 4️⃣ Importar Proyecto
```powershell
.\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"
```

---

## 🔗 Documentación Completa

Consulta la documentación detallada en:

- **[IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md)**
  - Pasos detallados del flujo completo
  - Parámetros de cada comando
  - Troubleshooting y soluciones
  - Ejemplos de workflow

- **[CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md)**
  - Crear plantillas de calendario individuales
  - Crear plantillas en lote (paralelismo)
  - Gestión de pausas de comida
  - Integración con import

- **[SCRIPTS-importacion.md](../md/SCRIPTS-importacion.md)**
  - Detalles de `import-batch-parallel.ps1`
  - Uso avanzado y opciones
  - Monitoreo de importaciones

---

## ✅ Validación Rápida

```powershell
# 1. Verificar que JSONs existen
Get-ChildItem "C:\OESIA\JSON" -Filter "*_project-dump.json"

# 2. Verificar conexión a Dataverse
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
dotnet src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll whoami --config appsettings.json

# 3. Verificar plantillas existentes
dotnet src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll calendar-metadata --config appsettings.json
```

---

**Versión:** 1.0  
**Última actualización:** 2026-12-04
