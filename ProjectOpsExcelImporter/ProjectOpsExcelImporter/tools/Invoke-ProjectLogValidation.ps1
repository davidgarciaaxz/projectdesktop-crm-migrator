<#
.SYNOPSIS
  Valida los proyectos migrados y deja los avisos en el registro del proyecto (axz_projectlog, pestaña «Log»).

.DESCRIPTION
  Lanzar después de cada importación (importador MPP + Import-EvmMppData).
  Comprueba equipo (nombres no válidos, duplicados, sin categoría), asignaciones sin miembro, tareas sin esfuerzo,
  fotos EVM (sin foto, foto sin coste real, CPI por tipo fuera de 0,5–2), clasificación, jefe de proyecto y presupuesto.
  Se puede relanzar: la clave axz_key evita duplicados; lo que ya no aparece pasa a «Resolved automatically»,
  lo que vuelve a aparecer se reabre; nunca toca el comentario del jefe de proyecto ni lo marcado «Accepted (not applicable)».
  Sin -Apply hace una simulación y pregunta antes de escribir.

.EXAMPLE
  .\Invoke-ProjectLogValidation.ps1                      # todos los proyectos migrados; simula y pregunta
  .\Invoke-ProjectLogValidation.ps1 -Project I-4025      # un proyecto (texto del nombre)
  .\Invoke-ProjectLogValidation.ps1 -Batch lote-20261220 -Apply   # sin preguntar (tras una importación)
#>
[CmdletBinding()]
param(
  [string]$Project = '',
  [string]$Batch = ('validacion-' + (Get-Date -Format 'yyyyMMdd')),
  [switch]$Apply,
  [switch]$CheckBudget,                 # avisar de proyectos sin presupuesto (activar cuando el 5.7 esté en marcha)
  [string]$ExcludePrefix = 'ZZ-',       # proyectos que no se validan (nombre empieza por)
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6'
)
$ErrorActionPreference = 'Stop'
$Interactive = [Environment]::UserInteractive
$token = az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
if (-not $token) { throw 'Sin token: ejecuta az login --tenant 0928edbc-6c95-443b-ac07-bc039c56e6b6' }
$h = @{ Authorization = "Bearer $token"; Accept = 'application/json'; 'Content-Type' = 'application/json; charset=utf-8'; 'OData-MaxVersion' = '4.0'; 'OData-Version' = '4.0'; Prefer = 'odata.maxpagesize=5000' }
$api = "$Url/api/data/v9.2"
function Get-All($p) { $out = @(); $u = "$api/$p"; while ($u) { $r = Invoke-RestMethod -Headers $h -Uri $u; $out += $r.value; $u = $r.'@odata.nextLink' }; $out }
function Send($m, $p, $body) { Invoke-RestMethod -Method $m -Headers $h -Uri "$api/$p" -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 10))) }
$sha = [Security.Cryptography.SHA1]::Create()
function Hash($s) { -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)) | Select-Object -First 8 | ForEach-Object { $_.ToString('x2') }) }
function Link($etn, $id) { "$Url/main.aspx?etn=$etn&id=$id&pagetype=entityrecord" }
$T = @{ Error = 913640000; Warning = 913640001; Info = 913640002 }
$Gp = @{ Team = 913640000; Tasks = 913640001; Evm = 913640002; Finance = 913640003; Class = 913640004 }
$SRC_VALIDATION = 913640002
$CAT = '(?:(?:^|[\s\-_.])(IS|IJ|OP)|\(\s*(IS|IJ|OP)\s*\)|\[\s*(IS|IJ|OP)\s*\])\s*$'
# Solo estas comprobaciones generan una entrada por registro (clave: id del miembro, nombre normalizado o id de la foto, nunca un texto traducible); el resto, una por proyecto (la clave no cambia aunque cambie el recuento)
$PER_RECORD = @('TEAM_INVALID_NAME', 'TEAM_DUPLICATE', 'EVM_SNAPSHOT_NO_AC')
$me = (Invoke-RestMethod -Headers $h -Uri "$api/WhoAmI").UserId

