<#
  Creates a partial baseline from a script (until the BaselineViewer dialog exists) and checks the result.
  -Tasks: names (msdyn_subject) of the project tasks to freeze again. -Scope 1 = dates and cost, 2 = dates only, 3 = cost only.
  Example: .\PartialBaseline\Test-PartialBaseline.ps1 -ProjectId 723951a7-6d4d-415c-ac97-92eab907e262 -Tasks 'Ampliación' -Reference 'Prueba 23/12'
#>
param(
  [Parameter(Mandatory)][Guid]$ProjectId,
  [Parameter(Mandatory)][string[]]$Tasks,
  [ValidateSet(1, 2, 3)][int]$Scope = 1,
  [string]$Reference = 'Prueba',
  [string]$Name = '',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6'
)
& {
  $ErrorActionPreference = 'Stop'
  $api = "${Url}/api/data/v9.2"
  $token = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
  $h = @{ Authorization = "Bearer $token"; Accept = 'application/json'; 'OData-Version' = '4.0'; Prefer = 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' }
  $fv = '@OData.Community.Display.V1.FormattedValue'

  $all = (Invoke-RestMethod -Uri "${api}/msdyn_projecttasks?`$select=msdyn_projecttaskid,msdyn_subject,msdyn_summary&`$filter=_msdyn_project_value eq ${ProjectId}" -Headers $h).value
  $ids = @()
  foreach ($t in $Tasks) {
    $hit = @($all | Where-Object { $_.msdyn_subject -eq $t })
    if ($hit.Count -ne 1) { throw "La tarea '$t' aparece $($hit.Count) veces en el proyecto" }
    $ids += $hit[0].msdyn_projecttaskid
  }
  $parent = (Invoke-RestMethod -Uri "${api}/axz_projectbaselines?`$select=axz_projectbaselineid,axz_name,axz_baselinenumber&`$filter=_axz_projectid_value eq ${ProjectId} and (axz_status eq 2 or axz_status eq 4)&`$orderby=axz_baselinenumber desc&`$top=1" -Headers $h).value | Select-Object -First 1
  if (-not $parent) { throw "El proyecto no tiene línea base vigente" }
  Write-Host "Vigente: $($parent.axz_name) (n.º $($parent.axz_baselinenumber)); tareas a congelar: $($Tasks -join ', ')"

  # Options = publisher prefix x 10000 + position: read the first value from the metadata.
  $md = Invoke-RestMethod -Uri "${api}/EntityDefinitions(LogicalName='axz_projectbaseline')/Attributes(LogicalName='axz_freezescope')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?`$select=LogicalName&`$expand=OptionSet(`$select=Options)" -Headers $h
  $first = [int]($md.OptionSet.Options | ForEach-Object { $_.Value } | Measure-Object -Minimum).Minimum
  $scopeValue = $first + $Scope - 1
  $json = '{"tasks":[' + (($ids | ForEach-Object { '"' + $_ + '"' }) -join ',') + '],"rollupAll":true,"rollupSelected":true}'
  if (-not $Name) { $Name = "Parcial $(Get-Date -Format 'dd/MM/yyyy HH:mm') - $Reference" }
  $body = @{ axz_name = $Name; 'axz_projectid@odata.bind' = "/msdyn_projects(${ProjectId})"; axz_baselinetype = $first + 1
             axz_freezescope = $scopeValue; axz_changereference = $Reference; axz_scopejson = $json } | ConvertTo-Json
  $hp = $h.Clone(); $hp['Prefer'] = 'return=representation'
  $new = Invoke-RestMethod -Method Post -Uri "${api}/axz_projectbaselines" -Headers $hp -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
  $id = $new.axz_projectbaselineid
  Write-Host "Creada la cabecera $id (n.º $($new.axz_baselinenumber)); esperando al plugin asíncrono..."

  $sw = [Diagnostics.Stopwatch]::StartNew()
  do {
    Start-Sleep -Seconds 5
    $row = Invoke-RestMethod -Uri "${api}/axz_projectbaselines(${id})?`$select=axz_status,axz_errormessage,axz_taskcount,axz_projectcost,axz_projectfinish" -Headers $h
    Write-Host ("  {0,4:N0} s  estado: {1}" -f $sw.Elapsed.TotalSeconds, $row."axz_status$fv")
  } while ($row.axz_status -eq 1 -and $sw.Elapsed.TotalSeconds -lt 300)
  if ($row.axz_status -ne 2) { throw "La línea base parcial no se completó: $($row."axz_status$fv") $($row.axz_errormessage)" }

  function Rows($baselineId) {
    $q = "${api}/axz_projecttaskbaselines?`$select=axz_name,axz_wbs,axz_totalcost,axz_effort,axz_start,axz_finish,axz_issummary,axz_iscarriedover,_axz_projecttaskid_value&`$filter=_axz_projectbaselineid_value eq ${baselineId}"
    $all = @(); do { $r = Invoke-RestMethod -Uri $q -Headers $h; $all += $r.value; $q = $r.'@odata.nextLink' } while ($q); $all
  }
  $old = Rows $parent.axz_projectbaselineid; $nw = Rows $id
  $leaf = { param($rows) ($rows | Where-Object { $_.axz_issummary -ne $true } | Measure-Object axz_totalcost -Sum).Sum }
  $refrozen = @($nw | Where-Object { $_.axz_iscarriedover -eq $false })
  Write-Host "`nResultado ($([math]::Round($sw.Elapsed.TotalSeconds)) s):" -ForegroundColor Cyan
  Write-Host ("  Filas: vigente {0} / nueva {1} (en la vigente, {2} resúmenes)" -f $old.Count, $nw.Count, @($old | Where-Object { $_.axz_issummary -eq $true }).Count)
  Write-Host ("  BAC (hojas): vigente {0:N2} / nueva {1:N2} / diferencia {2:N2}" -f (& $leaf $old), (& $leaf $nw), ((& $leaf $nw) - (& $leaf $old)))
  Write-Host "  Filas congeladas de nuevo (hojas y sus resúmenes):"
  $refrozen | Sort-Object axz_wbs | ForEach-Object { Write-Host ("    {0,-8} {1,-40} {2,14:N2} € {3,8:N1} h  {4:dd/MM/yyyy}-{5:dd/MM/yyyy}" -f $_.axz_wbs, $_.axz_name, $_.axz_totalcost, $_.axz_effort, $_.axz_start, $_.axz_finish) }
  if ($row.axz_errormessage) { Write-Host "  Avisos: $($row.axz_errormessage)" -ForegroundColor Yellow }
}
