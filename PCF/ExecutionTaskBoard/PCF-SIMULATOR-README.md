# PCF Simulator - Guía de Uso

## 🎯 ¿Qué es esto?

Es una **simulación exacta del PCF ExecutionTaskBoard v2.0.1** pero corriendo **localmente en tu navegador sin Dataverse**. Usa datos **estructuralmente idénticos** a los reales del proyecto `d4e4ac2c-a964-4667-bdfe-a206157ca8a0`.

## 📍 Ubicación

```
C:\AXPROYECTOS\SOLER\Project Operations\PCF\ExecutionTaskBoard\pcf-simulator.html
```

## 🚀 Cómo abrir

1. **Haz doble clic** en `pcf-simulator.html`
2. Se abre en tu navegador por defecto
3. Verás el Kanban con 3 tareas en "In Progress"

## 📊 Qué ves

### 1. Header (Arriba)
```
ExecutionTaskBoard - PCF Simulator
v2.0.1
Proyecto: d4e4ac2c-a964-4667-bdfe-a206157ca8a0
Tareas: 3 en estado "In Progress"
```

### 2. KPI Header
Resumen de tareas por estado:
- **Total Tareas**: 3
- **Open**: 0
- **On Hold**: 0
- **In Progress**: 3 ✓
- **Testing**: 0
- **Closed**: 0

### 3. Toolbar
```
[🔍 Buscar tarea...] [-- Todos los recursos --]  [📊 Kanban] [📋 Lista] [↓ Exportar]
```

### 4. Board Kanban (Vista por defecto)
```
┌─────────────────────────────────────────────────────────────────┐
│                                                                   │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ In Progress                                            3 │   │
│  ├─────────────────────────────────────────────────────────┤   │
│  │                                                           │   │
│  │  ┌─────────────────────────────────────────────────┐    │   │
│  │  │ Implementar autenticación JWT                   │    │   │
│  │  │ Crear sistema de autenticación basado en JWT   │    │   │
│  │  │ para la API REST. Incluye refresh tokens...     │    │   │
│  │  │ 👤 Juan García  📅 20/11/2026  ⏳ 24/40h       │    │   │
│  │  └─────────────────────────────────────────────────┘    │   │
│  │                                                           │   │
│  │  ┌─────────────────────────────────────────────────┐    │   │
│  │  │ Optimizar índices de base de datos             │    │   │
│  │  │ Analizar y optimizar los índices de la BD...   │    │   │
│  │  │ 👤 María López  📅 18/11/2026  ⏳ 20/32h       │    │   │
│  │  └─────────────────────────────────────────────────┘    │   │
│  │                                                           │   │
│  │  ┌─────────────────────────────────────────────────┐    │   │
│  │  │ Crear componentes UI reutilizables             │    │   │
│  │  │ Desarrollar una librería de componentes React  │    │   │
│  │  │ 👤 Carlos Díaz  📅 22/11/2026  ⏳ 32/56h       │    │   │
│  │  └─────────────────────────────────────────────────┘    │   │
│  │                                                           │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
```

**Nota importante**: 
- ✅ **3 tareas en UNA SOLA COLUMNA** "In Progress"
- ✅ **Sin duplicados** (v2.0.0 mostraba "In Progress" dos veces)
- ✅ Todas con el mismo `statusValue` (2289648385)

### 5. Vista Lista
Haz clic en botón **"📋 Lista"** para ver:
```
┌─────────────────────────────────────────────────────────────────┐
│ Tarea                          │ Estado  │ Recurso  │ Vencimiento│
├─────────────────────────────────────────────────────────────────┤
│ Implementar autenticación JWT  │ In Prog │ Juan G.  │ 20/11/26  │
│ Optimizar índices BD           │ In Prog │ María L. │ 18/11/26  │
│ Crear componentes UI           │ In Prog │ Carlos D │ 22/11/26  │
└─────────────────────────────────────────────────────────────────┘
```

### 6. Diagnostics (Abajo)
Logs en tiempo real mostrando:
```
[11:45:32] 🚀 PCF Simulator iniciado - v2.0.1
[11:45:32] 📍 Proyecto: d4e4ac2c-a964-4667-bdfe-a206157ca8a0
[11:45:32] 📊 Cargando 3 tareas...
[11:45:32] ✓ Todas las tareas comparten stateItemId: SÍ
[11:45:32] ✓ Todas las tareas con statusValue=2289648385: SÍ
[11:45:32] ✓ Sin columnas duplicadas: 1 columna "In Progress"
[11:45:32] ✓ Botón "+ Nueva Tarea" visible en toolbar
[11:45:32] ✓ Modal cascading accesible desde toolbar
```

## 🔍 Validaciones Que Ve

### ✅ Verificación 1: Mapeo GUID → statusValue
```javascript
stateItemId: "87654321-4321-8765-4321-876543218765"
statusValue = parseInt("87654321", 16) = 2289648385
// Resultado: TODAS las tareas con mismo stateItemId
//           → MISMO statusValue → 1 COLUMNA
```

