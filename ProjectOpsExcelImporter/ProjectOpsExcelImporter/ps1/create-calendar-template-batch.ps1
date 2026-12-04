#requires -Version 7
<#
.SYNOPSIS
  Crea plantillas de calendario en lote para múltiples ficheros JSON de proyecto.

.DESCRIPTION
  Procesa varios ficheros *.json de una carpeta en paralelo, crea sus plantillas de calendario
  en Project Operations y genera un resumen con el resultado de cada una.

.PARAMETER JsonDir
  Carpeta que contiene los ficheros *.json. Por defecto: C:\AXPROYECTOS\OESIA_ProjectEjemplos\JSON

.PARAMETER SchemaPath
  Ruta del fichero project-dump.schema.json (opcional; se busca en JsonDir si no se indica).

.PARAMETER ConfigPath
  Ruta del fichero appsettings.json con credenciales Dataverse (opcional).

.PARAMETER Parallel
  Número de plantillas a crear en paralelo. Por defecto: 3.

.PARAMETER Only
  Crear solo los ficheros cuyos números estén en este array. Ej: @(3,4,6) solo crea los que empiezan con 03_, 04_, 06_.

.PARAMETER Execute
  Si es $true, crea las plantillas. Por defecto ($false), solo muestra planes (dry-run).

.PARAMETER AllowBreaks
  Si es $true, permite pausas de comida. Por defecto ($false).

.PARAMETER Trace
  Si es $true, imprime llamadas HTTP. Por defecto ($false).

.PARAMETER NoBuild
  Si está presente, usa los binarios compilados (no recompila).

.PARAMETER KeepLogs
  Si está presente, no borra los logs anteriores (por defecto sí).

.EXAMPLE
  .\create-calendar-template-batch.ps1
  # Dry-run de los 3 primeros JSON (paralelismo 3)

  .\create-calendar-template-batch.ps1 -Parallel 2 -Execute $true
  # Crea plantillas con paralelismo 2

  .\create-calendar-template-batch.ps1 -Only @(13) -Execute $true -AllowBreaks $true
  # Crea plantilla del JSON 13_* permitiendo pausas

.NOTES
  - Cada fichero se procesa en su propio proceso PowerShell.
  - Los ficheros más grandes se lanzan primero para evitar que el más lento termine último.
  - Se genera un resumen en CSV con los resultados (fichero, exit code, error).
  - Logs: por defecto en projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter\logs\batch-*.
#>
param(
    [string]$JsonDir = "C:\AXPROYECTOS\OESIA_ProjectEjemplos\JSON",
    [string]$SchemaPath = "",
    [string]$ConfigPath = "",
    [int]$Parallel = 3,
    [int[]]$Only = @(),
    [bool]$Execute = $false,
    [bool]$AllowBreaks = $false,
    [bool]$Trace = $false,
    [switch]$NoBuild,
    [switch]$KeepLogs
)

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$proj     = "C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter"
$stamp    = Get-Date -Format "yyyyMMdd-HHmmss"
$logDir   = Join-Path $proj "logs\calendar-batch-$stamp"
New-Item -ItemType Directory -Force $logDir | Out-Null

# Si SchemaPath no se indica, se resolverá en cada worker script
# Si ConfigPath no se indica, se usará el por defecto en cada worker script

if (-not $NoBuild) {
    Write-Host "[Info] Compilando..." -ForegroundColor Gray
    dotnet build "$proj\src\ProjectOpsExcelImporter" -c Debug -v q 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Falló la compilación (¿hay otra importación en marcha?)" }
}
$dll = "$proj\src\ProjectOpsExcelImporter\bin\Debug\net8.0\ProjectOpsExcelImporter.dll"
if (-not (Test-Path $dll)) { throw "No existe $dll; lanza el script sin -NoBuild." }

# Encontrar ficheros JSON
$files = Get-ChildItem $JsonDir -Filter "*.json" | Where-Object { $_.Name -match '^\d+' } | Sort-Object { [int]($_.Name -replace '^(\d+).*', '$1') }
if ($Only.Count) { $files = $files | Where-Object { [int]($_.Name -replace '^(\d+).*', '$1') -in $Only } }
if (-not $files) { throw "No hay ficheros *.json en $JsonDir (filtro: $($Only -join ','))." }

# Ordenar por tamaño (más grandes primero)
$files = $files | Sort-Object Length -Descending

Write-Host @"

