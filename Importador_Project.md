# Skill: Importador_Project

## Propósito

Guía completa para importar datos desde ficheros Microsoft Project (`.mpp`) a **Project Operations Core** en Dynamics 365 / Dataverse. Este skill coordina un proceso de **dos fases**:

1. **Fase 1 - Extracción y Preparación** (Actual): Leer el `.mpp` con MPPReader, generar JSON estructurado
2. **Fase 2 - Transformación e Importación** (Próxima): Transformar JSON a modelo PO, validar, importar a Dataverse

---

## Fase 1: Extracción y Preparación de Datos

### 1.1 Concepto General

**MPPReader** es una herramienta diagnóstica de lectura que:

- ✅ Lee ficheros Microsoft Project (`.mpp`) usando **MPXJ.Net 16.11.0**
- ✅ Extrae **toda la información disponible**: tareas, recursos, asignaciones, calendarios, campos personalizados, dependencias
- ✅ Valida la **integridad de datos**: verificación de costes, asignaciones, baselines
- ✅ Genera **informes estructurados** en JSON para análisis posterior
- ✅ **NO** convierte datos al modelo de Project Operations (lo hace la Fase 2)
- ✅ **NO** se conecta a Dynamics 365 / Dataverse

**Entrada**: Fichero `.mpp` de Microsoft Project Desktop

**Salida**: 
- `project-dump.json` - Volcado estructurado completo
- `project-dump.txt` - Informe de texto para análisis visual
- `custom-fields.csv` - Campos personalizados
- `dynamic-fields.csv` - Volcado diagnóstico

### 1.2 Compilar MPPReader

```powershell
# En la carpeta raíz del repositorio
cd MPPReader

# Restaurar dependencias NuGet (primera vez, puede tardar varios minutos)
dotnet restore .\MppReaderTest.sln

# Compilar
dotnet build .\MppReaderTest.sln -c Release
```

### 1.3 Ejecutar MPPReader

**Forma simple**:
```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj `
  -- "C:\Ruta\Al\Proyecto.mpp"
```

**Con carpeta de salida personalizada**:
```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj `
  -- "C:\Ruta\Al\Proyecto.mpp" "C:\Salida\MiProyecto"
```

**Con opciones avanzadas**:
```powershell
# Sin volcado dinámico (más rápido)
dotnet run --project .\MppReaderTest\MppReaderTest.csproj `
  -- "C:\Ruta\Al\Proyecto.mpp" "C:\Salida" --no-dynamic

# Incluir valores dinámicos en JSON (fichero grande)
dotnet run --project .\MppReaderTest\MppReaderTest.csproj `
  -- "C:\Ruta\Al\Proyecto.mpp" "C:\Salida" --dynamic-json

# Ver ayuda
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- --help
```

#### Parámetros

| Parámetro | Obligatorio | Descripción |
|---|:---:|---|
| `<ruta .mpp>` | ✅ | Ruta del fichero Microsoft Project (debe ser `.mpp`) |
| `<carpeta de salida>` | ❌ | Carpeta donde escribir informes (default: `output` en dir. actual) |
| `--no-dynamic` | ❌ | Desactiva volcado de campos dinámicos (acelera proceso) |
| `--dynamic-json` | ❌ | Incluye valores dinámicos en JSON (fichero puede ser muy grande) |

#### Códigos de Salida

| Código | Significado |
|---:|---|
| `0` | ✅ Éxito |
| `1` | ❌ Argumentos incorrectos |
| `2` | ❌ Fichero no encontrado |
| `3` | ❌ Error leyendo MPP (formato inválido, dañado, etc.) |
| `4` | ❌ Error escribiendo ficheros de salida |
| `5` | ❌ Error inesperado |

### 1.4 Ficheros Generados

#### `project-dump.json` ⭐ Principal
Volcado estructurado completo del proyecto. Contiene:

**Estructura raíz** (`ProjectDump`):
```json
{
  "sourceFile": "C:\\Proyecto.mpp",
  "generatedAtUtc": "2024-12-03T13:00:00Z",
  "mpxjNetVersion": "16.11.0",
  "readerUsed": "MPPReader",
  
  "project": { ... },              // Información del proyecto
  "tasks": [ { ... }, ... ],       // Tareas jerárquicas
  "dependencies": [ ... ],         // Relaciones entre tareas
  "resources": [ ... ],            // Recursos del proyecto
  "resourceAssignments": [ ... ],  // Asignaciones recurso-tarea
  "calendars": [ ... ],            // Calendarios de trabajo
  "customFieldCatalog": [ ... ],   // Catálogo de campos personalizados
  "customFieldValues": [ ... ],    // Valores de campos personalizados
  "visibleColumns": [ ... ],       // Columnas visibles en Project
  "viewTables": [ ... ],           // Tablas de vista
  "resourceRateTables": [ ... ],   // Tablas de tarifas de recursos
  "summary": { ... },              // Resumen de cantidades
  "migrationReadiness": [ ... ],   // Análisis de disposición para migración
  "warnings": [ ... ],             // Avisos de lectura
  "errors": [ ... ]                // Errores detectados
}
```

