#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Script de despliegue para la solución administrada ProgressBarsIndicators

.DESCRIPTION
    Facilita la importación de la solución administrada ProgressBarsIndicators
    en entornos de Dataverse (Dynamics 365, Power Apps)

.PARAMETER Environment
    URL del entorno de Dataverse (ej: https://org.crm.dynamics.com)

.PARAMETER SolutionPath
    Ruta al archivo ZIP de la solución (default: bin/ProgressBarsIndicators.zip)

.PARAMETER Publish
    Si se debe publicar customizaciones después de importar

.EXAMPLE
    .\Deploy-Solution.ps1 -Environment "https://myorg.crm.dynamics.com"

.EXAMPLE
    .\Deploy-Solution.ps1 -Environment "https://myorg.crm.dynamics.com" -Publish

#>

[CmdletBinding()]
param(
    [Parameter(Mandatory=$true, HelpMessage="URL del entorno Dataverse")]
    [string]$Environment,
    
    [Parameter(Mandatory=$false, HelpMessage="Ruta del archivo de solución")]
    [string]$SolutionPath = "bin/ProgressBarsIndicators.zip",
    
    [Parameter(Mandatory=$false, HelpMessage="Publicar customizaciones después de importar")]
    [switch]$Publish
)

function Write-Header {
    param([string]$Message)
    Write-Host "`n" + ("=" * 60) -ForegroundColor Green
    Write-Host "  $Message" -ForegroundColor Green
    Write-Host ("=" * 60) -ForegroundColor Green
}

function Write-Step {
    param([int]$Number, [string]$Message)
    Write-Host "`n[$Number] $Message" -ForegroundColor Cyan
}

function Test-FilePath {
    param([string]$Path)
    if (-not (Test-Path $Path)) {
        Write-Host "❌ Archivo no encontrado: $Path" -ForegroundColor Red
        exit 1
    }
}

# Main script
Clear-Host

Write-Header "DESPLIEGUE: ProgressBarsIndicators Managed Solution"

# Validar archivo de solución
Write-Step 1 "Validando archivo de solución"
Test-FilePath $SolutionPath
Write-Host "✅ Archivo encontrado: $SolutionPath"
$SolutionSize = (Get-Item $SolutionPath).Length / 1KB
Write-Host "   Tamaño: $([Math]::Round($SolutionSize, 2)) KB"

# Verificar PAC CLI
Write-Step 2 "Verificando PAC CLI"
$PacVersion = & pac --version 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ PAC CLI no está instalado o no es accesible" -ForegroundColor Red
    Write-Host "   Instálalo desde: https://aka.ms/PowerPlatformCLI" -ForegroundColor Yellow
    exit 1
}
Write-Host "✅ PAC CLI disponible"
Write-Host "   $PacVersion"

# Autenticar con Dataverse
Write-Step 3 "Autenticando en Dataverse"
Write-Host "URL del entorno: $Environment"
Write-Host "Se abrirá una ventana de navegador para autenticación..." -ForegroundColor Yellow

try {
    & pac auth create -u $Environment -q 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "✅ Autenticación exitosa"
    } else {
        Write-Host "⚠️  Verificación de autenticación" -ForegroundColor Yellow
    }
} catch {
    Write-Host "❌ Error en autenticación: $_" -ForegroundColor Red
    exit 1
}

# Importar solución
Write-Step 4 "Importando solución administrada"
Write-Host "Iniciando importación de: $SolutionPath"
Write-Host "Esto puede tomar 1-5 minutos..." -ForegroundColor Yellow

try {
    & pac solution import --path $SolutionPath 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Host "✅ Importación completada exitosamente" -ForegroundColor Green
    } else {
        Write-Host "⚠️  Revisa los logs de importación" -ForegroundColor Yellow
    }
} catch {
    Write-Host "❌ Error durante importación: $_" -ForegroundColor Red
    exit 1
}

# Publicar customizaciones (opcional)
if ($Publish) {
    Write-Step 5 "Publicando customizaciones"
    Write-Host "Publicando todos los cambios..."
    
    try {
        & pac solution publish 2>&1
        if ($LASTEXITCODE -eq 0) {
            Write-Host "✅ Publicación completada" -ForegroundColor Green
        } else {
            Write-Host "⚠️  Revisa los logs de publicación" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "❌ Error durante publicación: $_" -ForegroundColor Red
    }
}

# Resumen final
Write-Header "RESUMEN DEL DESPLIEGUE"
Write-Host "✅ Solución: ProgressBarsIndicators" -ForegroundColor Green
Write-Host "✅ Versión: 1.0.0.0" -ForegroundColor Green
Write-Host "✅ Publisher: Axazure (axz)" -ForegroundColor Green
Write-Host "✅ Tipo: Managed Solution" -ForegroundColor Green

Write-Host "`n📋 Próximos pasos:" -ForegroundColor Cyan
Write-Host "1. Acceder a Power Apps: https://make.powerapps.com"
Write-Host "2. Seleccionar el entorno donde se importó la solución"
Write-Host "3. Ir a Soluciones y verificar que ProgressBarsIndicatorsControl esté visible"
Write-Host "4. Ir a un formulario y agregar el control PCF a un campo numérico"
Write-Host "5. Configurar las propiedades según sea necesario"

Write-Host "`n📚 Documentación:" -ForegroundColor Cyan
Write-Host "   • README: $(Split-Path $PSScriptRoot)/Solutions/SOLUTION_README.md"
Write-Host "   • PCF Docs: $(Split-Path $PSScriptRoot)/PCF/ProgressBarsIndicators/README.md"
Write-Host "   • Deployment Guide: $(Split-Path $PSScriptRoot)/SOLUTION_DEPLOYMENT.md"

Write-Host "`n✅ Despliegue completado`n" -ForegroundColor Green
