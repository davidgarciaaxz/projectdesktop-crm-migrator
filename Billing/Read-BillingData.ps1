<#
  Hitos de facturación: lee (SOLO LECTURA) los contratos de proyecto, sus líneas, sus hitos y lo que
  cuelga de ellos (reales de venta, facturas), y guarda todo en Billing\billing-dump.json.
  En pantalla muestra solo los campos con valor (con su etiqueta formateada).
  Uso: .\Billing\Read-BillingData.ps1 [-Name 'PRUEBA HITOS']
#>
param(
  [string]$Name = 'PRUEBA HITOS',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6'
)
& {
  $ErrorActionPreference = 'Stop'
  $api = "$Url/api/data/v9.2"
  $t = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $t) { throw "Sin token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $t"; Accept = 'application/json'; Prefer = 'odata.include-annotations="OData.Community.Display.V1.FormattedValue",odata.maxpagesize=500' }
  $get = { param($q) (Invoke-RestMethod "$api/$q" -Headers $h).value }
  $skip = '^(@odata|versionnumber|_base$|.*_base$|exchangerate|timezoneruleversionnumber|utcconversiontimezonecode|importsequencenumber|overriddencreatedon|_owningbusinessunit|_owninguser|_owningteam|_createdonbehalfby|_modifiedonbehalfby|processid|stageid|traversedpath)'
  $show = { param($title, $rows)
    Write-Host "`n=== $title ($(@($rows).Count)) ===" -ForegroundColor Cyan
    foreach ($r in @($rows)) {
      Write-Host '---'
      foreach ($p in $r.PSObject.Properties) {
        if ($p.Name -match '@' -or $null -eq $p.Value -or "$($p.Value)" -eq '' -or $p.Name -match $skip -or ($p.Name -match '_base$')) { continue }
        $f = $r."$($p.Name)@OData.Community.Display.V1.FormattedValue"
        $v = if ($f -and "$f" -ne "$($p.Value)") { "$f  [$($p.Value)]" } else { "$($p.Value)" }
        if ($v.Length -gt 120) { $v = $v.Substring(0, 120) + '…' }
        '{0,-42} {1}' -f $p.Name, $v
      }
    }
  }
  $esc = $Name.Replace("'", "''")
  $contracts = & $get "salesorders?`$filter=contains(name,'$esc')"
  if (-not $contracts) { throw "No hay contratos cuyo nombre contenga '$Name'" }
  $ids = $contracts | ForEach-Object { $_.salesorderid }
  $inC = { param($field) ($ids | ForEach-Object { "$field eq $_" }) -join ' or ' }
  $lines = & $get "salesorderdetails?`$filter=$(& $inC '_salesorderid_value')"
  $miles = & $get "msdyn_contractlinescheduleofvalues?`$filter=$(& $inC '_msdyn_contract_value')"
  $lineProj = try { & $get "msdyn_contractlinedetailprojects?`$filter=$(& $inC '_msdyn_contractid_value')" } catch { @() }
  $actuals = try { & $get "msdyn_actuals?`$filter=$(& $inC '_msdyn_contract_value')" } catch { Write-Host "Reales: $($_.Exception.Message)" -ForegroundColor Yellow; @() }
  $invoices = try { & $get "invoices?`$filter=$(& $inC '_salesorderid_value')" } catch { @() }
  & $show 'CONTRATOS (salesorder)' $contracts
  & $show 'LÍNEAS DE CONTRATO (salesorderdetail)' $lines
  & $show 'PROYECTOS DE LA LÍNEA (msdyn_contractlinedetailproject)' $lineProj
  & $show 'HITOS (msdyn_contractlinescheduleofvalue)' $miles
  & $show 'REALES (msdyn_actual) del contrato' $actuals
  & $show 'FACTURAS (invoice) del contrato' $invoices
  Write-Host "`n=== RESUMEN DE HITOS ===" -ForegroundColor Cyan
  $miles | Sort-Object msdyn_milestonedate | ForEach-Object {
    [pscustomobject]@{
      Hito = $_.msdyn_name; Fecha = $_.'msdyn_milestonedate@OData.Community.Display.V1.FormattedValue'; Importe = $_.msdyn_amount
      Estado = $_.'msdyn_invoicestatus@OData.Community.Display.V1.FormattedValue'; Tarea = $_.'_msdyn_projecttask_value@OData.Community.Display.V1.FormattedValue'
      PosSAP = $_.axz_sapposition; FacturaSAP = $_.axz_sapinvoicenumber
    } } | Format-Table -AutoSize
  $out = Join-Path (Split-Path $PSCommandPath) 'billing-dump.json'
  @{ contracts = $contracts; lines = $lines; lineProjects = $lineProj; milestones = $miles; actuals = $actuals; invoices = $invoices } |
    ConvertTo-Json -Depth 6 | Set-Content -Path $out -Encoding UTF8
  Write-Host "Guardado en $out" -ForegroundColor Green
}
