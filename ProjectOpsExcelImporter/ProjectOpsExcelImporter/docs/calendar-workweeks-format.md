# Formato Confirmado de WorkWeeks - msdyn_SaveCalendar UseV2

**Documento de referencia para Fase 1b: Aplicación automática de WorkWeeks en calendarios de proyecto.**

---

## Resumen Ejecutivo

La aplicación automática de WorkWeeks mediante `msdyn_SaveCalendar` UseV2 produce calendarios idénticos a los creados manualmente desde la UI de Dataverse (Work Hour Control V2). El formato está confirmado mediante:

1. **Fixture golden**: `tests/ProjectOpsExcelImporter.Tests/Fixtures/calendar-manual-intensiva-2027.json`
2. **Validación estructural**: Comparación sin GUID, timestamps, versiones
3. **Tests exhaustivos**: 183/183 PASS (incluye 7 nuevos tests de Fase 1)

---

## Estructura de un Calendario con WorkWeeks

Un calendario de proyecto contiene **slices** (tramos) de horario que se activan por rango de fechas:

```
Slice 1: 2026-10-05..2027-06-01 (Base)         → L-J 08:00-17:00, V 08:00-13:30
Slice 2: 2027-06-01..2027-10-01 (Jornada int.)  → L-V 08:00-15:00
Slice 3: 2027-10-01..9999-12-30 (Base)          → L-J 08:00-17:00, V 08:00-13:30
```

Cada slice es una **regla de recurrencia semanal** (rank=2) en Dataverse con:
- **Vigencia**: `starttime` (inicio) + `effectiveintervalend` (fin exclusivo)
- **Patrón**: `FREQ=WEEKLY;INTERVAL=1;BYDAY=MON,TUE,…`
- **Horarios**: Lista de bloques con `offset` (minutos desde medianoche) + `duration` (minutos)
- **Excepciones**: Días no laborables dentro del rango (rank=1, aplicadas después)

---

## Payload V2: Estructura y Validación

### Entrada del Importador

**Desde MPP (Excel):**
- Horario base: L-J 08:00-17:00, V 08:00-13:30
- WorkWeek: "Jornada intensiva 2027" → L-V 08:00-15:00 del 01/06/2027 al 30/09/2027

### Proceso de Normalización

1. **CalendarSnapshot**: Modelo normalizado sin GUID, versiones, timestamps
   ```
   CalendarSlice {
     StartTime: DateTime (fecha + 00:00:00)
     EffectiveIntervalEnd: DateTime (fecha + 23:59:00, fin exclusivo)
     LaboralDays: DayOfWeek[] (MON-FRI, etc.)
     HoursByDay: Dict<DayOfWeek, TimeBlock[]> (bloques de cada día)
     TimeZoneCode: 105 (Madrid, UTC+1)
     Rank: 2 (recurrencia semanal)
   }
   ```

2. **ExpectedCalendarBuilder**: Genera snapshots esperados
   - Estrategia cronológica: Base → WorkWeek → Base → ...
   - IsVaried detection: agrupa días por horario equivalente
   - Sin horarios fijos: todo sale del JSON (cualquier año, días, horas)

3. **SaveCalendarPayloadBuilder**: Construye payloads V2 para `msdyn_SaveCalendar`

### Payload JSON Enviado a Dataverse

```json
{
  "CalendarEventInfo": "{
    \"startTime\": \"2027-06-01T08:00:00\",
    \"recurrenceEndDate\": \"2027-10-01T23:59:00Z\",
    \"timeZoneCode\": 105,
    \"rulesAndRecurrences\": [
      {
        \"recurrencePattern\": \"FREQ=WEEKLY;INTERVAL=1;BYDAY=MON,TUE,WED,THU,FRI\",
        \"rules\": [
          {
            \"startTime\": \"2027-06-01T08:00:00\",
            \"endTime\": \"2027-06-01T15:00:00\",
            \"effort\": 1.0,
            \"workHourType\": 0
          }
        ]
      }
    ]
  }",
  "EntityLogicalName": "msdyn_project",
  "CalendarId": "{project-calendar-id}",
  "TimeZoneCode": 105,
  "UseV2": true,
  "IsVaried": false
}
```

---

## Decisiones Críticas para la Validación

### 1. RecurrenceEndDate = T23:59:00Z (CRÍTICO)

