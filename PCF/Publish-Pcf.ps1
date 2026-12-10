param([Parameter(Mandatory)][string]$Pcf)   # p. ej. ProjectCalendarViewer
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root     = Join-Path $PSScriptRoot $Pcf
$solDir   = Join-Path $root "AXAZURE$Pcf"
$manifest = Join-Path $root "$Pcf\ControlManifest.Input.xml"
$solXml   = Join-Path $solDir 'src\Other\Solution.xml'

# 1. Version del control (x.y.z -> x.y.z+1)
[xml]$m = Get-Content $manifest -Raw -Encoding UTF8
$c = $m.manifest.control
$v = [version]$c.version
$c.version = '{0}.{1}.{2}' -f $v.Major, $v.Minor, ($v.Build + 1)
$m.Save($manifest)

# 2. Version de la solucion (a.b.c.d -> a.b.c.d+1)
[xml]$s = Get-Content $solXml -Raw -Encoding UTF8
$sm = $s.ImportExportXml.SolutionManifest
$sv = [version]$sm.Version
$sm.Version = '{0}.{1}.{2}.{3}' -f $sv.Major, $sv.Minor, $sv.Build, ($sv.Revision + 1)
$s.Save($solXml)
"Control $($c.version) | Solucion $($sm.Version)"

# 3. Compilar como administrada
Push-Location $solDir
dotnet build -c Release -p:SolutionPackageType=Managed
if ($LASTEXITCODE) { Pop-Location; throw 'Build fallido' }
$zip = Get-ChildItem bin\Release\*.zip | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Pop-Location

# 4. Importar
"Importando $($zip.Name)"
pac solution import --path $zip.FullName
