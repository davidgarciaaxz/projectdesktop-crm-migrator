#requires -Version 7.0
<#
.SYNOPSIS
  Loads the EVM data of a project already migrated by the batch: migrated baseline (--evmbaseline) and opening balance (--evmopening).

.DESCRIPTION
  Import-PendingMpp.ps1 migrates the plan but not the EVM data. Without the opening balance the portfolio shows AC = 0
  (false saving); without the baseline there is no BAC/PV. This script completes one project of the batch:
    1. Finds the batch folder <OutFolder>\<Code>\ (JSON and import-state-*.json written by the batch) and the MPP.
    2. Baseline: MppReader --baseline-probe (lists the baselines of the MPP) and asks which number to load
       (the default choice of MppReader can pick an almost empty baseline), then --evm-baseline --evbaseline N.
    3. Opening balance: MppReader --evm-actuals (actual cost per task at the MPP status date, or -Cutoff).
    4. Importer with every phase false plus --evmbaseline / --evmopening, first --dry-run true for both.
    5. Asks for confirmation (s/n) and loads them for real.
  The baseline header is immutable once created: a reload reuses it and only updates the months that change.
  Opening balance rows are keyed by project + MPP task UniqueID, so a reload updates them.
  Logs: <OutFolder>\<Code>\evm\ (baseline) and <OutFolder>\<Code>\evmopening\ (opening balance).

.EXAMPLE
  .\tools\Import-EvmMppData.ps1 -Code I-0015
  .\tools\Import-EvmMppData.ps1 -Code I-0015 -Baseline 0 -SkipOpening
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Code,
    [string]$OutFolder = 'C:\OESIA\Salida\lote-20261220',
    [string]$SourceFolder = 'C:\AXPROYECTOS\OESIA_ProjectEjemplos',
    [string]$Mpp,
    [int]$Baseline = -1,
    [string]$Cutoff,
    [string]$Config = '.\appsettings.json',
    [switch]$SkipBaseline,
    [switch]$SkipOpening
)

$ErrorActionPreference = 'Stop'

$importerRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $importerRoot)
$importerProject = Join-Path $importerRoot 'src\ProjectOpsExcelImporter'
$schemaPath = Join-Path $importerRoot 'project-dump.schema.json'
$mppReaderProject = Join-Path $repoRoot 'MPPReader\MppReaderTest'
$configPath = if ([IO.Path]::IsPathRooted($Config)) { $Config } else { Join-Path $importerRoot $Config }
$configPath = [IO.Path]::GetFullPath($configPath)

# Every migration phase off: only the EVM file given is loaded.
$phasesOff = @(
    '--tasks', 'false', '--resources', 'false', '--dependencies', 'false', '--work', 'false',
    '--labor-costs', 'false', '--progresspm', 'false', '--materials', 'false', '--labor-adjust', 'false'
)

function Write-Step {
    param([string]$Message, [string]$Color = 'Gray')
    Write-Host ("[{0:HH:mm:ss}] {1}" -f (Get-Date), $Message) -ForegroundColor $Color
}

# Runs "dotnet <Arguments>" capturing stdout+stderr to a UTF-8 log (no BOM). Returns ExitCode and Lines.
function Invoke-Dotnet {
    param([string[]]$Arguments, [string]$LogPath)
    $lines = [Collections.Generic.List[string]]::new()
    $writer = [IO.StreamWriter]::new($LogPath, $false, [Text.UTF8Encoding]::new($false))
    $exitCode = -1
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $writer.WriteLine("> dotnet $($Arguments -join ' ')")
        & dotnet @Arguments 2>&1 | ForEach-Object {
            $text = "$_"
            $writer.WriteLine($text)
            $lines.Add($text)
        }
        $exitCode = $LASTEXITCODE
    }
    finally {
        $writer.Dispose()
        $ErrorActionPreference = $previous
    }
    return [pscustomobject]@{ ExitCode = $exitCode; Lines = $lines }
}