# ---- Proyectos ----
$flt = 'axz_mppfile ne null and statecode eq 0'
if ($Project) { $flt += " and contains(msdyn_subject,'$($Project.Replace("'","''"))')" }
$projects = Get-All "msdyn_projects?`$select=msdyn_projectid,msdyn_subject,axz_mppfile,_axz_companyid_value,_axz_sectorid_value,_axz_domainid_value,_msdyn_projectmanager_value,_msdyn_budget_value&`$filter=$flt"
if ($ExcludePrefix) { $projects = @($projects | Where-Object { -not $_.msdyn_subject.StartsWith($ExcludePrefix) }) }
if (-not $projects) { throw "No hay proyectos migrados que cumplan el filtro «$Project»" }
Write-Host "Proyectos a validar: $(@($projects).Count)" -ForegroundColor Cyan

$all = @()   # hallazgos
$skipped = @()
foreach ($p in $projects) {
  $projId = $p.msdyn_projectid; $pn = $p.msdyn_subject
  function Add($code, $type, $grp, $title, $detail, $rec, $url, $fix, $keyPart = $rec) {
    $script:found += [pscustomobject]@{ Project = $projId; ProjectName = $pn; Code = $code; Type = $type; Group = $grp; Title = $title; Detail = $detail; Record = $rec; RecordUrl = $url; Fix = $fix; Key = $(if ($code -in $PER_RECORD) { "$projId|$code|$(Hash ([string]$keyPart))" } else { "$projId|$code" }) }
  }
  $script:found = @()
  # --- Equipo ---
  try {
    $team = Get-All "msdyn_projectteams?`$select=msdyn_projectteamid,msdyn_name&`$filter=_msdyn_project_value eq $projId"
    foreach ($m in $team | Where-Object { [string]::IsNullOrWhiteSpace($_.msdyn_name) -or $_.msdyn_name -match '^[\s\d.,€$%+\-]+$' }) {
      Add 'TEAM_INVALID_NAME' 'Error' 'Team' "Miembro del equipo con nombre no válido: «$($m.msdyn_name)»" "El nombre parece un importe o está vacío. Viene así del MPP y aparece como una fila en asignaciones, previsión económica y FRP." $m.msdyn_name (Link 'msdyn_projectteam' $m.msdyn_projectteamid) 'Quitar el miembro del equipo (si no tiene asignaciones) o renombrar el recurso en el MPP y volver a importar.' $m.msdyn_projectteamid
    }
    foreach ($g in $team | Where-Object { $_.msdyn_name } | Group-Object { $_.msdyn_name.Trim().ToUpperInvariant() } | Where-Object Count -gt 1) {
      Add 'TEAM_DUPLICATE' 'Warning' 'Team' "Miembro del equipo duplicado: $($g.Group[0].msdyn_name) ($($g.Count) veces)" "El mismo nombre aparece $($g.Count) veces en el equipo: sus horas se reparten en varias filas." $g.Group[0].msdyn_name (Link 'msdyn_projectteam' $g.Group[0].msdyn_projectteamid) 'Pasar las asignaciones a uno de los miembros y quitar los demás.' $g.Name
    }
    $nocat = @($team | Where-Object { $_.msdyn_name -and $_.msdyn_name -notmatch $CAT })
    if ($nocat.Count -gt 0) {
      $ex = ($nocat | Select-Object -First 8 | ForEach-Object msdyn_name) -join ' · '
      Add 'TEAM_NO_CATEGORY' 'Warning' 'Team' "$($nocat.Count) de $(@($team).Count) miembros del equipo sin categoría profesional" "Sin sufijo IS / IJ / OP en el nombre: su mano de obra sale como «Sin categoría» en la previsión económica y en el FRP. Ejemplos: $ex$(if ($nocat.Count -gt 8) { ' …' })" "$($nocat.Count) miembros del equipo" (Link 'msdyn_project' $projId) 'Pendiente de OESIA: decidir de dónde sale la categoría profesional (sufijo, rol o campo del recurso).'
    }
  } catch { $skipped += "${pn}: equipo ($($_.Exception.Message))" }
  # --- Asignaciones y tareas ---
  try {
    $asg = Get-All "msdyn_resourceassignments?`$select=msdyn_resourceassignmentid,_msdyn_projectteamid_value,_msdyn_bookableresourceid_value&`$filter=_msdyn_projectid_value eq $projId"
    # Las asignaciones sin recurso ni miembro son las «sin asignar» estándar de Project (guardan el esfuerzo de tareas sin recurso): no son un error.
    $orphan = @($asg | Where-Object { $_._msdyn_bookableresourceid_value -and -not $_._msdyn_projectteamid_value })
    if ($orphan.Count -gt 0) {
      Add 'ASSIGN_NO_MEMBER' 'Warning' 'Tasks' "$($orphan.Count) asignaciones con recurso pero sin miembro del equipo" "Tienen recurso reservable pero no están enlazadas a ningún miembro del equipo, así que no se pueden atribuir a nadie: no salen en el panel de asignaciones ni en la carga de los recursos." "$($orphan.Count) asignaciones" (Link 'msdyn_project' $projId) 'Asignarlas a un miembro del equipo desde la pestaña de tareas.'
    }
  } catch { $skipped += "${pn}: asignaciones ($($_.Exception.Message))" }
  try {
    $tasks = Get-All "msdyn_projecttasks?`$select=msdyn_projecttaskid,msdyn_subject,msdyn_effort,msdyn_summary,msdyn_ismilestone&`$filter=_msdyn_project_value eq $projId"
    $empty = @($tasks | Where-Object { -not $_.msdyn_summary -and -not $_.msdyn_ismilestone -and [double]($_.msdyn_effort) -eq 0 })
    if ($empty.Count -gt 0) {
      $ex = ($empty | Select-Object -First 6 | ForEach-Object msdyn_subject) -join ' · '
      Add 'TASK_NO_EFFORT' 'Info' 'Tasks' "$($empty.Count) tareas sin esfuerzo" "Tareas de último nivel (no hitos ni resúmenes) con 0 horas: no aportan valor ganado. Es correcto si son tareas de control. Ejemplos: $ex$(if ($empty.Count -gt 6) { ' …' })" "$($empty.Count) tareas" (Link 'msdyn_project' $projId) 'Revisarlas con el jefe de proyecto; si son tareas de control, no hay que hacer nada.'
    }
  } catch { $skipped += "${pn}: tareas ($($_.Exception.Message))" }
  # --- EVM ---
  try {
    $snaps = @(Get-All "axz_evmsnapshots?`$select=axz_evmsnapshotid,axz_cutoffdate,axz_ac,axz_aclabor,axz_acmaterial,axz_evlabor,axz_evmaterial&`$filter=_axz_projectid_value eq $projId and statecode eq 0" | Sort-Object axz_cutoffdate)
    if ($snaps.Count -eq 0) {
      Add 'EVM_NO_SNAPSHOT' 'Warning' 'Evm' 'Sin foto EVM' 'El proyecto no tiene ninguna foto mensual EVM: el panel EVM y el FRP no tienen coste real.' 'EVM' (Link 'msdyn_project' $projId) 'Cargar los datos EVM (Import-EvmMppData) o guardar una foto desde la pestaña EVM.'
    } else {
      $last = $snaps[-1]
      foreach ($s in $snaps | Where-Object { [double]$_.axz_ac -eq 0 -and $_.axz_cutoffdate -lt $last.axz_cutoffdate -and [double]$last.axz_ac -gt 0 }) {
        $d = ([datetime]$s.axz_cutoffdate).ToString('dd/MM/yyyy')
        Add 'EVM_SNAPSHOT_NO_AC' 'Error' 'Evm' "Foto EVM sin coste real ($d)" "La foto del $d tiene AC = 0 y la última ($(([datetime]$last.axz_cutoffdate).ToString('dd/MM/yyyy'))) tiene $('{0:N2}' -f [double]$last.axz_ac) €. Probablemente se guardó antes de cargar el saldo inicial: el FRP con ese corte sale vacío y el «último mes» del siguiente se infla." "Foto $d" (Link 'axz_evmsnapshot' $s.axz_evmsnapshotid) "Volver a guardar la foto del $d o borrarla." $s.axz_evmsnapshotid
      }
      foreach ($k in @(@('LABOUR', 'axz_evlabor', 'axz_aclabor', 'mano de obra'), @('MATERIAL', 'axz_evmaterial', 'axz_acmaterial', 'material'))) {
        $ev = [double]$last.($k[1]); $ac = [double]$last.($k[2])
        if ($ac -gt 0 -and $ev -gt 0) {
          $cpi = $ev / $ac
          if ($cpi -lt 0.5 -or $cpi -gt 2) {
            Add "EVM_CPI_RANGE_$($k[0])" 'Error' 'Evm' ("CPI de {0} fuera de rango: {1:N2}" -f $k[3], $cpi) ("Última foto: EV {0:N0} € frente a AC {1:N0} €. Un CPI por debajo de 0,5 o por encima de 2 casi siempre indica datos mal cargados (reales que faltan en el MPP o costes clasificados en otro tipo)." -f $ev, $ac) "CPI de $($k[3])" (Link 'axz_evmsnapshot' $last.axz_evmsnapshotid) 'Revisar los reales del MPP con el jefe de proyecto o la PMO.'
          }
        }
      }
    }
  } catch { $skipped += "${pn}: EVM ($($_.Exception.Message))" }
  # --- Clasificación y finanzas ---
  $missing = @(); if (-not $p._axz_companyid_value) { $missing += 'compañía' }; if (-not $p._axz_sectorid_value) { $missing += 'sector' }; if (-not $p._axz_domainid_value) { $missing += 'dominio' }
  if ($missing) { Add 'CLASS_MISSING' 'Warning' 'Class' "Clasificación incompleta: falta $($missing -join ', ')" "Sin ella el proyecto no sale bien en las vistas de cartera y de programa." 'Clasificación' (Link 'msdyn_project' $projId) 'Informar compañía, sector y dominio en el proyecto.' }
  if (-not $p._msdyn_projectmanager_value) { Add 'CLASS_NO_PM' 'Warning' 'Class' 'Sin jefe de proyecto' 'El proyecto no tiene jefe de proyecto.' 'Jefe de proyecto' (Link 'msdyn_project' $projId) 'Asignar el jefe de proyecto.' }
  if ($CheckBudget -and -not $p._msdyn_budget_value) { Add 'FIN_NO_BUDGET' 'Info' 'Finance' 'Sin presupuesto del proyecto' 'El proyecto no tiene presupuesto (requisito 5.7): no hay techo de gasto con el que comparar.' 'Presupuesto' (Link 'msdyn_project' $projId) 'Crear y aprobar el presupuesto cuando se acuerde el procedimiento del 5.7.' }
  $all += $script:found
}

