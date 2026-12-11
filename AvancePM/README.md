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

Código: `EvmCalculator.cs` (lógica pura, con tests) y `CalculateEvmPlugin.cs` (lectura, calendario, snapshot, JSON). Lógica de referencia: `ProjectOpsExcelImporter/tools/EvmCalcCheck`.

### Registro (DEV, solución AXAZUREEVMCustomAPI; ensamblado en AXAZUREAvancePM)
- Custom API `axz_CalculateEVM`: acción, enlazada a `msdyn_project`, no privada, sin tipo de plugin extra. Solución **AXAZURE - EVM**.
- Entrada: `ReportingMonth` DateTime, `SaveSnapshot` Boolean, `Source` Integer (1 Manual, 2 Automático), `SkipIfExists` Boolean, `CutoffDate` DateTime (opcional, solo validación). Todas opcionales.
- Salida: `Status` String, `Message` String, `SnapshotId` Guid, `ResultJson` String.
- Plugin type: `Axazure.ProjectOps.AvancePM.CalculateEvmPlugin` (etapa principal = dentro de la transacción; síncrono). Config no segura opcional: id de zona horaria Windows.
- Botón "Calcular EVM" en el formulario de proyecto: acción JS `Axazure.AvancePM.calculateEvm` (parámetro `PrimaryControl`) de `web/axz_AvancePM.js`; web resource `axz_EvmDialog.html` (nombre exacto `axz_EvmDialog.html`).

### Supuestos NO verificados contra DEV (comprobar antes de dar por válido)
- Nombres/tipos de columnas escritas: `axz_name`, `axz_wbs`, `axz_percentcomplete`, horas (`axz_*hours`), `axz_esdays`…; `axz_lastevmsnapshotid` como lookup a `axz_evmsnapshot`; `axz_evmethod`/`axz_eacmethod`/`axz_eacmanual` en `msdyn_project` (valores 1-4; otro valor → método 1).
- Horas: BAC/PV h = `axz_effort` de tarea/periodo de línea base; AC h = `axz_actualwork` (saldo inicial) + `msdyn_quantity` de los actuals de coste.
- Calendario: días laborables = bloques `Available` de `ExpandCalendar` sobre `msdyn_calendarid` (como ProjectCalendarViewer); sin calendario → lunes-viernes con aviso.
- EV métodos 2-4, EAC métodos 2-4 y Earned Schedule (días naturales, interpolación lineal mensual): definición estándar, validar con Javier.
- AC por tipo: actuals de PO según `msdyn_transactionclassification` (Time → labor, Material → material, Expense → expense; otro valor → expense con aviso) y saldo inicial con `axz_actuallaborcost/materialcost/fixedcost` (la diferencia con `axz_actualcost` va a expense con aviso). Se guardan en `axz_aclabor/material/expense`; `axz_acexpense` absorbe el redondeo para que la suma cuadre con `axz_ac`. Valor 192350000 de Time no verificado contra metadatos.
- `axz_acoutsidebaseline` = AC de filas sin tarea de línea base. Esas filas no tienen BAC/PV/EV: SPI y CPI vacíos; el porcentaje sale de `axz_pmpercentcomplete` de la tarea.
- Zona horaria: id configurado → "Romance Standard Time" → "Europe/Madrid" (sin respaldo UTC; si ninguna existe, error). `axz_periodstart` y `msdyn_transactiondate` se leen según su DateTimeBehavior; si falla la lectura de metadatos se asume UserLocal y se avisa en `ResultJson`.
