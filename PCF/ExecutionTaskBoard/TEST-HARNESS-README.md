# ExecutionTaskBoard v2.0.1 - Test Harness Local

## 🧪 Test Harness HTML

Este archivo permite **probar completamente el comportamiento del PCF sin publicar a Dataverse**.

### Ubicación
```
C:\AXPROYECTOS\SOLER\Project Operations\PCF\ExecutionTaskBoard\test-harness.html
```

### Cómo usar

1. **Abre el archivo** en tu navegador (haz doble clic o click derecho → Abrir con navegador)
2. **Verás 4 secciones de tests**:
   - ✅ TaskMapper: Verifica que stateItemId se convierte a statusValue consistente
   - ✅ Modal Cascading: Prueba la lógica secuencial de campos
   - ✅ Column Generation: Verifica que NO hay columnas duplicadas
   - ✅ Real Data: Simula tus 3 tareas In Progress

3. **Interactúa con el Modal Demo**:
   - Selecciona un Team Project
   - Se habilita Area Path automáticamente
   - Selecciona Area Path
   - Se habilita Work Item automáticamente
   - Selecciona Work Item
   - Se habilita State Item automáticamente
   - Selecciona State Item
   - Se habilita botón "Crear Tarea"

### Qué se prueba

#### Test 1: TaskMapper
- ✓ GUID se convierte a número único estable
- ✓ 2 tareas con mismo stateItemId → mismo statusValue (se agrupan)
- ✓ 2 tareas con diferente stateItemId → diferente statusValue (columnas diferentes)

#### Test 2: Cascading
- ✓ Area Path deshabilitado sin Team Project
- ✓ Area Path habilitado con Team Project
- ✓ Work Item deshabilitado sin Area Path
- ✓ State Item deshabilitado sin Work Item
- ✓ Botón crear deshabilitado hasta llenar todos los campos

#### Test 3: Columns
- ✓ Se genera 1 columna dinámica por stateItem único
- ✓ Sin columnas duplicadas

#### Test 4: Real Data
- ✓ 3 tareas simuladas todas con mismo stateItemId
- ✓ Todas aparecen en la MISMA columna "In Progress"
- ✓ Sin duplicados de columnas

### Qué significa cada resultado

**✓ PASS** (verde) = El test pasó correctamente  
**✗ FAIL** (rojo) = El test falló - revisar detalles  
**ℹ INFO** (azul) = Información del test

### Flujo esperado en el modal

```
1. Selecciona Team Project
   ↓
2. Area Path se habilita (es solo para esta TP)
   ↓
3. Selecciona Area Path
   ↓
4. Work Item se habilita (es solo para esta AP)
   ↓
5. Selecciona Work Item
   ↓
6. State Item se habilita (es solo para este WI)
   ↓
7. Botón "Crear Tarea" se habilita
   ↓
8. Click → Tarea creada exitosamente
```

### Test con datos reales

El test harness simula datos como estos:

```javascript
// Proyecto: d4e4ac2c-a964-4667-bdfe-a206157ca8a0
// 3 tareas en estado "In Progress":

Task 1: Implement Feature
Task 2: Review Code
Task 3: Testing

// Todos tienen:
stateItemId: 87654321-4321-8765-4321-876543218765 (ej)
statusValue: 2289648385 (resultado de parseInt("87654321", 16))
statusLabel: "In Progress"

// RESULTADO: 1 columna "In Progress" con 3 tareas
// SIN duplicados de columna
```

### Cómo saber que funciona correctamente

1. **Todos los tests pasan** (resumen muestra ✓ Passed)
2. **Modal cascading** funciona:
   - Los campos se habilitan secuencialmente
   - Al cambiar un campo padre, se limpian los hijos
3. **Sin duplicados**: Ves "3 tareas agrupadas en 1 ÚNICA columna"

### Si algo falla

1. Abre **F12 → Console** en el navegador
2. Busca mensajes rojo (errores)
3. Revisa si el primer test (TaskMapper) pasa
4. Si TaskMapper falla, el problema es cómo convertimos GUID → número

### Después de confirmar que funciona

1. ✅ Los tests demuestran que la lógica es correcta
2. ✅ Descarga el ZIP: `ExecutionTaskBoard.zip` (v2.0.1.0)
3. ✅ Desinstala la versión anterior en Dataverse
4. ✅ Importa la nueva solución
5. ✅ Recarga y verifica en vivo

### Cambios en v2.0.1

- ✅ Botón "Nueva Tarea" visible en toolbar
- ✅ Modal con cascading: TP → AP → WI → SI
- ✅ stateItemId → statusValue mapping (no usar hash de nombre)
- ✅ Sin columnas duplicadas "In Progress"
- ✅ Versión 2.0.1.0 en Solution.xml (fuerza refresh)

---

**Autor**: Copilot  
**Última actualización**: 2026-11-15  
**Estado**: ✅ Listo para testing local y deploy a Dataverse