function Show-Tail {
    param($Lines, [int]$Count = 25)
    $Lines | Select-Object -Last $Count | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
    # Case-sensitive on purpose: -match would also catch "error" inside normal words or counters.
    $errors = @($Lines | Where-Object { $_ -cmatch 'ERROR|Exception' })
    if ($errors.Count -gt 0) {
        Write-Step "  $($errors.Count) línea(s) con ERROR/Exception (primeras 5):" 'Yellow'
        $errors | Select-Object -First 5 | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }
    }
    return $errors.Count
}

function Get-NewestFile {
    param([string]$Folder, [string]$Filter, [datetime]$After)
    Get-ChildItem -LiteralPath $Folder -Filter $Filter -File -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -ge $After } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
}

function Invoke-Load {
    param([string]$Kind, [string]$File, [string]$Folder, [bool]$DryRun)
    $suffix = if ($DryRun) { 'dry' } else { 'real' }
    $log = Join-Path $Folder "import-$Kind-$suffix.log"
    $flag = if ($Kind -ceq 'evmbaseline') { '--evmbaseline' } else { '--evmopening' }
    $arguments = @('run', '--project', $importerProject, '--no-launch-profile', '--', 'import',
        '--json', $json.FullName, '--config', $configPath, '--schema', $schemaPath, '--state', $state.FullName) +
        $phasesOff + @($flag, $File)
    if ($DryRun) { $arguments += @('--dry-run', 'true') }
    Write-Step "Importador $flag ($(if ($DryRun) { 'simulación' } else { 'REAL' })) -> $log" 'Cyan'
    $result = Invoke-Dotnet -Arguments $arguments -LogPath $log
    $errorCount = Show-Tail $result.Lines
    if ($result.ExitCode -ne 0) { throw "El importador ($flag) terminó con código $($result.ExitCode). Revisa $log" }
    return $errorCount
}

# 1) Batch folder, JSON, state and MPP
foreach ($path in @($importerProject, $mppReaderProject, $schemaPath, $configPath)) {
    if (-not (Test-Path -LiteralPath $path)) { throw "No existe: $path" }
}
$dir = Join-Path $OutFolder $Code
if (-not (Test-Path -LiteralPath $dir)) { throw "No existe la carpeta del lote: $dir" }
$state = Get-ChildItem -LiteralPath $dir -Filter 'import-state-*.json' -File | Select-Object -First 1
if (-not $state) { throw "No hay import-state-*.json en ${dir}: el proyecto no se migró con el lote." }
$json = Get-ChildItem -LiteralPath $dir -Filter '*.json' -File |
    Where-Object { $_.Name -notlike 'import-state-*' -and $_.Name -notlike '*.evm-*' } |
    Sort-Object Length -Descending | Select-Object -First 1
if (-not $json) { throw "No encuentro el JSON del MPP en $dir" }
if (-not $Mpp) {
    $found = @(Get-ChildItem -LiteralPath $SourceFolder -Recurse -File -Filter "$($json.BaseName).mpp" -ErrorAction SilentlyContinue)
    if ($found.Count -ne 1) { throw "Encontrados $($found.Count) ficheros '$($json.BaseName).mpp' en $SourceFolder. Indica el MPP con -Mpp." }
    $Mpp = $found[0].FullName
}
if (-not (Test-Path -LiteralPath $Mpp)) { throw "No existe el MPP: $Mpp" }
Write-Step "Proyecto $Code" 'Green'
Write-Step "  MPP:    $Mpp"
Write-Step "  JSON:   $($json.FullName)"
Write-Step "  Estado: $($state.FullName)"

$loads = [Collections.Generic.List[object]]::new()

