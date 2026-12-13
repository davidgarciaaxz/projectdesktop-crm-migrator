<#
  Set-ActualDatesPlugin.ps1
  Ver, desactivar o activar los pasos del plugin ActualDatesPlugin (AvancePM) en Dataverse.
  Uso:
    .\Set-ActualDatesPlugin.ps1 -Estado Ver    # lista los pasos y su estado
    .\Set-ActualDatesPlugin.ps1 -Estado Off    # desactiva (antes de migrar)
    .\Set-ActualDatesPlugin.ps1 -Estado On     # activa (al terminar)
#>
param(
  [ValidateSet('Ver','Off','On')][string]$Estado = 'Ver',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Filtro = 'ActualDatesPlugin'
)
$ErrorActionPreference = 'Stop'

function Get-DvToken([string]$res) {
  if (Get-Command az -ErrorAction SilentlyContinue) {
    $t = az account get-access-token --resource $res --query accessToken -o tsv 2>$null
    if ($LASTEXITCODE -eq 0 -and $t) { return $t }
  }
  if (Get-Module -ListAvailable Az.Accounts) {
    Import-Module Az.Accounts
    if (-not (Get-AzContext)) { Connect-AzAccount | Out-Null }
    $t = (Get-AzAccessToken -ResourceUrl $res).Token
    if ($t -is [securestring]) { $t = [System.Net.NetworkCredential]::new('', $t).Password }
    return $t
  }
  throw "No hay Azure CLI con sesion ('az login') ni modulo Az.Accounts. Instala: Install-Module Az.Accounts -Scope CurrentUser"
}

$h = @{ Authorization = "Bearer $(Get-DvToken $Url)"; 'OData-Version' = '4.0'; Accept = 'application/json' }
$api = "$Url/api/data/v9.2"

function Get-Pasos {
  $q = "$api/sdkmessageprocessingsteps?`$select=name,statecode,statuscode,stage&`$filter=contains(name,'$Filtro')"
  (Invoke-RestMethod -Uri $q -Headers $h -Method Get).value
}
function Show-Pasos($p, $titulo) {
  "--- $titulo ---"
  $p | ForEach-Object { [pscustomobject]@{ Paso = $_.name; Estado = $(if ($_.statecode -eq 0) { 'ACTIVO' } else { 'DESACTIVADO' }) } } | Format-Table -AutoSize | Out-String -Width 200
}

$pasos = @(Get-Pasos)
if ($pasos.Count -eq 0) { throw "No se ha encontrado ningun paso cuyo nombre contenga '$Filtro'." }
Show-Pasos $pasos 'Antes'
if ($Estado -eq 'Ver') { return }

$body = if ($Estado -eq 'Off') { '{"statecode":1,"statuscode":2}' } else { '{"statecode":0,"statuscode":1}' }
$hp = $h.Clone(); $hp['Content-Type'] = 'application/json'; $hp['If-Match'] = '*'
foreach ($p in $pasos) {
  $quiere = if ($Estado -eq 'Off') { 1 } else { 0 }
  if ($p.statecode -ne $quiere) {
    Invoke-RestMethod -Uri "$api/sdkmessageprocessingsteps($($p.sdkmessageprocessingstepid))" -Headers $hp -Method Patch -Body $body | Out-Null
  }
}
Show-Pasos @(Get-Pasos) 'Despues'
