#requires -Version 7
<#
.SYNOPSIS
  Importa un proyecto a Project Operations desde un fichero JSON (project-dump.json).

.DESCRIPTION
  Lee un fichero JSON generado por MPPReader, verifica que la plantilla de calendario existe,
  y luego importa el proyecto a Dataverse con todas sus tareas, dependencias y recursos.

.PARAMETER JsonPath
  Ruta del fichero project-dump.json a importar.

.PARAMETER SchemaPath
  Ruta del fichero project-dump.schema.json para validar el JSON.
  Si no se indica, se busca en la carpeta del repositorio.

.PARAMETER ConfigPath
  Ruta del fichero appsettings.json con las credenciales de Dataverse.
  Si no se indica, se usa el del repositorio.

.PARAMETER StatePath
  Ruta del fichero de estado (import-state.json) para reanudar importaciones.
  Si no se indica, se usa el nombre derivado del JSON.

.PARAMETER ResourcesPath
  Ruta del fichero de mapeo de recursos (resources.json).
  Si no se indica, se crea sin mapeo de recursos.

.PARAMETER Tasks
  Si es $true (default), crea las tareas del proyecto.

.PARAMETER Dependencies
  Si es $true (default), crea las dependencias entre tareas.

.PARAMETER Progress
  Si es $true (default), carga el avance de tareas desde el MPP.
  Implica: --tasks true, --dependencies true, --resources true.

.PARAMETER WorkHours
  Si es $true (default), crea las horas de trabajo y excepciones del calendario.

.PARAMETER Trace
  Si es $true, imprime las llamadas HTTP (GET/POST) a Dataverse. Por defecto ($false).

.EXAMPLE
  .\import.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json"
  # Importa con parámetros por defecto (tasks, dependencies, progress)

  .\import.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json" -Trace $true
  # Importa mostrando llamadas HTTP

  .\import.ps1 -JsonPath "C:\OESIA\JSON\proyecto_project-dump.json" -Progress $false
  # Importa sin cargar avance de tareas

.NOTES
  - Exit codes:
    0 = Éxito
    2 = Error en parámetros o validación
    3 = Error de conexión a Dataverse
    4 = Falla de plantilla de calendario (no existe o horario distinto)
    5 = Otro error inesperado

  - Si el proyecto ya existe (identificado por axz_mppguid), se reutiliza sin crear duplicado.
  - El fichero de estado permite reanudar una importación interrumpida.
  - Parámetros recomendados: Tasks, Dependencies, Progress y WorkHours todos en $true.
#>
param(
    [Parameter(Mandatory=$true)]
    [string]$JsonPath,
    
    [string]$SchemaPath = "",
    [string]$ConfigPath = "",
    [string]$StatePath = "",
    [string]$ResourcesPath = "",
    [bool]$Tasks = $true,
    [bool]$Dependencies = $true,
    [bool]$Progress = $true,
    [bool]$WorkHours = $true,
    [bool]$Trace = $false,
    [switch]$NoBuild
)

[Console]::OutputEncoding = [Text.Encoding]::UTF8

# Validar que el JSON existe
if (-not (Test-Path $JsonPath -PathType Leaf)) {
    Write-Host "[ERROR] El fichero JSON no existe: $JsonPath" -ForegroundColor Red
    exit 2
}

# Resolver SchemaPath: si no se indica, buscar en la carpeta del repositorio
if (-not $SchemaPath) {
    $repoBase   = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
    $schemaName = "project-dump.schema.json"
    $SchemaPath = Join-Path $repoBase $schemaName
    
    if (-not (Test-Path $SchemaPath)) {
        Write-Host "[ERROR] No se encontró $schemaName en $repoBase" -ForegroundColor Red
        exit 2
    }
}

# Resolver ConfigPath: si no se indica, usar el del repositorio
if (-not $ConfigPath) {
    $proj      = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
    $ConfigPath = Join-Path $proj "appsettings.json"
}

if (-not (Test-Path $ConfigPath -PathType Leaf)) {
    Write-Host "[ERROR] No se encontró appsettings.json: $ConfigPath" -ForegroundColor Red
    exit 2
}

# Resolver StatePath: si no se indica, usar nombre derivado del JSON
if (-not $StatePath) {
    $jsonName  = [IO.Path]::GetFileNameWithoutExtension($JsonPath)
    $dir       = Split-Path $JsonPath -Parent
    $StatePath = Join-Path $dir "import-state-$jsonName.json"
}

# Compilar si es necesario
if (-not $NoBuild) {
    $proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
    Write-Host "[Info] Compilando..." -ForegroundColor Gray
    dotnet build "$proj\src\ProjectOpsExcelImporter" -c Debug -v q 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Falló la compilación" -ForegroundColor Red
        exit 2
    }
}

# Localizar el DLL
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$dll  = "$proj\src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll"
if (-not (Test-Path $dll)) {
    Write-Host "[ERROR] No existe $dll; lanza el script sin -NoBuild." -ForegroundColor Red
    exit 2
}

# Construir argumentos
$args = @(
    "import",
    "--json", $JsonPath,
    "--schema", $SchemaPath,
    "--config", $ConfigPath,
    "--state", $StatePath,
    "--tasks", $Tasks.ToString().ToLower(),
    "--dependencies", $Dependencies.ToString().ToLower(),
    "--progress", $Progress.ToString().ToLower(),
    "--workweeks", $WorkHours.ToString().ToLower()
)

if ($ResourcesPath) {
    if (Test-Path $ResourcesPath) {
        $args += @("--resources", $ResourcesPath)
    } else {
        Write-Host "[WARN] Fichero de recursos no encontrado: $ResourcesPath (se ignorará)" -ForegroundColor Yellow
    }
}

if ($Trace) {
    $args += @("--trace", "true")
}

# Ejecutar
Write-Host ""
Write-Host "=====================================================", `
           " JSON: $(Split-Path $JsonPath -Leaf)", `
           " Tasks: $Tasks, Dependencies: $Dependencies", `
           " Progress: $Progress, WorkHours: $WorkHours", `
           " Trace: $Trace", `
           "=====================================================" `
           -Separator "`n" -ForegroundColor Cyan

$clock = [Diagnostics.Stopwatch]::StartNew()
Write-Host ""
dotnet $dll @args
$exit = $LASTEXITCODE
$clock.Stop()

Write-Host ""
Write-Host ("=" * 53)
$color = if ($exit -eq 0) { 'Green' } else { 'Red' }
$message = "[Timing] Total: {0:N1} s (exit {1})" -f $clock.Elapsed.TotalSeconds, $exit
Write-Host $message -ForegroundColor $color
Write-Host ("=" * 53)

if ($exit -eq 0) {
    Write-Host "✅ Importación completada exitosamente" -ForegroundColor Green
    Write-Host "   Estado: $StatePath" -ForegroundColor Gray
} else {
    Write-Host "❌ Importación falló (exit $exit)" -ForegroundColor Red
    Write-Host "   Ver logs para más detalles" -ForegroundColor Gray
}

exit $exit
