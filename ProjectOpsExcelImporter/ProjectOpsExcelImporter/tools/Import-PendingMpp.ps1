#requires -Version 7.0
<#
.SYNOPSIS
  Unattended batch import of pending MPP files into Project Operations (DEV).

.DESCRIPTION
  Per file (smallest first): MppReader -> validate-schema -> exists-in-DEV check -> calendar template check -> import.
  A failure in one file never stops the batch. The ActualDatesPlugin steps are disabled once before the loop and
  re-enabled in a finally block (not in -DryRun). Output: <OutFolder>\<code>\ logs, resumen-<yyyyMMdd-HHmmss>.csv
  (resumen-<yyyyMMdd-HHmmss>-dryrun.csv with -DryRun; one file per execution) and a screen summary.

  A code whose folder <OutFolder>\<code>\ already holds an import-state-*.json is SKIPPED-IMPORTED: it is neither converted
  nor touched (re-converting would overwrite the JSON and break the state's sourceHash, blocking later reloads such as the
  EVM baseline). Delete that folder to import it again. This check also runs in -DryRun.

  Use PowerShell 7 and a window opened after setting UTF-8 in the profile (see README, "Tildes y enes").

.EXAMPLE
  .\tools\Import-PendingMpp.ps1 -DryRun
  .\tools\Import-PendingMpp.ps1 -Only I-0015,I-0016
#>
[CmdletBinding()]
param(
    [string]$SourceFolder = 'C:\AXPROYECTOS\OESIA_ProjectEjemplos',
    [string]$OutFolder = 'C:\OESIA\Salida\lote-20261220',
    [string]$Config = '.\appsettings.json',
    [string[]]$Exclude = @('I-0010', 'I-0053', 'I-0131', 'I-4025', 'I-4028', 'I-9016'),
    [string[]]$Only,
    [string]$ProjectName,
    [switch]$DryRun,
    [switch]$NoPluginToggle,
    [Parameter(DontShow)][string]$RunStamp
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Continue'
# Normalizes a code list: accepts A,B / 'A,B' / the relaunched form. Splits on commas, trims, drops empties and case-insensitive duplicates.
function ConvertTo-CodeList {
    param($Value)
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $list = [Collections.Generic.List[string]]::new()
    foreach ($item in @($Value)) {
        foreach ($part in ("$item" -split ',')) {
            $code = $part.Trim().Trim("'", '"').Trim()
            if ($code.Length -gt 0 -and $seen.Add($code)) { $list.Add($code) }
        }
    }
    return , $list.ToArray()
}
$Only = ConvertTo-CodeList $Only
$Exclude = ConvertTo-CodeList $Exclude
# One timestamp per execution (the relaunched child reuses the parent's) so that only one summary CSV is written.
if ([string]::IsNullOrWhiteSpace($RunStamp)) { $RunStamp = (Get-Date).ToString('yyyyMMdd-HHmmss') }
if (-not [string]::IsNullOrWhiteSpace($ProjectName) -and $Only.Count -ne 1) {
    Write-Host 'ERROR: -ProjectName is only allowed when -Only contains exactly one code (e.g. -Only I-0022 -ProjectName ''X'').' -ForegroundColor Red
    exit 1
}
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)

# Constants. The state suffix is fixed so that re-running the batch resumes from the same state files.
$stateSuffix = '20261220'
$apiVersion = 'v9.2'
# Phases of a full migration. EVM baseline/opening are not included (they need extra MppReader runs). --progress is never used.
$phaseArguments = @(
    '--tasks', 'true', '--resources', 'true', '--dependencies', 'true', '--work', 'true',
    '--labor-costs', 'true', '--progresspm', 'true', '--progresspm-source', 'work',
    '--materials', 'true', '--labor-adjust', 'true'
)

$importerRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $importerRoot)
$importerProject = Join-Path $importerRoot 'src\ProjectOpsExcelImporter'
$schemaPath = Join-Path $importerRoot 'project-dump.schema.json'
$mppReaderProject = Join-Path $repoRoot 'MPPReader\MppReaderTest'
$configPath = if ([IO.Path]::IsPathRooted($Config)) { $Config } else { Join-Path $importerRoot $Config }
$configPath = [IO.Path]::GetFullPath($configPath)
$pluginCandidates = @(
    (Join-Path $PSScriptRoot 'Set-ActualDatesPluginSteps.ps1'),
    (Join-Path $repoRoot 'ProjectOpsExcelImporter\tools\Set-ActualDatesPluginSteps.ps1')
)
$pluginScript = $pluginCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

$colCode = "C$([char]0xF3)digo"
$colDuration = "Duraci$([char]0xF3)n(min)"

function Write-Step {
    param([string]$Message, [string]$Color = 'Gray')
    Write-Host ("[{0:HH:mm:ss}] {1}" -f (Get-Date), $Message) -ForegroundColor $Color
}

# Runs "dotnet <Arguments>" capturing stdout+stderr to a UTF-8 log (no BOM). Returns ExitCode and Lines.
function Invoke-Dotnet {
    param([string[]]$Arguments, [string]$LogPath, [string]$EchoPattern = '')
    $lines = [Collections.Generic.List[string]]::new()
    $writer = [IO.StreamWriter]::new($LogPath, $false, [Text.UTF8Encoding]::new($false))
    $exitCode = -1
    try {
        $writer.WriteLine("> dotnet $($Arguments -join ' ')")
        & dotnet @Arguments 2>&1 | ForEach-Object {
            $text = "$_"
            $writer.WriteLine($text)
            $lines.Add($text)
            if ($EchoPattern -and $text -match $EchoPattern) { Write-Host "    $text" -ForegroundColor DarkGray }
        }
        $exitCode = $LASTEXITCODE
    }
    finally { $writer.Dispose() }
    return [pscustomobject]@{ ExitCode = $exitCode; Lines = $lines }
}

function Get-ErrorLines {
    param($Lines, [int]$Count = 20)
    $errors = @($Lines | Where-Object { $_ -match 'ERROR' } | Select-Object -Last $Count)
    if ($errors.Count -eq 0) { $errors = @($Lines | Select-Object -Last 5) }
    return $errors
}

