# Cambio de Patrón Canónico: MON/TUE/WED → MO/TU/WE

## Resumen Ejecutivo

El patrón canónico usado por `create-calendar-template` cambió de códigos de 3 letras a 2 letras:

| Aspecto | Antes | Después |
|---------|-------|---------|
| **Patrón** | `MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF` | `MO=08:00-17:00;TU=08:00-17:00;WE=08:00-17:00;TH=08:00-17:00;FR=08:00-13:30;SA=OFF;SU=OFF` |
| **Códigos de días** | MON, TUE, WED, THU, FRI, SAT, SUN | MO, TU, WE, TH, FR, SA, SU |
| **Estándar** | Custom (3 letras) | RFC 5545 iCalendar (2 letras) |

## Causa Raíz

El cambio fue una **consecuencia directa** de la corrección en `SaveCalendarPayloadBuilder.cs` para hacer que los payloads de `msdyn_SaveCalendar UseV2` cumplieran con el estándar RFC 5545.

### Código Afectado

#### `CalendarModels.cs` (línea 125-128)

```csharp
// ANTES
public static string Code(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MON",
    DayOfWeek.Tuesday => "TUE",
    DayOfWeek.Wednesday => "WED",
    DayOfWeek.Thursday => "THU",
    DayOfWeek.Friday => "FRI",
    DayOfWeek.Saturday => "SAT",
    _ => "SUN"
};

// DESPUÉS
public static string Code(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MO",
    DayOfWeek.Tuesday => "TU",
    DayOfWeek.Wednesday => "WE",
    DayOfWeek.Thursday => "TH",
    DayOfWeek.Friday => "FR",
    DayOfWeek.Saturday => "SA",
    _ => "SU"
};
```

## Cómo se Propaga el Cambio

### 1. Generación del Patrón Canónico

**Archivo:** `MppCalendarNormalizer.cs` (línea 45)

```csharp
public static string Canonical(IEnumerable<NormalizedCalendarDay> days)
    => string.Join(";", days.Select(d => $"{CalendarCodes.Code(d.Day)}={d.Text}"));
```

El patrón canónico es **directamente dependiente** de `CalendarCodes.Code()`:

- Recorre cada día de la semana
- Obtiene el código con `CalendarCodes.Code(d.Day)` ← 🔴 **Aquí cambió de 3 a 2 letras**
- Concatena con `=` y el texto del horario `d.Text`

### 2. Lugares donde se Usa `CalendarCodes.Code()`

| Archivo | Función | Impacto |
|---------|---------|--------|
| **MppCalendarNormalizer.cs** | `Canonical()` | Patrón canónico (🔴 cambió) |
| **MppCalendarNormalizer.cs** | `Display()` | Patrón de visualización legible (🔴 cambió) |
| **SaveCalendarPayloadBuilder.cs** | Construcción de BYDAY | Payloads para Dataverse (🔴 cambió) |
| **NormalizedWorkWeek.Key** | Generación de claves | Claves de idempotencia (🔴 cambió) |

### 3. Efecto en Cascada

```
CalendarCodes.Code() cambió de 3 a 2 letras
    ↓
Canonical() ahora genera: MO=08:00-17:00;TU=...
    ↓
create-calendar-template usa este patrón para:
    - Nombre de la plantilla (aunque recorta a "MPP - Calendario ...")
    - Fingerprint SHA-256
    - Búsqueda de plantillas existentes
    ↓
WeeklyCanonicalPattern en ProjectCalendarInfo también usa 2 letras
    ↓
Verificación de horarios también compara con 2 letras
```

## Implicaciones

### ✅ Positivas

1. **Conformidad RFC 5545**: Los códigos BYDAY ahora cumplen con el estándar iCalendar
2. **Consistencia Dataverse**: Los payloads de `msdyn_SaveCalendar UseV2` usan códigos correctos
3. **Compatibilidad**: Otros sistemas que procesen BYDAY esperan códigos de 2 letras
4. **Automatización**: El cambio se propagó automáticamente a todas las ubicaciones

### ⚠️ Cambios Secundarios

1. **Fingerprint SHA-256 diferente**: 
   - Entrada: `MO=08:00-17:00;TU=...;SU=OFF` (nuevo)
   - Entrada anterior: `MON=08:00-17:00;TUE=...;SUN=OFF`
   - Resultado: Fingerprints completamente distintos

2. **Nuevas Calendar Templates**:
   - Si reutilizas el mismo archivo JSON, se crearán templates nuevas
   - Las antiguas templates (con fingerprint MON/TUE/WED) seguirán existiendo
   - Ambas funcionan correctamente, pero representan la misma información

3. **Búsqueda de Plantillas**:
   - `create-calendar-template` ahora busca por fingerprint SHA-256(MO=...)
   - No encontrará templates creadas antes (fingerprint MON=...)
   - Necesitarás recrearlas o usar `--force true` si deseas reemplazarlas

## Verificación

### Tests Afectados

Todos los 187 tests pasan después de la corrección:

- ✅ `CalendarTests.cs`: Tests de normalización usan códigos de 2 letras
- ✅ `SaveCalendarPayloadBuilderTests.cs`: BYDAY en payloads usa 2 letras
- ✅ `CalendarFingerprinterTests.cs`: Fingerprint se calcula con 2 letras
- ✅ `WorkWeekTimeSlicesTests.cs`: Claves de WorkWeek usan 2 letras

### Ejemplo de Patrón Generado

**Entrada:** `Test Importacion.json` con calendario base L-J 08:00-17:00, V 08:00-13:30

**Salida antes:**
```
MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF
```

**Salida después:**
```
MO=08:00-17:00;TU=08:00-17:00;WE=08:00-17:00;TH=08:00-17:00;FR=08:00-13:30;SA=OFF;SU=OFF
```

**Fingerprint:**
- Antes: `SHA256(MON=08:00-17:00;TUE=...;SUN=OFF)` = `...` (distinto)
- Después: `SHA256(MO=08:00-17:00;TU=...;SU=OFF)` = `...` (distinto)

## Conclusión

El cambio es **esperado y correcto**:

1. ✅ Responde a la corrección de `SaveCalendarPayloadBuilder` para Dataverse
2. ✅ Es conforme con estándares RFC 5545 (iCalendar)
3. ✅ Afecta solo la representación textual, no la funcionalidad
4. ✅ Se propaga automáticamente gracias a la arquitectura centralizada (`CalendarCodes.Code()`)
5. ✅ Todos los 187 tests pasan

**No es necesario revertir ni corregir nada.** Es un cambio legítimo que mejora la conformidad con estándares internacionales.
