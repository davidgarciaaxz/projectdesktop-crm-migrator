# Fase 1: Análisis del Fingerprint Actual

## Cómo se Calcula el Fingerprint en `import` (Hoy)

### 1. Entrada: Calendario MPP (`MppCalendar`)
```csharp
public class MppCalendar
{
    public string Name { get; set; }                  // p. ej. "TBT VALDEPEÑAS"
    public int UniqueId { get; set; }
    public List<MppDay> Days { get; set; }            // 7 días (L–D)
    public List<MppWorkWeek> WorkWeeks { get; set; }  // Excepciones de semanas
    // ... otros campos ignorados
}

public class MppDay
{
    public DayOfWeek Day { get; set; }                // Monday, Tuesday, etc.
    public bool? EffectiveWorking { get; set; }       // ¿Es laborable?
    public List<MppPeriod> EffectivePeriods { get; set; }  // Tramos horarios (franjas)
    // ... otros campos
}

public class MppPeriod
{
    public TimeOnly Start { get; set; }               // p. ej. 08:00
    public TimeOnly End { get; set; }                 // p. ej. 17:00
}
```

### 2. Normalización: `MppCalendarNormalizer.NormalizeBase()`

**Entrada**: `MppCalendar` (horario semanal base, ignora WorkWeeks y excepciones)

**Proceso** (pseudo-código):
```csharp
// 1. Iterar por los 7 días de la semana (orden: L M X J V S D)
foreach (day in [Monday, Tuesday, ..., Sunday])
{
    // 2. ¿Es laborable?
    if (!laborable) {
        result += "SAT=OFF";  // p. ej.
        continue;
    }
    
    // 3. Leer franjas (períodos) del día
    var periods = ParsePeriods(day.EffectivePeriods);  // p. ej. [08:00-13:00, 15:00-19:00]
    
    // 4. Normalizar formato cada período
    result += "MON=08:00-13:00|15:00-19:00";  // Si hay pausa comida
    // O simplemente
    result += "MON=08:00-17:00";  // Sin pausa
}

// 5. Resultado canónico (ejemplo)
canonical = "MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF"
```

**Output**: `NormalizedCalendar`
```csharp
public record NormalizedCalendar(
    IReadOnlyList<NormalizedCalendarDay> Days,
    string CanonicalPattern,  // p. ej. "MON=08:00-17:00;TUE=...;FRI=08:00-13:30;..."
    string Fingerprint,       // SHA-256(CanonicalPattern) en hex mayúsculas
    string DisplayPattern     // "MON-THU 08:00-17:00; FRI 08:00-13:30; SAT-SUN OFF"
);
```

### 3. Fingerprint: `CalendarFingerprintService.Compute()`

```csharp
public static string Compute(string canonicalPattern)
{
    // SHA-256 del patrón canónico
    var hash = SHA256.HashData(Encoding.UTF8.GetBytes(canonicalPattern));
    return Convert.ToHexString(hash);  // 64 caracteres hex mayúsculas
}

// Ejemplo:
// Input:  "MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF"
// Output: "A1B2C3D4E5F6...0001" (64 hex)
```

### 4. Búsqueda en `import`: `CalendarTemplateResolver.ResolveAsync()`

**Entrada**: `NormalizedCalendar weekly` (el horario normalizado calculado arriba)

**Búsqueda** (hoy, manual):
```
1. Leer CalendarImport.CalendarTemplates (array en appsettings.json)
2. FirstOrDefault(m => m.Fingerprint == weekly.Fingerprint)  ← Búsqueda por fingerprint exacto
3. Si no encuentra:
   - Tirar error: "No hay Calendar Template para fingerprint: {fp}"
   - Mostrar: "Fingerprint: {fp}"
   - Sugerir: "Crea manualmente y añade a CalendarImport.CalendarTemplates: { \"fingerprint\": \"{fp}\", \"name\": \"{suggested}\" }"
4. Si encuentra:
   - Buscar plantilla en Dataverse (por ID o por nombre exacto)
   - Validar que existe exactamente una
   - Devolverla (sin verificar sus reglas internas)
```

---

## Qué Hace `create-calendar-template` (Fase 1)

### A. Reutilizar el Fingerprint

**NO crear lógica nueva.** Usar exactamente lo mismo:
```csharp
// 1. Leer JSON del proyecto
var project = JsonProjectReader.Read(jsonFile);

// 2. Obtener calendario (como en import)
var calendar = MppCalendarResolver.Resolve(project);

// 3. Normalizar (como en import)
var normalized = MppCalendarNormalizer.NormalizeBase(calendar);

// 4. El fingerprint ya está en normalized.Fingerprint
// No calcular de nuevo, solo reutilizar
```

