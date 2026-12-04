# 📚 Importar Proyectos a Project Operations

## ⚡ Inicio Rápido

Toda la documentación está en la carpeta **[md/](md/)**

**Comienza por aquí:**
1. [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md) — 5 pasos esenciales
2. [md/INDICE.md](md/INDICE.md) — Índice completo

**Los scripts están en:** [ps1/](ps1/)

## 🚀 Flujo Completo en 4 Pasos

```powershell
# 1. Generar JSON con MPPReader
cd ..\..\..\MPPReader
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"

# 2. Cambiar al importador
cd ..\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# 3. Verificar/crear plantilla de calendario
.\ps1\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true

# 4. Importar proyecto
.\ps1\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"
```

## 📂 Estructura de Carpetas

```
ProjectOpsExcelImporter/
├── md/                               (📄 Documentación)
│   ├── INICIO-RAPIDO.md ⭐           (5 pasos esenciales)
│   ├── INDICE.md                     (Índice completo)
│   ├── FLUJO-IMPORTACION.md          (Diagrama visual)
│   ├── IMPORT-PROYECTO.md            (Guía completa)
│   ├── CREATE-CALENDAR-TEMPLATE.md   (Plantillas)
│   ├── README.md                     (Especificaciones)
│   ├── SCRIPTS-importacion.md        (Detalles avanzados)
│   ├── SCRIPTS-validacion.md         (Validación)
│   └── SCRIPTS.md
│
├── ps1/                              (🛠️  Scripts PowerShell 7)
│   ├── import.ps1                    (Importar 1 proyecto)
│   ├── import-batch-parallel.ps1     (Importar múltiples)
│   ├── create-calendar-template.ps1  (Crear plantilla)
│   └── create-calendar-template-batch.ps1 (Crear lote)
│
├── src/                              (Código fuente C#)
├── tests/                            (Tests)
├── logs/                             (Logs de ejecución)
├── state-batch/                      (Estados de importación)
├── INDEX.md ← Estás aquí
└── [otros archivos]
```

## 📖 Documentación

| Archivo | Qué contiene |
|---------|------------|
| [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md) | 5 pasos para tu primera importación (5 min) |
| [md/INDICE.md](md/INDICE.md) | Índice completo de documentación |
| [md/FLUJO-IMPORTACION.md](md/FLUJO-IMPORTACION.md) | Diagrama visual del proceso |
| [md/IMPORT-PROYECTO.md](md/IMPORT-PROYECTO.md) | Guía paso a paso con ejemplos y troubleshooting |
| [md/CREATE-CALENDAR-TEMPLATE.md](md/CREATE-CALENDAR-TEMPLATE.md) | Crear plantillas de calendario |
| [md/README.md](md/README.md) | Especificaciones técnicas |

## 🛠️ Scripts

| Script | Para qué |
|--------|----------|
| [ps1/import.ps1](ps1/import.ps1) | Importar 1 proyecto |
| [ps1/import-batch-parallel.ps1](ps1/import-batch-parallel.ps1) | Importar múltiples en paralelo |
| [ps1/create-calendar-template.ps1](ps1/create-calendar-template.ps1) | Crear/verificar plantilla individual |
| [ps1/create-calendar-template-batch.ps1](ps1/create-calendar-template-batch.ps1) | Crear múltiples plantillas en paralelo |

## ✨ Características

✅ Scripts robustos con manejo de errores  
✅ Exit codes estándar (0=OK, 2=config, 3=conexión, 4=plantilla)  
✅ Búsqueda automática de schema en carpeta del repositorio  
✅ Soporte para parámetros flexibles  
✅ Logs detallados por fichero  
✅ Resumen en CSV para lotes  
✅ Reanudación de importaciones interrumpidas  
✅ Paralelismo configurable  
✅ Validación previa de JSON  
✅ Integración con Dataverse (lectura y escritura)  

---

**Próxima acción:** Lee [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md) 🚀
