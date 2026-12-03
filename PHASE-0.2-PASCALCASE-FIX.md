# Phase 0.2: Correcciones HTTP 400 - Serialización en PascalCase

## Resumen de los 3 Cambios Realizados

### 1. ✅ Serialización en PascalCase Exacto (PropertyNamingPolicy = null)
**Problema**: El JSON interno se serializaba en camelCase (`calendarId`, `entityLogicalName`, etc.) porque usaba `JsonDefaults.Options` que tiene `PropertyNamingPolicy.CamelCase`. El plugin Dataverse usa DataContract y requiere PascalCase exacto.

**Solución Implementada**:
- Creado DTO `CalendarEventInfoDto` y relacionadas con `[JsonPropertyName]` explícito para cada propiedad
- Utilizar `JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false }`
- Resultado: JSON interno con exactamente `CalendarId`, `EntityLogicalName`, `TimeZoneCode`, `IsVaried`, `UseV2`, `RulesAndRecurrences`, `RecurrencePattern`, `Rules`, `StartTime`, `EndTime`, `Effort`, `WorkHourType`

```csharp
// ANTES (camelCase ❌):
{ "calendarId": "...", "entityLogicalName": "...", "rulesAndRecurrences": [...] }

// DESPUÉS (PascalCase ✅):
{ "CalendarId": "...", "EntityLogicalName": "...", "RulesAndRecurrences": [...] }
```

**DTOs Creados** (en CalendarTemplateCreateTest.cs):
- `CalendarEventInfoDto` (public)
- `RuleAndRecurrenceDto` (public)
- `RuleDto` (public)

---

### 2. ✅ Corrección de `HasCalendarRulesAsync()` - Navegación Correcta
**Problema**: La consulta `msdyn_workhourtemplates(id)/msdyn_CalendarRules` devuelve 404 porque esa navegación no existe. Se interpretaba como "sin reglas" (false negativo).

**Solución Implementada**:
```csharp
// ANTES (incorrect ❌):
GET msdyn_workhourtemplates({id})/msdyn_CalendarRules  → 404 (error 404 interpretado como "sin reglas")

// DESPUÉS (correct ✅):
GET msdyn_workhourtemplates({id})?$select=msdyn_calendarid
GET calendars({calendarid})?$expand=calendar_calendar_rules($select=calendarruleid)
```

**Lógica Mejorada**:
- Leer `msdyn_calendarid` de la plantilla
- Expandir `calendar_calendar_rules` del calendario asociado
- Contar reglas: `Count > 0` → con reglas (exit 4); `Count == 0` → sin reglas (reanuda)
- Cualquier error HTTP → false (permitir reintento de reanudación)

---

### 3. ✅ Test Unitario para Validar Serialización
**Archivo**: CalendarTemplateCreateTestTests.cs (nuevo)

**3 Tests Implementados**:
1. **BuildSaveCalendarPayload_serializaConPascalCaseExacto**
   - Verifica que el JSON contiene `"CalendarId"`, `"RulesAndRecurrences"`, etc. (PascalCase)
   - Verifica que NO contiene `"calendarId"`, `"rulesAndRecurrences"` (camelCase)

2. **BuildSaveCalendarPayload_incluyeDosReglasSemanales**
   - Verifica presencia de dos recurrences: `BYDAY=MO,TU,WE,TH` y `BYDAY=FR`
   - Verifica horarios: 08:00, 17:00, 13:30

3. **BuildSaveCalendarPayload_sinIndentar**
   - Verifica que el JSON se serializa sin saltos de línea ni espacios de indentación

**Resultado de Tests**:
```
✅ BuildSaveCalendarPayload_serializaConPascalCaseExacto - PASSED
✅ BuildSaveCalendarPayload_incluyeDosReglasSemanales - PASSED
✅ BuildSaveCalendarPayload_sinIndentar - PASSED

Pruebas totales: 3
Correcto: 3
```

---

## Archivos Modificados

| Archivo | Cambio | Líneas |
|---------|--------|--------|
| CalendarTemplateCreateTest.cs | DTOs + serialización PascalCase + HasCalendarRulesAsync() corregido | 1–410 |
| CalendarTemplateCreateTestTests.cs | 3 tests unitarios (nuevo archivo) | 1–166 |