### B. GUID Determinista (UUID v5)

Basado en el **fingerprint** (string SHA-256):
```csharp
public static Guid GenerateUUIDv5(string fingerprint)
{
    // Namespace: "urn:uuid:00000000-0000-0000-0000-000000000000" (ej. algo fijo para "calendar-templates")
    // Name: fingerprint (el SHA-256 ya cálculado)
    // Output: GUID determinista (mismo fingerprint = siempre el mismo GUID)
    return new Uuid5Namespace(...).GenerateUuid5(fingerprint);
}
```

### C. Nombre de la Plantilla (Opción A: DIRECTA)

**NO usar convención.** Usar nombre directo del calendario MPP:
```csharp
var templateName = calendar.Name;  // p. ej. "TBT VALDEPEÑAS"
```

### D. Búsqueda de Plantilla Existente

Orden de prioridad:
```
1. Por GUID determinista (msdyn_workhourtemplateid)
   ↓ Si encuentra
   └─ ¿Reglas coinciden con fingerprint? → exit 0 ✅
   └─ ¿Reglas NO coinciden? → exit 4 ❌

2. Por GUID en mapping (calendar-templates.json)
   ↓ Si encuentra
   └─ ¿Nombre actual distinto? → "[Aviso] Renombrada en la UI"

3. Por nombre de la convención

4. Si NO encuentra → Crear nueva
```

---

## Pasos para Implementación (Pausar aquí después del paso 2)

### **PASO 1: Crear CalendarFingerprinter**

**Localización**: Crear `src/ProjectOpsExcelImporter/Calendars/CalendarFingerprinter.cs` (reutilizar lógica existente)

**Contenido**:
```csharp
public static class CalendarFingerprinter
{
    /// <summary>Calcula el fingerprint (SHA-256) del horario semanal base.</summary>
    public static string CalculateFingerprint(MppCalendar calendar, List<string> warnings)
    {
        // Paso 1: Normalizar el horario base (reutilizar MppCalendarNormalizer.NormalizeBase)
        var normalized = MppCalendarNormalizer.NormalizeBase(calendar);
        
        // Paso 2: El fingerprint ya está en normalized.Fingerprint
        return normalized.Fingerprint;
    }

    /// <summary>Serializa el fingerprint a JSON (para mapping y UUID v5).</summary>
    public static string SerializeForMapping(string fingerprint, NormalizedCalendar normalized)
    {
        return JsonSerializer.Serialize(new
        {
            fingerprint = fingerprint,
            canonicalPattern = normalized.CanonicalPattern,
            displayPattern = normalized.DisplayPattern,
            timeZoneCode = 105  // De config (calendarImport.timeZoneCode)
        });
    }
}
```

**Integración en `import`**:
```csharp
// ANTES (hoy):
var normalized = MppCalendarNormalizer.NormalizeBase(calendar);
var resolver = new CalendarTemplateResolver(...);
var template = await resolver.ResolveAsync(normalized, ...);

// DESPUÉS (con refactor):
var fingerprint = CalendarFingerprinter.CalculateFingerprint(calendar, warnings);
var normalized = MppCalendarNormalizer.NormalizeBase(calendar);  // Ya calculó el fingerprint
// ... resto igual
```

---

### **PASO 2: Crear CalendarTemplateCreator**

**Localización**: Crear `src/ProjectOpsExcelImporter/Calendars/CalendarTemplateCreator.cs`

**Responsabilidades**:
1. Validar exclusividad de opciones (no pueden usarse con opciones de `import`)
2. Calcular fingerprint y GUID determinista
3. Generar nombre de la plantilla (usar nombre directo del calendario)
4. Buscar plantilla existente (por GUID → mapping → nombre)
5. **Crear nueva plantilla** (si no existe):
   - POST msdyn_workhourtemplates (204)
   - Leer msdyn_calendarid (reintentos)
   - **Eliminar regla por defecto** (L–V 09:00–17:00)
   - msdyn_SaveCalendar (con JSON PascalCase)
   - Volcar resultado
   - Verificar regla a regla contra fingerprint
6. Guardar/actualizar mapping en `calendar-templates.json`
7. Avisos: plantilla renombrada, reanudación, etc.