function Get-MppJsonInfo {
    param([string]$Path, [string]$MppBaseName, [string]$ForcedName)
    $fs =[System.IO.File]::OpenRead($Path)
    $doc = $null
    try {
        $doc = [System.Text.Json.JsonDocument]::Parse([System.IO.Stream]$fs, [System.Text.Json.JsonDocumentOptions]::new())
        $values = @{}
        foreach ($property in $doc.RootElement.GetProperty('Project').GetProperty('Properties').EnumerateArray()) {
            $value = $property.GetProperty('Value')
            if ($value.ValueKind -ne [System.Text.Json.JsonValueKind]::String) { continue }
            $text = $value.GetString().Trim()
            if ($text.Length -gt 0) { $values[$property.GetProperty('MpxjProperty').GetString()] = $text }
        }
        # A candidate is discarded when it is the generic "PROYECTO" or equals the .mpp file name without extension.
        $isGeneric = {
            param([string]$Candidate)
            $trimmed = $Candidate.Trim()
            return $trimmed -ieq 'PROYECTO' -or ($MppBaseName -and $trimmed -ieq $MppBaseName.Trim())
        }
        $name = $null
        $source = $null
        $titleDiscarded = $false
        if ($values.ContainsKey('ProjectProperties.ProjectTitle')) {
            if (& $isGeneric $values['ProjectProperties.ProjectTitle']) { $titleDiscarded = $true }
            else {
                $name = $values['ProjectProperties.ProjectTitle']
                $source = 'Title'
            }
        }
        if (-not $name -and $values.ContainsKey('ProjectProperties.Comments')) {
            foreach ($line in ($values['ProjectProperties.Comments'] -split '[\r\n]+')) {
                $match = [regex]::Match($line.Trim(), '^NOMBRE PROYECTO:\s*(.*)$', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
                $candidate = $match.Groups[1].Value.Trim()
                if ($match.Success -and $candidate.Length -gt 0 -and -not (& $isGeneric $candidate)) {
                    $name = $candidate
                    $source = 'Comments'
                    break
                }
            }
        }
        if (-not $name -and $values.ContainsKey('ProjectProperties.Name') -and -not (& $isGeneric $values['ProjectProperties.Name'])) {
            $name = $values['ProjectProperties.Name']
            $source = 'Name'
        }
        if (-not $name -and $values.ContainsKey('ProjectProperties.Subject') -and -not (& $isGeneric $values['ProjectProperties.Subject'])) {
            $name = $values['ProjectProperties.Subject']
            $source = 'Subject'
        }
        if ($name -and $titleDiscarded) { $source = "$source (Title gen$([char]0xE9)rico descartado)" }
        if (-not [string]::IsNullOrWhiteSpace($ForcedName)) {
            $name = $ForcedName.Trim()
            $source = 'Parametro'
        }
        $taskCount = $doc.RootElement.GetProperty('Tasks').GetArrayLength()
        return [pscustomobject]@{ Name = $name; Source = $source; TaskCount = $taskCount }
    }
    finally {
        if ($doc) { $doc.Dispose() }
        $fs.Dispose()
    }
}

function Find-ExistingProject {
    param([string]$Name)
    $token = (& az account get-access-token --resource $envUrl --query accessToken -o tsv 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($token)) { throw 'az account get-access-token failed (run az login).' }
    $filter = "msdyn_subject eq '$($Name.Replace("'", "''"))'"
    $uri = "$envUrl/api/data/$apiVersion/msdyn_projects?`$select=msdyn_projectid,msdyn_subject&`$filter=$([uri]::EscapeDataString($filter))"
    $headers = @{ Authorization = "Bearer $($token.Trim())"; Accept = 'application/json'; 'OData-MaxVersion' = '4.0'; 'OData-Version' = '4.0' }
    $response = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
    $found = @($response.value)
    if ($found.Count -gt 0) { return [string]$found[0].msdyn_projectid }
    return $null
}

# Single-quoted PowerShell literal (embedded single quotes doubled), valid for paths with spaces.
function ConvertTo-Literal {
    param([string]$Value)
    return "'$($Value.Replace("'", "''"))'"
}

function Invoke-MppImport {
    param([IO.FileInfo]$File, [string]$Code)
    $row = [pscustomobject]@{
        File = $File.Name; Code = $Code; ProjectName = ''; Status = ''; ProjectId = ''; Tasks = ''
        MppFinish = ''; PoFinish = ''; Minutes = 0; Log = ''; Detail = ''
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try {
        $dir = Join-Path $OutFolder $Code

        # a0) already imported by the batch (import-state present): do not convert or touch anything in the folder
        $stateFile = $null
        if (Test-Path -LiteralPath $dir) {
            $stateFile = Get-ChildItem -LiteralPath $dir -Filter 'import-state-*.json' -File -ErrorAction SilentlyContinue | Select-Object -First 1
        }
        if ($stateFile) {
            $row.Status = 'SKIPPED-IMPORTED'
            $row.Detail = 'ya importado por el lote (import-state presente); borra la carpeta para reimportar'
            try {
                $state = Get-Content -LiteralPath $stateFile.FullName -Raw | ConvertFrom-Json
                $idProperty = $state.PSObject.Properties | Where-Object { $_.Name -imatch '^project_?id$' } | Select-Object -First 1
                if ($idProperty -and $idProperty.Value) { $row.ProjectId = [string]$idProperty.Value }
            }
            catch { Write-Step "    No se pudo leer $($stateFile.Name): $($_.Exception.Message)" 'Yellow' }
            $existingJson = Join-Path $dir "$($File.BaseName).json"
            if (Test-Path -LiteralPath $existingJson) {
                try {
                    $existingInfo = Get-MppJsonInfo -Path $existingJson -MppBaseName $File.BaseName -ForcedName ''
                    $row.ProjectName = [string]$existingInfo.Name
                    $row.Tasks = $existingInfo.TaskCount
                }
                catch { Write-Step "    No se pudo leer $($File.BaseName).json: $($_.Exception.Message)" 'Yellow' }
            }
            return $row
        }
        New-Item -ItemType Directory -Force -Path $dir | Out-Null

        # a) MppReader -> JSON
        $row.Log = Join-Path $dir 'convert.log'
        $convertArgs = @('run', '--project', $mppReaderProject, '--no-launch-profile', '--', $File.FullName, $dir, '--no-dynamic')
        $convert = Invoke-Dotnet -Arguments $convertArgs -LogPath $row.Log
        $json = Join-Path $dir "$($File.BaseName).json"
        if ($convert.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $json)) {
            $row.Status = 'FAILED-CONVERSION'
            $row.Detail = "MppReader exit code $($convert.ExitCode). " + ((Get-ErrorLines $convert.Lines 3) -join ' | ')
            return $row
        }

        # a2) forced project name: rewrite Value/FormattedValue of the ProjectProperties.ProjectTitle entry (JSON can be ~15 MB)
        if (-not [string]::IsNullOrWhiteSpace($ProjectName)) {
            $forced = $ProjectName.Trim()
            $jsonName = $forced.Replace('\', '\\').Replace('"', '\"').Replace('$', '$$')
            $entryRegex = [regex]::new('\{[^{}]*"MpxjProperty"\s*:\s*"ProjectProperties\.ProjectTitle"[^{}]*\}')
            $valueRegex = [regex]::new('("Value"\s*:\s*)(?:"(?:[^"\\]|\\.)*"|null)')
            $formattedRegex = [regex]::new('("FormattedValue"\s*:\s*)(?:"(?:[^"\\]|\\.)*"|null)')
            $utf8 = [Text.UTF8Encoding]::new($false)
            $jsonText = [IO.File]::ReadAllText($json, $utf8)
            $entries = $entryRegex.Matches($jsonText)
            if ($entries.Count -ne 1 -or $valueRegex.Matches($entries[0].Value).Count -ne 1) {
                $row.Status = 'FAILED-CHECK'
                $row.Detail = 'No se pudo fijar el t' + [char]0xED + 'tulo en el JSON'
                return $row
            }
            $block = $valueRegex.Replace($entries[0].Value, '${1}"' + $jsonName + '"')
            $block = $formattedRegex.Replace($block, '${1}"' + $jsonName + '"')
            $jsonText = $jsonText.Substring(0, $entries[0].Index) + $block + $jsonText.Substring($entries[0].Index + $entries[0].Length)
            [IO.File]::WriteAllText($json, $jsonText, $utf8)
            Write-Step "    T$([char]0xED)tulo forzado: $forced"
        }

        # b) validate-schema
        $row.Log = Join-Path $dir 'validate-schema.log'
        $validateArgs = @('run', '--project', $importerProject, '--no-launch-profile', '--', 'validate-schema', $json, $schemaPath)
        $validate = Invoke-Dotnet -Arguments $validateArgs -LogPath $row.Log
        if ($validate.ExitCode -ne 0) {
            $row.Status = 'FAILED-SCHEMA'
            $row.Detail = "validate-schema exit code $($validate.ExitCode). " + ((Get-ErrorLines $validate.Lines 3) -join ' | ')
            return $row
        }

        # c) project already in DEV?
        $info = Get-MppJsonInfo -Path $json -MppBaseName $File.BaseName -ForcedName $ProjectName
        $row.Tasks = $info.TaskCount
        if ([string]::IsNullOrWhiteSpace($info.Name)) {
            $row.Status = 'FAILED-CHECK'
            $row.Detail = 'Sin nombre de proyecto en el JSON'
            return $row
        }
        $row.ProjectName = $info.Name
        Write-Step "    Nombre: $($info.Name) ($($info.Source))"
        try { $existingId = Find-ExistingProject -Name $info.Name }
        catch {
            $row.Status = 'FAILED-CHECK'
            $row.Detail = "Could not check whether the project exists: $($_.Exception.Message)"
            return $row
        }
        if ($existingId) {
            $row.Status = 'SKIPPED-EXISTS'
            $row.ProjectId = $existingId
            return $row
        }

        # d) calendar template must exist (create-calendar-template without --execute is read-only; the importer never creates templates)
        $row.Log = Join-Path $dir 'calendar-check.log'
        $calendarArgs = @('run', '--project', $importerProject, '--no-launch-profile', '--', 'create-calendar-template',
            '--json', $json, '--config', $configPath, '--schema', $schemaPath, '--allow-breaks', 'true')
        $calendar = Invoke-Dotnet -Arguments $calendarArgs -LogPath $row.Log
        $calendarText = $calendar.Lines -join "`n"
        if ($calendar.ExitCode -ne 0 -or $calendarText -notmatch 'ya existe') {
            $fingerprint = [regex]::Match($calendarText, 'Fingerprint:\s*(\S+)').Groups[1].Value
            $templateName = [regex]::Match($calendarText, 'Nombre plantilla:\s*(.+)').Groups[1].Value.Trim()
            $row.Status = 'SKIPPED-CALENDAR'
            $row.Detail = "Calendar template not available in DEV (exit code $($calendar.ExitCode)). Fingerprint: $fingerprint; name: $templateName"
            return $row
        }

        # e) dry run: do not import
        if ($DryRun) {
            $row.Status = 'READY'
            return $row
        }

        # f) real import
        $row.Log = Join-Path $dir 'import.log'
        $statePath = Join-Path $dir "import-state-$Code-$stateSuffix.json"
        $importArgs = @('run', '--project', $importerProject, '--no-launch-profile', '--', 'import',
            '--json', $json, '--config', $configPath, '--schema', $schemaPath, '--state', $statePath) + $phaseArguments
        $import = Invoke-Dotnet -Arguments $importArgs -LogPath $row.Log -EchoPattern '^\s*\[\d/8\]'
        $lines = @($import.Lines)

        $projectIndex = [array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l -match '^\s*\[4/8\] Project' })
        if ($projectIndex -ge 0) {
            $window = $lines[$projectIndex..([Math]::Min($projectIndex + 10, $lines.Count - 1))]
            $idMatch = [regex]::Match(($window -join "`n"), 'ProjectId\s*:\s*([0-9a-fA-F-]{36})')
            if ($idMatch.Success) { $row.ProjectId = $idMatch.Groups[1].Value }
        }
        $resultIndex = [array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l -match '^\s*\[8/8\] Result' })
        $success = $false
        if ($resultIndex -ge 0) {
            $resultText = $lines[$resultIndex..($lines.Count - 1)] -join "`n"
            $success = $resultText -match 'Status\s*:\s*SUCCESS'
            $finish = [regex]::Match($resultText, 'Finish check: MPP (\S+) / PO (\S+) / difference')
            if ($finish.Success) {
                $row.MppFinish = $finish.Groups[1].Value
                $row.PoFinish = $finish.Groups[2].Value
            }
        }
        if ($import.ExitCode -eq 0 -and $success) {
            $row.Status = 'IMPORTED'
        }
        else {
            $row.Status = 'FAILED-IMPORT'
            $errorLines = Get-ErrorLines $lines 20
            $row.Detail = "Import exit code $($import.ExitCode). " + ($errorLines -join ' | ')
            $errorLines | ForEach-Object { Write-Host "    $_" -ForegroundColor Red }
        }
        return $row
    }
    catch {
        $row.Status = 'FAILED-UNEXPECTED'
        $row.Detail = "L$($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)"
        return $row
    }
    finally {
        $watch.Stop()
        $row.Minutes = [Math]::Round($watch.Elapsed.TotalMinutes, 1)
    }
}

