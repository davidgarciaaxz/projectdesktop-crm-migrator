# AvancePM

## Plugin de fechas reales

Rellena `axz_actualstart` (Comienzo real) y `axz_actualfinish` (Fin real) en `msdyn_projecttask`, como MS Project Desktop. Las fechas se fijan una vez y no se mueven al reprogramar. Código: `ActualDatesCalculator.cs` (lógica pura) y `ActualDatesPlugin.cs` (adaptador).

### Reglas
Solo tareas hoja (`msdyn_summary = false`); las resumen se calculan en la custom API. `pct` = `axz_pmpercentcomplete` efectivo (null = 0); esfuerzo = `msdyn_effortcompleted` efectivo (null = 0); hay avance = `pct > 0` o `esfuerzo > 0`.

- Si el Target trae `axz_actualstart` / `axz_actualfinish` (importador MPP, usuario): se respetan.
- Comienzo real: hay avance y vacío → la más temprana entre `msdyn_start` de la pre-imagen y hoy; hay avance y con valor → no se toca; sin avance y con valor → se vacía.
- Fin real: `pct >= 100` y vacío → hoy (zona configurada); `pct >= 100` y con valor → no se toca; `pct < 100` y con valor → se vacía.
- Si se pone Fin real y el Comienzo real queda vacío, se pone también Comienzo real.
- "Hoy" lo calcula el plugin (zona configurada) y se pasa al calculador. Si `msdyn_start` de la pre-imagen es nulo, no se escribe el Comienzo real.
- Conversión: UTC → zona configurada, se guarda solo la fecha (00:00, Kind Unspecified). Zona inexistente → fecha UTC y traza.

### Registro (paso manual en Plugin Registration Tool; no registrado)
- Ensamblado: `Axazure.ProjectOps.AvancePM` (firmado), clase `Axazure.ProjectOps.AvancePM.ActualDatesPlugin`.
- Mensaje `Update`, entidad `msdyn_projecttask`, fase PreOperation (20), ejecución síncrona.
- Atributos de filtro: `axz_pmpercentcomplete`, `msdyn_effortcompleted`, `msdyn_progress`.
- Pre-imagen con nombre `PreImage` y atributos: `axz_actualstart`, `axz_actualfinish`, `msdyn_start`, `axz_pmpercentcomplete`, `msdyn_effortcompleted`, `msdyn_summary`.
- Configuración no segura (opcional): id de zona horaria Windows; por defecto `Romance Standard Time`.

### Prueba manual en DEV
a) Editar `axz_pmpercentcomplete` en la cuadrícula de tareas → se rellena el Comienzo real.
b) Aprobar una imputación en una tarea sin avance → se rellena el Comienzo real.
c) Poner 100 % → se rellena el Fin real.

Si a) o b) no se reflejan en PreOperation, alternativa: PostOperation asíncrono con un Update solo de las dos fechas.

### Tests
`dotnet run --project tests/Axazure.ProjectOps.AvancePM.Tests`
