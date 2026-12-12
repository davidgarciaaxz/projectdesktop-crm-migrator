# Publish-Pcf.ps1 -Pcf <NombrePCF>
# Sube version del control y de la solucion, compila en Release administrada e importa con pac.
#
# Normalizacion de versiones (antes de sumar 1):
#   - Se separa la version por "." y cada parte debe ser un entero; si no, error claro y se para.
#   - Si tiene MAS partes de las esperadas (control: 3, solucion: 4), error y se para sin tocar ficheros.
#   - Si tiene MENOS, se rellena con 0 hasta completar (solucion 1.0 -> 1.0.0.0; control 1.1 -> 1.1.0).
#   - Despues se suma 1 a la ultima parte (solucion 1.0.0.0 -> 1.0.0.1; control 1.1.0 -> 1.1.1).
# Las versiones se escriben con una sustitucion de texto acotada (no con [xml].Save()), conservando la
# codificacion original (BOM UTF-8 si lo tenia, UTF-8 sin BOM si no), la cabecera y los saltos de linea.
param([Parameter(Mandatory)][string]$Pcf)   # p. ej. ProjectCalendarViewer
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root     = Join-Path $PSScriptRoot $Pcf
$solDir   = Join-Path $root "AXAZURE$Pcf"
$solXml   = Join-Path $solDir 'src\Other\Solution.xml'

# Localiza ControlManifest.Input.xml dentro de PCF\<Pcf> (recursivo), excluyendo carpetas de build/dependencias.
# Debe haber exactamente uno; si no, se para sin tocar ningun fichero.
if (-not (Test-Path -LiteralPath $root)) { throw "No existe la carpeta del PCF: '$root'" }
$excluded  = '\\(node_modules|out|obj|bin|generated)\\'
$manifests = @(Get-ChildItem -LiteralPath $root -Filter 'ControlManifest.Input.xml' -Recurse -File |
    Where-Object { $_.FullName.Substring($root.Length) -notmatch $excluded })
if ($manifests.Count -ne 1) {
    $list = if ($manifests.Count -eq 0) { '(ninguno)' } else { ($manifests.FullName | ForEach-Object { "  - $_" }) -join "`n" }
    throw "Se esperaba exactamente 1 ControlManifest.Input.xml en '$root' (excluidas node_modules, out, obj, bin, generated) y hay $($manifests.Count):`n$list"
}
$manifest = $manifests[0].FullName

# Atributo version del elemento <control ...> (no el de <resources>, <code>, etc.)
$controlPattern  = '(<control\s[^>]*?\sversion\s*=\s*")([^"]*)(")'
# Contenido de <Version> dentro de <SolutionManifest>
$solutionPattern = '(?s)(<SolutionManifest\b(?:(?!</SolutionManifest>).)*?<Version>)([^<]*)(</Version>)'

function Read-XmlText([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $text = [IO.File]::ReadAllText($Path, (New-Object Text.UTF8Encoding($false)))
    [pscustomobject]@{ Text = $text; HasBom = $hasBom }
}

function Get-VersionMatch([string]$Text, [string]$Pattern, [string]$What, [string]$Path) {
    $found = [regex]::Matches($Text, $Pattern)
    if ($found.Count -ne 1) { throw "$What : se esperaba exactamente 1 version en '$Path' y hay $($found.Count)" }
    $found[0]
}

function Get-NextVersion([string]$Current, [int]$Parts, [string]$What) {
    $items = @($Current.Trim().Split('.'))
    if ($items.Count -gt $Parts) { throw "$What : la version '$Current' tiene $($items.Count) partes y se esperaban como maximo $Parts" }
    $numbers = New-Object 'System.Collections.Generic.List[int]'
    foreach ($item in $items) {
        if ($item -notmatch '^\d+$') { throw "$What : la version '$Current' no es numerica (parte '$item')" }
        $numbers.Add([int]$item)
    }
    while ($numbers.Count -lt $Parts) { $numbers.Add(0) }
    $numbers[$Parts - 1] = $numbers[$Parts - 1] + 1
    $numbers -join '.'
}

function Set-VersionText([string]$Text, [System.Text.RegularExpressions.Match]$Match, [string]$NewVersion) {
    $g = $Match.Groups[2]
    $Text.Substring(0, $g.Index) + $NewVersion + $Text.Substring($g.Index + $g.Length)
}

# 1. Leer y validar ambas versiones (sin tocar ficheros hasta que las dos sean correctas)
$mFile = Read-XmlText $manifest
$sFile = Read-XmlText $solXml
$mMatch = Get-VersionMatch $mFile.Text $controlPattern 'Control' $manifest
$sMatch = Get-VersionMatch $sFile.Text $solutionPattern 'Solucion' $solXml
$controlVersion  = Get-NextVersion $mMatch.Groups[2].Value 3 'Control'
$solutionVersion = Get-NextVersion $sMatch.Groups[2].Value 4 'Solucion'

# 2. Escribir solo el valor de la version, conservando codificacion y saltos de linea
$mText = Set-VersionText $mFile.Text $mMatch $controlVersion
$sText = Set-VersionText $sFile.Text $sMatch $solutionVersion
[IO.File]::WriteAllText($manifest, $mText, (New-Object Text.UTF8Encoding($mFile.HasBom)))
[IO.File]::WriteAllText($solXml, $sText, (New-Object Text.UTF8Encoding($sFile.HasBom)))
"Control $controlVersion | Solucion $solutionVersion"

# 3. Compilar como administrada
Push-Location $solDir
dotnet build -c Release -p:SolutionPackageType=Managed
if ($LASTEXITCODE) { Pop-Location; throw 'Build fallido' }
$zip = Get-ChildItem bin\Release\*.zip | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Pop-Location

# 4. Importar
"Importando $($zip.Name)"
pac solution import --path $zip.FullName
