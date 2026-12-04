# 📚 Índice de Documentación y Scripts

## 🚀 Para Importar un Proyecto (Comienza Aquí)

**Lee estos documentos en orden:**

1. **[FLUJO-IMPORTACION.md](../md/FLUJO-IMPORTACION.md)** ⭐ INICIO
   - 📊 Diagrama visual del flujo completo
   - 🎯 4 pasos esenciales
   - ✅ Resumen de comandos
   - 🔗 Enlaces a documentación detallada

2. **[IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md)** 📋 GUÍA COMPLETA
   - 📌 Instrucciones paso a paso
   - 🔄 Flujo individual vs. lote
   - ⚙️ Parámetros de cada comando
   - 🛠️ Troubleshooting detallado
   - ✅ Checklist pre-importación

3. **[CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md)** 📅 PLANTILLAS
   - 🎯 Crear plantilla individual
   - 📦 Crear lote en paralelo
   - ⏸️ Gestión de pausas de comida
   - 🔄 Integración con import

---

## 🛠️ Scripts Disponibles

### Para Importar Proyectos

| Script | Uso | Parámetros Clave |
|--------|-----|------------------|
| **[import.ps1](../ps1/import.ps1)** | Importar 1 proyecto | `--JsonPath`, `--Tasks`, `--Progress`, `--Trace` |
| **[import-batch-parallel.ps1](../ps1/import-batch-parallel.ps1)** | Importar lote (paralelo) | `--Parallel`, `--Only`, `--NoBuild` |

### Para Crear/Verificar Plantillas de Calendario

| Script | Uso | Parámetros Clave |
|--------|-----|------------------|
| **[create-calendar-template.ps1](../ps1/create-calendar-template.ps1)** | Verificar/crear 1 plantilla | `--JsonPath`, `--Execute`, `--AllowBreaks` |
| **[create-calendar-template-batch.ps1](../ps1/create-calendar-template-batch.ps1)** | Crear lote de plantillas (paralelo) | `--Parallel`, `--Only`, `--Execute` |

---

## 📖 Documentación Complementaria

### Referencia de Proceso

| Documento | Contenido |
|-----------|----------|
| **[README.md](../md/README.md)** | Visión general del importador, qué se importa y qué no, flujo técnico |
| **[SCRIPTS-importacion.md](../md/SCRIPTS-importacion.md)** | Detalles avanzados de `import-batch-parallel.ps1` |
| **[SCRIPTS-validacion.md](../md/SCRIPTS-validacion.md)** | Validación sin Dataverse, diagnóstico, pruebas |
| **[PROCESO-MPPREADER.md](../MPPREADER/PROCESO-MPPREADER.md)** | Generación de JSON con MPPReader |

---

## 🎯 Workflow Rápido

### 1️⃣ Generar JSON
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"
```

### 2️⃣ Verificar/Crear Plantilla
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Verificar (dry-run)
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# Crear si falta
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true
```

### 3️⃣ Importar Proyecto
```powershell
# Individual
.\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# Lote
.\import-batch-parallel.ps1
```

---

## 🔍 Búsqueda Rápida por Tema

### "Quiero importar un proyecto"
→ [FLUJO-IMPORTACION.md](../md/FLUJO-IMPORTACION.md) → [IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md)

### "¿Qué parámetros tiene import.ps1?"
→ [import.ps1](../ps1/import.ps1#L28-L70) (ayuda integrada)

### "¿Cómo importar en paralelo?"
→ [IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md#importar-lote-completo)

### "Importación falló, ¿qué hago?"
→ [IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md#troubleshooting)

### "¿Qué es un project-dump.json?"
→ [PROCESO-MPPREADER.md](../MPPREADER/PROCESO-MPPREADER.md)

### "¿Cómo crear plantillas de calendario?"
→ [CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md)

### "Necesito crear 50 plantillas en paralelo"
→ [CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md#script-batch-paralelismo)

### "¿Qué exit codes hay?"
→ [IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md#exit-codes)

### "¿Se pueden reanudar importaciones?"
→ [IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md#reanudación)

### "¿Qué no se importa?"
→ [README.md](../md/README.md#1-qué-importa-y-qué-no)

### "¿Cómo validar un JSON sin importar?"
→ [SCRIPTS-validacion.md](../md/SCRIPTS-validacion.md)

---

## 📊 Resumen de Archivos

### Documentación (68 KB)
- **FLUJO-IMPORTACION.md** (9.4 KB) — Diagrama visual
- **IMPORT-PROYECTO.md** (10.5 KB) — Guía completa
- **CREATE-CALENDAR-TEMPLATE.md** (8.3 KB) — Plantillas
- **README.md** (15.4 KB) — Visión general
- **SCRIPTS-importacion.md** (14.4 KB) — Detalles avanzados
- **SCRIPTS-validacion.md** (9.6 KB) — Validación

### Scripts PowerShell (27 KB, PowerShell 7)
- **import.ps1** (6.7 KB) — Importar proyecto individual
- **import-batch-parallel.ps1** (6.6 KB) — Importar lote
- **create-calendar-template.ps1** (5.7 KB) — Crear plantilla individual
- **create-calendar-template-batch.ps1** (7.2 KB) — Crear lote de plantillas

---

## ✅ Validación Rápida

```powershell
# 1. ¿Está todo compilado?
dotnet build src/ProjectOpsExcelImporter -c Debug

# 2. ¿Se puede conectar a Dataverse?
dotnet run -- whoami --config appsettings.json

# 3. ¿El JSON es válido?
dotnet run -- validate-schema "archivo_project-dump.json" "project-dump.schema.json"

# 4. ¿Existen las plantillas necesarias?
dotnet run -- calendar-metadata --config appsettings.json
```

---

## 📞 Soporte

- **Error de compilación** → Verifica que .NET 8 SDK está instalado: `dotnet --version`
- **Error "No se encontró schema"** → Busca `project-dump.schema.json` en la carpeta del repositorio
- **Error "Plantilla no existe"** → Crea la plantilla con `create-calendar-template.ps1 --Execute $true`
- **Error "No puedo conectar a Dataverse"** → Verifica credenciales en `appsettings.json` y ejecuta `whoami`
- **Importación lenta** → Es normal; la mayor parte del tiempo es espera a que Dataverse procese. Importa varios proyectos en paralelo.

---

**Última actualización:** 2026-12-04  
**Versión:** 1.0
