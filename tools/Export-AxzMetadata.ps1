<#
  Inventario (SOLO LECTURA) de etiquetas y descripciones de las tablas axz_* y de las columnas axz_* de tablas estándar.
  Salida: C:\OESIA\axz-metadata.csv (separador ;, UTF-8). No cambia nada en Dataverse.
  Kind: Table | Column | Option. Solo componentes personalizados (IsCustom*); las columnas estándar (createdon, ownerid…) se listan aparte
  con Kind = StdColumn para revisar, pero NO se traducirán (las etiquetas oficiales de Microsoft vienen con el paquete de idioma).
#>
param(
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6',
  [string]$Out = 'C:\OESIA\axz-metadata.csv'
)
& {
  $ErrorActionPreference = 'Stop'
  $api = "$Url/api/data/v9.2"
  $t = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $t) { throw "Sin token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $t"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
  $get = { param($q) Invoke-RestMethod "$api/$q" -Headers $h }
  $lbl = { param($l, $lang) if ($l -and $l.LocalizedLabels) { ($l.LocalizedLabels | Where-Object LanguageCode -eq $lang | Select-Object -First 1).Label } else { $null } }
  $langs = (& $get 'RetrieveProvisionedLanguages').RetrieveProvisionedLanguages
  Write-Host "Idiomas instalados: $($langs -join ', ')"
  $rows = New-Object System.Collections.Generic.List[object]
  $add = { param($kind, $ent, $attr, $type, $optset, $global, $val, $managed, $l, $d)
    $rows.Add([pscustomobject]@{ Kind = $kind; Entity = $ent; Attribute = $attr; Type = $type; OptionSet = $optset; IsGlobal = $global; Value = $val; Managed = $managed
      Label1033 = (& $lbl $l 1033); Label3082 = (& $lbl $l 3082); Desc1033 = (& $lbl $d 1033); Desc3082 = (& $lbl $d 3082) }) }

  $ents = (& $get "EntityDefinitions?`$select=LogicalName,DisplayName,Description,IsCustomEntity,IsManaged").value
  $axz = $ents | Where-Object { $_.LogicalName -like 'axz_*' } | Sort-Object LogicalName
  Write-Host "Tablas axz_: $($axz.Count)"
  $seenGlobal = @{}
  $doOptions = { param($ent, $attrName, $type, $os)
    if (-not $os) { return }
    $isGlobal = [bool]$os.IsGlobal
    if ($isGlobal) { if ($seenGlobal[$os.Name]) { return }; $seenGlobal[$os.Name] = 1 }
    if ($os.Options) { foreach ($o in $os.Options) { & $add 'Option' $ent $attrName $type $os.Name $isGlobal $o.Value $o.IsManaged $o.Label $o.Description } }
    foreach ($k in 'TrueOption', 'FalseOption') { $o = $os.$k; if ($o) { & $add 'Option' $ent $attrName $type $os.Name $isGlobal $o.Value $o.IsManaged $o.Label $o.Description } }
  }
  $casts = @{ Picklist = 'PicklistAttributeMetadata'; State = 'StateAttributeMetadata'; Status = 'StatusAttributeMetadata'; Boolean = 'BooleanAttributeMetadata'; Virtual = 'MultiSelectPicklistAttributeMetadata' }

  # 1) Tablas axz_ y todas sus columnas
  foreach ($e in $axz) {
    Write-Host "  $($e.LogicalName)"
    & $add 'Table' $e.LogicalName '' '' '' '' '' $e.IsManaged.Value $e.DisplayName $e.Description
    $attrs = (& $get "EntityDefinitions(LogicalName='$($e.LogicalName)')/Attributes?`$select=LogicalName,AttributeType,AttributeTypeName,DisplayName,Description,IsCustomAttribute,IsManaged,AttributeOf,IsValidForUpdate").value
    foreach ($a in $attrs | Sort-Object LogicalName) {
      if ($a.AttributeOf) { continue }                                   # columnas derivadas (nombre de búsqueda, _base…)
      if ($a.LogicalName -like '*_base' -and $a.AttributeType -eq 'Money') { continue }
      $kind = if ($a.IsCustomAttribute) { 'Column' } else { 'StdColumn' }
      & $add $kind $e.LogicalName $a.LogicalName $a.AttributeType '' '' '' $a.IsManaged $a.DisplayName $a.Description
      if ($a.IsCustomAttribute -or $a.LogicalName -in 'statecode', 'statuscode') {
        $cast = $casts[$a.AttributeType]; if ($a.AttributeType -eq 'Virtual' -and $a.AttributeTypeName.Value -ne 'MultiSelectPicklistType') { $cast = $null }
        if ($cast) {
          $m = & $get "EntityDefinitions(LogicalName='$($e.LogicalName)')/Attributes(LogicalName='$($a.LogicalName)')/Microsoft.Dynamics.CRM.$cast`?`$select=LogicalName&`$expand=OptionSet"
          & $doOptions $e.LogicalName $a.LogicalName $a.AttributeType $m.OptionSet
        }
      }
    }
  }
  # 2) Columnas axz_ en tablas que no son axz_ (proyecto, tarea, contrato, hito, recurso…)
  $others = $ents | Where-Object { $_.LogicalName -notlike 'axz_*' }
  Write-Host "Buscando columnas axz_ en $($others.Count) tablas estándar..."
  foreach ($e in $others) {
    try { $attrs = (& $get "EntityDefinitions(LogicalName='$($e.LogicalName)')/Attributes?`$select=LogicalName,AttributeType,AttributeTypeName,DisplayName,Description,IsCustomAttribute,IsManaged,AttributeOf&`$filter=startswith(LogicalName,'axz_')").value } catch { continue }
    foreach ($a in $attrs | Where-Object { -not $_.AttributeOf -and -not ($_.LogicalName -like '*_base' -and $_.AttributeType -eq 'Money') } | Sort-Object LogicalName) {
      & $add 'Column' $e.LogicalName $a.LogicalName $a.AttributeType '' '' '' $a.IsManaged $a.DisplayName $a.Description
      $cast = $casts[$a.AttributeType]; if ($a.AttributeType -eq 'Virtual' -and $a.AttributeTypeName.Value -ne 'MultiSelectPicklistType') { $cast = $null }
      if ($cast) {
        $m = & $get "EntityDefinitions(LogicalName='$($e.LogicalName)')/Attributes(LogicalName='$($a.LogicalName)')/Microsoft.Dynamics.CRM.$cast`?`$select=LogicalName&`$expand=OptionSet"
        & $doOptions $e.LogicalName $a.LogicalName $a.AttributeType $m.OptionSet
      }
    }
  }
  New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
  $rows | Export-Csv $Out -NoTypeInformation -Encoding UTF8 -Delimiter ';'
  $rows | Group-Object Kind | ForEach-Object { "{0,-10} {1}" -f $_.Name, $_.Count }
  $noDesc = ($rows | Where-Object { $_.Kind -in 'Table', 'Column' -and -not $_.Desc1033 }).Count
  Write-Host "Tablas/columnas personalizadas sin descripción en inglés: $noDesc" -ForegroundColor Yellow
  Write-Host "Inventario en $Out" -ForegroundColor Green
}
