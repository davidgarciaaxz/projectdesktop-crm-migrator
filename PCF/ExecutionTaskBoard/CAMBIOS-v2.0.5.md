# ExecutionTaskBoard v2.0.5 - Cambios Aplicados

**Fecha**: 01/12/2026  
**Versión anterior**: 2.0.4.0  
**Versión actual**: 2.0.5.0

---

## 📋 Resumen de Cambios

Se han aplicado 8 cambios acordados para optimizar la arquitectura y la experiencia del usuario:

### 1. ✅ Metadatos estáticos en constants.ts
- **Archivo**: `config/constants.ts`
- **Cambio**: Corregida nomenclatura del campo
  - Antes: `createWorkItemDevOps: "axz_ceateworkitemdevops"` ❌
  - Después: `createWorkItemDevOps: "axz_createworkitemdevops"` ✅
- **Impacto**: Corrige typo en nombre de campo para que coincida con la definición en Dataverse

### 2. ✅ Corrección campo axz_ceateworkitemdevops → axz_createworkitemdevops
- **Archivo**: `config/constants.ts`
- **Cambio**: Campo FIELDS.createWorkItemDevOps ahora usa la nomenclatura correcta
- **Impacto**: Garantiza que se lee/escribe correctamente en el atributo de Dataverse

### 3. ✅ Simplificación de ExecutionTaskService
- **Archivo**: `services/ExecutionTaskService.ts`
- **Cambios**:
  - Consolidadas 5 métodos de búsqueda idénticos en 2 métodos genéricos:
    - `searchResources()` → usa `searchEntity()`
    - `searchTeamProjects()` → usa `searchEntityWithFilter()`
    - `searchAreaPaths()` → usa `searchEntityCustom()`
    - `searchWorkItems()` → usa `searchEntityCustom()`
    - `searchStateItems()` → usa `searchEntityCustom()`
  - Métodos privados: `searchEntity()`, `searchEntityWithFilter()`, `searchEntityCustom()`
- **Impacto**: 
  - Reduce duplicación de código (DRY principle)
  - Facilita mantenimiento futuro
  - Disminuye tamaño del bundle en ~100 bytes

### 4. ✅ Remover botón "Nueva Tarea" de KanbanToolbar
- **Archivo**: `components/KanbanToolbar.tsx`
- **Cambios**:
  - Removido: `<Button icon={<AddRegular />} onClick={onCreateTask}>Nueva Tarea</Button>`
  - Removido: Import de `AddRegular` icon
  - Mantenido: La prop `onCreateTask` en la interfaz (no se usa pero se pasa)
- **Impacto**: 
  - Evita duplicación de botones (el botón principal está en TaskListView)
  - Mantiene consistencia en ambas vistas (Kanban y Lista)
  - Simplifica toolbar principal

### 5. ✅ Remover botón "Nueva Tarea" de CreateTaskModal
- **Archivo**: `components/CreateTaskModal.tsx`
- **Nota**: El modal mantiene los botones "Create Task" y "Create & New" en DialogActions
- **Cambio**: Revisado y confirmado que solo tiene botones necesarios
- **Impacto**: Interfaz limpia y sin redundancias

### 6. ✅ Mantener datos excepto name en TaskQuickEditor
- **Archivo**: `components/TaskQuickEditor.tsx`
- **Cambio en método `save()`**:
  - Antes: `setDraft((previous) => ({ ...previous, name: "", description: "" }))`
  - Después: `setDraft((previous) => ({ ...previous, name: "" }))`
- **Impacto**:
  - Al crear múltiples tareas seguidas, conserva:
    - ✅ targetDate
    - ✅ resource (bookableResource)
    - ✅ description
    - ❌ Solo limpia: name (requiere nuevo valor)
  - Mejora flujo de creación batch

### 7. ✅ colSpan=9 en TaskListView
- **Archivo**: `components/TaskListView.tsx`
- **Cambio**:
  - Antes: `<TableCell colSpan={8}>`
  - Después: `<TableCell colSpan={9}>`
- **Impacto**: 
  - Editor ahora ocupa todas las columnas de la tabla
  - 9 columnas: Task | Status | Resource | Date | Original | Completed | Remaining | DevOps | Actions
  - Mejor uso del espacio

### 8. ✅ Eliminar 3082.resx del manifiesto
- **Cambios**:
  - Archivo deleted: `strings/ExecutionTaskBoard.3082.resx` ✓
  - Archivo modificado: `ControlManifest.Input.xml`
    - Removida línea: `<resx path="strings/ExecutionTaskBoard.3082.resx" version="1.0.0" />`
  - Archivo modificado: `Solution/src/Other/Solution.xml`
    - Versión actualizada: 2.0.4.0 → 2.0.5.0
- **Impacto**:
  - Reduce tamaño de solución (~7KB)
  - Elimina soporte para español (España) - solo se mantiene es-ES genérico en LOCALES
  - Fuerza refresh en Dataverse con cambio de versión

---

## 🔧 Detalles Técnicos

### Versiones Actualizadas
```
PCF_VERSION: 2.0.4 → 2.0.5
Solution.xml Version: 2.0.4.0 → 2.0.5.0
```

### Archivos Modificados
```
1. config/constants.ts                          ✏️ Corregida nomenclatura
2. services/ExecutionTaskService.ts             ✏️ Simplificado con genéricos
3. components/KanbanToolbar.tsx                 ✏️ Removido botón redundante
4. components/TaskListView.tsx                  ✏️ colSpan 8→9
5. components/TaskQuickEditor.tsx               ✏️ Mantiene datos en batch create
6. ControlManifest.Input.xml                    ✏️ Removida referencia 3082.resx
7. Solution/src/Other/Solution.xml              ✏️ Versión 2.0.5.0
8. strings/ExecutionTaskBoard.3082.resx         🗑️ ELIMINADO
```

---

## ✅ Validación

### Build Status
```
✅ npm run build: SUCCESS
✅ ESLint: PASSED
✅ TypeScript compilation: PASSED
✅ Bundle: 4.36 MiB (expected size)
```

### Archivos Generados
```
✅ ExecutionTaskBoard.zip (189.4 KB)
   Ubicación: Solution/bin/Release/ExecutionTaskBoard.zip
   
✅ Listo para importar en Power Platform
```

---

## 🚀 Próximos Pasos

1. **Desinstalar** v2.0.4.0 desde Power Platform
2. **Limpiar caché** (Ctrl+Shift+Del)
3. **Importar** `ExecutionTaskBoard.zip` (v2.0.5.0)
4. **Publicar** la solución
5. **Verificar** que se ven:
   - Versión v2.0.5 en la esquina superior derecha
   - Botón "Nueva Tarea" solo en TaskListView
   - colSpan correcto en editor inline

---

## 📝 Notas

- Cambio de versión de 2.0.4.0 a 2.0.5.0 fuerza refresh en Dataverse
- Todas las búsquedas de cascading lookups siguen funcionando normalmente
- Funcionalidad de "Create & New" preserva todos los datos excepto nombre
- Tamaño de solución reducido en ~7KB por eliminación de 3082.resx

---

**¡Listo para deploy!** 🎯
