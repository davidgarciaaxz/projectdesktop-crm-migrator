<#
.SYNOPSIS
    Compila y registra el plugin ApprovedBudget (presupuesto aprobado del proyecto) en Dataverse. Idempotente.
.DESCRIPTION
    1. dotnet build -c Release del proyecto src.
    2. Solución no administrada (publicador con prefijo 'axz').
    3. pluginassembly Axazure.ProjectOps.ApprovedBudget (crear o actualizar contenido).
    4. plugintype Axazure.ProjectOps.ApprovedBudget.ApprovedBudgetPlugin.
    5. Pasos msdyn_budget Update (statuscode, PostImage "post") y Create, PostOperation síncronos.
    6. -Backfill: recalcula axz_approvedbudget / axz_approvedbudgetdate de los proyectos con presupuesto aprobado.
    Con -DryRun no se escribe nada en Dataverse: se omite el registro (pasos 2-5) y el backfill solo muestra lo que haría.
    No toca ningún formulario.
.EXAMPLE
    .\Register-ApprovedBudget.ps1
    .\Register-ApprovedBudget.ps1 -Backfill -DryRun
    .\Register-ApprovedBudget.ps1 -Backfill
#>
[CmdletBinding()]
param(
    [string]$Url = 'https://projectoperationscore.crm4.dynamics.com',
    [string]$Tenant = '0928edbc-6c95-443b-ac07-bc039c56e6b6',
    [string]$Solution = 'AXAZUREApprovedBudget',
    [string]$SolutionName = 'AXAZURE - ApprovedBudget',
    [switch]$Backfill,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$AssemblyName = 'Axazure.ProjectOps.ApprovedBudget'
$TypeName     = 'Axazure.ProjectOps.ApprovedBudget.ApprovedBudgetPlugin'
$TimeZoneId   = 'Romance Standard Time'
$CostModule   = 192350000
$Inv          = [Globalization.CultureInfo]::InvariantCulture
$Url          = $Url.TrimEnd('/')
$Api          = "$Url/api/data/v9.2"
$Summary      = New-Object System.Collections.Generic.List[string]

function Write-Paso([string]$Texto) { Write-Host ''; Write-Host "== $Texto" -ForegroundColor Cyan }
function Add-Resumen([string]$Texto) { $Summary.Add($Texto); Write-Host "   $Texto" -ForegroundColor Green }
function Q([string]$s) { return $s.Replace("'", "''") }

# ---------- 1. Compilación ----------
Write-Paso '1. Compilando el plugin (Release)'
$ProjectDir = Join-Path $PSScriptRoot 'src\Axazure.ProjectOps.ApprovedBudget'
$ProjectFile = Join-Path $ProjectDir 'Axazure.ProjectOps.ApprovedBudget.csproj'
if (-not (Test-Path $ProjectFile)) { throw "No se encuentra el proyecto: $ProjectFile" }
& dotnet build $ProjectFile -c Release --nologo -v q
if ($LASTEXITCODE -ne 0) { throw "La compilación ha fallado (dotnet build, código $LASTEXITCODE). Revise los errores anteriores." }
$Dll = Join-Path $ProjectDir "bin\Release\net462\$AssemblyName.dll"
if (-not (Test-Path $Dll)) { throw "No se encuentra la DLL compilada: $Dll" }
$AsmInfo = [System.Reflection.AssemblyName]::GetAssemblyName($Dll)
$TokenBytes = $AsmInfo.GetPublicKeyToken()
if ($null -eq $TokenBytes -or $TokenBytes.Length -eq 0) { throw 'La DLL no está firmada (sin public key token). Revise Axazure.snk.' }
$PublicKeyToken = -join ($TokenBytes | ForEach-Object { $_.ToString('x2') })
$AsmVersion = $AsmInfo.Version.ToString()
Add-Resumen "DLL compilada: $Dll (versión $AsmVersion, token $PublicKeyToken)"

# ---------- Autenticación y Web API ----------
Write-Paso "Obteniendo token para $Url"
$Token = & az account get-access-token --resource $Url --tenant $Tenant --query accessToken -o tsv
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($Token)) { throw "No se pudo obtener el token. Ejecute: az login --tenant $Tenant" }
$Token = $Token.Trim()

