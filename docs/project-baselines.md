# Project Baselines

## Propósito

`MultipleBaseLine` conserva una fotografía del proyecto para impedir comparaciones contra datos posteriores y permite conservar estados aprobados o sustituidos.

## Flujo de creación

```text
Usuario crea axz_projectbaseline
  → PreCreate valida proyecto y ausencia de otra cabecera Creating
  → PreCreate asigna estado, fuente, fecha y número
  → Create post-synchronous ejecuta ProjectBaselineCreatePlugin
  → Se lee proyecto, tareas, dependencias, asignaciones y equipo
  → Se elimina contenido hijo previo
  → Se crean snapshots y se calculan códigos WBS
  → Se completa la cabecera o se marca como Failed
```

## Implementación del dominio

`ProjectBaselineService.Generate`:

1. Recupera la cabecera.
2. Devuelve `Immutable` si el estado no permite generación.
3. Comprueba que exista proyecto y que no haya otra cabecera `Creating`.
4. Lee el calendario de programación y sus elementos asociados.
5. Genera WBS.
6. Crea snapshots de tareas.
7. Vincula padres entre snapshots.
8. Crea snapshots de dependencias y asignaciones.
9. Calcula el coste agregado y completa la cabecera.

Ante una excepción, el servicio registra el detalle completo en tracing y escribe en la cabecera un mensaje funcional limitado a 2.000 caracteres sin stack trace.

## Cálculo WBS

`WbsBuilder` considera como padre una tarea cuyo GUID exista en la lista del proyecto. Los padres externos producen nuevas raíces. Los hermanos se ordenan por `SortOrder` y después por nombre para producir códigos `1`, `1.1`, `1.2`, etc.

## Lectura de Dataverse

`DataverseScheduleReader` consulta:

- `msdyn_project`: fechas, duración, esfuerzo, progreso, coste y moneda.
- `msdyn_projecttask`: jerarquía y datos de cada tarea.
- `msdyn_projecttaskdependency`: predecesor, sucesor, tipo y lag.
- `msdyn_resourceassignment`: tarea, recurso, miembro de equipo y valores.
- `msdyn_projectteam`: rol y recurso reservable.

La paginación usa páginas de 5.000 registros y la lectura masiva de miembros usa lotes de hasta 200 IDs.

## Escritura de Dataverse

`DataverseBaselineRepository`:

- Conserva el propietario de la cabecera en los snapshots de tarea.
- Crea tareas con identificador propio y referencias al registro original.
- Actualiza el vínculo a snapshot padre después de crear todas las tareas.
- Crea dependencias y asignaciones referenciando snapshots cuando es posible.
- Omite asignaciones cuya tarea no tenga snapshot y lo traza.
- Usa `ExecuteMultiple` con lotes de 100 solicitudes.
- Al completar, limpia el error, establece contadores y estado Completed.

## Inmutabilidad

`BaselineImmutabilityPlugin` se registra en PreValidation, síncrono, para Update y Delete de:

- `axz_projectbaseline`
- `axz_projecttaskbaseline`
- `axz_projecttaskdependencybaseline`
- `axz_resourceassignmentbaseline`

y para Create, Update y Delete de `axz_projecttaskbaselineperiod`.

Para entidades hijas obtiene la cabecera relacionada (`axz_projectbaselineid`; en el alta de un periodo, la del payload) y bloquea la operación si su estado es Completed, Approved o Superseded. Una llamada sobre un periodo con `tag=axz-baseline-maintenance` no se bloquea.

## Custom API

`axz_GenerateProjectBaseline` recibe `BaselineId` y devuelve `Status` y `Message`. El plugin `GenerateProjectBaselinePlugin` realiza la misma orquestación que la generación automática tras creación.

## Pruebas

Las pruebas xUnit cubren:

- Numeración WBS y tareas huérfanas.
- Copia de proyecto, tareas, dependencias y asignaciones.
- Conservación del propietario de la cabecera.
- No regeneración de una línea base completa.
- Registro seguro de errores sin stack trace.
- Fallo al leer la cabecera.
