param(
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$SolutionName = 'AXAZUREProjectFinancialForecastAPI',
  [string]$SolutionLabel = 'AXAZURE - ProjectFinancialForecastAPI',
  [string]$PublisherPrefix = 'axz'
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dll  = Join-Path $root 'src\Axazure.ProjectOps.FinancialForecast\bin\Release\net462\Axazure.ProjectOps.FinancialForecast.dll'
$cs   = Join-Path $root 'src\Axazure.ProjectOps.FinancialForecast\GetFinancialForecastPlugin.cs'
if (-not (Test-Path $dll)) { throw "No existe $dll. Ejecuta antes: dotnet build FinancialForecast\FinancialForecast.sln -c Release" }

# Nombre completo del tipo (namespace + clase) leído del código
$ns = (Select-String -Path $cs -Pattern '^\s*namespace\s+([\w\.]+)' | Select-Object -First 1).Matches[0].Groups[1].Value
$typeName = "$ns.GetFinancialForecastPlugin"
Write-Host "Tipo de plugin: $typeName"

$token = az account get-access-token --resource $Url --query accessToken -o tsv
if (-not $token) { throw 'Sin token: ejecuta az login' }
$api = "$Url/api/data/v9.2"
function Get-ApiHeaders([switch]$Sol) {
  $h = @{ Authorization = "Bearer $token"; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0'; Accept = 'application/json'; Prefer = 'return=representation' }
  if ($Sol) { $h['MSCRM.SolutionUniqueName'] = $SolutionName }
  $h
}
function Get1($q) { (Invoke-RestMethod -Uri "$api/$q" -Headers (Get-ApiHeaders) -Method Get).value | Select-Object -First 1 }
function Post($set, $body, [switch]$Sol) { Invoke-RestMethod -Uri "$api/$set" -Headers (Get-ApiHeaders -Sol:$Sol) -Method Post -ContentType 'application/json; charset=utf-8' -Body ($body | ConvertTo-Json -Depth 10) }

# 1. Solución no administrada
$pub = Get1 "publishers?`$select=publisherid,friendlyname&`$filter=customizationprefix eq '$PublisherPrefix'"
if (-not $pub) { throw "No hay publisher con prefijo $PublisherPrefix" }
$sol = Get1 "solutions?`$select=solutionid&`$filter=uniquename eq '$SolutionName'"
if (-not $sol) {
  $sol = Post 'solutions' @{ uniquename = $SolutionName; friendlyname = $SolutionLabel; version = '1.0.0.0'; 'publisherid@odata.bind' = "/publishers($($pub.publisherid))" }
  Write-Host "Solución creada: $SolutionLabel (publisher $($pub.friendlyname))"
} else { Write-Host "Solución ya existe: $SolutionName" }

# 2. Ensamblado (crear o actualizar contenido)
$an = [Reflection.AssemblyName]::GetAssemblyName($dll)
$pkt = ($an.GetPublicKeyToken() | ForEach-Object { $_.ToString('x2') }) -join ''
$content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($dll))
$asm = Get1 "pluginassemblies?`$select=pluginassemblyid,version&`$filter=name eq '$($an.Name)'"
if (-not $asm) {
  $asm = Post 'pluginassemblies' @{ name = $an.Name; content = $content; isolationmode = 2; sourcetype = 0; version = $an.Version.ToString(); culture = 'neutral'; publickeytoken = $pkt } -Sol
  Write-Host "Ensamblado registrado: $($an.Name) $($an.Version)"
} else {
  Invoke-RestMethod -Uri "$api/pluginassemblies($($asm.pluginassemblyid))" -Headers (Get-ApiHeaders) -Method Patch -ContentType 'application/json' -Body (@{ content = $content; version = $an.Version.ToString() } | ConvertTo-Json)
  Write-Host "Ensamblado actualizado: $($an.Name) $($an.Version)"
}

# 3. Tipo de plugin
$pt = Get1 "plugintypes?`$select=plugintypeid&`$filter=typename eq '$typeName'"
if (-not $pt) {
  $pt = Post 'plugintypes' @{ typename = $typeName; name = $typeName; friendlyname = 'GetFinancialForecastPlugin'; 'pluginassemblyid@odata.bind' = "/pluginassemblies($($asm.pluginassemblyid))" }
  Write-Host "Tipo de plugin creado"
} else { Write-Host "Tipo de plugin ya existe" }

# 4. Custom API con parámetros (solo si no existe; IsOptional no se puede cambiar después)
$capi = Get1 "customapis?`$select=customapiid&`$filter=uniquename eq 'axz_GetFinancialForecast'"
if (-not $capi) {
  function P($n, $t, $opt, $d) { @{ uniquename = $n; name = "axz_GetFinancialForecast.$n"; displayname = $n; description = $d; type = $t; isoptional = $opt } }
  $body = @{
    uniquename = 'axz_GetFinancialForecast'; name = 'axz_GetFinancialForecast'; displayname = 'Get Financial Forecast'
    description = 'Planned labour by period (hours x rate) for a project'
    bindingtype = 1; boundentitylogicalname = 'msdyn_project'; isfunction = $true; isprivate = $false
    allowedcustomprocessingsteptype = 0
    'PluginTypeId@odata.bind' = "/plugintypes($($pt.plugintypeid))"
    CustomAPIRequestParameters = @(
      (P 'Measure' 7 $false '1 = cost, 2 = sales, 3 = hours'),
      (P 'Granularity' 7 $false '1 = month, 2 = day'),
      (P 'FromDate' 1 $true 'Optional start (local day)'),
      (P 'ToDate' 1 $true 'Optional end (local day, inclusive)')
    )
    CustomAPIResponseProperties = @(
      @{ uniquename = 'ResultJson'; name = 'axz_GetFinancialForecast.ResultJson'; displayname = 'ResultJson'; description = 'Result as JSON'; type = 10 }
    )
  }
  Post 'customapis' $body -Sol | Out-Null
  Write-Host "Custom API axz_GetFinancialForecast creada"
} else { Write-Host "Custom API ya existe (no se modifica)" }

Write-Host "`nPrueba en el navegador:"
Write-Host "$api/msdyn_projects(9dbfff96-1ff7-f111-a2d0-70a8a581b157)/Microsoft.Dynamics.CRM.axz_GetFinancialForecast(Measure=1,Granularity=1)"