# ---- Comparar con lo que ya hay en el registro ----
$ids = ($projects | ForEach-Object { "<value>$($_.msdyn_projectid)</value>" }) -join ''
$fx = [uri]::EscapeDataString("<fetch><entity name='axz_projectlog'><attribute name='axz_projectlogid' /><attribute name='axz_key' /><attribute name='axz_name' /><attribute name='statecode' /><attribute name='statuscode' /><attribute name='axz_projectid' /><filter><condition attribute='axz_source' operator='eq' value='$SRC_VALIDATION' /><condition attribute='axz_projectid' operator='in'>$ids</condition></filter></entity></fetch>")
$existing = @(Get-All "axz_projectlogs?fetchXml=$fx")
$byKey = @{}; foreach ($e in $existing) { if ($e.axz_key) { $byKey[$e.axz_key] = $e } }
$newKeys = @{}; foreach ($f in $all) { $newKeys[$f.Key] = $true }
$ACCEPTED = 913640003
$toCreate = @($all | Where-Object { -not $byKey.ContainsKey($_.Key) })
$toUpdate = @($all | Where-Object { $byKey.ContainsKey($_.Key) -and $byKey[$_.Key].statuscode -ne $ACCEPTED })
$toReopen = @($toUpdate | Where-Object { $byKey[$_.Key].statecode -eq 1 })
$skipCodes = @(); if (-not $CheckBudget) { $skipCodes += 'FIN_NO_BUDGET' }
$toResolve = @($existing | Where-Object { $_.statecode -eq 0 -and $_.axz_key -and -not $newKeys.ContainsKey($_.axz_key) -and ($_.axz_key.Split('|')[1] -notin $skipCodes) })

