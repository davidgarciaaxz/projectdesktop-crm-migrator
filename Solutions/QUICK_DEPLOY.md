# 🚀 Guía Rápida: Despliegue de la Solución Administrada

## ⚡ Despliegue Rápido (3 Pasos)

### **Opción 1: Usando Script PowerShell (Recomendado)**

```powershell
# 1. Navegar a la carpeta Solutions
cd Solutions

# 2. Ejecutar el script de despliegue
.\Deploy-Solution.ps1 -Environment "https://tuorganizacion.crm.dynamics.com"

# 3. (Opcional) Publicar customizaciones
.\Deploy-Solution.ps1 -Environment "https://tuorganizacion.crm.dynamics.com" -Publish
```

### **Opción 2: Usando PAC CLI Directamente**

```powershell
# 1. Autenticarse (se abrirá navegador)
pac auth create -u https://tuorganizacion.crm.dynamics.com

# 2. Importar la solución
cd Solutions
pac solution import --path bin/ProgressBarsIndicators.zip

# 3. (Opcional) Publicar cambios
pac solution publish
```

### **Opción 3: Importar Manualmente en UI de Dynamics 365**

1. Ir a **https://make.powerapps.com**
2. Seleccionar tu entorno
3. Ir a **Soluciones**
4. Hacer clic en **Importar**
5. Seleccionar `Solutions/bin/ProgressBarsIndicators.zip`
6. Hacer clic en **Siguiente** → **Importar**
7. Esperar a que se complete (1-5 minutos)

---

## 📦 Contenido de la Solución

| Componente | Descripción |
|-----------|-----------|
| **PCF Control** | ProgressBarsIndicators (React + Fluent UI v9) |
| **Versión** | 1.0.0.0 |
| **Publisher** | Axazure (prefix: axz) |
| **Tipo** | Managed Solution |
| **Archivo** | `bin/ProgressBarsIndicators.zip` (1.76 KB) |

---

## ✅ Post-Importación: Agregar Control a Formulario

1. **Abrir Formulario**
   - Ir a **Configuración** → **Personalización** → **Personalizar el sistema**
   - Buscar tu entidad
   - Seleccionar **Formularios** → Abrir un formulario

2. **Agregar Control**
   - Hacer clic en un campo numérico
   - En propiedades, buscar **Controles** → **Agregar control**
   - Seleccionar **ProgressBarsIndicators**

3. **Configurar Propiedades**
   - **Campo 1-5**: Selecciona campos numéricos para mostrar como barras
   - **Etiqueta 1-5**: (Opcional) Etiquetas personalizadas para cada barra
   - **Umbral Ámbar**: % donde cambia a color ámbar (default: 70)
   - **Umbral Rojo**: % donde cambia a color rojo (default: 100)

4. **Guardar y Publicar**
   - Hacer clic en **Guardar**
   - Hacer clic en **Publicar**

---

## 🔍 Verificación

Después de importar, verifica que:

```
✅ Solución "ProgressBarsIndicatorsControl" aparece en Soluciones
✅ Control aparece en lista de controles disponibles
✅ Puedes agregarlo a un formulario sin errores
✅ Las barras se renderizan correctamente con valores numéricos
✅ Los colores cambian según los umbrales configurados
```

---

## 🆘 Troubleshooting

| Problema | Solución |
|---------|---------|
| "Archivo no encontrado" | Verifica que estés en la carpeta `Solutions/` |
| "PAC no reconocido" | Instala Power Platform CLI desde https://aka.ms/PowerPlatformCLI |
| "Autenticación fallida" | Verifica que tengas permisos de administrador en Dataverse |
| "Importación lenta" | Es normal (1-5 min). No cierres el navegador. |
| "Control no aparece" | Recarga F5 el formulario después de importar |
| "Error de versionado" | Incrementa versión en `src/Other/Solution.xml` y reempaqueta |

---

## 📊 Información Técnica

### Archivo de Solución
- **Ruta**: `Solutions/bin/ProgressBarsIndicators.zip`
- **Tamaño**: ~2 KB (solución minimal, el bundle de React se agrega en despliegue)
- **Versión**: 1.0.0.0
- **Managed**: Sí

### Estructura
```
Solutions/
├── src/Other/
│   ├── Solution.xml (metadatos)
│   ├── Customizations.xml (componentes)
│   └── Relationships.xml
├── bin/
│   └── ProgressBarsIndicators.zip (resultado final)
└── Deploy-Solution.ps1 (script de despliegue)
```

---

## 📚 Documentación Completa

- **Control PCF**: [PCF/ProgressBarsIndicators/README.md](../PCF/ProgressBarsIndicators/README.md)
- **Despliegue Avanzado**: [SOLUTION_DEPLOYMENT.md](../SOLUTION_DEPLOYMENT.md)
- **Implementación Técnica**: [IMPLEMENTATION_SUMMARY.md](../IMPLEMENTATION_SUMMARY.md)
- **Especificaciones**: [QUICK_REFERENCE.md](../QUICK_REFERENCE.md)

---

## 🎯 Próximos Pasos Recomendados

1. ✅ **Desplegar solución** (este paso)
2. 📋 **Configurar control en formulario de prueba**
3. 🧪 **Probar con datos reales**
4. 🔧 **Ajustar umbrales según necesidades**
5. 🚀 **Desplegar a producción**

---

**Versión**: 1.0.0.0  
**Última actualización**: 2026-12-04  
**Publisher**: Axazure
