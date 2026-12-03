# Fase 0.2: `calendar-template-create-test` - Resumen de Implementación

**Estado**: ✅ Completado y compilado exitosamente

---

## 📋 Archivos Creados/Modificados

### 1. **Nuevo Comando: `CalendarTemplateCreateTest.cs`**
📁 Ubicación: `ProjectOpsExcelImporter/ProjectOpsExcelImporter/src/ProjectOpsExcelImporter/Calendars/CalendarTemplateCreateTest.cs`

**Funcionalidad**:
- Crea una `msdyn_workhourtemplate` con nombre obligatorio `TEST - <descripción>`
- Obtiene automáticamente el `msdyn_calendarid` (3 reintentos con espera de 2s)
- Llama `msdyn_SaveCalendar` con 2 `RulesAndRecurrences`:
  - Lunes–Jueves: 08:00–17:00 (WorkHourType=0)
  - Viernes: 08:00–13:30 (WorkHourType=0)
- Vuelca el resultado a `calendar-dump-<nombre-normalizado>.json`
- Optionalmente compara regla a regla con volcado de referencia
- Modo **dry-run**: muestra payloads sin tocar Dataverse
- Modo **execute**: escribe en Dataverse con reintentos y logs

**Código principal** (simplificado):
```
1. Validar nombre (debe empezar con "TEST -") → exit 2
2. Verificar idempotencia (plantilla ya existe) → exit 4
3. Crear msdyn_workhourtemplate
4. Obtener msdyn_calendarid (3 reintentos × 2s)
5. Llamar msdyn_SaveCalendar
6. Volcar resultado
7. Comparar (opcional) ignorando GUIDs, audit fields
```

---

### 2. **Integración en `Program.cs`**
📁 Ubicación: `ProjectOpsExcelImporter/ProjectOpsExcelImporter/src/ProjectOpsExcelImporter/Program.cs`

**Cambios**:
- Agregado comando `calendar-template-create-test` entre `calendar-save-test` e `import`
- Parámetros parseados:
  - `--name` (obligatorio): nombre de plantilla
  - `--config` (obligatorio): ruta a appsettings.json
  - `--start-date` (default: 2020-01-01): inicio de reglas
  - `--execute true`: activa modo escritura
  - `--trace true`: muestra logs HTTP
  - `--compare <fichero>`: fichero de referencia para comparación
- Instancia `CalendarTemplateCreateTest` y ejecuta con los parámetros

**Uso (mensaje PrintUsage())**:
```
calendar-template-create-test --config appsettings.json --name "TEST - <descripción>" 
  [--start-date yyyy-MM-dd] [--execute true] [--trace true] [--compare <ref.json>]
  (EXPERIMENTAL: crea msdyn_workhourtemplate + calendar con 2 reglas semanales)
```

---

### 3. **Documentación: `SCRIPTS-validacion.md`**
📁 Ubicación: `ProjectOpsExcelImporter/ProjectOpsExcelImporter/SCRIPTS-validacion.md`

**Nuevas secciones agregadas**:
- **Propósito**: valida que `msdyn_SaveCalendar` puede crear plantillas automáticamente
- **Parámetros**: tabla con 6 opciones (config, name, start-date, execute, trace, compare)
- **Ejecución DRY-RUN**: comando ejemplo con salida esperada
- **Ejecución CON DATAVERSE**: comando y pasos internos con logs de ejemplo
- **CON REFERENCIA**: ejemplo de comparación regla a regla
- **LIMPIEZA**: cómo eliminar la plantilla de prueba después
- **PREGUNTAS ABIERTAS**: 5 preguntas clave a responder

---

## 🎯 Funcionalidad: Detalles Técnicos

### Validación de entrada
- ✅ Nombre debe comenzar con `TEST -` (exit 2 si falta)
- ✅ Formato de fecha `--start-date` es `yyyy-MM-dd`
- ✅ Idempotencia: busca plantilla por nombre exacto

### Creación de plantilla
- ✅ POST `/msdyn_workhourtemplates` con:
  - `msdyn_name`: parámetro del usuario
  - `msdyn_description`: "Creada por calendar-template-create-test"
- ✅ Espera ~6s máximo (3 reintentos × 2s) a que `msdyn_calendarid` se rellene
- ✅ Exit 1 si `msdyn_calendarid` sigue vacío

### Crear calendario (SaveCalendar)
- ✅ POST `/msdyn_SaveCalendar` con:
  - `EntityLogicalName`: "msdyn_workhourtemplate"
  - `CalendarId`: UUID obtenido
  - `TimeZoneCode`: 105 (Madrid)
  - `IsVaried`: true
  - `UseV2`: true
  - 2 `RulesAndRecurrences` (L–J 08:00–17:00 y V 08:00–13:30)

### Volcado y comparación
- ✅ Volcar con `CalendarTemplateDumper`
- ✅ Comparar (opcional) campos: pattern, offset, duration, rank, timecode, subcode, timezonecode, isvaried, starttime, effectiveintervalend, groupdesignator
- ✅ Ignora: GUIDs, audit fields, etags, versionnumber

### Exit codes
| Código | Significado |
|--------|---|
| 0 | Éxito |
| 1 | Error general |
| 2 | Nombre inválido |
| 4 | Idempotencia: ya existe |

---

## 🔍 Preguntas Abiertas (5)

### 1️⃣ ¿Se rellena `msdyn_calendarid` automáticamente?
Hipótesis: Sí. Validar con 3 reintentos × 2s.

### 2️⃣ ¿`groupdesignator` es un valor fijo?
Hipótesis: Sí (`FC5769FC-4DE9-445d-8F4E-6E9869E60857`). Validar con comparación.

### 3️⃣ ¿El resultado es idéntico al de la UI?
Validar regla a regla con `--compare`.

### 4️⃣ ¿Hace falta `msdyn_bookableresourceid`?
Hipótesis: No es obligatorio (optional field).

### 5️⃣ ¿Proyecto que empieza antes del `starttime`?
Validar con `--start-date 2020-01-01`.

---

## ✅ Compilación

```
dotnet build src/ProjectOpsExcelImporter -c Release -v q
```

**Resultado**: ✅ Éxito (0 advertencias, 0 errores)

---

## 📝 Notas

- **NO IMPLEMENTADO**: fase 1, WorkWeeks, cambios a `import`
- **ALCANCE**: Solo validación de `msdyn_SaveCalendar`
- **Patrón**: Autónomo e aislado como `calendar-save-test`
- **Logging**: Español, emojis, `[Trace]` si `--trace true`
- **Idempotencia**: No crea duplicados
