# 📂 Estructura del Proyecto

```
projectdesktop-crm-migrator/
└── ProjectOpsExcelImporter/
    └── ProjectOpsExcelImporter/
        ├── README.md ⭐                    (← Comienza aquí)
        │
        ├── md/ 📄 DOCUMENTACIÓN
        │   ├── INDEX.md ⭐                 (Índice principal)
        │   ├── INICIO-RAPIDO.md           (5 pasos esenciales)
        │   ├── INDICE.md                  (Índice detallado)
        │   ├── IMPORT-PROYECTO.md         (Guía completa con ejemplos)
        │   ├── CREATE-CALENDAR-TEMPLATE.md (Crear plantillas)
        │   ├── FLUJO-IMPORTACION.md       (Diagrama del proceso)
        │   ├── README.md                  (Especificaciones técnicas)
        │   ├── SCRIPTS-importacion.md     (Detalles de scripts)
        │   ├── SCRIPTS-validacion.md      (Validación)
        │   └── SCRIPTS.md                 (Referencia de scripts)
        │
        ├── ps1/ 🛠️ SCRIPTS POWERSHELL 7
        │   ├── import.ps1                 (Importar 1 proyecto)
        │   ├── import-batch-parallel.ps1  (Importar múltiples)
        │   ├── create-calendar-template.ps1
        │   │                              (Crear/verificar plantilla)
        │   └── create-calendar-template-batch.ps1
        │                                  (Crear múltiples plantillas)
        │
        ├── src/ 💻 CÓDIGO FUENTE C#
        │   ├── Program.cs
        │   ├── Commands/
        │   │   ├── ImportCommand.cs
        │   │   └── CreateCalendarTemplateCommand.cs
        │   ├── Services/
        │   │   ├── MppProjectReader.cs
        │   │   ├── DataverseConnector.cs
        │   │   └── CalendarTemplateResolver.cs
        │   └── [otros módulos...]
        │
        ├── tests/ ✅ TESTS
        │   ├── Integration/
        │   ├── Unit/
        │   └── [archivos de test...]
        │
        ├── logs/ 📋 LOGS DE EJECUCIÓN
        │   ├── import-*.log
        │   └── [logs por proyecto]
        │
        ├── state-batch/ 💾 ESTADOS DE IMPORTACIÓN
        │   ├── import-state-*.json
        │   └── [estados por lote]
        │
        ├── ProjectOpsExcelImporter.sln   (Solución Visual Studio)
        ├── appsettings.json              (Configuración)
        ├── project-dump.schema.json      (Esquema JSON)
        ├── global.json                   (Versión .NET)
        ├── Directory.Build.props         (Propiedades de compilación)
        ├── Dockerfile                    (Contenedor Docker)
        └── .gitignore                    (Gitignore)
```

## 🎯 Flujo de Uso

```
1. GENERAR JSON
   cd ../../../MPPReader
   .\mpp-reader.exe "archivo.mpp" "carpeta-json"
        ↓
   Genera: archivo_project-dump.json

2. CREAR PLANTILLA (opcional, si no existe)
   cd ../projectdesktop-crm-migrator/ProjectOpsExcelImporter/ProjectOpsExcelImporter
   .\ps1\create-calendar-template.ps1 -JsonPath "ruta\archivo_project-dump.json"
        ↓
   Verifica o crea la plantilla en Dataverse

3. IMPORTAR PROYECTO
   .\ps1\import.ps1 -JsonPath "ruta\archivo_project-dump.json"
        ↓
   Importa el proyecto completo a Dataverse
```

## 📖 Dónde Encontrar Qué

| Necesito... | Ver... |
|-------------|--------|
| Empezar por primera vez | [README.md](README.md) → [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md) |
| Entender el flujo completo | [md/FLUJO-IMPORTACION.md](md/FLUJO-IMPORTACION.md) |
| Importar un proyecto | [md/IMPORT-PROYECTO.md](md/IMPORT-PROYECTO.md) |
| Crear una plantilla de calendario | [md/CREATE-CALENDAR-TEMPLATE.md](md/CREATE-CALENDAR-TEMPLATE.md) |
| Especificaciones técnicas | [md/README.md](md/README.md) |
| Detalles de los scripts | [md/SCRIPTS-importacion.md](md/SCRIPTS-importacion.md) |
| Índice completo | [md/INDICE.md](md/INDICE.md) |
| Código fuente | [src/](src/) |
| Tests | [tests/](tests/) |

## 🚀 Comienza Aquí

1. Lee [README.md](README.md) (esta carpeta)
2. Lee [md/INDEX.md](md/INDEX.md) (índice principal)
3. Sigue los 5 pasos en [md/INICIO-RAPIDO.md](md/INICIO-RAPIDO.md)

---

**Última actualización:** 2024
