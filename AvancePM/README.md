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

## Custom API axz_CalculateEVM (EVM)

Código: `EvmCalculator.cs` (lógica pura, con tests) y `CalculateEvmPlugin.cs` (lectura, calendario, snapshot, JSON). Lógica de referencia: `ProjectOpsExcelImporter/tools/EvmCalcCheck`. Entorno de prueba: https://projectoperationscore.crm4.dynamics.com/ (PROJECT OPERATIONS CORE).

Los textos que ve el usuario (diálogo y `Status` / `Message` del plugin) están en inglés.

### Registro (solución AXAZUREEVMCustomAPI; ensamblado en AXAZUREAvancePM)
- Custom API `axz_CalculateEVM`: acción, enlazada a `msdyn_project`, no privada. Solución **AXAZURE - EVM Custom API** (`AXAZUREEVMCustomAPI`, `705f1ff2-cef4-f111-84e9-7ced8d47b14e`).
- Entrada: `ReportingMonth` DateTime, `SaveSnapshot` Boolean, `Source` Integer (1 Manual, 2 Automático), `SkipIfExists` Boolean, `CutoffDate` DateTime (opcional; si no llega, o llega como `DateTime.MinValue`, se usa la fecha de hoy en la zona horaria configurada). El plugin trata las que falten como null o false; `Source` distinto de 2 es Manual.
- Salida: `Status` String, `Message` String, `SnapshotId` Guid, `ResultJson` String.
- Plugin type: `Axazure.ProjectOps.AvancePM.CalculateEvmPlugin` (etapa principal, dentro de la transacción, síncrono). Ensamblado `Axazure.ProjectOps.AvancePM` (`9c917504-b1ed-f111-84e9-70a8a581b563`). Configuración no segura opcional: id de zona horaria Windows.
- Actualizar el ensamblado ya registrado: `pac plugin push --pluginId 9c917504-b1ed-f111-84e9-70a8a581b563 --pluginFile src/Axazure.ProjectOps.AvancePM/bin/Release/net462/Axazure.ProjectOps.AvancePM.dll --type Assembly --configuration Release`.
- Botón del formulario de proyecto: acción JS `Axazure.AvancePM.calculateEvm` (parámetro `PrimaryControl`) de `web/axz_AvancePM.js`.

### Diálogo Calculate EVM
Web resource HTML `axz_EvmDialog.html` (nombre exacto, tipo Webpage). Está en la solución **AXAZURE - EVM Custom API**, igual que el script `axz_AvancePM`. `calculateEvm` lo abre con `Xrm.Navigation.navigateTo` como diálogo centrado de 440×420 px y título **Calculate EVM**. Al cerrarlo, el formulario se refresca.

El mes no usa `<input type="month">`: dentro del popup ese control no deja cambiar el año. El campo **Reporting month** abre un calendario al estilo de Dynamics: las flechas cambian el año, pulsar el año abre una cuadrícula de años y al elegir un mes se cierra. El valor por defecto es el mes actual.

La llamada no usa `Xrm.WebApi.execute`. Desde el iframe del diálogo ese cliente envía un cuerpo que Dataverse no puede leer (`Stream was not readable`). El HTML hace un `POST` same-origin a `/api/data/v9.2/msdyn_projects({id})/Microsoft.Dynamics.CRM.axz_CalculateEVM` con:

- `ReportingMonth`: día 1 del mes a las 12:00 UTC (`yyyy-MM-01T12:00:00Z`), para que el día de calendario no cambie de mes por la zona horaria.
- `SaveSnapshot`: true. `Source`: 1 (Manual). `SkipIfExists`: false.

El id del proyecto llega en el parámetro `data` de la URL del web resource. Textos del diálogo: **Enter a month.**, **Project was not found.**, **Calculating...**, botón **Calculate and save**. El resultado se muestra como `Status: Message`. `Status` `Error` (y los fallos HTTP) van en rojo.