---

## Verificación

**Compilación:**
```
0 Errores ✅
Build succeeded
```

**Tests:**
```
Pruebas totales: 3
Correcto: 3 ✅
Tiempo total: 27.8 segundos
```

---

## Próximos Pasos

1. **Verificar con `--trace true`** para ver el payload exacto que se envía:
   ```
   [Trace] POST msdyn_SaveCalendar
   [Trace] Body (XXX bytes):
   [Trace] {"CalendarEventInfo":"..."}  ← Debe contener PascalCase exacto
   ```

2. **Ejecutar con `--execute true`** para confirmar que `msdyn_SaveCalendar` devuelve 200/201 (no 400)

3. **Comparar con referencia** usando `--compare sanitized-calendar-dump-mpp-08-17.json` si existe

4. **Si sigue fallando**, revisar respuesta HTTP 400 para ver exactamente qué propiedad sigue sin reconocer

---

## Cambios Técnicos Detallados

### BuildSaveCalendarPayload() - Antes vs. Después

**ANTES**:
```csharp
return new
{
    CalendarEventInfo = JsonSerializer.Serialize(new
    {
        CalendarId = calendarId,              // ← Serializado con camelCase
        EntityLogicalName = "...",            // ← EntityLogicalName → entityLogicalName
        RulesAndRecurrences = new[] { ... }  // ← rulesAndRecurrences
    }, JsonDefaults.Options)  // ← CamelCase!
};
```

**DESPUÉS**:
```csharp
var calendarEventInfo = new CalendarEventInfoDto
{
    CalendarId = calendarId,
    EntityLogicalName = "msdyn_workhourtemplate",
    TimeZoneCode = TimeZoneCode,
    IsVaried = true,
    UseV2 = true,
    RecurrenceEndDate = null,
    RulesAndRecurrences = new[] { ... }
};

var options = new JsonSerializerOptions { PropertyNamingPolicy = null, WriteIndented = false };
var calendarEventInfoJson = JsonSerializer.Serialize(calendarEventInfo, options);
// Resultado: {"CalendarId":"...","EntityLogicalName":"...","RulesAndRecurrences":[...]}

var body = new Dictionary<string, string>
{
    ["CalendarEventInfo"] = calendarEventInfoJson  // ← Clave externa también PascalCase
};
```

### HasCalendarRulesAsync() - Antes vs. Después

**ANTES**:
```csharp
var query = $"msdyn_workhourtemplates({templateId:D})/msdyn_CalendarRules?$select=...";
// ❌ Devuelve 404, interpretado como false (sin reglas)
```

**DESPUÉS**:
```csharp
// 1) Obtener msdyn_calendarid
var template = await client.GetAsync($"msdyn_workhourtemplates({templateId:D})?$select=msdyn_calendarid");
var calendarId = template["msdyn_calendarid"]?.GetValue<string>();

// 2) Expandir calendar_calendar_rules
var query = $"calendars({calendarGuid:D})?$expand=calendar_calendar_rules($select=calendarruleid)";
var response = await client.GetAsync(query);
var rules = response["calendar_calendar_rules"] as JsonArray;

// ✅ Devuelve array de reglas (vacío o con elementos)
return rules is { Count: > 0 };
```

---

## Validation Checklist

- [x] DTOs declaran exactamente los nombres de propiedades en PascalCase
- [x] Serialización usa `PropertyNamingPolicy = null` (no camelCase)
- [x] JSON interno está sin indentar (una línea)
- [x] Parámetro externo es `CalendarEventInfo` (C mayúscula)
- [x] Tests verifican PascalCase en el JSON serializado
- [x] Tests verifican ausencia de camelCase
- [x] Compilación sin errores
- [x] Tests unitarios pasan (3/3)
- [x] HasCalendarRulesAsync() usa navegación correcta (`calendars` + `calendar_calendar_rules`)
- [x] Reanudación sigue siendo funcional (sin cambio de lógica de exit codes)