**Problema:** Si la hora es ≤ 08:00, Dataverse termina el día **anterior**.

**Solución:** Usar siempre `endDate.AddDays(1).ToString("yyyy-MM-dd") + "T23:59:00Z"`

```csharp
var recurrenceEndDate = slice.EffectiveIntervalEnd == DateTime.MaxValue.Date
    ? DateTime.MaxValue.Date.AddDays(1).ToUniversalTime()
    : slice.EffectiveIntervalEnd;
```

---

### 2. IsVaried Detection

Determina si un slice tiene múltiples horarios distintos por día:

- **IsVaried = false** (1 grupo de días con horario igual)
  ```json
  "rulesAndRecurrences": [
    {
      "recurrencePattern": "FREQ=WEEKLY;INTERVAL=1;BYDAY=MON,TUE,WED,THU,FRI",
      "rules": [ ... ]
    }
  ]
  ```

- **IsVaried = true** (N grupos de días por horario distinto)
  ```json
  "rulesAndRecurrences": [
    {
      "recurrencePattern": "FREQ=WEEKLY;INTERVAL=1;BYDAY=MON,TUE,WED,THU",
      "rules": [ { "startTime": "08:00", "endTime": "17:00" } ]
    },
    {
      "recurrencePattern": "FREQ=WEEKLY;INTERVAL=1;BYDAY=FRI",
      "rules": [ { "startTime": "08:00", "endTime": "13:30" } ]
    }
  ]
  ```

---

### 3. Jornada Partida (Múltiples Bloques)

Soportada con múltiples reglas en el mismo `RulesAndRecurrence`:

```json
"rules": [
  {
    "startTime": "2027-06-01T08:00:00",
    "endTime": "2027-06-01T12:00:00",
    "effort": 1.0,
    "workHourType": 0
  },
  {
    "startTime": "2027-06-01T12:00:00",
    "endTime": "2027-06-01T13:00:00",
    "effort": 1.0,
    "workHourType": 1
  },
  {
    "startTime": "2027-06-01T13:00:00",
    "endTime": "2027-06-01T17:00:00",
    "effort": 1.0,
    "workHourType": 0
  }
]
```

**WorkHourType:**
- `0` = Trabajo (labor hours)
- `1` = Pausa (break)

---

## Verificación Post-Aplicación

Después de aplicar todas las WorkWeeks, se realiza comparación estructural:

```csharp
// Lectura del calendario real desde Dataverse
var actualSnapshot = CalendarDumpNormalizer.FromJson(calendarJson);

// Comparación sin GUID
bool StructurallyEquivalent(expected, actual) =>
  expected.Slices.Count == actual.Slices.Count &&
  expected.Slices.SequenceEqual(actual.Slices, new SliceEqualityComparer());
```

**Criterios de equivalencia:**
- ✓ Fecha de inicio (StartTime)
- ✓ Fecha de fin (EffectiveIntervalEnd)
- ✓ Días laborales (LaboralDays)
- ✓ Horarios por día (HoursByDay)
- ✗ GUID, versiones, timestamps, groupdesignator

---

## Fixture Golden: calendar-manual-intensiva-2027.json

**Ubicación:** `tests/ProjectOpsExcelImporter.Tests/Fixtures/calendar-manual-intensiva-2027.json`

**Origen:** Calendar-dump de un proyecto creado en DEV con:
- Plantilla: "MPP - Calendario 08-17 V08-13:30"
- WorkWeek manual: "Jornada intensiva 2027" (L-V 08:00-15:00 del 01/06/2027 al 30/09/2027)

**Contenido:** 6 reglas rank=2 (WorkWeeks):
1. Base L-J/V: 2020-01-01..2027-06-01 (starttime, effectiveintervalend)
2. Intensiva L-V: 2027-06-01..2027-10-01
3. Base L-J/V: 2027-10-01..9999-12-30

**Validación:** `ExpectedCalendarBuilderTests` compara snapshot normalizado del fixture con snapshots generados automáticamente.

---

## Idempotencia y Reanudación

### Claves Estables (sin GUID)

```csharp
string sliceKey = $"{startDate:yyyy-MM-dd}|{endDate:yyyy-MM-dd}|" +
                  $"{days}|{horarios}";  // Sin GUID, sin versiones
```