=====================================================
  Creación de plantillas de calendario en lote
=====================================================
Ficheros      : $(@($files).Count)
Paralelismo   : $Parallel
Execute       : $Execute
AllowBreaks   : $AllowBreaks
Logs          : $logDir
=====================================================

"@ -ForegroundColor Cyan

$batchClock = [Diagnostics.Stopwatch]::StartNew()

# Procesar ficheros en paralelo
$summary = $files | ForEach-Object -ThrottleLimit $Parallel -Parallel {
    $f      = $_
    $name   = [IO.Path]::GetFileNameWithoutExtension($f.Name)
    $log    = Join-Path $using:logDir "$name.log"
    $script = Join-Path $using:proj "create-calendar-template.ps1"
    
    Write-Host ("[{0:HH:mm:ss}] INICIO {1}" -f (Get-Date), $f.Name) -ForegroundColor Cyan

    $clock = [Diagnostics.Stopwatch]::StartNew()
    
    # Construir argumentos para el script
    $args = @{
        JsonPath    = $f.FullName
        Execute     = $using:Execute
        AllowBreaks = $using:AllowBreaks
        Trace       = $using:Trace
        NoBuild     = $true  # Ya compiló el padre
    }
    
    if ($using:SchemaPath) { $args.SchemaPath = $using:SchemaPath }
    if ($using:ConfigPath) { $args.ConfigPath = $using:ConfigPath }
    
    # Ejecutar el script de creación individual y guardar en log
    & $script @args 2>&1 | 
        ForEach-Object { "[{0:HH:mm:ss}] {1}" -f (Get-Date), $_ } | 
        Out-File $log -Encoding utf8
    
    $exit = $LASTEXITCODE
    $clock.Stop()
    
    # Duración
    "[{0:HH:mm:ss}] SCRIPT TOTAL: {1:N1} s (exit {2})" -f (Get-Date), $clock.Elapsed.TotalSeconds, $exit | Add-Content $log
    Write-Host ("[{0:HH:mm:ss}] FIN    {1}  exit={2}  {3:N0} s" -f (Get-Date), $f.Name, $exit, $clock.Elapsed.TotalSeconds) -ForegroundColor $(if ($exit -eq 0) { 'Green' } else { 'Red' })

    # Extraer error del log
    $text = Get-Content $log -Raw
    $error = ""
    if ($exit -ne 0) {
        $match = [regex]::Match($text, '(?im)ERROR.*?:\s*(.+?)(?:\r?\n|$)')
        if ($match.Success) {
            $error = $match.Groups[1].Value.Trim() -replace '\s+', ' '
        }
    }

    [pscustomobject]@{
        Fichero  = $f.Name
        Exit     = $exit
        Estado   = $(if ($exit -eq 0) { "OK" } else { "ERROR" })
        Segundos = [math]::Round($clock.Elapsed.TotalSeconds, 1)
        Error    = $error
    }
}

$batchClock.Stop()

# Mostrar resumen
Write-Host ""
Write-Host ("=" * 90)
Write-Host "RESUMEN (paralelismo $Parallel)" -ForegroundColor Cyan
Write-Host ("=" * 90)

$rows = $summary | Sort-Object { [int](($_.Fichero -split '_')[0]) }
$rows | Format-Table Fichero, Exit, Estado, Segundos, Error -AutoSize -Wrap
$rows | Export-Csv (Join-Path $logDir "resumen.csv") -NoTypeInformation -Encoding UTF8

$ok = @($rows | Where-Object { $_.Estado -eq "OK" })
Write-Host ""
Write-Host "Correctos: $($ok.Count) de $(@($rows).Count)" -ForegroundColor $(if ($ok.Count -eq @($rows).Count) { 'Green' } else { 'Yellow' })
Write-Host "Suma de tiempos     : {0:hh\:mm\:ss}" -f [TimeSpan]::FromSeconds(($rows | Measure-Object Segundos -Sum).Sum)
Write-Host "Duración real del lote: {0:hh\:mm\:ss}   <- cifra útil para estimar" -f $batchClock.Elapsed -ForegroundColor Cyan
Write-Host "Logs y CSV: $logDir" -ForegroundColor Gray
Write-Host ("=" * 90)

# Exit code del lote: 0 si todos OK, 1 si alguno falló
$exitCode = if ($ok.Count -eq @($rows).Count) { 0 } else { 1 }
exit $exitCode
