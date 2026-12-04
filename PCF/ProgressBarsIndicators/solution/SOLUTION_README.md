# Solución Administrada: ProgressBarsIndicators Control

## 📋 Descripción General

Solución administrada que contiene el control PCF **ProgressBarsIndicators** desarrollado bajo los estándares de **Axazure**.

- **Nombre de Solución**: ProgressBarsIndicatorsControl
- **Versión**: 1.0.0.0
- **Publisher**: Axazure
- **Prefix**: axz
- **Tipo**: Managed Solution

## 🎯 Componentes Incluidos

- **PCF Control**: Progress Bars Indicators
  - Tipo: Field (Virtual React Control)
  - Framework: Fluent UI v9
  - Funcionalidad: Visualiza hasta 5 barras de progreso con umbrales de color personalizables

## 📦 Contenido del Archivo

```
ProgressBarsIndicators.zip
├── [Content_Types].xml
├── customizations.xml
├── solution.xml
└── [1033] (localization)
```

## 🚀 Instrucciones de Despliegue

### **Método 1: Importar en Dataverse (Recomendado)**

#### Requisitos Previos
- Acceso a un entorno de Dataverse (sandbox o producción)
- Permisos de administrador de soluciones
- Power Platform CLI (opcional, para despliegue automatizado)

#### Pasos de Importación Manual (UI de Dynamics 365)

1. **Acceder a Power Platform Admin Center**
   - Ir a: https://admin.powerplatform.microsoft.com
   - Seleccionar el entorno destino

2. **Importar la Solución**
   - En Dynamics 365, ir a: **Configuración** → **Soluciones**
   - Hacer clic en **Importar**
   - Seleccionar el archivo `ProgressBarsIndicators.zip`
   - Hacer clic en **Siguiente** y **Importar**

3. **Esperar a Que se Complete**
   - El proceso puede tomar 1-5 minutos
   - Se mostrará una confirmación cuando esté lista

#### Pasos de Importación Automatizada (PAC CLI)

```powershell
# 1. Autenticarse en Dataverse
pac auth create -u https://your-org.crm.dynamics.com

# 2. Importar la solución
pac solution import --path Solutions\bin\ProgressBarsIndicators.zip

# 3. Publicar customizaciones (opcional, mejora rendimiento)
pac solution publish
```

### **Método 2: Despliegue con Pipeline CI/CD**

Ver sección de CI/CD más abajo.

## 📋 Pasos Post-Importación

Después de importar la solución, debes **publicar el control en tus formularios**:

### 1. Localizar el Formulario Destino
- Ir a **Configuración** → **Personalización** → **Personalizar el sistema**
- Expandir la entidad donde deseas agregar el control
- Seleccionar **Formularios**

### 2. Editar el Formulario
- Abrir el formulario en el editor
- Localizar un campo numérico o de divisas donde desees agregar el control

### 3. Agregar el Control PCF
- Hacer clic en el campo
- En la sección de propiedades, buscar **Controles** → **Agregar control**
- Seleccionar **ProgressBarsIndicators** de la lista
- Configurar las propiedades según tus necesidades

### 4. Configurar Propiedades
Consulta el [README del PCF](../PCF/ProgressBarsIndicators/README.md) para detalles sobre:
- Vinculación de campos (campo1-campo5)
- Etiquetas personalizadas (etiqueta1-etiqueta5)
- Umbrales de color (umbralAmbar, umbralRojo)

### 5. Guardar y Publicar
- Hacer clic en **Guardar**
- Hacer clic en **Publicar**

## 🔧 Versionado de Soluciones

### Incrementar Versión Antes de Reempaquetar

**IMPORTANTE**: Siempre incrementa la versión en `Solution.xml` antes de crear una nueva solución administrada. Esto fuerza un refresco de caché en Dataverse.

```xml
<!-- Solutions/src/Other/Solution.xml -->
<Version>1.0.0.0</Version>  <!-- Cambiar a 1.0.0.1, 1.0.1.0, etc. -->
```

Formato de versionado recomendado:
- **Major.Minor.Build.Revision**
- Ejemplo: `1.0.0.0` → `1.0.0.1` (fix) → `1.0.1.0` (feature) → `1.1.0.0` (breaking)

### Reempaquetar la Solución

```powershell
cd Solutions
pac solution pack --zipfile bin/ProgressBarsIndicators.zip --folder src --packagetype Managed
```

## 📊 Información Técnica

### Estructura de Directorios

```
Solutions/
├── src/
│   └── Other/
│       ├── Customizations.xml    # Componentes de solución
│       ├── Relationships.xml      # Relaciones de entidades
│       └── Solution.xml           # Metadatos de solución
├── bin/
│   └── ProgressBarsIndicators.zip # Solución administrada (resultado)
├── Solutions.cdsproj             # Proyecto de solución
└── SOLUTION_README.md            # Este archivo
```

### Archivos de Configuración

- **Solutions.cdsproj**: Archivo de proyecto de solución (MSBuild)
- **Solution.xml**: Metadatos, versión, publisher
- **Customizations.xml**: Componentes personalizados incluidos

## 🛠️ Troubleshooting

### Problema: "Solución no se importa"
**Solución**: 
- Verifica que tengas permisos de administrador
- Comprueba que el archivo ZIP no esté corrupto
- Intenta descomprimir y verificar `Solution.xml`

### Problema: "El control no aparece en el formulario"
**Solución**:
- Asegúrate de que la solución se importó completamente
- Recarga la página del formulario (F5)
- Verifica que el campo sea del tipo correcto (numérico, divisas, etc.)

### Problema: "Error de versionado"
**Solución**:
- Incrementa la versión en `Solution.xml`
- Reempaqueta la solución
- Reimporta en el entorno

## 📚 Referencias

- [PCF Control Documentation](../PCF/ProgressBarsIndicators/README.md)
- [Deployment Guide](../SOLUTION_DEPLOYMENT.md)
- [Implementation Summary](../IMPLEMENTATION_SUMMARY.md)
- [Quick Reference](../QUICK_REFERENCE.md)

## ✅ Checklist de Despliegue

- [ ] Archivo `ProgressBarsIndicators.zip` disponible
- [ ] Versión en `Solution.xml` incrementada
- [ ] Solución importada en entorno destino
- [ ] Control visible en formularios
- [ ] Propiedades configuradas correctamente
- [ ] Formulario guardado y publicado
- [ ] Control funcionando en modelo-driven app
- [ ] Pruebas de rendimiento completadas

## 📞 Soporte

Para problemas o consultas:
- Revisar logs de importación en Dataverse
- Consultar [Implementation Summary](../IMPLEMENTATION_SUMMARY.md)
- Verificar permisos de seguridad

---

**Generado**: 2026-12-04  
**Versión de Solución**: 1.0.0.0  
**Publisher**: Axazure (axz)
