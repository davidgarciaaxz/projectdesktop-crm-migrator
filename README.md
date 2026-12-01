# projectdesktop-crm-migrator

Repositorio de herramientas y soluciones para migrar y operar proyectos en Dynamics 365 Project Operations desde Microsoft Project y para visualizar y conservar información de planificación en Dataverse.

## Arquitectura funcional

El flujo principal del repositorio es:

```text
Fichero .mpp
   │
   ▼
MPPReader ── project-dump.json / schema
   │
   ▼
ProjectOpsExcelImporter ── Schedule APIs / Dataverse Web API ──► Project Operations
   │                                                            │
   │                                                            ├── ResourceCalendarViewer (PCF)
   │                                                            └── MultipleBaseLine (líneas base)
   ▼
Soluciones Dataverse exportadas (solutions/)
```

## Componentes

| Componente | Tecnología | Función |
|---|---|---|
| [MPPReader](MPPReader/README.md) | .NET 8, MPXJ.Net | Lee archivos `.mpp` y genera informes JSON, texto y CSV sin Microsoft Project instalado. |
| [ProjectOpsExcelImporter](ProjectOpsExcelImporter/ProjectOpsExcelImporter/README.md) | .NET 8 | Valida el volcado MPP y crea proyectos, calendarios, tareas, dependencias, recursos y asignaciones mediante Project Schedule APIs. |
| [ResourceCalendarViewer](ResourceCalendarViewer/) | PCF, React 16, TypeScript | Visualiza semanas, meses y cronologías de calendarios de recursos en una experiencia Dataverse. |
| [MultipleBaseLine](MultipleBaseLine/ProjectOpsMultipleBaseLines/) | .NET Standard 2.0, .NET Framework 4.6.2, .NET 8 | Crea y protege fotografías históricas del proyecto, tareas, dependencias y asignaciones. |
| [solutions/](solutions/) | Pacquete de solución Dataverse/Power Platform | Metadatos exportados, ensamblados de plugins, API personalizadas, acciones de aplicación y recursos web. |
| [scripts/](scripts/) | Python | Autenticación, registro de plugins/API y aprovisionamiento auxiliar de Project Baselines. |

## Convenciones

- Los identificadores lógicos personalizados usan el prefijo `axz_`.
- Las entidades estándar de Project Operations se referencian con prefijos `msdyn_`.
- Las operaciones de planificación deben usar las Project Schedule APIs cuando el contenido es creado o actualizado por el motor de Project Operations.
- Los datos no deben enviarse directamente a entidades de planificación mediante una operación CRUD ordinaria.
- Las soluciones en `solutions/` son artefactos de Dataverse; no sustituye a los proyectos fuente.
- Los secretos, configuración local, cachés de autenticación y carpetas `bin/obj/node_modules` no deben versionarse.

## Prerequisitos

- Visual Studio Enterprise 2026 o .NET SDK compatible.
- .NET 8 SDK.
- .NET Framework 4.6.2 para los proyectos clásicos y PCF.
- PowerShell 7 para scripts paralelos donde se indique.
- Python 3 para los scripts auxiliares de `scripts/`.
- Acceso a un entorno de Dataverse con Dynamics 365 Project Operations.
- Licencia y permisos adecuados para usar las Project Schedule APIs. El importador requiere autenticación delegada nominativa.
- Para trabajar con PCF: Node.js compatible con las versiones del paquete y herramientas PCF.

## Compilación rápida

```powershell

# Líneas base
dotnet restore MultipleBaseLine/ProjectOpsMultipleBaseLines/ProjectOpsMultipleBaseLines.slnx
dotnet build MultipleBaseLine/ProjectOpsMultipleBaseLines/ProjectOpsMultipleBaseLines.slnx
dotnet test MultipleBaseLine/ProjectOpsMultipleBaseLines/tests/ProjectOpsMultipleBaseLines.Tests

```

## Seguridad y operación

- El acceso a Dataverse se realiza con usuario delegado en el importador y con identidad de plug-in en los plugins.
- Las credenciales no están en el código. `appsettings.json` debe mantenerse fuera de control de versiones.
- Los scripts Python necesitan variables de entorno o caché de autenticación compatibles con Azure CLI y MSAL.
- La generación de una línea base elimina y recrea las entidades hijas asociadas a una cabecera antes de marcarla como completada.
- Una línea base con estado `Completed`, `Approved` o `Superseded` no puede modificarse ni eliminarse por sus plugins de inmutabilidad.

## Documentación detallada

- [Arquitectura técnica](docs/architecture.md)
- [Project Baselines](docs/project-baselines.md)
