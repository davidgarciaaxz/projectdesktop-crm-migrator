<#
  Activa/desactiva los pasos (sdkmessageprocessingstep) de ActualDatesPlugin antes/después de una migración MPP.
  Uso:  .\Set-ActualDatesPluginSteps.ps1 -Action List | Disable | Enable  [-Url https://projectoperationscore.crm4.dynamics.com]
#>
param(
  [ValidateSet('List','Disable','Enable')][string]$Action = 'List',
  [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
  [string]$TypeFilter = 'ActualDates'
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Module -ListAvailable Microsoft.Xrm.Data.PowerShell)) {
  Install-Module Microsoft.Xrm.Data.PowerShell -Scope CurrentUser -Force -AllowClobber
}
Import-Module Microsoft.Xrm.Data.PowerShell
$conn = Connect-CrmOnline -ServerUrl $Url -ForceOAuth
if (-not $conn.IsReady) { throw "No conectado: $($conn.LastCrmError)" }

$fetch = @"
<fetch>
  <entity name='sdkmessageprocessingstep'>
    <attribute name='sdkmessageprocessingstepid' /><attribute name='name' />
    <attribute name='statecode' /><attribute name='stage' />
    <link-entity name='plugintype' from='plugintypeid' to='eventhandler' alias='pt'>
      <attribute name='typename' />
      <filter><condition attribute='typename' operator='like' value='%$TypeFilter%' /></filter>
    </link-entity>
    <link-entity name='sdkmessage' from='sdkmessageid' to='sdkmessageid' alias='m'>
      <attribute name='name' />
    </link-entity>
  </entity>
</fetch>
"@
$steps = (Get-CrmRecordsByFetch -conn $conn -Fetch $fetch -AllRows).CrmRecords
if (-not $steps) { Write-Warning "No hay pasos de plugin con tipo '%$TypeFilter%'."; return }

$steps | ForEach-Object {
  [pscustomobject]@{ Step = $_.name; Message = $_.'m.name'; Type = $_.'pt.typename'; State = $_.statecode; Id = $_.sdkmessageprocessingstepid }
} | Format-Table -AutoSize

if ($Action -eq 'List') { return }
$state  = if ($Action -eq 'Disable') { 1 } else { 0 }   # statecode 0 Enabled / 1 Disabled
$status = if ($Action -eq 'Disable') { 2 } else { 1 }   # statuscode 1 Enabled / 2 Disabled
foreach ($s in $steps) {
  $req = New-Object Microsoft.Crm.Sdk.Messages.SetStateRequest
  $req.EntityMoniker = New-Object Microsoft.Xrm.Sdk.EntityReference('sdkmessageprocessingstep', [guid]$s.sdkmessageprocessingstepid)
  $req.State  = New-Object Microsoft.Xrm.Sdk.OptionSetValue($state)
  $req.Status = New-Object Microsoft.Xrm.Sdk.OptionSetValue($status)
  [void]$conn.Execute($req)
  Write-Host ("{0,-8} {1}" -f $Action, $s.name)
}
Write-Host "Hecho: $($steps.Count) paso(s) -> $Action."