**Parámetros de entrada**:
```csharp
public class CreateCalendarTemplateRequest
{
    public string JsonFilePath { get; set; }
    public CalendarImportSettings Config { get; set; }
    public DataverseClient DataverseClient { get; set; }
    public bool Execute { get; set; } = false;
    public bool Trace { get; set; } = false;
    public TextWriter Output { get; set; }
    public CancellationToken CancellationToken { get; set; }
}
```

**Salida**:
```csharp
public record CreateCalendarTemplateResult(
    int ExitCode,                           // 0 = éxito, 4 = conflicto, 2 = opciones inválidas
    string? TemplateName,                   // Nombre de la plantilla creada/reutilizada
    Guid? TemplateId,                       // GUID de la plantilla
    string? Message                         // Resumen del resultado
);
```

---

### **PRÓXIMA PAUSA**

Después de implementar **PASO 1 y PASO 2**, parar y esperar tu confirmación antes de:
- PASO 3: CalendarTemplateMapping (read/write `calendar-templates.json`)
- PASO 4: Integración en Program.cs
- PASO 5: Cambios en `import`
- PASO 6: Tests unitarios
- PASO 7: Documentación

---

## Propuesta para Pausas de Comida

**Pregunta del prompt**: ¿Cómo modelar pausas de comida (varias franjas en un día)?

### Hoy en `import`
```
Entrada JSON: { "Start": "08:00", "End": "13:00" }, { "Start": "15:00", "End": "19:00" }
↓
Patrón canónico: "MON=08:00-13:00|15:00-19:00"
↓
En msdyn_SaveCalendar: Dos RulesAndRecurrences, uno por franja? ¿O una sola con dos trabajos?
```

### Propuesta A (Simple): Una RulesAndRecurrences por GRUPO de días con horario idéntico
```json
{
  "RecurrencePattern": "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR",
  "Rules": [
    {
      "StartTime": "2020-01-01T08:00:00Z",
      "EndTime": "2020-01-01T13:00:00Z",
      "Effort": 1,
      "WorkHourType": 0
    },
    {
      "StartTime": "2020-01-01T15:00:00Z",
      "EndTime": "2020-01-01T19:00:00Z",
      "Effort": 1,
      "WorkHourType": 0
    }
  ]
}
```
**Ventaja**: Natural en el JSON (patrón ya tiene múltiples reglas)
**Desventaja**: ¿Dataverse interpreta "Effort: 1" duplicado en el mismo patrón?

### Propuesta B: Pausa como break (`WorkHourType: 1`)
```json
{
  "RecurrencePattern": "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR",
  "Rules": [
    {
      "StartTime": "2020-01-01T08:00:00Z",
      "EndTime": "2020-01-01T13:00:00Z",
      "Effort": 1,
      "WorkHourType": 0  // Trabajo
    },
    {
      "StartTime": "2020-01-01T13:00:00Z",
      "EndTime": "2020-01-01T15:00:00Z",
      "Effort": 1,
      "WorkHourType": 1  // Pausa (Break)
    },
    {
      "StartTime": "2020-01-01T15:00:00Z",
      "EndTime": "2020-01-01T19:00:00Z",
      "Effort": 1,
      "WorkHourType": 0  // Trabajo
    }
  ]
}
```
**Ventaja**: Explícito (pausa es visible)
**Desventaja**: Convierte la pausa en "regla" (¿Dataverse la cuenta como trabajo?)

### **Recomendación (proponer en Fase 1)**
Usar **Propuesta A** (múltiples Rules sin pausa explícita) por ahora:
- Es lo más simple
- El gap entre 13:00 y 15:00 es implícitamente "no trabajo"
- Verificar en DEV que Dataverse lo interpreta correctamente
- Si falla, iterar con Propuesta B

**Implementación temporal**: Aceptar solo horarios sin pausas en Fase 1; si hay pausa, mostrar error:
```
❌ Error: El día {día} tiene {N} franjas. Fase 1 solo soporta un horario continuo por día.
   Para pausas de comida, contacta con soporte.
```

---

## Resumen del Plan Pausa 1

✅ **PASO 1**: CalendarFingerprinter (reutilizar lógica existente)
✅ **PASO 2**: CalendarTemplateCreator (orquestador principal con lógica de búsqueda/creación/verificación)

**Qué se pausa después de PASO 2:**
- Mapping (`calendar-templates.json`)
- Integración en Program.cs
- Cambios en `import`
- Tests
- Documentación
- Decisión sobre pausas de comida

**Próximo**: Esperar confirmación, luego proceder con PASO 1 y PASO 2. 🚀