# ---------------------------------------------------------------- start: checks
$batchStart = Get-Date
Write-Step "Batch start: $($batchStart.ToString('yyyy-MM-dd HH:mm:ss')) (DryRun=$($DryRun.IsPresent))" 'Cyan'

$missing = [Collections.Generic.List[string]]::new()
$paths = [ordered]@{
    'SourceFolder' = $SourceFolder; 'Config' = $configPath; 'Schema' = $schemaPath
    'Importer project' = $importerProject; 'MppReader project' = $mppReaderProject
}
foreach ($item in $paths.GetEnumerator()) {
    if (-not (Test-Path -LiteralPath $item.Value)) { $missing.Add("$($item.Key): $($item.Value)") }
}
if (-not $DryRun -and -not $NoPluginToggle -and -not $pluginScript) { $missing.Add("Plugin script: $($pluginCandidates -join ' | ')") }
if (-not (Get-Command az -ErrorAction SilentlyContinue)) { $missing.Add('Azure CLI (az) not found in PATH') }
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) { $missing.Add('dotnet not found in PATH') }
if ($missing.Count -gt 0) { throw "Missing prerequisites:`n  - $($missing -join "`n  - ")" }

$settings = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$urlProperty = $settings.PSObject.Properties['environmentUrl']
if (-not $urlProperty -or [string]::IsNullOrWhiteSpace($urlProperty.Value)) { throw "environmentUrl not found in $configPath" }
$envUrl = ([string]$urlProperty.Value).TrimEnd('/')

New-Item -ItemType Directory -Force -Path $OutFolder | Out-Null

# Real run with plugin toggling: relaunch this script inside "Set-ActualDatesPluginSteps.ps1 -Action Run" (a single Dataverse sign-in).
# Run disables the steps, executes the command and re-enables the steps in its own finally block.
if (-not $DryRun -and -not $NoPluginToggle) {
    $pwshPath = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    $innerParts = @('&', (ConvertTo-Literal $pwshPath), '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (ConvertTo-Literal $PSCommandPath))
    foreach ($entry in $PSBoundParameters.GetEnumerator()) {
        if ($entry.Key -in @('NoPluginToggle', 'RunStamp', 'Only', 'Exclude')) { continue }
        if ($entry.Value -is [switch]) {
            if ($entry.Value.IsPresent) { $innerParts += "-$($entry.Key)" }
            continue
        }
        $innerParts += "-$($entry.Key)"
        $innerParts += (@($entry.Value) | ForEach-Object { ConvertTo-Literal ([string]$_) }) -join ','
    }
    # -Only / -Exclude go as ONE quoted comma-separated literal ('A,B'); the child normalizes them. The child reuses this run's timestamp.
    if ($Only.Count -gt 0) { $innerParts += '-Only'; $innerParts += (ConvertTo-Literal ($Only -join ',')) }
    if ($PSBoundParameters.ContainsKey('Exclude')) { $innerParts += '-Exclude'; $innerParts += (ConvertTo-Literal ($Exclude -join ',')) }
    $innerParts += '-RunStamp'
    $innerParts += (ConvertTo-Literal $RunStamp)
    $innerParts += '-NoPluginToggle'
    $innerCommand = "$($innerParts -join ' '); exit `$LASTEXITCODE"
    $outerStatements = @(
        "[Net.ServicePointManager]::SecurityProtocol='Tls12'",
        "& $(ConvertTo-Literal $pluginScript) -Action Run -Url $(ConvertTo-Literal $envUrl) -Command $(ConvertTo-Literal $innerCommand)",
        'exit $LASTEXITCODE'
    )
    Write-Step "Relaunching inside ActualDatesPlugin Run: $innerCommand" 'Yellow'
    $runLines = [Collections.Generic.List[string]]::new()
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ($outerStatements -join '; ') 2>&1 | ForEach-Object {
        $text = "$_"
        $runLines.Add($text)
        Write-Host $text
    }
    $runExit = $LASTEXITCODE
    Set-Content -LiteralPath (Join-Path $OutFolder 'plugin-run.log') -Value $runLines -Encoding utf8
    if (($runLines -join "`n") -notmatch 'Hecho:\s*\d+\s*paso\(s\)\s*->\s*Enable') {
        Write-Host 'ATTENTION: re-enabling the plugin steps was not confirmed. Check them with -Action List / Enable.' -ForegroundColor Red
        exit 2
    }
    exit $runExit
}

