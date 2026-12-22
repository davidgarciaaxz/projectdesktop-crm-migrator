#Requires -Version 7.0
<#
.SYNOPSIS
    Runs proa-import (simulation by default) over the proa-payload-*.json files created by proa-batch.
.DESCRIPTION
    Without -Real it always passes "--dry-run true": the command only reads the JSON and runs the mapping, it does not connect to Dataverse.
    Rows blocked in resumen-analisis.csv (Bloqueado = SI) are not executed.
#>
[CmdletBinding()]
param(
    [string]$PayloadDir = 'C:\OESIA\Salida\proa\lote-20261221',
    [string]$ImporterDir = 'C:\AXPROYECTOS\OESIA_ProjectMigrator\projectdesktop-crm-migrator\ProjectOpsExcelImporter\ProjectOpsExcelImporter',
    [switch]$Real,
    [string[]]$Only
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$project = Join-Path $ImporterDir 'src\ProjectOpsExcelImporter\ProjectOpsExcelImporter.csproj'
$summaryPath = Join-Path $PayloadDir 'resumen-analisis.csv'
$logDir = Join-Path $PayloadDir 'logs'
foreach ($path in @($project, $summaryPath)) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Not found: $path" }
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

if ($Real) {
    Write-Warning 'REAL mode: projects, tasks and dependencies WILL be created in Dataverse.'
    if ((Read-Host 'Type SI to continue') -ne 'SI') { throw 'Cancelled.' }
}

Push-Location $ImporterDir
try {
    Write-Host 'dotnet build...'
    & dotnet build $project -c Debug --nologo -v q
    if ($LASTEXITCODE -ne 0) { throw "dotnet build failed (exit code $LASTEXITCODE)." }

    $summary = Import-Csv -LiteralPath $summaryPath -Delimiter ';' -Encoding utf8
    if ($Only) { $summary = $summary | Where-Object { $name = [IO.Path]::GetFileNameWithoutExtension($_.Fichero); $Only | Where-Object { $name -like $_ } } }
    $total = @($summary).Count
    $results = [System.Collections.Generic.List[object]]::new()
    $index = 0

    foreach ($row in $summary) {
        $index++
        $name = [IO.Path]::GetFileNameWithoutExtension($row.Fichero)
        $payload = Join-Path $PayloadDir "proa-payload-$name.json"
        $item = [ordered]@{
            Fichero = $row.Fichero; Resultado = ''; Segundos = ''; ExitCode = ''; Tareas = ''; Dependencias = ''
            Sustituidas = ''; Descartadas = ''; Warnings = ''; Errors = ''; PrimerError = ''; Log = ''
        }

        if ($row.Bloqueado -eq 'SI' -or $row.Error -or -not (Test-Path -LiteralPath $payload)) {
            $item.Resultado = if ($row.Error -or -not (Test-Path -LiteralPath $payload)) { 'Error' } else { 'Bloqueado' }
            $item.PrimerError = if ($row.Error) { $row.Error } else { $row.TextoBloqueos }
            Write-Host ("[{0}/{1}] {2}... {3} (no se ejecuta)" -f $index, $total, $name, $item.Resultado.ToUpper())
            $results.Add([pscustomobject]$item)
            continue
        }

        $arguments = @('run', '--no-build', '-c', 'Debug', '--project', $project, '--', 'proa-import', '--json', $payload, '--config', '.\appsettings.json')
        if (-not $Real) { $arguments += @('--dry-run', 'true') }

        $watch = [System.Diagnostics.Stopwatch]::StartNew()
        $lines = @(& dotnet @arguments 2>&1 | ForEach-Object { "$_" })
        $exitCode = $LASTEXITCODE
        $watch.Stop()
        $seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)

        $logPath = Join-Path $logDir ("{0}-{1}.log" -f $name, (Get-Date -Format 'yyyyMMdd-HHmmss'))
        Set-Content -LiteralPath $logPath -Value $lines -Encoding utf8

        # Counts from the lines of ProaImportCommand / ProaImporter.CountLines / SummaryLines; empty when the line does not exist.
        $text = $lines -join "`n"
        if ($text -match 'Tareas: (\d+) \(') { $item.Tareas = [int]$Matches[1] }
        elseif ($text -match 'Tareas creadas: (\d+)') { $item.Tareas = [int]$Matches[1] }
        if ($text -match 'Dependencias: entrada \d+, descartadas (\d+), enviadas al importador (\d+)') {
            $item.Descartadas = [int]$Matches[1]
            $item.Dependencias = [int]$Matches[2]
        }
        if ($text -match 'Avisos \((\d+)\):') { $item.Warnings = [int]$Matches[1] }
        else { $item.Warnings = @($lines | Where-Object { $_ -match '\bWARN' }).Count }
        $errorLines = @($lines | Where-Object { $_ -match '^\s*ERROR:' -or $_ -match 'Bloquear[ií]a la importaci' -or $_ -match '\bERROR\b' })
        $item.Errors = $errorLines.Count
        $item.PrimerError = if ($errorLines.Count) { $errorLines[0].Trim() } else { '' }

        $failed = $exitCode -ne 0 -or $errorLines.Count -gt 0
        $item.Resultado = if ($failed) { 'Error' } else { 'OK' }
        $item.Segundos = $seconds
        $item.ExitCode = $exitCode
        $item.Log = $logPath
        Write-Host ("[{0}/{1}] {2}... {3} ({4} s)" -f $index, $total, $name, $item.Resultado, $seconds)
        $results.Add([pscustomobject]$item)
    }

    $csvPath = Join-Path $PayloadDir 'resultado-simulacion.csv'
    $csv = $results | ConvertTo-Csv -Delimiter ';' -NoTypeInformation
    [IO.File]::WriteAllLines($csvPath, $csv, [System.Text.UTF8Encoding]::new($true))
    Write-Host "Resultado: $csvPath"
}
finally {
    Pop-Location
}
