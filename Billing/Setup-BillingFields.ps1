<#
  Hitos de facturación (FDD 5.25-5.27), fase 1: columnas propias para casar con SAP.
  Contrato de proyecto (salesorder): axz_sapordernumber, axz_customerordernumber, axz_sappep.
  Hito (msdyn_contractlinescheduleofvalue): axz_sapposition, axz_sapinvoicenumber.
  La tarea (msdyn_projecttask) y la fecha de factura (msdyn_invoicedate) ya son estándar.
  Idempotente. Para al primer error.
#>
param(
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6',
  [string]$Solution = 'AXAZUREProjectFields'
)
& {
  $ErrorActionPreference = 'Stop'
  $api = "$Url/api/data/v9.2"
  $t = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $t) { throw "Sin token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $t"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
  $sol = (Invoke-RestMethod "$api/solutions?`$select=uniquename&`$filter=uniquename eq '$Solution'" -Headers $h).value
  if (-not $sol) { throw "No existe la solución $Solution" }
  $langs = (Invoke-RestMethod "$api/RetrieveProvisionedLanguages" -Headers $h).RetrieveProvisionedLanguages
  $es = $langs -contains 3082
  $lbl = { param($en, $sp) $l = @(@{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = $en; LanguageCode = 1033 })
           if ($es) { $l += @{ '@odata.type' = 'Microsoft.Dynamics.CRM.LocalizedLabel'; Label = $sp; LanguageCode = 3082 } }
           @{ '@odata.type' = 'Microsoft.Dynamics.CRM.Label'; LocalizedLabels = $l } }
  $cols = @(
    @('salesorder', 'axz_sapordernumber', 20, 'SAP order number', 'Nº de pedido SAP', 'SAP project order that this contract mirrors (e.g. 400002734). Used to match records in the SAP integration.', 'Pedido de proyecto de SAP al que corresponde este contrato (p. ej. 400002734). Sirve para casar los registros en la integración con SAP.'),
    @('salesorder', 'axz_customerordernumber', 50, 'Customer order number', 'Nº de pedido del cliente', 'Purchase order number given by the customer (e.g. E 47043781 K).', 'Número de pedido que da el cliente (p. ej. E 47043781 K).'),
    @('salesorder', 'axz_sappep', 40, 'SAP WBS element (PEP)', 'Elemento PEP de SAP', 'SAP WBS element (PEP) of the order (e.g. I-0130.1.1).', 'Elemento PEP de SAP del pedido (p. ej. I-0130.1.1).'),
    @('msdyn_contractlinescheduleofvalue', 'axz_sapposition', 10, 'SAP order item', 'Posición del pedido SAP', 'Item number of the SAP order that this billing milestone mirrors (e.g. 10, 20).', 'Posición del pedido SAP a la que corresponde este hito de facturación (p. ej. 10, 20).'),
    @('msdyn_contractlinescheduleofvalue', 'axz_sapinvoicenumber', 30, 'SAP invoice number', 'Nº de factura SAP', 'Invoice number issued in SAP for this milestone. A milestone with an invoice number counts as invoiced (filled in manually until the SAP integration).', 'Número de la factura emitida en SAP para este hito. Un hito con número de factura cuenta como facturado (a mano hasta la integración con SAP).')
  )
  foreach ($c in $cols) {
    $ent, $name, $len, $en, $sp, $den, $dsp = $c
    try { Invoke-RestMethod "$api/EntityDefinitions(LogicalName='$ent')/Attributes(LogicalName='$name')?`$select=LogicalName" -Headers $h | Out-Null; Write-Host "OMITIDO (ya existe): $ent.$name"; continue } catch { }
    $body = @{
      '@odata.type' = 'Microsoft.Dynamics.CRM.StringAttributeMetadata'; SchemaName = $name; MaxLength = $len; FormatName = @{ Value = 'Text' }
      RequiredLevel = @{ Value = 'None'; CanBeChanged = $true }; DisplayName = (& $lbl $en $sp); Description = (& $lbl $den $dsp)
    } | ConvertTo-Json -Depth 8
    $hh = $h.Clone(); $hh['MSCRM.SolutionUniqueName'] = $Solution
    Invoke-RestMethod -Method Post "$api/EntityDefinitions(LogicalName='$ent')/Attributes" -Headers $hh -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
    Write-Host "CREADO: $ent.$name" -ForegroundColor Green
  }
  $pub = @{ ParameterXml = '<importexportxml><entities><entity>salesorder</entity><entity>msdyn_contractlinescheduleofvalue</entity></entities></importexportxml>' } | ConvertTo-Json
  Invoke-RestMethod -Method Post "$api/PublishXml" -Headers $h -ContentType 'application/json' -Body $pub
  Write-Host "PUBLICADO (español $(if ($es) { 'incluido' } else { 'no instalado: solo inglés' }))" -ForegroundColor Green
}
