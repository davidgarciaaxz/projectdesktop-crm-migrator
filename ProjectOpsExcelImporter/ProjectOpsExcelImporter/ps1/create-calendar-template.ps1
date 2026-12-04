#requires -Version 7
<#
.SYNOPSIS
  Crea una plantilla de calendario en Project Operations basada en un fichero JSON de proyecto (project-dump.json).

.DESCRIPTION
  Lee un fichero JSON generado por MPPReader, extrae el calendario del proyecto, calcula su fingerprint
  y crea (o verifica) la plantilla correspondiente en Dataverse. Detecta automáticamente si la plantilla
  ya existe, compara su horario, y maneja pausas de comida.

.PARAMETER JsonPath
  Ruta del fichero project-dump.json a procesar.

.PARAMETER SchemaPath
  Ruta del fichero project-dump.schema.json para validar el JSON.
  Si no se indica, se busca en la carpeta del repositorio (C:\AXPROYECTOS\...\ProjectOpsExcelImporter).
  Exit 2 si no existe.

.PARAMETER ConfigPath
  Ruta del fichero appsettings.json con las credenciales de Dataverse.
  Si no se indica, se usa el del repositorio.

.PARAMETER Execute
  Si es $true, crea la plantilla en Dataverse. Por defecto ($false), solo muestra el plan (dry-run).

.PARAMETER AllowBreaks
  Si es $true, permite pausas de comida en el calendario (formato: 09:00-13:00|15:00-19:00).
  Por defecto ($false), rechaza calendarios con pausas.

.PARAMETER Trace
  Si es $true, imprime las llamadas HTTP (GET/POST) a Dataverse. Por defecto ($false).

.EXAMPLE
  .\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json"
  # Muestra el plan de creación sin ejecutar

  .\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true
  # Crea la plantilla en Dataverse

  .\create-calendar-template.ps1 -JsonPath "C:\OESIA\13_project-dump.json" -Execute $true -AllowBreaks $true
  # Crea la plantilla incluso si tiene pausas

.NOTES
  - Exit codes:
    0 = Éxito (plantilla creada o ya existía)
    1 = Error en parámetros o JSON inválido
    2 = Plantilla o JSON no encontrados
    3 = Error de conexión a Dataverse
    4 = Verificación fallida (horario distinto de la plantilla existente, etc.)
    5 = Error inesperado

  - Si `--execute false` (dry-run), el exit code es el que tendría la ejecución real.
  - Horario con pausas: 09:00-13:00|15:00-19:00 = trabajo 09:00-19:00 + pausa 13:00-15:00.
  - Calendarios sin pausas validadas: salta exit 4 "Pausas no validadas todavía" salvo con `--allow-breaks true`.
#>
param(
    [Parameter(Mandatory=$true)]
    [string]$JsonPath,
    
    [string]$SchemaPath = "",
    [string]$ConfigPath = "",
    [bool]$Execute = $false,
    [bool]$AllowBreaks = $false,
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
        Write-Host "        Especifica la ruta con -SchemaPath, o coloca el fichero en la carpeta del repositorio" -ForegroundColor Red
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

# Compilar si es necesario
if (-not $NoBuild) {
    $proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
    Write-Host "[Info] Compilando..." -ForegroundColor Gray
    dotnet build "$proj\src\ProjectOpsExcelImporter" -c Debug -v q 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Falló la compilación" -ForegroundColor Red
        exit 1
    }
}

# Localizar el DLL
$proj = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$dll  = "$proj\src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll"
if (-not (Test-Path $dll)) {
    Write-Host "[ERROR] No existe $dll; lanza el script sin -NoBuild." -ForegroundColor Red
    exit 1
}

# Construir argumentos
$args = @(
    "create-calendar-template",
    "--json", $JsonPath,
    "--schema", $SchemaPath,
    "--config", $ConfigPath,
    "--execute", $Execute.ToString().ToLower()
)

if ($AllowBreaks) {
    $args += @("--allow-breaks", "true")
}

if ($Trace) {
    $args += @("--trace", "true")
}

# Ejecutar
Write-Host ""
Write-Host "=====================================================", `
           " JSON: $(Split-Path $JsonPath -Leaf)", `
           " Schema: $(Split-Path $SchemaPath -Leaf)", `
           " Execute: $Execute", `
           " AllowBreaks: $AllowBreaks", `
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

exit $exit
