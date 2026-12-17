# Arquitectura técnica

## 1. Pipeline de migración

### MPPReader

`MPPReader/MppReaderTest` es una utilidad de línea de comandos basada en MPXJ.Net. Lee un `.mpp`, inspecciona proyecto, tareas, dependencias, recursos, asignaciones, calendarios, campos personalizados y datos timephased, y genera `project-dump.json`, informes de consola, texto y CSV.

La salida estructurada se valida después contra `project-dump.schema.json`. Este componente no modifica Dataverse.

### ProjectOpsExcelImporter

`ProjectOpsExcelImporter/ProjectOpsExcelImporter` consume el JSON producido por MPPReader y realiza la importación por fases:

1. Validación del JSON.
2. Resolución de calendario base y `Calendar Template`.
3. Creación o reutilización del proyecto.
4. Creación del calendario del proyecto y excepciones.
5. Creación de tareas.
6. Creación de dependencias.
7. Creación de miembros del equipo y asignaciones.
8. Actualización de esfuerzo y porcentaje de avance.

Tareas, dependencias y asignaciones se crean con las APIs de programación de Project Operations, no con operaciones CRUD directas sobre sus entidades. El cliente conserva estado parcial para reanudar o comprobar una ejecución.

### ResourceCalendarViewer

Es un control PCF que recibe un `resourceId` y consulta Dataverse. Normaliza las reglas de calendario a eventos de día, semana y cronología. Presenta vistas mes, semana y timeline, métricas y advertencias de datos. Implementa React con Fluent UI y RRule.

## 2. Líneas base

### Dominio independiente

El proyecto `ProjectOpsMultipleBaseLines.Domain` contiene la lógica reusable y no depende de SDK de Dataverse:

- `ProjectBaselineService`: orquesta lectura, WBS, snapshots y finalización.
- `WbsBuilder`: construye códigos WBS jerárquicos.
- `BaselineStatus`: estados y regla de inmutabilidad.
- `ScheduleModels`: contratos de proyecto, tareas, dependencias, asignaciones y equipo.

El ensamblado principal del plug-in importa los fuentes del dominio mediante enlace de compilación y además añade las implementaciones Dataverse:

- `DataverseScheduleReader`: consulta Project Operations.
- `DataverseBaselineRepository`: crea y elimina snapshots en Dataverse.
- `ProjectBaselineCreatePlugin`: generación posterior a la creación.
- `GenerateProjectBaselinePlugin`: Custom API de regeneración.
- `ProjectBaselinePreCreatePlugin`: validación y numeración previa a la creación.
- `BaselineImmutabilityPlugin`: bloqueo de cabecera, tareas, dependencias, asignaciones y periodos mensuales cuando la línea base está Completed, Approved o Superseded. Un periodo pasa si la llamada lleva `tag=axz-baseline-maintenance`.

## 3. Entidades de línea base

| Entidad | Propósito |
|---|---|
| `axz_projectbaseline` | Cabecera, estado, proyecto, métricas, número y error. |
| `axz_projecttaskbaseline` | Fotografía de tarea: fechas, esfuerzo, porcentaje, costes y WBS. |
| `axz_projecttaskdependencybaseline` | Fotografía de dependencia y referencia a tareas originales/snapshots. |
| `axz_resourceassignmentbaseline` | Fotografía de asignación, recurso, miembro de equipo y rol. |
| `axz_projecttaskbaselineperiod` | Reparto mensual de esfuerzo y coste de una tarea de la línea base. |

Las relaciones unen las entidades con proyecto, tarea original, snapshot padre, recurso, miembro de equipo y moneda.

## 4. Estados

| Estado | Valor | Comportamiento |
|---|---:|---|
| Creating | 1 | Permitida generación inicial. |
| Completed | 2 | Snapshot completo e inmutable. |
| Failed | 3 | Permitida una nueva generación/reintento. |
| Approved | 4 | Inmutable. |
| Superseded | 5 | Inmutable. |

## 5. Soluciones

- `solutions/ProjectOps_MultipleBaseLines`: solución Dataverse completa de líneas base.
- `solutions/ProjectOps_MultipleBaseLinesRibbon`: acciones y elementos de cinta asociados.

Los XML exportados son una representación de los componentes de la solución y no sustituyen el control de la instancia fuente.
