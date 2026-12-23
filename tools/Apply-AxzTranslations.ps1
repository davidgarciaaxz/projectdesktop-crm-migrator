<#
  Aplica C:\OESIA\axz-traducciones.csv (revisado por Javier): etiquetas y descripciones en inglés (1033) de tablas, columnas y opciones axz_.
  - Solo filas con Apply = Y. Solo componentes personalizados (el CSV ya excluye las columnas estándar).
  - MSCRM.MergeLabels = true: cambia solo el texto en inglés; no borra otros idiomas.
  - -WhatIf: muestra lo que haría sin cambiar nada. Publica al final las tablas tocadas.
  Uso: .\tools\Apply-AxzTranslations.ps1 [-WhatIf]
#>
param(
  [string]$Csv = 'C:\OESIA\axz-traducciones.csv',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6',
  [switch]$WhatIf
)
& {
  $ErrorActionPreference = 'Stop'
  $api = "$Url/api/data/v9.2"
  $t = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $t) { throw "Sin token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $t"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
  $hw = $h.Clone(); $hw['MSCRM.MergeLabels'] = 'true'
  $label = { param($text) @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = $text; LanguageCode = 1033 }) } }
  $send = { param($method, $uri, $obj)
    $json = $obj | ConvertTo-Json -Depth 30
    Invoke-RestMethod -Method $method -Uri $uri -Headers $hw -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null }
  $rows = Import-Csv $Csv -Delimiter ';' -Encoding UTF8 | Where-Object { $_.Apply -eq 'Y' }
  $broken = @($rows | Where-Object { ($_.NewLabel + $_.NewDesc) -match '[\uFFFD]|Ã|Â' })
  if ($broken.Count) { $broken | Select-Object Entity, Attribute, Value, NewLabel | Format-Table -AutoSize | Out-String | Write-Host; throw "Hay $($broken.Count) textos con caracteres rotos: el CSV se guardó con otra codificación. Guárdalo como 'CSV UTF-8' y vuelve a lanzar." }
  Write-Host "Filas a aplicar: $($rows.Count)$(if ($WhatIf) { ' (SIMULACIÓN)' })" -ForegroundColor Cyan
  $touched = @{}; $ok = 0; $err = 0
  foreach ($r in $rows) {
    $what = "$($r.Kind) $($r.Entity)$(if ($r.Attribute) { '.' + $r.Attribute })$(if ($r.Value -ne '') { ' = ' + $r.Value })"
    $chg = @(); if ($r.NewLabel -cne $r.OldLabel) { $chg += "etiqueta «$($r.OldLabel)» → «$($r.NewLabel)»" }; if ($r.NewDesc -cne $r.OldDesc) { $chg += 'descripción' }
    if ($WhatIf) { Write-Host "  $what : $($chg -join ', ')"; continue }
    try {
      switch ($r.Kind) {
        'Table' {
          $e = Invoke-RestMethod "$api/EntityDefinitions(LogicalName='$($r.Entity)')" -Headers $h
          if ($r.NewLabel -cne $r.OldLabel) { $e.DisplayName = & $label $r.NewLabel }
          if ($r.NewDesc -cne $r.OldDesc) { $e.Description = & $label $r.NewDesc }
          & $send 'Put' "$api/EntityDefinitions(LogicalName='$($r.Entity)')" $e
        }
        'Column' {
          $u = "$api/EntityDefinitions(LogicalName='$($r.Entity)')/Attributes(LogicalName='$($r.Attribute)')"
          $a = Invoke-RestMethod $u -Headers $h
          if ($r.NewLabel -cne $r.OldLabel) { $a.DisplayName = & $label $r.NewLabel }
          if ($r.NewDesc -cne $r.OldDesc) { $a.Description = & $label $r.NewDesc }
          & $send 'Put' $u $a
        }
        'Option' {
          $body = @{ AttributeLogicalName = $r.Attribute; EntityLogicalName = $r.Entity; Value = [int]$r.Value; Label = (& $label $r.NewLabel); MergeLabels = $true }
          if ($r.IsGlobal -eq 'True') { $body.Remove('AttributeLogicalName'); $body.Remove('EntityLogicalName'); $body.OptionSetName = $r.OptionSet }
          $action = if ($r.Attribute -eq 'statecode') { 'UpdateStateValue' } else { 'UpdateOptionValue' }
          & $send 'Post' "$api/$action" $body
        }
      }
      $touched[$r.Entity] = 1; $ok++; Write-Host "  OK  $what : $($chg -join ', ')" -ForegroundColor Green
    } catch { $err++; Write-Host "  ERROR $what : $($_.ErrorDetails.Message)" -ForegroundColor Red }
  }
  if ($WhatIf) { return }
  if ($touched.Count) {
    $xml = '<importexportxml><entities>' + (($touched.Keys | ForEach-Object { "<entity>$_</entity>" }) -join '') + '</entities></importexportxml>'
    Invoke-RestMethod -Method Post "$api/PublishXml" -Headers $h -ContentType 'application/json' -Body (@{ ParameterXml = $xml } | ConvertTo-Json) | Out-Null
  }
  Write-Host "Aplicadas: $ok · Errores: $err · Tablas publicadas: $($touched.Count)" -ForegroundColor $(if ($err) { 'Yellow' } else { 'Green' })
}