### Mensajes del plugin
| Status | Message |
| --- | --- |
| Created | `Snapshot created: yyyy-MM.` o `Snapshot updated: yyyy-MM.` |
| Skipped | `A snapshot for yyyy-MM already exists for this project; it was not recalculated.` |
| Skipped | `There is no current baseline (Completed or Approved)` |
| Calculation only | `Calculation completed; no snapshot was saved.` |
| Error | `The project has no tasks` |

Excepciones (también en rojo en el diálogo): `You do not have read access to the project: …`, `Time zone '…' was not found, nor 'Romance Standard Time' / 'Europe/Madrid'.`, `EVM calculation failed: …`.

`Skipped` sale en dos casos y el `Status` es el mismo en los dos: ya hay snapshot de ese mes (`SaveSnapshot` y `SkipIfExists` true), o no hay línea base vigente. El cierre sigue sin leer el mensaje. El diálogo manda `SkipIfExists` false, así que repetir el mes actualiza el snapshot y responde **Created**. Sin línea base, el diálogo muestra **Skipped**.

### Cómo comprobar que se ha guardado
**Created** escribe. **Error** y **Skipped** no.

- **EVM Snapshot** (`axz_evmsnapshot`): una cabecera por proyecto y mes (`axz_projectid` + `axz_periodstart`, día 1). El nombre es el asunto del proyecto más `yyyy-MM`. Guarda BAC, PV, EV, AC, SPI, CPI, la línea base y el origen.
- **EVM Snapshot Line** (`axz_evmsnapshotline`): una fila por tarea, ligada a esa cabecera. Al recalcular el mismo mes se borran las filas anteriores y se crean otra vez.
- En el proyecto: `axz_lastspi`, `axz_lastcpi`, `axz_lastcutoffdate` y `axz_lastevmsnapshotid` (lookup al snapshot).

### Supuestos NO verificados contra DEV (comprobar antes de dar por válido)
- Nombres/tipos de columnas escritas: `axz_name`, `axz_wbs`, `axz_percentcomplete`, horas (`axz_*hours`), `axz_esdays`…; `axz_lastevmsnapshotid` como lookup a `axz_evmsnapshot`; `axz_evmethod`/`axz_eacmethod`/`axz_eacmanual` en `msdyn_project` (valores 1-4; otro valor → método 1).
- Horas: BAC/PV h = `axz_effort` de tarea/periodo de línea base; AC h = `axz_actualwork` (saldo inicial) + `msdyn_quantity` de los actuals de coste.
- Calendario: días laborables = bloques `Available` de `ExpandCalendar` sobre `msdyn_calendarid` (como ProjectCalendarViewer); sin calendario → lunes-viernes con aviso en `ResultJson`.
- EV métodos 2-4, EAC métodos 2-4 y Earned Schedule (días naturales, interpolación lineal mensual): definición estándar, validar con Javier.
- AC por tipo: actuals de PO según `msdyn_transactionclassification` (Time → labor, Material → material, Expense → expense; otro valor → expense con aviso) y saldo inicial con `axz_actuallaborcost/materialcost/fixedcost` (la diferencia con `axz_actualcost` va a expense con aviso). Se guardan en `axz_aclabor/material/expense`; `axz_acexpense` absorbe el redondeo para que la suma cuadre con `axz_ac`. Valor 192350000 de Time no verificado contra metadatos.
- `axz_acoutsidebaseline` = AC de filas sin tarea de línea base. Esas filas no tienen BAC/PV/EV: SPI y CPI vacíos; el porcentaje sale de `axz_pmpercentcomplete` de la tarea.
- Zona horaria: id configurado → "Romance Standard Time" → "Europe/Madrid" (sin respaldo UTC; si ninguna existe, la excepción de zona de arriba). `axz_periodstart` y `msdyn_transactiondate` se leen según su DateTimeBehavior; si falla la lectura de metadatos se asume UserLocal y el aviso va en `ResultJson` (`warnings`), en inglés.