# 2) Baseline
if (-not $SkipBaseline) {
    $evmDir = Join-Path $dir 'evm'
    New-Item -ItemType Directory -Force -Path $evmDir | Out-Null
    if ($Baseline -lt 0) {
        Write-Step 'Líneas base del MPP (--baseline-probe):' 'Cyan'
        $probe = Invoke-Dotnet -Arguments @('run', '--project', $mppReaderProject, '--no-launch-profile', '--', $Mpp, $evmDir, '--baseline-probe') -LogPath (Join-Path $evmDir 'baseline-probe.log')
        $probe.Lines | ForEach-Object { Write-Host "    $_" }
        if ($probe.ExitCode -ne 0) { throw "--baseline-probe terminó con código $($probe.ExitCode)" }
        Write-Host ''
        Write-Host 'Elige la línea base de referencia (normalmente la más reciente CON tareas y coste; no la de número más alto si está casi vacía).'
        $answer = Read-Host 'Número de línea base a cargar (vacío = no cargar línea base)'
        if ([string]::IsNullOrWhiteSpace($answer)) { $SkipBaseline = $true } else { $Baseline = [int]$answer }
    }
    if (-not $SkipBaseline) {
        $start = Get-Date
        Write-Step "MppReader --evm-baseline --evbaseline $Baseline" 'Cyan'
        $gen = Invoke-Dotnet -Arguments @('run', '--project', $mppReaderProject, '--no-launch-profile', '--', $Mpp, $evmDir, '--evm-baseline', '--evbaseline', "$Baseline") -LogPath (Join-Path $evmDir 'evm-baseline.log')
        [void](Show-Tail $gen.Lines 8)
        $file = Get-NewestFile $evmDir '*.evm-baseline.json' $start
        if ($gen.ExitCode -ne 0 -or -not $file) { throw "MppReader --evm-baseline no generó el fichero (código $($gen.ExitCode)). Revisa $evmDir\evm-baseline.log" }
        $loads.Add([pscustomobject]@{ Kind = 'evmbaseline'; File = $file.FullName; Folder = $evmDir })
    }
}

# 3) Opening balance
if (-not $SkipOpening) {
    $openDir = Join-Path $dir 'evmopening'
    New-Item -ItemType Directory -Force -Path $openDir | Out-Null
    $start = Get-Date
    $arguments = @('run', '--project', $mppReaderProject, '--no-launch-profile', '--', $Mpp, $openDir, '--evm-actuals')
    if ($Cutoff) { $arguments += @('--cutoff', $Cutoff) }
    Write-Step "MppReader --evm-actuals$(if ($Cutoff) { " --cutoff $Cutoff" } else { ' (fecha de estado del MPP)' })" 'Cyan'
    $gen = Invoke-Dotnet -Arguments $arguments -LogPath (Join-Path $openDir 'evm-actuals.log')
    [void](Show-Tail $gen.Lines 8)
    $file = Get-NewestFile $openDir '*.evm-actuals.json' $start
    if ($gen.ExitCode -ne 0 -or -not $file) { throw "MppReader --evm-actuals no generó el fichero (código $($gen.ExitCode)). Revisa $openDir\evm-actuals.log" }
    $loads.Add([pscustomobject]@{ Kind = 'evmopening'; File = $file.FullName; Folder = $openDir })
}

if ($loads.Count -eq 0) { Write-Step 'Nada que cargar.' 'Yellow'; return }

# 4) Dry run of everything first
$dryErrors = 0
foreach ($load in $loads) { $dryErrors += Invoke-Load $load.Kind $load.File $load.Folder $true }
Write-Host ''
if ($dryErrors -gt 0) { Write-Step "La simulación tiene $dryErrors línea(s) con ERROR: revísalas antes de cargar." 'Yellow' }
else { Write-Step 'Simulación sin errores.' 'Green' }

# 5) Real load
if ((Read-Host "¿Cargar de verdad en DEV ($(($loads | ForEach-Object Kind) -join ' + ')) para ${Code}? (s/n)") -cne 's') {
    Write-Step 'Parado: no se ha cargado nada.' 'Yellow'
    return
}
foreach ($load in $loads) { [void](Invoke-Load $load.Kind $load.File $load.Folder $false) }
Write-Step "Hecho. Recalcula el snapshot del mes (axz_CalculateEVM) o espera al cierre mensual para verlo en la cartera." 'Green'
