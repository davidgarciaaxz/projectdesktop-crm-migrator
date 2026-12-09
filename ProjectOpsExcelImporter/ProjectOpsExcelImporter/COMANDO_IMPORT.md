# Comandos para ejecutar ProjectOpsExcelImporter

## Compilar
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter
dotnet build --configuration Release
```

## Importar (DRY-RUN) con WorkWeeks
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --workweeks true `
  --trace true `
  --dry-run true
```

## Importar (REAL) con WorkWeeks
```powershell
cd C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter

dotnet run --configuration Release -- import `
  --json "C:\OESIA\Salida\Test Importacion.json" `
  --config "..\..\appsettings.json" `
  --workweeks true `
  --trace true
```

## Limpiar el state (si falla y necesitas reintentar)
Borra la carpeta de state para empezar de nuevo:
```powershell
Remove-Item "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\src\ProjectOpsExcelImporter\state" -Recurse -Force
```

## Notas importantes
1. **State**: El importador guarda el progreso en `state/` entre intentos. Si falla, verás "El proyecto guardado en state ya no existe". En ese caso, borra el state.
2. **WorkWeeks**: Con `--workweeks true` se aplican TODAS las WorkWeeks (si las hay en el JSON).
3. **Trace**: Con `--trace true` se muestran los payloads enviados a Dataverse (útil para debugging).
4. **Dry-run**: Con `--dry-run true` se muestran los payloads pero no se envían a Dataverse.
5. **Fingerprint**: Las plantillas se identifican por fingerprint (SHA-256 del patrón horario), no por nombre.

## Patrón canónico esperado para Test Importacion.json
```
MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF
```

Fingerprint esperado:
```
EFC71866A6AAFC982E759C87FB6AABFD8737633750579B422B105EC9865DC5DE
```

GUID plantilla esperado:
```
233b0788-7eb8-2759-89f5-fe927af70812
```

## Resultado esperado
Si el import es exitoso, verás:
- ✅ Fase 1 (Template): Plantilla encontrada o creada
- ✅ Fase 2 (ProjectCreation): Proyecto creado
- ✅ Fase 3 (ProjectCalendar): Calendario asociado
- ✅ Fase 4 (WorkWeeks): WorkWeeks aplicadas (si hay en JSON)
- ✅ Fase 5+ (Exceptions, Tasks, etc.): El resto de los datos

## Parámetros de help
```powershell
dotnet run --configuration Release -- import --help
```