#### `project-dump.txt`
Informe de texto para análisis visual rápido. Contiene las mismas secciones que el JSON formateadas legiblemente.

#### `custom-fields.csv`
Valores de campos personalizados (Custom Fields, Extended Attributes):
```
EntityType;EntityId;EntityName;FieldType;InternalName;Alias;DataType;Value;FormattedValue
Task;1;Tarea 1;Cost3;Cost;SÁBANA;CURRENCY;1500.00;$1,500.00
Task;1;Tarea 1;Number5;Number;VAL_UDS;NUMBER;100;100
Resource;2;Recurso A;Text1;Text;DATOS;TEXT;Información;Información
```

#### `dynamic-fields.csv` (Optional)
Volcado diagnóstico de **todos** los campos legibles con valores no nulos. Genera muchas filas; solo se crea si no se usa `--no-dynamic`.

---

## 1.5 Estructura del JSON: Detalles Importantes

### Proyecto (`project`)

```json
{
  "project": {
    "properties": [
      {
        "name": "Nombre del Proyecto",
        "mpxjProperty": "ProjectName",
        "value": "Mi Proyecto",
        "formattedValue": "Mi Proyecto"
      },
      {
        "name": "Fecha Inicio",
        "mpxjProperty": "StartDate",
        "value": "2024-01-01T00:00:00",
        "formattedValue": "01/01/2024"
      },
      // ... más propiedades estándar
    ],
    "customProperties": [ ... ],        // Propiedades personalizadas
    "otherPopulatedProjectFields": [ ... ]
  }
}
```

**Campos clave del proyecto**:
- `ProjectName`, `ProjectTitle`
- `StartDate`, `FinishDate`
- `CurrentDate`, `StatusDate`
- `DefaultTaskType`, `DefaultTaskMode`
- `ProjectCurrency`, `CurrencyDigits`
- `EarningsPerformanceIndex`, `SchedulePerformanceIndex`
- `PercentComplete`, `PercentWorkComplete`

### Tareas (`tasks`)

```json
{
  "id": 1,
  "uniqueId": 1,
  "guid": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Tarea Principal",
  "wbs": "1",
  "outlineNumber": "1",
  "outlineLevel": 0,
  "parentId": null,
  "parentName": null,
  "childIds": [2, 3],
  "isProjectSummaryTask": false,
  "isSummary": true,
  "isMilestone": false,
  "isCritical": false,
  "isActive": true,
  "isInactive": false,
  "isManuallyScheduled": false,
  "taskMode": "AutoScheduled",
  "priority": 500,
  "percentComplete": 0.0,
  "percentWorkComplete": 0.0,
  
  "start": "2024-01-01T09:00:00",
  "finish": "2024-03-15T17:00:00",
  "actualStart": null,
  "actualFinish": null,
  
  "duration": {
    "value": 50.0,
    "units": "Days",
    "text": "50 días"
  },
  "durationIsEstimated": false,
  
  "work": {
    "value": 400.0,
    "units": "Hours",
    "text": "400 h"
  },
  "actualWork": {
    "value": 0.0,
    "units": "Hours",
    "text": "0 h"
  },
  
  "cost": 10000.0,
  "actualCost": 0.0,
  "remainingCost": 10000.0,
  "fixedCost": 500.0,
  "fixedCostAccrual": "Start",
  
  "constraintType": "ASAP",
  "constraintDate": null,
  "deadline": null,
  
  "calendarUniqueId": 1,
  "calendarName": "Estándar",
  "resourceNames": "Recurso A; Recurso B",
  "assignedResourceNames": ["Recurso A", "Recurso B"],
  
  "predecessorsText": "1SS",
  "successorsText": "2FF+2d",
  "notes": "Notas de la tarea",
  
  "baselines": [
    {
      "index": 0,
      "label": "Baseline",
      "cost": 10000.0,
      "start": "2024-01-01T09:00:00",
      "finish": "2024-03-15T17:00:00",
      "work": {
        "value": 400.0,
        "units": "Hours",
        "text": "400 h"
      },
      "duration": {
        "value": 50.0,
        "units": "Days",
        "text": "50 días"
      },
      "fixedCost": 500.0
    }
  ],
  
  "visibleColumnValues": {
    "SÁBANA": "1500.00",
    "FACTURACIÓN": "$2,000.00",
    "ESTADO": "En progreso"
  }
}
```

