# Decisión de Diseño: Códigos de Día (3 vs 2 letras)

## Resumen
Se mantienen dos sistemas de codificación para días de la semana:
- **Code() - 3 letras (MON..SUN)**: Para identificadores internos (canonical, fingerprint, keys) - **ESTABLE**
- **ByDayCode() - 2 letras (MO..SU)**: Para payloads RFC 5545 (msdyn_SaveCalendar) - **RFC 5545**

## Justificación

### Por qué mantener 3 letras en identificadores internos
1. **Estabilidad**: El canonical, fingerprint y NormalizedWorkWeek.Key son identificadores que no deben cambiar.
2. **Impacto roto**: Cambiar a 2 letras rompe:
   - Búsqueda de plantillas existentes (fingerprint no encontrado)
   - Deduplicación de plantillas (creación de duplicadas)
   - State del importador (claves de WorkWeeks cambiadas)
   - Determinismo de GUIDs (templates.Where(t => t.Fingerprint == expectedFingerprint))
3. **RFC 5545 es SOLO para BYDAY**: El estándar RFC 5545 se aplica únicamente al patrón `BYDAY` del payload de la API de Dataverse, no a nuestros identificadores internos.

### Por qué usar 2 letras en BYDAY
1. **RFC 5545**: El estándar especifica códigos de 2 letras: MO, TU, WE, TH, FR, SA, SU.
2. **Dataverse API**: msdyn_SaveCalendar espera BYDAY en RFC 5545.
3. **Localizacion**: Nuestros identificadores internos pueden usar 3 letras sin afectar la API externa.

## Implementación

### CalendarCodes.cs
```csharp
// Identificadores internos: 3 letras (ESTABLE)
public static string Code(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MON", DayOfWeek.Tuesday => "TUE", // ...
};

// RFC 5545 BYDAY: 2 letras (SOLO para payloads)
public static string ByDayCode(DayOfWeek day) => day switch
{
    DayOfWeek.Monday => "MO", DayOfWeek.Tuesday => "TU", // ...
};
```

### Uso en el código
- **Code()** se usa en:
  - `NormalizedCalendar.CanonicalPattern` ("MON=08:00-17:00;...")
  - `CalendarFingerprint` (SHA-256)
  - `NormalizedWorkWeek.Key` (idempotencia)
  - `DisplayPattern` ("MON-FRI 09:00-13:00; SAT-SUN OFF")
  - `CalendarTemplateNaming.BuildName()` (patrón compacto)

- **ByDayCode()** se usa SOLO en:
  - `ExpectedCalendarBuilder.DayGroup.BYDAYPattern` (FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE...)
  - `SaveCalendarPayloadBuilder` (payload msdyn_SaveCalendar)

## Validación

### Test de Regresión
- **Test Importacion.json**:
  - Canonical: `MON=08:00-17:00;TUE=08:00-17:00;WED=08:00-17:00;THU=08:00-17:00;FRI=08:00-13:30;SAT=OFF;SUN=OFF` ✓
  - Fingerprint: `EFC71866A6AAFC982E759C87FB6AABFD8737633750579B422B105EC9865DC5DE` ✓
  - GUID (plantilla): `233b0788-7eb8-2759-89f5-fe927af70812` ✓

- **Payload WorkWeek 2027** (L-V 08:00-15:00):
  - BYDAY: `MO,TU,WE,TH,FR` ✓ (2 letras)
  - Payload exacto: `{"CalendarId":"...","EntityLogicalName":"msdyn_project","TimeZoneCode":105,"IsVaried":false,"UseV2":true,"RecurrenceEndDate":"2027-09-30T23:59:00Z","RulesAndRecurrences":[{"RecurrencePattern":"FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR","Rules":[{"StartTime":"2027-06-01T08:00:00Z","EndTime":"2027-06-01T15:00:00Z","Effort":1,"WorkHourType":0}]}]}` ✓

## Impacto
- ✅ Plantillas encontradas correctamente (fingerprint estable)
- ✅ Deduplicación funciona (no crea duplicadas)
- ✅ State se mantiene estable (claves de WorkWeeks no cambian)
- ✅ Payloads correctos para Dataverse (RFC 5545)
- ✅ Importador idempotente

## Referencias
- RFC 5545: https://tools.ietf.org/html/rfc5545#section-3.3.10
- Dataverse msdyn_SaveCalendar: Espera BYDAY en RFC 5545
- CalendarCodes.cs: `Code()` (3 letras) y `ByDayCode()` (2 letras)