function Invoke-Api {
    param([string]$Method, [string]$Path, $Body = $null, [switch]$Return, [string]$SolutionHeader)
    $headers = @{
        'Authorization'    = "Bearer $Token"
        'OData-MaxVersion' = '4.0'
        'OData-Version'    = '4.0'
        'Accept'           = 'application/json'
        'Prefer'           = 'odata.include-annotations="*",odata.maxpagesize=5000'
    }
    if ($Return) { $headers['Prefer'] = 'return=representation' }
    if ($SolutionHeader) { $headers['MSCRM.SolutionUniqueName'] = $SolutionHeader }
    $uri = if ($Path -match '^https://') { $Path } else { "$Api/$Path" }
    $params = @{ Method = $Method; Uri = $uri; Headers = $headers; UseBasicParsing = $true }
    if ($null -ne $Body) {
        $json = if ($Body -is [string]) { $Body } else { $Body | ConvertTo-Json -Depth 10 -Compress }
        $params['Body'] = [Text.Encoding]::UTF8.GetBytes($json)
        $params['ContentType'] = 'application/json; charset=utf-8'
    }
    try { return Invoke-RestMethod @params }
    catch {
        $detail = $_.ErrorDetails.Message
        if ([string]::IsNullOrWhiteSpace($detail)) { $detail = $_.Exception.Message }
        throw "Error en $Method $uri : $detail"
    }
}

function Get-All([string]$Path) {
    $rows = New-Object System.Collections.Generic.List[object]
    $next = $Path
    while ($next) {
        $r = Invoke-Api -Method Get -Path $next
        foreach ($x in $r.value) { $rows.Add($x) }
        $next = $r.'@odata.nextLink'
    }
    return ,$rows
}

function Get-First([string]$Path) {
    $r = Invoke-Api -Method Get -Path $Path
    if ($r.value -and @($r.value).Count -gt 0) { return @($r.value)[0] }
    return $null
}

function Add-ToSolution([Guid]$Id, [int]$ComponentType) {
    $body = @{ ComponentId = $Id.ToString(); ComponentType = $ComponentType; SolutionUniqueName = $Solution; AddRequiredComponents = $false; DoNotIncludeSubcomponents = $false }
    Invoke-Api -Method Post -Path 'AddSolutionComponent' -Body $body | Out-Null
}

# ---------- Lógica de cálculo (igual que ApprovedBudgetCalculator) ----------
$Zone = $null
foreach ($z in @($TimeZoneId, 'Europe/Madrid')) {
    try { $Zone = [TimeZoneInfo]::FindSystemTimeZoneById($z); break } catch { }
}
if ($null -eq $Zone) { throw "No se encuentra la zona horaria '$TimeZoneId'." }

function ConvertTo-Dec($v) {
    if ($null -eq $v -or ($v -is [string] -and $v -eq '')) { return $null }
    return [decimal]::Parse([Convert]::ToString($v, $Inv), [Globalization.NumberStyles]::Float, $Inv)
}

