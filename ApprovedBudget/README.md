# ApprovedBudget

Plugin de Dataverse (C#, .NET Framework 4.6.2) que copia al proyecto el **presupuesto aprobado** de Project Operations.

## Qué hace
- Pasos: `msdyn_budget` **Update** (atributo de filtrado `statuscode`, PostImage `post` con `statuscode, msdyn_project, msdyn_budgetapproveddate`) y **Create**; ambos PostOperation (40), síncronos.
- Cuando el presupuesto pasa a **Aprobado** (`statuscode = 3`):
  - `msdyn_project.axz_approvedbudget` = suma de `msdyn_budgetamount` (con contingencia) de las líneas de **coste** activas (`msdyn_module = 192350000`, `statecode = 0`). Si una línea no tiene `msdyn_budgetamount`, se usa `msdyn_amount + msdyn_budgetcontingency`.
  - `msdyn_project.axz_approvedbudgetdate` = día de `msdyn_budgetapproveddate` en la zona "Romance Standard Time" (configurable en la configuración no segura del paso); si está vacía, hoy en esa zona.
  - Solo actualiza el proyecto si algún valor cambia (importe redondeado a 2 decimales). Usa el servicio de sistema. Profundidad > 2: no hace nada.
- Si el presupuesto no tiene proyecto o no está aprobado, no hace nada (sin error).

## Estructura
- `src/Axazure.ProjectOps.ApprovedBudget/`: plugin (`ApprovedBudgetPlugin.cs`) y lógica pura (`ApprovedBudgetCalculator.cs`). Firmado con `..\AvancePM\Axazure.snk`.
- `tests/Axazure.ProjectOps.ApprovedBudget.Tests/`: programa de consola de comprobaciones (`dotnet run`).
- `Register-ApprovedBudget.ps1`: compila y registra (solución `AXAZUREApprovedBudget`), con `-Backfill` y `-DryRun`.

## Uso
```powershell
dotnet run --project tests\Axazure.ProjectOps.ApprovedBudget.Tests
.\Register-ApprovedBudget.ps1                     # compilar y registrar
.\Register-ApprovedBudget.ps1 -Backfill -DryRun   # ver qué proyectos cambiarían (no escribe nada)
.\Register-ApprovedBudget.ps1 -Backfill           # registrar y rellenar proyectos ya aprobados
```
Requiere `az login` en el tenant y el SDK de .NET. No modifica formularios.

## Notas
- En el backfill, si un proyecto tiene varios presupuestos aprobados, se usa la versión más alta (versión, subversión).
- Si la aprobación estándar de Project Operations llegase con profundidad > 2, el plugin la ignoraría: revisar la traza si el proyecto no se actualiza.
