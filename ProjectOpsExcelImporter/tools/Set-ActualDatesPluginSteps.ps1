<#
  Activa/desactiva los pasos (sdkmessageprocessingstep) de ActualDatesPlugin antes/después de una migración MPP.
  Uso:  .\Set-ActualDatesPluginSteps.ps1 -Action List | Disable | Enable | Run  [-Command "<comando>"] [-Url https://projectoperationscore.crm4.dynamics.com]

  -Action Run: con UNA sola conexión desactiva los pasos, ejecuta -Command y los reactiva (bloque finally,
  también si el comando falla o se pulsa Ctrl+C). Sale con el código de salida del comando.
  Ejemplo:
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\Set-ActualDatesPluginSteps.ps1 -Action Run -Command "dotnet run --project src\ProjectOpsExcelImporter -- import --json C:\ruta\dump.json --config .\appsettings.json --state C:\ruta\state.json"
#>
param(
  [ValidateSet('List','Disable','Enable','Run')][string]$Action = 'List',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$TypeFilter = 'ActualDates',
  [string]$Command
)
$ErrorActionPreference = 'Stop'
if ($Action -eq 'Run' -and [string]::IsNullOrWhiteSpace($Command)) { throw "-Command es obligatorio con -Action Run." }

function Get-Conn {
  param([string]$ServerUrl)
  if (-not (Get-Module -ListAvailable Microsoft.Xrm.Data.PowerShell)) {
    Install-Module Microsoft.Xrm.Data.PowerShell -Scope CurrentUser -Force -AllowClobber
  }
  Import-Module Microsoft.Xrm.Data.PowerShell
  $c = Connect-CrmOnline -ServerUrl $ServerUrl -ForceOAuth
  if (-not $c.IsReady) { throw "No conectado: $($c.LastCrmError)" }
  return $c
}

function Get-Steps {
  param($Conn, [string]$Filter)
  $fetch = @"
<fetch>
  <entity name='sdkmessageprocessingstep'>
    <attribute name='sdkmessageprocessingstepid' /><attribute name='name' />
    <attribute name='statecode' /><attribute name='stage' />
    <link-entity name='plugintype' from='plugintypeid' to='eventhandler' alias='pt'>
      <attribute name='typename' />
      <filter><condition attribute='typename' operator='like' value='%$Filter%' /></filter>
    </link-entity>
    <link-entity name='sdkmessage' from='sdkmessageid' to='sdkmessageid' alias='m'>
      <attribute name='name' />
    </link-entity>
  </entity>
</fetch>
"@
  return @((Get-CrmRecordsByFetch -conn $Conn -Fetch $fetch -AllRows).CrmRecords)
}

function Show-Steps {
  param($Steps)
  $Steps | ForEach-Object {
    [pscustomobject]@{ Step = $_.name; Message = $_.'m.name'; Type = $_.'pt.typename'; State = $_.statecode; Id = $_.sdkmessageprocessingstepid }
  } | Format-Table -AutoSize
}

function Set-StepsState {
  param($Conn, $Steps, [ValidateSet('Disable','Enable')][string]$Mode)
  $state  = if ($Mode -eq 'Disable') { 1 } else { 0 }   # statecode 0 Enabled / 1 Disabled
  $status = if ($Mode -eq 'Disable') { 2 } else { 1 }   # statuscode 1 Enabled / 2 Disabled
  foreach ($s in $Steps) {
    $req = New-Object Microsoft.Crm.Sdk.Messages.SetStateRequest
    $req.EntityMoniker = New-Object Microsoft.Xrm.Sdk.EntityReference('sdkmessageprocessingstep', [guid]$s.sdkmessageprocessingstepid)
    $req.State  = New-Object Microsoft.Xrm.Sdk.OptionSetValue($state)
    $req.Status = New-Object Microsoft.Xrm.Sdk.OptionSetValue($status)
    [void]$Conn.Execute($req)
    Write-Host ("{0,-8} {1}" -f $Mode, $s.name)
  }
  Write-Host "Hecho: $(@($Steps).Count) paso(s) -> $Mode."
}

$conn = Get-Conn -ServerUrl $Url
$steps = Get-Steps -Conn $conn -Filter $TypeFilter
if (-not $steps -or $steps.Count -eq 0) {
  Write-Warning "No hay pasos de plugin con tipo '%$TypeFilter%'."
  if ($Action -eq 'Run') { throw "No se ejecuta el comando: no hay pasos que desactivar." }
  return
}

Show-Steps -Steps $steps

switch ($Action) {
  'List'    { return }
  'Disable' { Set-StepsState -Conn $conn -Steps $steps -Mode Disable }
  'Enable'  { Set-StepsState -Conn $conn -Steps $steps -Mode Enable }
  'Run' {
    $exitCode = 0
    Set-StepsState -Conn $conn -Steps $steps -Mode Disable
    try {
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $Command
      $exitCode = $LASTEXITCODE
    }
    finally {
      try {
        Set-StepsState -Conn $conn -Steps $steps -Mode Enable
      }
      catch {
        Write-Host "ATENCION: los pasos siguen desactivados. Ejecuta -Action Enable." -ForegroundColor Red
        Write-Host $_ -ForegroundColor Red
      }
    }
    Show-Steps -Steps (Get-Steps -Conn $conn -Filter $TypeFilter)
    exit $exitCode
  }
}