function Get-ApprovalDate($Value) {
    if ($null -eq $Value -or ($Value -is [string] -and $Value -eq '')) { $utc = [DateTime]::UtcNow }
    elseif ($Value -is [DateTime]) { $utc = $Value.ToUniversalTime() }
    else {
        $styles = [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal
        $utc = [DateTime]::Parse([string]$Value, $Inv, $styles)
    }
    $utc = [DateTime]::SpecifyKind($utc, [DateTimeKind]::Utc)
    return [TimeZoneInfo]::ConvertTimeFromUtc($utc, $Zone).Date
}

function Get-BudgetTotal([Guid]$BudgetId) {
    $lines = Get-All ("msdyn_budgetlines?`$select=msdyn_amount,msdyn_budgetcontingency,msdyn_budgetamount&`$filter=_msdyn_budget_value eq $BudgetId and msdyn_module eq $CostModule and statecode eq 0")
    [decimal]$sum = 0
    foreach ($l in $lines) {
        $ba = ConvertTo-Dec $l.msdyn_budgetamount
        if ($null -ne $ba) { $sum += $ba }
        else {
            $a = ConvertTo-Dec $l.msdyn_amount; $c = ConvertTo-Dec $l.msdyn_budgetcontingency
            if ($null -ne $a) { $sum += $a }
            if ($null -ne $c) { $sum += $c }
        }
    }
    return [Math]::Round($sum, 2)
}

if ($DryRun) {
    Write-Paso 'DryRun: se omite el registro (pasos 2 a 5); no se escribe nada en Dataverse'
    Add-Resumen 'Registro omitido (DryRun)'
}
else {
    # ---------- 2. Solución ----------
    Write-Paso "2. Solución no administrada '$Solution'"
    $sol = Get-First ("solutions?`$select=solutionid,uniquename,ismanaged&`$filter=uniquename eq '" + (Q $Solution) + "'")
    if ($sol) {
        if ($sol.ismanaged) { throw "La solución '$Solution' existe pero es administrada." }
        Add-Resumen "Solución existente: $Solution ($($sol.solutionid))"
    }
    else {
        $pub = Get-First "publishers?`$select=publisherid,uniquename,customizationprefix&`$filter=customizationprefix eq 'axz'"
        if (-not $pub) { throw "No existe un publicador con prefijo 'axz'. Créelo antes de ejecutar este script." }
        Write-Host "   Creando la solución '$SolutionName' con el publicador $($pub.uniquename)..."
        $sol = Invoke-Api -Method Post -Path 'solutions?$select=solutionid' -Return -Body @{
            uniquename = $Solution; friendlyname = $SolutionName; version = '1.0.0.0'
            'publisherid@odata.bind' = "/publishers($($pub.publisherid))"
        }
        Add-Resumen "Solución creada: $Solution ($($sol.solutionid))"
    }

    # ---------- 3. Ensamblado ----------
    Write-Paso "3. Ensamblado $AssemblyName"
    $content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($Dll))
    $asm = Get-First ("pluginassemblies?`$select=pluginassemblyid,version&`$filter=name eq '" + (Q $AssemblyName) + "'")
    if ($asm) {
        Write-Host "   Actualizando el contenido del ensamblado $($asm.pluginassemblyid)..."
        Invoke-Api -Method Patch -Path "pluginassemblies($($asm.pluginassemblyid))" -SolutionHeader $Solution -Body @{ content = $content; version = $AsmVersion } | Out-Null
        $asmId = [Guid]$asm.pluginassemblyid
        Add-Resumen "Ensamblado actualizado: $asmId"
    }
    else {
        Write-Host '   Creando el ensamblado (sandbox)...'
        $asm = Invoke-Api -Method Post -Path 'pluginassemblies?$select=pluginassemblyid' -Return -SolutionHeader $Solution -Body @{
            name = $AssemblyName; content = $content; isolationmode = 2; sourcetype = 0
            culture = 'neutral'; version = $AsmVersion; publickeytoken = $PublicKeyToken
        }
        $asmId = [Guid]$asm.pluginassemblyid
        Add-Resumen "Ensamblado creado: $asmId"
    }
    Add-ToSolution $asmId 91

    # ---------- 4. Tipo de plugin ----------
    Write-Paso "4. Tipo $TypeName"
    $type = Get-First ("plugintypes?`$select=plugintypeid&`$filter=typename eq '" + (Q $TypeName) + "' and _pluginassemblyid_value eq $asmId")
    if ($type) {
        $typeId = [Guid]$type.plugintypeid
        Add-Resumen "Tipo existente: $typeId"
    }
    else {
        $type = Invoke-Api -Method Post -Path 'plugintypes?$select=plugintypeid' -Return -SolutionHeader $Solution -Body @{
            typename = $TypeName; friendlyname = 'ApprovedBudgetPlugin'; name = $TypeName
            'pluginassemblyid@odata.bind' = "/pluginassemblies($asmId)"
        }
        $typeId = [Guid]$type.plugintypeid
        Add-Resumen "Tipo creado: $typeId"
    }

    # ---------- 5. Pasos e imagen ----------
    Write-Paso '5. Pasos sobre msdyn_budget'
    function Set-Step([string]$Message, [string]$FilteringAttributes) {
        $stepName = "ApprovedBudget: msdyn_budget $Message"
        $msg = Get-First "sdkmessages?`$select=sdkmessageid&`$filter=name eq '$Message'"
        if (-not $msg) { throw "No se encuentra el mensaje $Message." }
        $flt = Get-First "sdkmessagefilters?`$select=sdkmessagefilterid&`$filter=primaryobjecttypecode eq 'msdyn_budget' and _sdkmessageid_value eq $($msg.sdkmessageid)"
        if (-not $flt) { throw "No se encuentra el filtro de $Message para msdyn_budget." }
        $body = @{
            name = $stepName; description = 'Copia el presupuesto aprobado (con contingencia) y su fecha al proyecto.'
            stage = 40; mode = 0; rank = 1; supporteddeployment = 0; asyncautodelete = $false
            filteringattributes = $FilteringAttributes; configuration = ''
            'eventhandler_plugintype@odata.bind' = "/plugintypes($typeId)"
            'sdkmessageid@odata.bind' = "/sdkmessages($($msg.sdkmessageid))"
            'sdkmessagefilterid@odata.bind' = "/sdkmessagefilters($($flt.sdkmessagefilterid))"
        }
        $step = Get-First ("sdkmessageprocessingsteps?`$select=sdkmessageprocessingstepid,statecode&`$filter=name eq '" + (Q $stepName) + "'")
        if ($step) {
            $stepId = [Guid]$step.sdkmessageprocessingstepid
            Write-Host "   Actualizando el paso '$stepName' ($stepId)..."
            Invoke-Api -Method Patch -Path "sdkmessageprocessingsteps($stepId)" -SolutionHeader $Solution -Body $body | Out-Null
            if ($step.statecode -ne 0) { Write-Host "   AVISO: el paso '$stepName' está desactivado." -ForegroundColor Yellow }
            Add-Resumen "Paso actualizado: $stepName ($stepId)"
        }
        else {
            Write-Host "   Creando el paso '$stepName'..."
            $step = Invoke-Api -Method Post -Path 'sdkmessageprocessingsteps?$select=sdkmessageprocessingstepid' -Return -SolutionHeader $Solution -Body $body
            $stepId = [Guid]$step.sdkmessageprocessingstepid
            Add-Resumen "Paso creado: $stepName ($stepId)"
        }
        Add-ToSolution $stepId 92
        return $stepId
    }

    $updateStepId = Set-Step 'Update' 'statuscode'
    $createStepId = Set-Step 'Create' $null

    # PostImage "post" del paso Update (Update usa la propiedad de mensaje "Target").
    $imgBody = @{
        name = 'post'; entityalias = 'post'; imagetype = 1; messagepropertyname = 'Target'
        attributes = 'statuscode,msdyn_project,msdyn_budgetapproveddate'
        'sdkmessageprocessingstepid@odata.bind' = "/sdkmessageprocessingsteps($updateStepId)"
    }
    $img = Get-First "sdkmessageprocessingstepimages?`$select=sdkmessageprocessingstepimageid&`$filter=_sdkmessageprocessingstepid_value eq $updateStepId and entityalias eq 'post'"
    if ($img) {
        Invoke-Api -Method Patch -Path "sdkmessageprocessingstepimages($($img.sdkmessageprocessingstepimageid))" -SolutionHeader $Solution -Body $imgBody | Out-Null
        Add-Resumen "Imagen 'post' actualizada ($($img.sdkmessageprocessingstepimageid))"
    }
    else {
        $img = Invoke-Api -Method Post -Path 'sdkmessageprocessingstepimages?$select=sdkmessageprocessingstepimageid' -Return -SolutionHeader $Solution -Body $imgBody
        Add-Resumen "Imagen 'post' creada ($($img.sdkmessageprocessingstepimageid))"
    }
    # Create no lleva imagen: el plugin lee el Target.
    $oldImgs = Get-All "sdkmessageprocessingstepimages?`$select=sdkmessageprocessingstepimageid&`$filter=_sdkmessageprocessingstepid_value eq $createStepId"
    if ($oldImgs.Count -gt 0) { Write-Host "   AVISO: el paso Create tiene $($oldImgs.Count) imagen(es); no se usan." -ForegroundColor Yellow }
}

