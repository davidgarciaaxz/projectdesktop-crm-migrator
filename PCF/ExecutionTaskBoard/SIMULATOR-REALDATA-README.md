# 🚀 Simulador con Datos REALES - ExecutionTaskBoard v2.0.1

## ¿Qué es?

Un simulador HTML que **conecta directamente a tu Dataverse** y carga las tareas REALES del proyecto, en lugar de datos inventados.

**Ventajas:**
- ✅ Ve exactamente lo que verá el usuario en Dataverse
- ✅ Pruebas locales sin publicar la solución
- ✅ Valida que el mapping de statusValue funciona con tus GUIDs reales
- ✅ Diagnostica problemas antes de deployment

---

## 📋 Requisitos

1. **URL de Dataverse** accesible desde tu navegador
2. **GUID del Team Project** del cual quieres ver las tareas
3. **Navegador moderno** (Chrome, Edge, Firefox, Safari)
4. **Acceso autenticado** a Dataverse (con permisos de lectura)

---

## 🔧 Cómo Usar

### Paso 1: Abre el simulador
```
Doble clic en: pcf-simulator-realdata.html
```

Verás:
- Campo de **URL de Dataverse**
- Campo de **Project GUID**
- Botón **Conectar y Cargar Datos**

### Paso 2: Ingresa tus datos

#### URL de Dataverse
```
https://miempresa.crm.dynamics.com
```

**Cómo encontrar tu URL:**
1. Abre Dataverse en navegador
2. Copia la URL de la barra de direcciones
3. Mantén solo: `https://[tenant].crm.dynamics.com`

#### Project GUID
Tu Project GUID es: `d4e4ac2c-a964-4667-bdfe-a206157ca8a0`

Ya viene pre-llenado, pero puedes cambiar si necesitas cargar otro proyecto.

### Paso 3: Conecta
1. Haz clic en **🔗 Conectar y Cargar Datos**
2. Se autenticará automáticamente usando tu sesión actual de Dataverse
3. Verás los logs:
   - ✓ URL Dataverse validada
   - ✓ Team Project encontrado
   - ✓ N tareas cargadas
   - ✓ Tareas enriquecidas

### Paso 4: Explora
- **Vista Kanban**: Arrastra horizontalmente para ver más columnas
- **Vista Lista**: Tabla de todas las tareas
- **KPI Header**: Resumen por estado
- **Diagnostics**: Logs en tiempo real

---

## 📊 Qué se Valida

El simulador automáticamente valida:

| Validación | Qué Hace |
|-----------|----------|
| **GUID → statusValue** | Convierte el GUID del stateItem usando `parseInt(guid.substring(0,8), 16)` |
| **Agrupación** | Todas las tareas con el MISMO stateItemId → misma columna |
| **Sin duplicados** | Una sola columna por estado (no duplica "In Progress") |
| **Datos reales** | Consulta tareas vivas desde Dataverse |
| **Cascading logic** | Valida que State Items esté asociado correctamente |

---

## 🔍 Diagnostics

El panel **📋 Diagnósticos** muestra logs en tiempo real:

### Logs Verdes (✓ Success)
```
✓ Team Project encontrado: Innovar Repos - Project Operations
✓ 3 tareas cargadas
✓ 3 tareas enriquecidas
✓ Conexión establecida correctamente
```
→ **Todo funciona correctamente**

### Logs Rojos (✗ Error)
```
✗ HTTP 404: Not Found
✗ URL de Dataverse vacía
```
→ **Hay un problema que investigar**

### Logs Amarillos (⚠ Warning)
```
⚠ No hay tareas para este Team Project
⚠ Error enriqueciendo tarea "Tarea X"
```
→ **Información útil pero no crítica**

---

## 🎯 Checklist de Validación

Después de conectar, verifica:

- [ ] **Kanban view**: 
  - ¿Se ve una columna por estado?
  - ¿No hay columnas duplicadas?
  - ¿Cada tarea está en el estado correcto?

- [ ] **statusValue**:
  - Abre DevTools (F12)
  - Va a Console
  - Deberías ver logs como:
    ```javascript
    Task "Nombre": stateItemId = abc123... → statusValue = 2289648385
    ```

- [ ] **Data integrity**:
  - ¿Coinciden los datos con Dataverse?
  - ¿Están todos los campos populate (Team Project, Work Item, State, etc.)?
  - ¿Las fechas se ven correctas?

- [ ] **Column deduplication**:
  - Cuenta manualmente las tareas en Kanban
  - Compara con el count en KPI Header
  - ¿Son iguales?