**Notas sobre Tareas**:
- Estructura jerárquica: `parentId`, `childIds`
- Líneas base (`baselines`): índice 0 = "Baseline", 1-10 = "Baseline1" a "Baseline10"
- Duraciones y trabajos: en objeto `DurationDump` con valor, unidad y texto
- Campos personalizados: en `visibleColumnValues`
- Tareas resumen: `isSummary = true`, agregan valores de subtareas

### Dependencias (`dependencies`)

```json
{
  "fromTaskId": 1,
  "fromTaskName": "Tarea 1",
  "toTaskId": 2,
  "toTaskName": "Tarea 2",
  "dependencyType": "FinishToStart",
  "lag": {
    "value": 2.0,
    "units": "Days",
    "text": "2 días"
  }
}
```

**Tipos de dependencia**:
- `FinishToStart` (FS)
- `FinishToFinish` (FF)
- `StartToStart` (SS)
- `StartToFinish` (SF)

### Recursos (`resources`)

```json
{
  "id": 1,
  "uniqueId": 1,
  "guid": "550e8400-e29b-41d4-a716-446655440001",
  "name": "Juan García",
  "abbreviation": "JG",
  "type": "Work",
  "group": "Desarrollo",
  "code": "JG001",
  "emailAddress": "juan.garcia@example.com",
  "phoneNumber": "+34 600 123 456",
  "initials": "JG",
  "cost": 10000.0,
  "work": {
    "value": 160.0,
    "units": "Hours",
    "text": "160 h"
  },
  "actualWork": {
    "value": 80.0,
    "units": "Hours",
    "text": "80 h"
  },
  "actualCost": 2000.0,
  "standardRate": {
    "amount": 50.0,
    "units": "Hour",
    "text": "$50.00/h"
  },
  "overtimeRate": {
    "amount": 75.0,
    "units": "Hour",
    "text": "$75.00/h"
  },
  "costPerUse": 10.0,
  "maxUnits": 100.0,
  "isInactive": false,
  "notes": "Senior Developer"
}
```

**Tipos de Recurso**:
- `Work` - Recursos de trabajo
- `Material` - Recursos de material
- `Cost` - Recursos de coste

**Tarifas**: Tabla de tarifas vigentes en `resourceRateTables`

### Asignaciones (`resourceAssignments`)

```json
{
  "taskId": 2,
  "taskName": "Tarea 2",
  "taskUniqueId": 2,
  "resourceId": 1,
  "resourceName": "Juan García",
  "resourceUniqueId": 1,
  "assignmentId": 1,
  "assignmentUniqueId": 1,
  "guid": "550e8400-e29b-41d4-a716-446655440002",
  "units": 50.0,
  "work": {
    "value": 80.0,
    "units": "Hours",
    "text": "80 h"
  },
  "actualWork": {
    "value": 40.0,
    "units": "Hours",
    "text": "40 h"
  },
  "remainingWork": {
    "value": 40.0,
    "units": "Hours",
    "text": "40 h"
  },
  "cost": 4000.0,
  "actualCost": 2000.0,
  "remainingCost": 2000.0,
  "costVariance": 0.0,
  "costValidation": {
    "readFromMpp": 4000.0,
    "calculatedCost": 4000.0,
    "calculatedFromWork": 80.0,
    "calculatedFromRate": 50.0,
    "costPerUseApplied": 0.0,
    "difference": 0.0,
    "differencePercent": 0.0,
    "note": "Sin desviación"
  },
  "startDate": "2024-01-02T09:00:00",
  "finishDate": "2024-01-10T17:00:00",
  "actualStartDate": null,
  "actualFinishDate": null,
  "startVariance": {
    "value": 0.0,
    "units": "Days"
  },
  "finishVariance": {
    "value": 0.0,
    "units": "Days"
  },
  "owner": false,
  "baselineWork": {
    "value": 80.0,
    "units": "Hours",
    "text": "80 h"
  },
  "baselineCost": 4000.0,
  "isNull": false,
  "isInactive": false
}
```

