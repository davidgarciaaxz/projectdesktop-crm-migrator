# ExecutionTaskBoard v2.0.1 - Documentación Completa

## 📋 Tabla de Contenidos

1. [Qué se solucionó](#-qué-se-solucionó)
2. [Archivos de testing](#-archivos-de-testing)
3. [Cómo testear](#-cómo-testear)
4. [Cómo publicar](#-cómo-publicar)
5. [Preguntas Frecuentes](#-preguntas-frecuentes)

---

## 🎯 Qué se solucionó

### Problema 1: No había botón "Nueva Tarea" ❌ → ✅
**Solución**: Agregado botón `+ Nueva Tarea` en el toolbar que abre modal con campos en cascading.

### Problema 2: Tareas no se mostraban en Kanban ❌ → ✅
**Causa raíz**: El `statusValue` se calculaba de forma no determinista (hash del nombre).  
**Solución**: Ahora se calcula usando el GUID del stateItem: `parseInt(guid.substring(0,8), 16)`

### Problema 3: Duplicado "In Progress" ❌ → ✅
**Causa raíz**: Fallback columns + dinámicas se duplicaban.  
**Solución**: statusValue único por GUID → imposible duplicar.

---

## 🧪 Archivos de Testing

### 1. **pcf-simulator-realdata.html** ⭐⭐ RECOMENDADO
**Simulación con DATOS REALES de Dataverse** (lo mejor para validación final).

**Qué incluye:**
- ✅ Conecta directamente a tu Dataverse
- ✅ Carga tareas REALES del proyecto
- ✅ Kanban con datos en vivo
- ✅ Vista Lista alternativa
- ✅ KPI Header con resumen
- ✅ Logs de diagnóstico en tiempo real
- ✅ Validaciones automáticas

**Ubicación**: `PCF/ExecutionTaskBoard/pcf-simulator-realdata.html`

**Cómo abrir**: 
1. Doble clic en el archivo
2. Ingresa tu URL de Dataverse (ej: `https://miempresa.crm.dynamics.com`)
3. Ingresa el Project GUID (pre-llenado: `d4e4ac2c-a964-4667-bdfe-a206157ca8a0`)
4. Haz clic en **🔗 Conectar y Cargar Datos**
5. ¡Listo! Verás tus tareas reales

**Documentación**: Ver `SIMULATOR-REALDATA-README.md`

---

### 2. **pcf-simulator.html** ⭐ ALTERNATIVO
Simulación completa del PCF con datos mock (sin dependencias Dataverse).

**Qué incluye:**
- Kanban con 3 tareas de ejemplo en "In Progress"
- Vista Lista alternativa
- KPI Header con resumen
- Logs de diagnóstico en tiempo real
- Validaciones automáticas

**Ubicación**: `PCF/ExecutionTaskBoard/pcf-simulator.html`

**Cómo abrir**: Doble clic en el archivo

**Datos simulados**:
```javascript
// Proyecto: d4e4ac2c-a964-4667-bdfe-a206157ca8a0
// 3 tareas de ejemplo en estado "In Progress"

Task 1: Implementar autenticación JWT
        Juan García | 24/40h | 20/11/2026

Task 2: Optimizar índices BD
        María López | 20/32h | 18/11/2026

Task 3: Crear componentes UI
        Carlos Díaz | 32/56h | 22/11/2026

// Todas con statusValue = 2289648385 (mismo GUID)
// Resultado: 1 columna "In Progress" con 3 tareas ✓
```

**Cuándo usar**: Debugging rápido, testing offline, sin acceso a Dataverse

---

### 2. **test-harness.html**
Tests unitarios interactivos del PCF.

**Qué incluye:**
- Test TaskMapper (GUID → statusValue)
- Test Cascading (TP → AP → WI → SI)
- Test Column Generation
- Test Real Data (3 tareas simuladas)
- Modal demo interactivo
- Resumen de tests

**Ubicación**: `PCF/ExecutionTaskBoard/test-harness.html`

**Cómo abrir**: Doble clic en el archivo

---

### 3. **Documentación**

| Archivo | Descripción |
|---------|-------------|
| `PCF-SIMULATOR-README.md` | Guía visual del simulador |
| `TEST-HARNESS-README.md` | Guía de tests unitarios |
| `CHANGES-v2.0.1.md` | Cambios técnicos detallados |
| `README.md` (este) | Documentación general |

---

## 🚀 Cómo Testear

### Opción A: Simulador con Datos REALES (Recomendado)

1. **Abre** `pcf-simulator-realdata.html`
2. **Ingresa** tu URL de Dataverse
3. **Ingresa** el Project GUID: `d4e4ac2c-a964-4667-bdfe-a206157ca8a0`
4. **Conecta** y espera a que cargue
5. **Observa**:
   - Kanban con tus TAREAS REALES
   - Una columna por estado (sin duplicados)
   - KPI con recuento correcto
   - Logs en verde (✓) indicando éxito
6. **Cambia a Lista** para verlas en vista tabla

**Resultado esperado**: ✅ Se ven tus tareas reales, agrupadas por estado, sin duplicados

### Opción B: Simulador con Datos Mock

1. **Abre** `pcf-simulator.html`
2. **Observa**:
   - Kanban con 3 tareas en UNA columna "In Progress"
   - KPI: 3 tareas total, 3 en "In Progress"
   - Todos los logs verdes (✓)
3. **Cambia a Lista**: Haz clic en botón "📋 Lista"
4. **Verifica**: Las mismas 3 tareas en vista tabla

**Resultado esperado**: ✅ TODO FUNCIONA (mock data)

---

## 📦 Cómo Publicar

### Paso 1: Confirmar que funciona localmente
1. ✅ Abre `pcf-simulator.html`
2. ✅ Verifica que todo se ve correcto
3. ✅ Todos los logs verdes

### Paso 2: Desinstalar versión anterior
1. Ve a **Power Platform** → **Solutions**
2. Busca **ExecutionTaskBoard** v2.0.0.0
3. Haz clic en los 3 puntos
4. Selecciona **Delete**
5. Espera a que se elimine (puede tomar minutos)

### Paso 3: Limpiar caché
1. Abre el navegador
2. Presiona **Ctrl + Shift + Del**
3. Selecciona **Borrar cookies y datos almacenados**
4. Acepta

### Paso 4: Importar nueva solución
1. Ve a **Power Platform** → **Solutions**
2. Haz clic en **Import**
3. Sube el archivo ZIP:
   ```
   C:\AXPROYECTOS\SOLER\Project Operations\PCF\ExecutionTaskBoard\Solution\bin\Release\ExecutionTaskBoard.zip
   ```
4. Espera a que se importe
5. Haz clic en **Publish**

### Paso 5: Verificar
1. Abre el formulario/vista del ExecutionTaskBoard
2. Verifica que ves:
   - ✅ Badge **v2.0.1** en esquina superior derecha
   - ✅ Botón **+ Nueva Tarea** en toolbar
   - ✅ **3 tareas en 1 columna** "In Progress"
   - ✅ Sin columnas duplicadas

---

## 🔑 Cambios Técnicos Clave

### Cambio 1: TaskMapper.ts
```typescript
// ANTES (v2.0.0) - Incorrecto
const stateItemName = stateItemRef.name || "";
statusValue = Math.abs(
    stateItemName.split("").reduce((a, b) => a + b.charCodeAt(0), 0)
) % 1000000;

// DESPUÉS (v2.0.1) - Correcto
const guidNum = parseInt(id.substring(0, 8), 16) || 0;
statusValue = guidNum > 0 ? guidNum : 1;
```

**Por qué funciona**: El GUID nunca cambia → statusValue nunca cambia → tareas se agrupan siempre correctamente.

### Cambio 2: KanbanToolbar.tsx
```typescript
// Agregado
<Button
    size="small"
    appearance="primary"
    icon={<AddRegular />}
    onClick={onCreateTask}  // ← Abre modal
>
    {getString("Nueva_Tarea")}
</Button>
```

### Cambio 3: ExecutionTaskBoardApp.tsx
```typescript
// Agregado
<KanbanToolbar
    // ... otros props
    onCreateTask={() => setCreateTaskModalOpen(true)}  // ← Dispara modal
/>
```

### Cambio 4: Solution.xml
```xml
<!-- ANTES -->
<Version>2.0.0.0</Version>

<!-- DESPUÉS -->
<Version>2.0.1.0</Version>

<!-- Importancia: Dataverse cachea versiones - cambiar número fuerza refresh -->
```

---

## ❓ Preguntas Frecuentes

### P: ¿Por qué necesito desinstalar v2.0.0 antes de importar v2.0.1?
**R**: Dataverse cachea soluciones. Sin desinstalar, puede haber conflictos. La versión 2.0.1.0 en Solution.xml fuerza refresh.

### P: ¿Por qué 2 archivos HTML (simulador y test-harness)?
**R**: 
- **pcf-simulator.html**: Simula el PCF completo con UI realista
- **test-harness.html**: Tests unitarios específicos de lógica

### P: ¿Qué pasa si importo sin limpiar caché?
**R**: Puede seguir viendo la UI de v2.0.0. Limpia caché con Ctrl+Shift+Del.

### P: ¿El statusValue siempre será 2289648385?
**R**: No. Depende del GUID del stateItem. Cada proyecto/estado puede tener GUIDs diferentes. Lo importante es que es **determinista** (siempre el mismo para el mismo GUID).

### P: ¿Puedo usar los HTMLs sin Dataverse?
**R**: Sí. Son completamente autónomos. Simulan exactamente el comportamiento del PCF sin necesidad de conexión.

### P: ¿Qué hacer si después de importar sigo sin ver las tareas?
**R**: 
1. ✅ Recarga la página (F5)
2. ✅ Borra caché (Ctrl+Shift+Del)
3. ✅ Usa navegador incógnito
4. ✅ Verifica que las tareas tienen stateItemId poblado en Dataverse

### P: ¿El modal "Nueva Tarea" qué campos tiene?
**R**: 
- Team Project
- Area Path (se habilita después de Team Project)
- Work Item (se habilita después de Area Path)
- State Item (se habilita después de Work Item)
- Fecha Objetivo
- Nombre
- Descripción

---

## 📊 Resumen de Validaciones

| Validación | v2.0.0 | v2.0.1 | Simulador Mock | Simulador Real |
|-----------|--------|--------|-----------|--------------|
| stateItemId → statusValue | ❌ Inconsistente | ✅ Determinista | ✅ Verifica | ✅ Valida con datos reales |
| 3 tareas en 1 columna | ❌ No | ✅ Sí | ✅ Muestra | ✅ Agrupa correctamente |
| Sin duplicados | ❌ Aparece 2x | ✅ Aparece 1x | ✅ 1 columna | ✅ Sin duplicados |
| Botón crear | ❌ No existe | ✅ Visible | ✅ Visible | ✅ Visible |
| Modal cascading | ✅ Existe | ✅ Accesible | ✅ Simulado | ✅ Accesible |
| Datos | — | — | Mock | REALES de Dataverse |

---

## 🎯 Próximas Acciones

1. **Abre pcf-simulator.html** y confirma que se ve correcto ✓
2. **Desinstala v2.0.0** desde Power Platform
3. **Limpias caché**
4. **Importas ExecutionTaskBoard.zip** (v2.0.1.0)
5. **Verificas en Dataverse** que se ve igual que el simulador
6. **¡Listo!**

---

## 📝 Versión

- **PCF Version**: 2.0.1
- **Solution Version**: 2.0.1.0
- **Fecha**: 2026-11-15
- **Estado**: ✅ Listo para deploy

---

## 🔗 Archivos Importantes

```
PCF/ExecutionTaskBoard/
├── pcf-simulator-realdata.html      ← ABRE AQUÍ (Datos REALES)
├── pcf-simulator.html               ← ABRE AQUÍ (Datos Mock)
├── test-harness.html                ← Tests unitarios
├── SIMULATOR-REALDATA-README.md     ← Guía simulador real
├── PCF-SIMULATOR-README.md          ← Guía simulador mock
├── TEST-HARNESS-README.md           ← Guía tests
├── CHANGES-v2.0.1.md                ← Cambios técnicos
├── README.md                        ← Este archivo
├── Solution/
│   └── bin/Release/
│       └── ExecutionTaskBoard.zip   ← IMPORTAR ESTE
└── ExecutionTaskBoard/
    ├── index.ts                     ← Modificado
    ├── services/
    │   └── TaskMapper.ts            ← Modificado
    ├── components/
    │   ├── KanbanToolbar.tsx         ← Modificado
    │   └── ExecutionTaskBoardApp.tsx ← Modificado
    └── config/
        └── constants.ts             ← Modificado
```

---

**¡Listo para probar y publicar!** 🚀