Write-Host "`nResumen por proyecto:" -ForegroundColor Cyan
$all | Group-Object ProjectName | ForEach-Object {
  $e = @($_.Group | Where-Object Type -eq 'Error').Count; $w = @($_.Group | Where-Object Type -eq 'Warning').Count; $i = @($_.Group | Where-Object Type -eq 'Info').Count
  '  {0,-70} errores {1,2} · avisos {2,2} · info {3,2}' -f ($_.Name.Substring(0, [Math]::Min(70, $_.Name.Length))), $e, $w, $i
}
Write-Host "`nDetalle:" -ForegroundColor Cyan
$all | Sort-Object ProjectName, Type, Code | ForEach-Object { '  [{0,-7}] {1,-22} {2}' -f $_.Type, $_.Code, $_.Title }
if ($toResolve) { Write-Host "`nSe cerrarán como «Resolved automatically»:" -ForegroundColor Cyan; $toResolve | ForEach-Object { "  $($_.axz_name)" } }
if ($skipped) { Write-Host "`nComprobaciones omitidas por error de lectura:" -ForegroundColor Yellow; $skipped | ForEach-Object { "  $_" } }
"`nEn el registro: nuevas $($toCreate.Count) · se actualizan $($toUpdate.Count) (se reabren $($toReopen.Count)) · se cierran como «Resolved automatically» $($toResolve.Count) · aceptadas sin tocar $(@($all | Where-Object { $byKey.ContainsKey($_.Key) -and $byKey[$_.Key].statuscode -eq $ACCEPTED }).Count)"
if (-not $Apply) {
  if (-not $Interactive -or (Read-Host "¿Escribir en el registro (lote $Batch)? (s/n)") -cne 's') { Write-Host 'Simulación terminada, sin cambios.'; return }
}