**Notas sobre Asignaciones**:
- `units`: % de asignación (0-100 o más)
- Validación de coste: compara coste leído vs. calculado
- Tareas sin recurso: `resourceId = null`, recurso "sin asignar"

### Calendarios (`calendars`)

```json
{
  "uniqueId": 1,
  "name": "Estándar",
  "baseCalendarUniqueId": null,
  "isBaseCalendar": true,
  "isProjectCalendar": true,
  "standardWeek": {
    "monday": "Working",
    "tuesday": "Working",
    "wednesday": "Working",
    "thursday": "Working",
    "friday": "Working",
    "saturday": "NonWorking",
    "sunday": "NonWorking"
  },
  "workWeekHours": {
    "monday": 8.0,
    "tuesday": 8.0,
    "wednesday": 8.0,
    "thursday": 8.0,
    "friday": 8.0,
    "saturday": 0.0,
    "sunday": 0.0
  },
  "workDayStartTime": "09:00:00",
  "workDayEndTime": "17:00:00",
  "hoursPerDay": 8.0,
  "hoursPerWeek": 40.0,
  "hoursPerMonth": 160.0
}
```

### Campos Personalizados (`customFieldCatalog`, `customFieldDefinitions`, `customFieldValues`)

**Catálogo** (descubrimiento):
```json
{
  "fieldType": "Cost3",
  "internalName": "Cost",
  "alias": "SÁBANA",
  "entity": "Task",
  "dataType": "CURRENCY",
  "dotNetType": "Double",
  "isEnterpriseCustomField": false,
  "aliasSources": ["CustomFields", "TableColumns"]
}
```

**Definiciones**:
```json
{
  "fieldType": "Cost3",
  "entity": "Task",
  "alias": "SÁBANA",
  "dataType": "CURRENCY",
  "lookupTable": null,
  "formula": null,
  "isCalculated": null
}
```

**Valores**:
```json
{
  "entityType": "Task",
  "entityId": 1,
  "entityName": "Tarea 1",
  "fieldType": "Cost3",
  "internalName": "Cost",
  "alias": "SÁBANA",
  "value": 1500.0,
  "formattedValue": "$1,500.00"
}
```

### Columnas Visibles (`visibleColumns`)

Análisis de **qué columnas verías en Microsoft Project** y cómo se resuelven:

```json
{
  "displayName": "SÁBANA",
  "isCustomColumn": true,
  "mpxjProperty": null,
  "fieldType": "Cost3",
  "underlyingField": "Cost",
  "dataType": "CURRENCY",
  "entity": "Task",
  "aliasSource": "CustomFields, TableColumns",
  "formula": null,
  "lookupTable": null,
  "resolved": true,
  "tasksWithValue": 15,
  "tasksWithNonZeroValue": 12,
  "projectSummaryTaskValue": "$18,500.00",
  "projectSummaryTaskHasNonZeroValue": true,
  "foundInViewTables": ["Gantt Chart", "Detail Gantt"],
  "observation": null
}
```

### Resumen (`summary`)

Estadísticas de contenido:
```json
{
  "tasks": 25,
  "projectSummaryTaskPresent": true,
  "summaryTasks": 3,
  "milestones": 5,
  "resources": 10,
  "workResources": 8,
  "materialResources": 1,
  "costResources": 1,
  "resourceAssignments": 42,
  "calendars": 2,
  "customFieldDefinitions": 8,
  "customFieldValues": 156,
  "tasksCostNonEmpty": 15,
  "totalTaskCostAllTasks": 125000.0,
  "totalTaskCostNonSummaryTasks": 100000.0,
  "warnings": 2,
  "errors": 0
}
```

### Disposición para Migración (`migrationReadiness`)

Análisis automático de qué datos **se leyeron correctamente**:

```json
{
  "item": "Task Baselines",
  "status": "YES",
  "reason": "ValuesRetrieved",
  "count": 125,
  "observation": "Se leyeron 125 valores de baselines en 5 tareas"
}
```

Estados:
- ✅ **YES** - Dato se leyó correctamente
- ⚠️ **PARTIAL** - Se leyó para parte de los elementos
- ❌ **NO** - No se pudo leer

Razones:
- `ValuesRetrieved` - Éxito, valores presentes
- `DefinitionFoundWithoutValues` - Definición existe pero sin datos
- `DefinitionNotFound` - Campo no existe en fichero
- `ApiNotAvailable` - MPXJ no expone ese dato
- `ReadError` - Error durante lectura
- `NotPresentInFile` - No presente en este fichero

---

## 1.6 Validaciones y Limitaciones