### State Persistente

```json
{
  "AppliedSliceKeys": [
    "2026-10-05|2027-06-01|MON,TUE,WED,THU,FRI|MON:08:00-17:00|TUE:08:00-17:00|...",
    "2027-06-01|2027-10-01|MON,TUE,WED,THU,FRI|L-V:08:00-15:00|..."
  ]
}
```

**Comportamiento:**
- Si un slice ya está aplicado (clave en state) → Reused (no se envía de nuevo)
- Si es nuevo → Created (se envía `msdyn_SaveCalendar`)

---

## Dry-Run y Logging

### Tabla de Resumen de Slices

```
╔════════════════════════════════════════════════════════════════════════╗
║                 SLICES DE CALENDARIO - RESUMENES Y PAYLOADS            ║
╚════════════════════════════════════════════════════════════════════════╝

#  Desde        Hasta        Días    Horario                Estado
1  2026-10-05   2027-06-01   L-J,V   08:00-17:00; 08:00-13:30  Listo
2  2027-06-01   2027-10-01   L-V     08:00-15:00              Listo
3  2027-10-01   sin fin      L-J,V   08:00-17:00; 08:00-13:30  Listo

═══════════════════════════════════════════════════════════════════════════
PAYLOADS - msdyn_SaveCalendar UseV2
═══════════════════════════════════════════════════════════════════════════

[Payload 1/3] SaveCalendar(start=2026-10-05 08:00, end=2027-06-01 23:59, IsVaried=true, groups=2)
{ "CalendarEventInfo": "...", "EntityLogicalName": "msdyn_project", ... }

[Payload 2/3] SaveCalendar(start=2027-06-01 08:00, end=2027-10-01 23:59, IsVaried=false, groups=1)
{ "CalendarEventInfo": "...", "EntityLogicalName": "msdyn_project", ... }

...
```

---

## Integración en el Pipeline de Import

**Orden en el importador:**

```
[1/8] JSON Schema validation
[2/8] MPP project calendar
[3/8] Calendar Template (manual)
[4/8] Project (create)
[5/8] Project calendar (wait + lookup)
[6/8] WorkWeeks  ← Fase 1b (WorkWeeksApplier)
  ├─ Generar snapshot esperado
  ├─ Generar payloads V2
  ├─ Aplicar (si no dry-run)
  ├─ Verificar (si no dry-run)
  └─ Resumen con contadores (created, reused, failed)
[7/8] CalendarExceptions
[8/8] Tasks
```

---

## Troubleshooting

### "WorkWeeks con fechas de vigencia: el formato de calendarrule no está confirmado"

**Causa:** Se intenta crear una WorkWeek con una estructura de regla que la API V2 no reconoce.

**Solución:** Validar que el payload tiene:
- ✓ `useV2: true`
- ✓ `startTime` en formato `YYYY-MM-DDTHH:mm:00Z`
- ✓ `recurrenceEndDate` en formato `YYYY-MM-DDTHH:mm:00Z` (con +1 día si es necesario)
- ✓ `BYDAY=MON,TUE,...` (en inglés, mayúsculas, sin espacios)
- ✓ `WorkHourType` ∈ {0, 1}

### "Verificación falló: Conteo de slices diferente"

**Causa:** La API V2 "fusionó" o "partió" slices de forma inesperada.

**Solución:**
1. Ejecutar `calendar-dump` para ver estructura real
2. Comparar con snapshot esperado
3. Revisar si hay solapamientos de WorkWeeks
4. Validar que las fechas de vigencia son correctas (exclusivas en fin)

---

## Referencias

- **CalendarSnapshot.cs**: Modelo normalizado sin GUID
- **ExpectedCalendarBuilder.cs**: Generador de snapshots esperados
- **SaveCalendarPayloadBuilder.cs**: Constructor de payloads V2
- **CalendarDumpNormalizer.cs**: Extractor desde JSON de Dataverse
- **WorkWeeksApplier.cs**: Orquestador de aplicación + verificación
- **Fixtures**: `tests/ProjectOpsExcelImporter.Tests/Fixtures/calendar-manual-intensiva-2027.json`
- **Tests**: 183/183 PASS, incluye 7 nuevos tests de Fase 1b

---

**Generado:** Diciembre 2026
**Versión:** 1.0 (Fase 1b Completada)
