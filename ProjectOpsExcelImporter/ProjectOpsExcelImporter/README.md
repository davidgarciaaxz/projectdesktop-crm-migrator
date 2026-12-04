# 📚 Project Operations Importer

Importador de proyectos desde MPP a Project Operations en Dataverse.

## 🚀 Inicio Rápido

**Documentación completa:** 👉 [md/INDEX.md](md/INDEX.md)

```powershell
# 1. Generar JSON con MPPReader
cd ..\..\..\MPPReader
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"

# 2. Crear plantilla de calendario
cd ..\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true

# 3. Importar proyecto
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"
```

## 📂 Estructura

- **[md/](md/)** — 📄 Documentación (comenzar por [md/INDEX.md](md/INDEX.md))
- **[ps1/](ps1/)** — 🛠️ Scripts PowerShell 7
- **[src/](src/)** — 💻 Código fuente C#
- **[tests/](tests/)** — ✅ Tests

## 📖 Documentación Principal

| Archivo | Contenido |
|---------|-----------|
| [md/INDEX.md](md/INDEX.md) | 📌 **Índice principal** — comienza aquí |
| [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md) | 5 pasos esenciales (5 min) |
| [md/IMPORT-PROYECTO.md](md/IMPORT-PROYECTO.md) | Guía paso a paso con ejemplos |
| [md/CREATE-CALENDAR-TEMPLATE.md](md/CREATE-CALENDAR-TEMPLATE.md) | Crear plantillas de calendario |
| [md/FLUJO-IMPORTACION.md](md/FLUJO-IMPORTACION.md) | Diagrama visual del proceso |
| [md/README.md](md/README.md) | Especificaciones técnicas |
| [md/COMANDOS-RAPIDOS.md](md/COMANDOS-RAPIDOS.md) | Referencia de comandos más usados (copy-paste) |

## 🛠️ Scripts Disponibles

| Script | Función |
|--------|---------|
| [ps1/import.ps1](ps1/import.ps1) | Importar 1 proyecto |
| [ps1/import-batch-parallel.ps1](ps1/import-batch-parallel.ps1) | Importar múltiples en paralelo |
| [ps1/create-calendar-template.ps1](ps1/create-calendar-template.ps1) | Crear/verificar plantilla individual |
| [ps1/create-calendar-template-batch.ps1](ps1/create-calendar-template-batch.ps1) | Crear múltiples plantillas en paralelo |

## ✨ Características

✅ Importación robusta de proyectos MPP  
✅ Validación automática de plantillas de calendario  
✅ Búsqueda de dependencias con soporte para resúmenes  
✅ Manejo de zonas horarias  
✅ Exit codes estándar (0=OK, 2=config, 3=conexión, 4=plantilla, etc.)  
✅ Logs detallados por fichero  
✅ Importación paralela  
✅ Reanudación de importaciones interrumpidas  

---

**Próxima acción:** Lee [md/INDEX.md](md/INDEX.md) 🚀
