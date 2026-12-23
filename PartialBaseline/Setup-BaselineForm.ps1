<#
  Partial baselines (PMO OESIA 22/12/2026): shows the new columns of axz_projectbaseline.
  - Main forms: section "Partial baseline / Change" (read-only: type, freeze scope, change reference, source baseline; description if missing).
  - Public views: columns Baseline type and Change reference.
  Idempotent. Usage: .\PartialBaseline\Setup-BaselineForm.ps1 [-Url ...] [-Tenant ...]
#>
param(
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6'
)
& {
  $ErrorActionPreference = 'Stop'
  $entity = 'axz_projectbaseline'
  $api = "${Url}/api/data/v9.2"
  $token = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $token) { throw "No hay token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $token"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
  foreach ($c in 'axz_baselinetype', 'axz_changereference') {
    try { Invoke-RestMethod -Uri "${api}/EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${c}')?`$select=LogicalName" -Headers $h | Out-Null }
    catch { throw "No existe ${entity}.${c}: ejecuta antes EvmSchemaSetup" }
  }
  $pick = '{3EF39988-22BB-4F0B-BBBE-64B5A3748AEE}'; $txt = '{4273EDBD-AC1D-40d3-9FB2-095C621B552D}'
  $lkp = '{270BD3DB-D9AF-4782-9025-509E298DEC0A}'; $memo = '{E0DECE4B-6FC8-4a8f-A065-082708572369}'
  $g = { '{' + [guid]::NewGuid().ToString() + '}' }
  $cell = { param($f, $label, $class) "<row><cell id=`"$(& $g)`" showlabel=`"true`"><labels><label description=`"$label`" languagecode=`"1033`" /></labels><control id=`"$f`" classid=`"$class`" datafieldname=`"$f`" disabled=`"true`" /></cell></row>" }

  # ---------- Forms ----------
  $forms = (Invoke-RestMethod -Uri "${api}/systemforms?`$select=formid,name,formxml&`$filter=objecttypecode eq '${entity}' and type eq 2" -Headers $h).value
  foreach ($f in $forms) {
    $x = $f.formxml
    if ($x -match 'datafieldname="axz_baselinetype"') { Write-Host "OMITIDO (ya tiene los campos): formulario $($f.name)"; continue }
    $rows = (& $cell 'axz_baselinetype' 'Baseline type' $pick) + (& $cell 'axz_freezescope' 'Freeze scope' $pick) +
            (& $cell 'axz_changereference' 'Change reference' $txt) + (& $cell 'axz_parentbaselineid' 'Source baseline' $lkp)
    if ($x -notmatch 'datafieldname="axz_description"') { $rows += (& $cell 'axz_description' 'Description' $memo) }
    $section = "<section name=`"sec_partial`" id=`"$(& $g)`" showlabel=`"true`" showbar=`"false`" columns=`"1`" IsUserDefined=`"0`"><labels><label description=`"Partial baseline / Change`" languagecode=`"1033`" /></labels><rows>$rows</rows></section>"
    $i = $x.IndexOf('</sections>')
    if ($i -lt 0) { Write-Host "AVISO: formulario $($f.name) sin <sections>, no se toca" -ForegroundColor Yellow; continue }
    $body = @{ formxml = $x.Substring(0, $i) + $section + $x.Substring($i) } | ConvertTo-Json -Depth 3
    Invoke-RestMethod -Method Patch -Uri "${api}/systemforms($($f.formid))" -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    Write-Host "ACTUALIZADO: formulario $($f.name) (sección Partial baseline / Change en la primera pestaña)" -ForegroundColor Green
  }

  # ---------- Views ----------
  $views = (Invoke-RestMethod -Uri "${api}/savedqueries?`$select=savedqueryid,name,fetchxml,layoutxml&`$filter=returnedtypecode eq '${entity}' and querytype eq 0" -Headers $h).value
  foreach ($v in $views) {
    $fx = $v.fetchxml; $lx = $v.layoutxml; $changed = $false
    foreach ($c in @(@('axz_baselinetype', 110), @('axz_changereference', 160))) {
      if ($fx -notmatch "attribute name=`"$($c[0])`"") { $fx = $fx -replace '(<entity name="axz_projectbaseline">)', "`$1<attribute name=`"$($c[0])`" />"; $changed = $true }
      if ($lx -notmatch "cell name=`"$($c[0])`"") { $lx = $lx -replace '(</row>)', "<cell name=`"$($c[0])`" width=`"$($c[1])`" />`$1"; $changed = $true }
    }
    if (-not $changed) { Write-Host "OMITIDO (ya tiene las columnas): vista $($v.name)"; continue }
    $body = @{ fetchxml = $fx; layoutxml = $lx } | ConvertTo-Json -Depth 3
    Invoke-RestMethod -Method Patch -Uri "${api}/savedqueries($($v.savedqueryid))" -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    Write-Host "ACTUALIZADA: vista $($v.name)" -ForegroundColor Green
  }

  $pub = @{ ParameterXml = "<importexportxml><entities><entity>${entity}</entity></entities></importexportxml>" } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "${api}/PublishXml" -Headers $h -ContentType 'application/json' -Body $pub
  Write-Host "PUBLICADO: ${entity}" -ForegroundColor Green
}
