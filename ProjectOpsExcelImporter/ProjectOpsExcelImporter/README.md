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

## Puesta en marcha y rutinas (13/12/2026)

### Configuración
- `appsettings.json` es local y no se sube a git (el `.gitignore` ignora cualquier `appsettings*.json`).
- Para crearlo, copiar `appsettings.example.json` a `appsettings.json` y rellenar la conexión.
- Calendario del proyecto: por defecto `ProjectCalendar` (el del MPP; fechas iguales a Project). `DominantResourceBase` solo si se pide expresamente en `calendarImport.projectCalendarSource`.

### Tests
- Ejecutar después de cambiar código y antes de hacer commit (local, no toca Dataverse):
  `dotnet test .\tests\ProjectOpsExcelImporter.Tests\ProjectOpsExcelImporter.Tests.csproj --nologo`
- Estado de referencia: 284 de 284 correctos.
- En los dobles de prueba, las fechas deben crearse con `DateTimeKind.Utc`; los ficheros de test, en UTF-8.

### En cada migración
1. `.\Set-ActualDatesPlugin.ps1 -Estado Off` (desactiva el plugin de fechas reales de AvancePM; afecta a todo el entorno).
2. Lanzar el importador con un fichero de estado nuevo por carga limpia.
3. `.\Set-ActualDatesPlugin.ps1 -Estado On` al terminar (`-Estado Ver` para consultar).
4. Revisar en el registro la línea `Finish check` (fin MPP frente a PO; avisa si difieren más de 1 día) y el `Status`.

### Tildes y eñes en consola y registros
PowerShell interpreta por defecto la salida del importador con la página de códigos 850 y el registro guarda "├│" en lugar de "ó". Configurarlo una sola vez añadiendo esta línea al perfil de PowerShell (`notepad $PROFILE`):

    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Text.UTF8Encoding]::new($false)

Cerrar y abrir PowerShell: `[Console]::OutputEncoding.WebName` debe devolver `utf-8`. Lanzar siempre las cargas desde una ventana abierta después del cambio.
