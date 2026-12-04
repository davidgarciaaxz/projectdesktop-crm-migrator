# 🚀 Importar Proyectos a Project Operations

## ⚡ Inicio Rápido (5 minutos)

### Paso 1: Generar JSON
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\MPPReader
.\mpp-reader.exe "C:\OESIA\archivo.mpp" "C:\OESIA\JSON"
```

### Paso 2: Crear Plantilla de Calendario
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter

# Verificar (sin crear nada)
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# Si no existe, crear en Dataverse
.\create-calendar-template.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json" -Execute $true
```

### Paso 3: Importar Proyecto
```powershell
# Individual
.\import.ps1 -JsonPath "C:\OESIA\JSON\archivo_project-dump.json"

# O lote completo (paralelo)
.\import-batch-parallel.ps1 -Parallel 3
```

---

## 📚 Documentación Completa

| Documento | Qué contiene | Cuándo leer |
|-----------|-------------|-----------|
| **[INDICE.md](../md/INDICE.md)** ⭐ | Índice de todo | Primero |
| **[FLUJO-IMPORTACION.md](../md/FLUJO-IMPORTACION.md)** | Diagrama visual | Visuales |
| **[IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md)** | Paso a paso detallado | Primera importación |
| **[CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md)** | Crear plantillas | Si necesitas crear plantillas |

---

## 🎯 Scripts Disponibles

```
import.ps1 (ver: ../ps1/import.ps1)
├─ Importar 1 proyecto
├─ Parámetros: -JsonPath, -Tasks, -Progress, -Trace
└─ Uso: .\import.ps1 -JsonPath "C:\ruta\proyecto.json"

import-batch-parallel.ps1 (ver: ../ps1/import-batch-parallel.ps1)
├─ Importar múltiples (en paralelo)
├─ Parámetros: -Parallel, -Only, -NoBuild
└─ Uso: .\import-batch-parallel.ps1 -Parallel 3

create-calendar-template.ps1 (ver: ../ps1/create-calendar-template.ps1)
├─ Crear/verificar 1 plantilla
├─ Parámetros: -JsonPath, -Execute, -AllowBreaks
└─ Uso: .\create-calendar-template.ps1 -JsonPath "C:\ruta\proyecto.json"

create-calendar-template-batch.ps1 (ver: ../ps1/create-calendar-template-batch.ps1)
├─ Crear múltiples plantillas (en paralelo)
├─ Parámetros: -Parallel, -Only, -Execute
└─ Uso: .\create-calendar-template-batch.ps1 -Parallel 3 -Execute $true
```

---

## 🔧 Configuración Mínima

1. **Verificar .NET 8:**
   ```powershell
   dotnet --version  # Debe mostrar 8.x.x
   ```

2. **Verificar PowerShell 7:**
   ```powershell
   $PSVersionTable.PSVersion  # Debe mostrar 7.x.x
   ```

3. **Verificar conexión a Dataverse:**
   ```powershell
   cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
   dotnet src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll whoami --config appsettings.json
   ```

---

## ❓ Preguntas Frecuentes

**P: "No me encuentra el schema"**
R: El schema (`project-dump.schema.json`) debe estar en la carpeta del repositorio. Se busca automáticamente. Si sigue sin encontrarse, especifica `-SchemaPath`:
```powershell
.\create-calendar-template.ps1 -JsonPath "..." -SchemaPath "C:\ruta\project-dump.schema.json"
```

**P: "Dice que la plantilla no existe"**
R: Créala con `--Execute $true`:
```powershell
.\create-calendar-template.ps1 -JsonPath "..." -Execute $true
```

**P: "Importación dice 'plantilla no existe' (exit 4)"**
R: Primero crea la plantilla (ver arriba), luego importa de nuevo.

**P: "¿Puedo relanzar una importación?"**
R: Sí, con el mismo JSON y `--state`. Se reutiliza el proyecto y no duplica nada:
```powershell
.\import.ps1 -JsonPath "..." -StatePath "import-state-archivo.json"
```

**P: "¿Cuánto tarda importar 1000 tareas?"**
R: 5-10 minutos (mostly espera a Dataverse). Importa varios proyectos en paralelo para acelerar.

---

## 🚨 Troubleshooting

| Error | Solución |
|-------|----------|
| "No se encontró proyecto-dump.json" | Genera JSON con MPPReader primero |
| "JSON inválido contra schema" | Verifica que el JSON lo generó MPPReader correctamente |
| "No se puede conectar a Dataverse" | Verifica credenciales en `appsettings.json`; ejecuta `whoami` |
| "PowerShell 5 dice que necesita 7" | Instala PowerShell 7 desde GitHub; los scripts requieren v7 |
| "Ya existe plantilla pero con horario distinto" | Usa una plantilla diferente, o actualiza la existente en Dataverse |

---

## 📞 Más Información

- **[IMPORT-PROYECTO.md](../md/IMPORT-PROYECTO.md)** — Guía completa con ejemplos
- **[CREATE-CALENDAR-TEMPLATE.md](../md/CREATE-CALENDAR-TEMPLATE.md)** — Crear plantillas en lote
- **[README.md](../md/README.md)** — Especificaciones técnicas

---

**Versión:** 1.0  
**Última actualización:** 2026-12-04  
**PowerShell:** 7.x requerido  
**Dependencias:** .NET 8 SDK, `appsettings.json` configurado