# Candidate files: .mpp, smallest first, filtered by -Only / -Exclude
$allFiles = @(Get-ChildItem -LiteralPath $SourceFolder -Filter '*.mpp' -File | Where-Object { $_.Extension -eq '.mpp' } | Sort-Object Length)
$queue = [Collections.Generic.List[object]]::new()
foreach ($file in $allFiles) {
    $codeMatch = [regex]::Match($file.Name, 'I-\d{4}', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if (-not $codeMatch.Success) {
        Write-Step "Ignored (no I-nnnn code in the name): $($file.Name)" 'Yellow'
        continue
    }
    $code = $codeMatch.Value.ToUpperInvariant()
    if ($Only -and ($Only -notcontains $code)) { continue }
    if ($Exclude -contains $code) { continue }
    $queue.Add([pscustomobject]@{ File = $file; Code = $code })
}
Write-Step "$($allFiles.Count) .mpp found, $($queue.Count) to process." 'Cyan'

$results = [Collections.Generic.List[object]]::new()
try {
    # 1) single MSAL sign-in before the loop
    Write-Step 'whoami (single sign-in)...'
    $whoamiArgs = @('run', '--project', $importerProject, '--no-launch-profile', '--', 'whoami', '--config', $configPath)
    $whoami = Invoke-Dotnet -Arguments $whoamiArgs -LogPath (Join-Path $OutFolder 'whoami.log')
    $whoami.Lines | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
    if ($whoami.ExitCode -ne 0) { throw "whoami failed (exit code $($whoami.ExitCode)). See $(Join-Path $OutFolder 'whoami.log')" }

    # 2) loop
    $index = 0
    foreach ($item in $queue) {
        $index++
        $sizeMb = [Math]::Round($item.File.Length / 1MB, 1)
        Write-Step "[$index/$($queue.Count)] $($item.Code) - $($item.File.Name) ($sizeMb MB)" 'Cyan'
        $row = Invoke-MppImport -File $item.File -Code $item.Code
        $results.Add($row)
        $color = switch -Wildcard ($row.Status) { 'IMPORTED' { 'Green' } 'READY' { 'Green' } 'FAILED*' { 'Red' } default { 'Yellow' } }
        Write-Step "    $($item.Code) -> $($row.Status) ($($row.Minutes) min) $($row.Detail)" $color
    }
}
finally {
    $batchEnd = Get-Date
    $summary = @($results | ForEach-Object {
            [pscustomobject][ordered]@{
                'Fichero' = $_.File; $colCode = $_.Code; 'NombreProyecto' = $_.ProjectName; 'Estado' = $_.Status
                'ProjectId' = $_.ProjectId; 'Tareas' = $_.Tasks; 'FinMPP' = $_.MppFinish; 'FinPO' = $_.PoFinish
                $colDuration = $_.Minutes; 'Log' = $_.Log; 'Detalle' = $_.Detail
            }
        })
    if ($summary.Count -gt 0) {
        $csvName = if ($DryRun) { "resumen-$RunStamp-dryrun.csv" } else { "resumen-$RunStamp.csv" }
        $csvPath = Join-Path $OutFolder $csvName
        $summary | Export-Csv -LiteralPath $csvPath -NoTypeInformation -Delimiter ';' -Encoding utf8BOM
        Write-Host ''
        $summary | Select-Object * -ExcludeProperty Detalle | Format-Table -AutoSize | Out-Host
        $summary | Group-Object Estado | Sort-Object Name | ForEach-Object { Write-Host ("  {0,-18} {1}" -f $_.Name, $_.Count) }
        Write-Host "  CSV: $csvPath"
    }
    $timeFormat = 'yyyy-MM-dd HH:mm:ss'
    Write-Step "Batch start: $($batchStart.ToString($timeFormat))  end: $($batchEnd.ToString($timeFormat))" 'Cyan'
}

if (@($results | Where-Object { $_.Status -like 'FAILED*' }).Count -gt 0) { exit 1 }
exit 0