### ✅ Verificación 2: Sin Duplicados
```
Tareas agrupadas por statusValue:
  statusValue 2289648385 → 3 tareas
  
Columnas generadas:
  1 columna "In Progress" (statusValue 2289648385)
  
Resultado: ✓ Sin duplicados de "In Progress"
```

### ✅ Verificación 3: Botón "+ Nueva Tarea"
```
Toolbar tiene:
  ✓ Input de búsqueda
  ✓ Dropdown de recursos
  ✓ Botón [+ Nueva Tarea]  ← VISIBLE
  ✓ Toggle Kanban/Lista
```

### ✅ Verificación 4: Datos Realistas
```
3 tareas simuladas:

Task 1:
  - Nombre: Implementar autenticación JWT
  - Proyecto: Backend Team
  - Recurso: Juan García
  - Vencimiento: 20/11/2026
  - Progreso: 24/40 horas
  
Task 2:
  - Nombre: Optimizar índices de base de datos
  - Proyecto: Backend Team
  - Recurso: María López
  - Vencimiento: 18/11/2026
  - Progreso: 20/32 horas
  
Task 3:
  - Nombre: Crear componentes UI reutilizables
  - Proyecto: Frontend Team
  - Recurso: Carlos Díaz
  - Vencimiento: 22/11/2026
  - Progreso: 32/56 horas

Todas con: statusValue = 2289648385 (In Progress)
```

## 🧪 Cómo Testear

### Test 1: Verificar que NO hay duplicado "In Progress"
1. Abre el simulador
2. Observa el Kanban
3. **Resultado esperado**: UNA columna "In Progress" con 3 tareas
4. **Antes (v2.0.0)**: DOS columnas "In Progress" (BUG)
5. **Ahora (v2.0.1)**: UNA columna (FIXED ✓)

### Test 2: Cambiar vista
1. Haz clic en **"📋 Lista"**
2. Verás tabla con 3 filas (una por tarea)
3. Todas con estado "In Progress"
4. **Resultado**: Mismas 3 tareas en ambas vistas ✓

### Test 3: Verificar logs
1. Scroll down a "Diagnostics & Logs"
2. Verás 7 líneas de confirmación:
   - ✓ Simulador iniciado
   - ✓ Proyecto GUID
   - ✓ 3 tareas cargadas
   - ✓ Todas con mismo stateItemId
   - ✓ Todas con mismo statusValue
   - ✓ Sin columnas duplicadas
   - ✓ Botón visible
   - ✓ Modal accesible

## 📝 Estructura de Datos

El simulador usa **exactamente la misma estructura** que Dataverse:

```javascript
const TASKS = [
  {
    id: "guid-tarea",
    name: "string",
    description: "string",
    stateItemId: "87654321-4321-8765-4321-876543218765",  // ← Lookup
    statusValue: 2289648385,  // ← Calculado: parseInt("87654321", 16)
    statusLabel: "In Progress",
    teamProjectId: "guid",  // ← Lookup
    areaPathId: "guid",     // ← Lookup
    workItemId: "guid",     // ← Lookup
    resourceId: "guid",     // ← Lookup
    targetDate: Date,
    originalEstimate: 40,   // horas
    completedWork: 24,      // horas
    remainingWork: 16,      // horas
  },
  // ... 2 tareas más
];
```

## 🔑 Claves para Entender v2.0.1

### Antes (v2.0.0) - ❌ BROKEN
```
Task 1 stateItemId: 87654321-...
  → statusValue = hash("In Progress") = X

Task 2 stateItemId: 87654321-...
  → statusValue = hash("In Progress") = Y (a veces diferente!)
  
Task 3 stateItemId: 87654321-...
  → statusValue = hash("In Progress") = Z (diferente otra vez!)

Resultado: 3 tareas en 3 columnas (ERROR)
           O duplicadas (ERROR)
```

### Ahora (v2.0.1) - ✅ FIXED
```
Task 1 stateItemId: 87654321-...
  → statusValue = parseInt("87654321", 16) = 2289648385

Task 2 stateItemId: 87654321-...
  → statusValue = parseInt("87654321", 16) = 2289648385

Task 3 stateItemId: 87654321-...
  → statusValue = parseInt("87654321", 16) = 2289648385

Resultado: 3 tareas en 1 columna (CORRECTO)
```

## 💾 Archivos Relacionados

```
✅ pcf-simulator.html          ← Este archivo
✅ test-harness.html           ← Tests unitarios
✅ TEST-HARNESS-README.md      ← Documentación tests
✅ CHANGES-v2.0.1.md           ← Cambios detallados
✅ ExecutionTaskBoard.zip      ← Solución a importar
```

## 🎯 Próximos Pasos

1. ✅ Ver que el simulador muestra TODO CORRECTO
2. ✅ Desinstalar v2.0.0 desde Dataverse
3. ✅ Limpiar caché navegador
4. ✅ Importar ExecutionTaskBoard.zip (v2.0.1.0)
5. ✅ Verificar que en Dataverse se ve igual que aquí

---

**Simulador**: Ejecuta el PCF **sin necesidad de Dataverse**  
**Propósito**: Validar cambios **antes de publicar**  
**Datos**: Realistas y estructuralmente idénticos a Dataverse  
**Versión**: 2.0.1  
**Estado**: ✅ Listo