# ---------- 6. Backfill ----------
if ($Backfill) {
    Write-Paso ('6. Backfill de proyectos con presupuesto aprobado' + $(if ($DryRun) { ' (DryRun: solo se muestra)' } else { '' }))
    $budgets = Get-All 'msdyn_budgets?$select=msdyn_budgetid,msdyn_name,_msdyn_project_value,msdyn_budgetapproveddate,msdyn_budgetversion,msdyn_budgetminorversion&$filter=statuscode eq 3'
    # Varios aprobados en un proyecto: gana la versión más alta (versión, subversión, fecha de aprobación), como la última aprobación del plugin.
    $byProject = $budgets | Where-Object { $_._msdyn_project_value } | Group-Object _msdyn_project_value
    $rows = New-Object System.Collections.Generic.List[object]
    $updated = 0; $same = 0
    foreach ($g in $byProject) {
        $b = $g.Group | Sort-Object `
            @{ Expression = { [int]$_.msdyn_budgetversion }; Descending = $true }, `
            @{ Expression = { [int]$_.msdyn_budgetminorversion }; Descending = $true }, `
            @{ Expression = { [string]$_.msdyn_budgetapproveddate }; Descending = $true } | Select-Object -First 1
        $projectId = [Guid]$b._msdyn_project_value
        $total = Get-BudgetTotal ([Guid]$b.msdyn_budgetid)
        $date = Get-ApprovalDate $b.msdyn_budgetapproveddate
        $p = Invoke-Api -Method Get -Path "msdyn_projects($projectId)?`$select=msdyn_subject,axz_approvedbudget,axz_approvedbudgetdate"
        $curMoney = ConvertTo-Dec $p.axz_approvedbudget
        $curDate = $null
        if ($p.axz_approvedbudgetdate) {
            $curDate = if ($p.axz_approvedbudgetdate -is [DateTime]) { $p.axz_approvedbudgetdate.Date } else { [DateTime]::ParseExact(([string]$p.axz_approvedbudgetdate).Substring(0, 10), 'yyyy-MM-dd', $Inv) }
        }
        $sameMoney = ($null -ne $curMoney) -and ([Math]::Round($curMoney, 2) -eq $total)
        $sameDate = ($null -ne $curDate) -and ($curDate -eq $date)
        if ($sameMoney -and $sameDate) { $action = 'sin cambios'; $same++ }
        elseif ($DryRun) { $action = 'se actualizaría' }
        else {
            $parts = @()
            if (-not $sameMoney) { $parts += '"axz_approvedbudget":' + $total.ToString('0.00', $Inv) }
            if (-not $sameDate) { $parts += '"axz_approvedbudgetdate":"' + $date.ToString('yyyy-MM-dd', $Inv) + '"' }
            Invoke-Api -Method Patch -Path "msdyn_projects($projectId)" -Body ('{' + ($parts -join ',') + '}') | Out-Null
            $action = 'actualizado'; $updated++
        }
        $rows.Add([pscustomobject]@{
            Proyecto = $p.msdyn_subject
            Version  = $b.msdyn_name
            Importe  = $total.ToString('N2', [Globalization.CultureInfo]::GetCultureInfo('es-ES'))
            Fecha    = $date.ToString('dd/MM/yyyy', $Inv)
            Accion   = $action
        })
    }
    if ($rows.Count -eq 0) { Write-Host '   No hay presupuestos aprobados con proyecto.' }
    else { $rows | Sort-Object Proyecto | Format-Table -AutoSize | Out-String -Width 250 | Write-Host }
    $pending = $rows.Count - $same - $updated
    Add-Resumen ("Backfill: $($rows.Count) proyecto(s), $updated actualizado(s), $same sin cambios" + $(if ($DryRun) { ", $pending se actualizarían" } else { '' }))
}

Write-Paso 'Resumen'
foreach ($s in $Summary) { Write-Host " - $s" }
Write-Host ''
Write-Host 'Terminado. No se ha modificado ningún formulario.' -ForegroundColor Green
