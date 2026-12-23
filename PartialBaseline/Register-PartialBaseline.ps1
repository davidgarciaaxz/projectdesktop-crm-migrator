<#
  Registers (or updates) the partial baseline plugin in Dataverse:
  solution AXAZUREPartialBaseline ("AXAZURE - PartialBaseline"), assembly Axazure.ProjectOps.PartialBaseline,
  type PartialBaselinePlugin and its step: Create of axz_projectbaseline, post-operation, ASYNCHRONOUS.
  Idempotent: if the assembly exists only its content is updated.
  Usage: .\PartialBaseline\Register-PartialBaseline.ps1 [-Url https://...crm4.dynamics.com] [-Tenant <id>]
#>
param(
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6'
)
& {
  $ErrorActionPreference = 'Stop'
  $sol = 'AXAZUREPartialBaseline'; $asmName = 'Axazure.ProjectOps.PartialBaseline'
  $typeName = 'Axazure.ProjectOps.PartialBaseline.PartialBaselinePlugin'
  $dll = Join-Path $PSScriptRoot "src\$asmName\bin\Release\net462\$asmName.dll"
  if (-not (Test-Path $dll)) { throw "No existe $dll : compila antes con dotnet build -c Release" }
  $api = "${Url}/api/data/v9.2"
  $token = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  if (-not $token) { throw "No hay token: az login --tenant $Tenant" }
  $h = @{ Authorization = "Bearer $token"; Accept = 'application/json'; 'OData-Version' = '4.0'; 'OData-MaxVersion' = '4.0' }
  $hs = $h.Clone(); $hs['MSCRM.SolutionUniqueName'] = $sol; $hs['Prefer'] = 'return=representation'
  function Get1($path) { (Invoke-RestMethod -Uri "${api}/$path" -Headers $h).value | Select-Object -First 1 }

  # 1. Solution (publisher with prefix axz)
  if (-not (Get1 "solutions?`$select=solutionid&`$filter=uniquename eq '$sol'")) {
    $pub = Get1 "publishers?`$select=publisherid,friendlyname&`$filter=customizationprefix eq 'axz'"
    if (-not $pub) { throw "No hay publisher con prefijo axz" }
    $body = @{ uniquename = $sol; friendlyname = 'AXAZURE - PartialBaseline'; version = '1.0.0.0'; 'publisherid@odata.bind' = "/publishers($($pub.publisherid))"
               description = 'Líneas base parciales (PMO OESIA 22/12/2026): plugin que copia la línea base vigente y vuelve a congelar las tareas seleccionadas.' } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri "${api}/solutions" -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
    Write-Host "CREADA: solución $sol ($($pub.friendlyname))" -ForegroundColor Green
  } else { Write-Host "OMITIDO (ya existe): solución $sol" }

  # 2. Assembly
  $an = [Reflection.AssemblyName]::GetAssemblyName($dll)
  $pkt = ($an.GetPublicKeyToken() | ForEach-Object { $_.ToString('x2') }) -join ''
  $content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($dll))
  $asm = Get1 "pluginassemblies?`$select=pluginassemblyid&`$filter=name eq '$asmName'"
  if ($asm) {
    $hp = $h.Clone(); $hp['If-Match'] = '*'
    Invoke-RestMethod -Method Patch -Uri "${api}/pluginassemblies($($asm.pluginassemblyid))" -Headers $hp -ContentType 'application/json' -Body (@{ content = $content; version = $an.Version.ToString() } | ConvertTo-Json) | Out-Null
    Write-Host "ACTUALIZADO: ensamblado $asmName $($an.Version) (sube <Version> del csproj en cada despliegue: el servicio asíncrono guarda la DLL en caché por versión)" -ForegroundColor Green
    $asmId = $asm.pluginassemblyid
  } else {
    $body = @{ name = $asmName; content = $content; isolationmode = 2; sourcetype = 0; version = $an.Version.ToString(); culture = 'neutral'; publickeytoken = $pkt } | ConvertTo-Json
    $asmId = (Invoke-RestMethod -Method Post -Uri "${api}/pluginassemblies" -Headers $hs -ContentType 'application/json' -Body $body).pluginassemblyid
    Write-Host "CREADO: ensamblado $asmName $($an.Version)" -ForegroundColor Green
  }

  # 3. Plugin type
  $type = Get1 "plugintypes?`$select=plugintypeid&`$filter=typename eq '$typeName'"
  if (-not $type) {
    $body = @{ typename = $typeName; name = $typeName; friendlyname = 'Partial baseline'; 'pluginassemblyid@odata.bind' = "/pluginassemblies($asmId)" } | ConvertTo-Json
    $typeId = (Invoke-RestMethod -Method Post -Uri "${api}/plugintypes" -Headers $hs -ContentType 'application/json' -Body $body).plugintypeid
    Write-Host "CREADO: tipo $typeName" -ForegroundColor Green
  } else { $typeId = $type.plugintypeid; Write-Host "OMITIDO (ya existe): tipo $typeName" }

  # 4. Step: Create of axz_projectbaseline, post-operation (40), asynchronous (mode 1)
  $stepName = 'Partial baseline: Create of axz_projectbaseline (async)'
  if (-not (Get1 "sdkmessageprocessingsteps?`$select=sdkmessageprocessingstepid&`$filter=_plugintypeid_value eq $typeId")) {
    $msg = Get1 "sdkmessages?`$select=sdkmessageid&`$filter=name eq 'Create'"
    $flt = Get1 "sdkmessagefilters?`$select=sdkmessagefilterid&`$filter=primaryobjecttypecode eq 'axz_projectbaseline' and _sdkmessageid_value eq $($msg.sdkmessageid)"
    if (-not $flt) { throw "No hay filtro de mensaje Create para axz_projectbaseline" }
    $body = @{ name = $stepName; mode = 1; rank = 10; stage = 40; supporteddeployment = 0; asyncautodelete = $true
               description = 'Genera las líneas base parciales (axz_baselinetype = Parcial). Las completas las genera MultipleBaseLine.'
               'plugintypeid@odata.bind' = "/plugintypes($typeId)"; 'sdkmessageid@odata.bind' = "/sdkmessages($($msg.sdkmessageid))"
               'sdkmessagefilterid@odata.bind' = "/sdkmessagefilters($($flt.sdkmessagefilterid))" } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri "${api}/sdkmessageprocessingsteps" -Headers $hs -ContentType 'application/json' -Body $body | Out-Null
    Write-Host "CREADO: paso '$stepName'" -ForegroundColor Green
  } else { Write-Host "OMITIDO (ya existe): paso del plugin" }
}