---

## 🔐 Seguridad

⚠️ **IMPORTANTE:**

- ❌ **No** guardes la URL de Dataverse en el HTML
- ❌ **No** ingrees credenciales (se usan las de tu sesión actual)
- ❌ **No** compartas el HTML si tiene URLs sensitivas
- ✅ El HTML es **read-only** (solo consulta datos)
- ✅ Usa el HTML en tu máquina local
- ✅ Los datos se cargan en memoria RAM (no se guardan)

---

## 🐛 Troubleshooting

### "HTTP 404: Not Found"
**Causa**: URL incorrecta o nombre de tabla mal escrito
**Solución**: 
- Verifica que la URL NO termine con `/`
- Verifica que el Project GUID sea válido

### "No hay tareas para este Team Project"
**Causa**: El proyecto no tiene tareas o el GUID es incorrecto
**Solución**:
- Abre Dataverse
- Ve a Team Projects
- Copia el GUID correcto
- Pega en el formulario

### "Conexión establecida pero sin tareas"
**Causa**: Las tareas existen pero no tienen stateItemId poblado
**Solución**:
- Ve a Dataverse
- Abre una tarea del proyecto
- Verifica que el campo "State Item" tiene un valor
- Si está vacío, complétalo

### "Las tareas no aparecen en Kanban"
**Causa**: statusValue no se calculó correctamente
**Solución**:
- Abre DevTools (F12)
- Va a Console
- Busca logs como: `Task "..." statusValue = `
- Si no aparecen, el stateItemId probablemente es null

### "Veo dos columnas con el mismo nombre"
**Causa**: statusValue no determinista (¡bug en v2.0.0!)
**Solución**:
- Confirma que estás usando v2.0.1
- Los logs deben mostrar cálculo GUID-based
- Si dice "hash-based", aún tienes v2.0.0

---

## 📋 Datos que Consulta

El simulador consulta:

1. **axz_teamprojects** (1 consulta)
   - Valida que el Team Project existe
   - Obtiene su nombre

2. **axz_executiontasks** (1 consulta con fetchXml)
   - Todas las tareas del proyecto
   - Filtro: `statecode = 0 AND axz_teamprojectid = [GUID]`
   - Campos: name, description, target_date, etc.

3. **axz_stateitemsitems** (N consultas, 1 por tarea única)
   - Para cada state item distinto
   - Obtiene su nombre
   - Calcula statusValue

**Total**: ~2-N consultas (mínimo, muy rápido)

---

## 🚀 Próximas Acciones

### Si TODO Funciona ✅
1. Los logs muestran todos verdes
2. Kanban muestra tareas sin duplicados
3. statusValue es consistente

**→ Listo para publicar v2.0.1 a Dataverse**

### Si Algo Falla ❌
1. Anota el mensaje de error exacto
2. Captura screenshot del diagnostics log
3. Comparte en el issue

---

## 📞 Preguntas Frecuentes

**P: ¿Por qué dice "Conectando..." durante mucho tiempo?**
R: Depende de la velocidad de tu red y de cuántas tareas haya. Espera 5-10 segundos.

**P: ¿Puedo usar el simulador sin Dataverse (offline)?**
R: No, necesita conectar a Dataverse para cargar datos. Usa `pcf-simulator.html` para datos mock.

**P: ¿Los datos se guardan en el HTML?**
R: No, están solo en memoria RAM. Si recargas la página, desaparecen.

**P: ¿Qué pasa si cambio de navegador?**
R: Debes conectar de nuevo. Cada navegador tiene su propia sesión.

**P: ¿Puedo testear sin acceso a internet?**
R: No, necesita conexión a tu Dataverse en la nube.

---

## 🔗 Comparativa: Simuladores

| Característica | pcf-simulator.html | pcf-simulator-realdata.html |
|---|---|---|
| Datos | Mock (inventados) | Reales (Dataverse) |
| Requiere Dataverse | No | Sí |
| Requiere autenticación | No | Sí (sesión actual) |
| Velocidad | Instantáneo | 5-10 seg |
| Testing offline | ✅ Sí | ❌ No |
| Validación de datos reales | ❌ No | ✅ Sí |
| Debugging | ✅ Fácil | ✅ Fácil |

**Cuándo usar cada uno:**
- **Mock**: Testing rápido, debugging lógica, sin dependencias
- **Real**: Validación final, antes de publicar, datos exactos

---

**Versión**: 2.0.1  
**Última actualización**: 2026-11-15  
**Status**: ✅ Listo para usar
