# ExecutionTaskBoard v2.0.6 - Documentación y Solución de Idioma 3082

**Fecha**: 01/12/2026  
**Versión de Solución**: `2.0.6.0` (Managed)  
**Versión de Control PCF**: `1.4.3` (código `2.0.6`)

---

## 🔍 Causa del aviso de Dataverse con el idioma 3082

El mensaje recibido:
> *"Se importó la solución 'Execution Task Board', pero es posible que uno o varios flujos no se hayan activado: Translated labels for the following languages could not be imported because they have not been enabled for this organization: 3082..."*

Se debía a que los metadatos de la solución de Dataverse (`Solution.xml` y `Customizations.xml`) conservaban referencias al idioma español (`3082`):
1. [Customizations.xml](C:/AXPROYECTOS/OESIA_ProjectMigrator/projectdesktop-crm-migrator/PCF/ExecutionTaskBoard/Solution/src/Other/Customizations.xml:45): Tenía `<Language>3082</Language>` bajo la sección `<Languages>`.
2. [Solution.xml](C:/AXPROYECTOS/OESIA_ProjectMigrator/projectdesktop-crm-migrator/PCF/ExecutionTaskBoard/Solution/src/Other/Solution.xml:6): Tenía `<LocalizedName description="..." languagecode="3082" />` en el nombre de la solución y en el editor (*Publisher*).
3. El paquete `.zip` anterior aún no había sido recompilado mediante MSBuild con el nuevo empaquetado administrado.

---

## 🛠️ Acciones realizadas para v2.0.6.0

1. **Eliminación total del idioma 3082 de los archivos de la solución**:
   - `Customizations.xml`: Se removió `<Language>3082</Language>`, quedando exclusivamente `1033` (inglés).
   - `Solution.xml`: Se removieron todas las etiquetas `<LocalizedName ... languagecode="3082" />`.
2. **Incremento de versión para actualización en Dataverse**:
   - `Solution.xml`: `<Version>2.0.6.0</Version>` (permite realizar actualización directa en Dataverse sin desinstalar).
   - `ControlManifest.Input.xml`: versión de control actualizada a `1.4.3`.
   - `constants.ts`: `PCF_VERSION = "2.0.6"`.
3. **Recompilación y empaquetado de la solución administrada**:
   - Ejecutado `dotnet/MSBuild restore` y `MSBuild /t:build /p:configuration=Release`.
   - Empaquetada la solución administrada en [ExecutionTaskBoard.zip](C:/AXPROYECTOS/OESIA_ProjectMigrator/projectdesktop-crm-migrator/PCF/ExecutionTaskBoard/Solution/bin/Release/ExecutionTaskBoard.zip).
   - Verificado internamente dentro del `.zip`: `customizations.xml`, `solution.xml` y `ControlManifest.xml` limpios al 100% de referencias a `3082`.