### ✅ Validaciones Realizadas

- **Formato fichero**: Debe ser `.mpp` válido
- **Lectura**: Acceso, formato no dañado
- **Integridad de Costes**: Coste leído vs. coste calculado (trabajo × tarifa)
- **Coherencia Jerárquica**: Verificación padre-hijo
- **Duración vs. Trabajo**: Consistencia

### ⚠️ Limitaciones Conocidas (MPXJ.Net 16.11.0)

| Limitación | Impacto | Workaround |
|---|---|---|
| Fórmulas no se leen | Campos calculados = valores estáticos | Leer en Fase 2 desde Dataverse |
| Algunos campos `Enterprise*` no accesibles | Pérdida de metadatos empresariales | Usar valores de `CustomFields` |
| Calendarios: solo `UniqueID` | No hay ID independiente | Usar `UniqueID` como clave |
| "Tipo de duración" no existe | Se exponen unidades + `Estimated` | Reconstruir si necesario |
| Cero vs. vacío en números | 0 = sin valor | Revisar en Dataverse |
| Asignaciones sin recurso = `resourceId: null` | Detectables pero especiales | Tratar como "sin asignar" |

### 📋 Situaciones Especiales

**Tareas Resumen**:
- Agregan valores de subtareas automáticamente
- Sumar todas las tareas **duplica** importes
- El JSON informa sumas **solo de tareas no resumen** para evitar esto

**Baselines**:
- Índice 0 = "Baseline" (Línea Base)
- Índices 1-10 = "Baseline1" a "Baseline10"
- Pueden estar vacías

**Volcado Dinámico**:
- Puede generar **cientos de miles de registros**
- Por defecto: en `dynamic-fields.csv`
- Opcional: incluir en JSON con `--dynamic-json` (fichero muy grande)

---

## 1.7 Checklist: Fase 1 Completada

Cuando tengas el `project-dump.json` generado:

- [ ] Verificar que el código de salida es 0 (éxito)
- [ ] Revisar la sección `migrationReadiness` - ¿Qué datos NO se leyeron? (`NO`)
- [ ] Si hay `Errors`: revisar y resolver antes de continuar
- [ ] Si hay `Warnings`: evaluar impacto en Fase 2
- [ ] Validar `summary`: ¿Número de tareas, recursos, etc. coincide con Project Desktop?
- [ ] Revisar algunos valores en `visibleColumns` - ¿Se resolvieron los campos personalizados?
- [ ] Crear copia de seguridad del `project-dump.json`

---

## Fase 2: Transformación e Importación (Próxima)

Cuando completes la **Fase 1**, la **Fase 2** incluirá:

### 2.1 Transformación JSON → Modelo PO
- Mapeo: Tareas MPP → `msdyn_project`, `msdyn_projecttask`
- Mapeo: Recursos MPP → `msdyn_projectteammember`, `msdyn_resourcerequirement`
- Mapeo: Asignaciones MPP → `msdyn_projecttaskassignment`
- Validación de reglas de negocio PO

### 2.2 Validación Previa
- Integridad de datos transformados
- Cumplimiento de restricciones PO
- Detección de conflictos (duplicados, referencias faltantes)

### 2.3 Importación a Dataverse
- Creación de registros via **SDK Dataverse**
- Gestión de transacciones
- Reintentos en caso de fallo
- Reporte de resultados

### 2.4 Post-Importación
- Validación en Dataverse
- Recálculos de PO
- Generación de timeline
- Verificación de integridad

---

## Referencias

| Documento | Propósito |
|---|---|
| [PROCESO-MPPREADER.md](./MPPReader/PROCESO-MPPREADER.md) | Detalles técnicos de MPPReader |
| [MPPReader/README.md](./MPPReader/README.md) | Referencia de versiones y componentes |
| [ProjectInspector.cs](./MPPReader/MppReaderTest/ProjectInspector.cs) | Lógica de extracción |
| [Models/ProjectDump.cs](./MPPReader/MppReaderTest/Models/ProjectDump.cs) | Estructura JSON |

---

## Próximos Pasos

✅ **Fase 1 completada**: Tienes el `project-dump.json` con todos los datos

➡️ **Fase 2 (siguiente skill)**: Transformación e importación a Project Operations Core

**Cuando estés listo**, solicita el skill para la **Fase 2** con:
```
Implementar importación de JSON a Project Operations Core - Fase 2
```

---

**Versión**: 1.0  
**Última actualización**: 2026-12-03  
**Estado**: Fase 1 - Extracción y Preparación
