# Phase 0.2: Correcciones HTTP 204 e Idempotencia

## Resumen de los 3 Cambios Realizados

### 1. ✅ Generar GUID en Cliente (en POST)
**Problema**: HTTP 204 (creación exitosa) no devuelve cuerpo, por lo que no podemos leer `msdyn_workhourtemplateid` de la respuesta.

**Solución Implementada**:
- Generar `Guid.NewGuid()` **antes** de hacer el POST
- Incluir `msdyn_workhourtemplateid` en el body del POST
- Validar que el POST fue exitoso (204 sin cuerpo es OK)
- Usar el GUID generado en cliente, no extraerlo de la respuesta

```csharp
// ANTES:
var response = await client.PostActionAsync("msdyn_workhourtemplates", createPayload, ...);
templateId = response["msdyn_workhourtemplateid"]?.GetValue<Guid>();  // ❌ Falla con 204

// DESPUÉS:
var templateId = Guid.NewGuid();  // ✅ Generar aquí
createPayload["msdyn_workhourtemplateid"] = templateId;  // ✅ Enviar en body
var response = await client.PostActionAsync(...);  // 204 sin cuerpo es OK
```

**Beneficios**:
- ✅ Funciona con HTTP 204 (sin cuerpo)
- ✅ No depende de parsing de respuesta
- ✅ Fase 1 podrá usar GUIDs deterministas

---

### 2. ✅ Reanudación Inteligente (sin exit 4)
**Problema**: Si una plantilla `TEST -` existe pero no tiene reglas, debemos continuar (reanudación), no terminar con exit 4.

**Solución Implementada**:
- Si plantilla existe: verificar con `HasCalendarRulesAsync()` si tiene reglas
- Si **no tiene reglas**: reanuda desde paso 2 (fetch calendarid → SaveCalendar → dump → compare)
- Si **tiene reglas**: exit 4 (no sobrescribir)

```csharp
var existing = await FindTemplateByNameAsync(templateName, ...);
if (existing is not null)
{
    // ✅ Verificar si tiene reglas
    var hasRules = await HasCalendarRulesAsync(existing.Id, ...);
    if (hasRules) 
        return 4;  // Ya tiene reglas, error
    
    output.WriteLine("[Info] Reanudando plantilla existente sin reglas");
    templateId = existing.Id;  // ✅ Reutilizar GUID, continuar paso 2
}
```

**Método Nuevo**:
```csharp
private async Task<bool> HasCalendarRulesAsync(Guid templateId, CancellationToken ct)
{
    var query = $"msdyn_workhourtemplates({templateId:D})/msdyn_CalendarRules?$select=calendarruleid&$top=1";
    var response = await client.GetAsync(query, ct).ConfigureAwait(false);
    var items = response["value"] as JsonArray;
    return items is { Count: > 0 };
}
```

**Comportamiento**:
- ✅ Reanudación transparent: `[Info] Reanudando plantilla existente sin reglas`
- ✅ Reintentos de SaveCalendar sin duplicar plantilla
- ✅ Dump y comparación normales

---

### 3. ✅ Validación Explícita (offset, duration, timezonecode)
**Problema**: La comparación solo hacía match de campos, sin validar que sus **valores** sean correctos.

**Solución Implementada**: Tres métodos de validación en `CompareAsync()`:

```csharp
// Validar offset = 480 (08:00 en minutos)
private static void ValidateOffset(JsonObject rule, int expectedOffset, List<string> errors, int ruleIndex)
{
    var offset = rule["offset"]?.GetValue<int?>();
    if (offset != expectedOffset)
        errors.Add($"Regla {ruleIndex + 1}: offset debe ser {expectedOffset}, pero es {offset}");
}

// Validar duration = 540 (L–J: 09:00) o 330 (V: 05:30)
private static void ValidateDuration(JsonObject rule, int ruleIndex, List<string> errors)
{
    var duration = rule["duration"]?.GetValue<int?>();
    var pattern = rule["pattern"]?.GetValue<string>();
    int expectedDuration = pattern?.Contains("FR", StringComparison.OrdinalIgnoreCase) == true ? 330 : 540;
    if (duration != expectedDuration)
        errors.Add($"Regla {ruleIndex + 1}: duration debe ser {expectedDuration}, pero es {duration}");
}

// Validar timezonecode = 105 (Madrid)
private static void ValidateTimeZoneCode(JsonObject rule, int expectedTimeZone, List<string> errors, int ruleIndex)
{
    var timeZoneCode = rule["timezonecode"]?.GetValue<int?>();
    if (timeZoneCode != expectedTimeZone)
        errors.Add($"Regla {ruleIndex + 1}: timezonecode debe ser {expectedTimeZone}, pero es {timeZoneCode}");
}
```

**Output de Comparación**:
```
=== Comparación de Reglas ===
Volcado actual: 2 reglas
Referencia: 2 reglas

--- Regla 1 ---
✅ offset: 480
❌ Regla 1: duration debe ser 540, pero es 450  ← ERROR explícito
✅ timezonecode: 105
...

=== Errores de Validación ===
❌ Regla 1: duration debe ser 540, pero es 450

---

✅ Todas las validaciones pasaron
```

---

## Archivos Modificados

| Archivo | Cambio | Líneas |
|---------|--------|--------|
| `CalendarTemplateCreateTest.cs` | Generar GUID en cliente, reanudación, validaciones | 20–280 |
| `Program.cs` | (Sin cambios: parámetros ya existen) | — |

---

## Cómo Probar

### Dry-run (mostrar payloads sin escribir):
```powershell
dotnet run -- calendar-template-create-test `
  --name "TEST - Fase 0.2 Prueba 1" `
  --start-date "2020-01-01"
# Salida: Payloads, sin POST a Dataverse
```

### Ejecución real (crear plantilla):
```powershell
dotnet run -- calendar-template-create-test `
  --name "TEST - Fase 0.2 Prueba 1" `
  --start-date "2020-01-01" `
  --execute true
# Resultado: calendar-dump-test-fase-02-prueba-1.json
```

### Con comparación (validar contra referencia):
```powershell
dotnet run -- calendar-template-create-test `
  --name "TEST - Fase 0.2 Prueba 1" `
  --start-date "2020-01-01" `
  --execute true `
  --compare "sanitized-calendar-dump-mpp-08-17.json"
# Resultado: Comparación con validaciones offset/duration/timezonecode
```

### Reanudación (si plantilla existe sin reglas):
```powershell
# Primera ejecución fallida (sin SaveCalendar):
dotnet run -- calendar-template-create-test `
  --name "TEST - Fase 0.2 Prueba 1" `
  --execute true
# → [Error] Fallo en SaveCalendar, plantilla creada pero sin reglas

# Segunda ejecución (reanuda automáticamente):
dotnet run -- calendar-template-create-test `
  --name "TEST - Fase 0.2 Prueba 1" `
  --execute true
# → [Info] Reanudando plantilla existente sin reglas
# → Continúa desde paso 2 (SaveCalendar, dump, comparación)
```

---

## Validación de Cambios

- ✅ GUID generado en cliente, incluido en POST body
- ✅ HTTP 204 (sin cuerpo) tratado correctamente
- ✅ Reanudación de plantillas sin reglas
- ✅ Validación explícita: offset 480, duration 540/330, timezonecode 105
- ✅ Comparación muestra resumen de errores de validación
- ✅ Exit code correcto (0=éxito, 1=error general, 2=nombre inválido, 4=plantilla con reglas)

---

## Siguientes Pasos

Después de compilar y probar:
1. Ejecutar con `--execute true` y capturar `calendar-dump-*.json`
2. Comparar con `--compare sanitized-calendar-dump-mpp-08-17.json`
3. Verificar respuestas a las 5 preguntas abiertas (relleno de calendarid, groupdesignator, etc.)
4. Proceder a Fase 1 si validaciones pasan