$now = (Get-Date).ToUniversalTime().ToString('o')
foreach ($f in $all) {
  $ex = $byKey[$f.Key]
  if ($ex -and $ex.statuscode -eq $ACCEPTED) { continue }
  $body = @{ axz_name = $f.Title.Substring(0, [Math]::Min(300, $f.Title.Length)); axz_code = $f.Code; axz_type = $T[$f.Type]; axz_group = $Gp[$f.Group]; axz_source = $SRC_VALIDATION
    axz_detail = $f.Detail; axz_recordname = $f.Record.Substring(0, [Math]::Min(300, $f.Record.Length)); axz_recordurl = $f.RecordUrl; axz_fix = $f.Fix; axz_batch = $Batch; axz_rundate = $now; axz_key = $f.Key
    'axz_projectid@odata.bind' = "/msdyn_projects($($f.Project))" }
  if ($ex) {
    Send 'Patch' "axz_projectlogs($($ex.axz_projectlogid))" $body | Out-Null
    if ($ex.statecode -eq 1) {
      Send 'Patch' "axz_projectlogs($($ex.axz_projectlogid))" @{ statecode = 0; statuscode = 1; axz_resolvedon = $null } | Out-Null
      try { Invoke-RestMethod -Method Delete -Headers $h -Uri "$api/axz_projectlogs($($ex.axz_projectlogid))/axz_resolvedby/`$ref" | Out-Null } catch { }
    }
  } else { Send 'Post' 'axz_projectlogs' $body | Out-Null }
}
$today = (Get-Date).ToString('yyyy-MM-dd')
foreach ($e in $toResolve) {
  Send 'Patch' "axz_projectlogs($($e.axz_projectlogid))" @{ statecode = 1; statuscode = 913640002; axz_resolvedon = $today; 'axz_resolvedby@odata.bind' = "/systemusers($me)"; axz_batch = $Batch; axz_rundate = $now } | Out-Null
}
Write-Host "Registro actualizado: $($toCreate.Count) nuevas, $($toUpdate.Count) actualizadas, $($toResolve.Count) cerradas automáticamente." -ForegroundColor Green
