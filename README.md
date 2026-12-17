[\![Tests del importador](https://github.com/davidgarciaaxz/projectdesktop-crm-migrator/actions/workflows/importer-tests.yml/badge.svg)](https://github.com/davidgarciaaxz/projectdesktop-crm-migrator/actions/workflows/importer-tests.yml) [\![Compilacion de los PCF](https://github.com/davidgarciaaxz/projectdesktop-crm-migrator/actions/workflows/pcf-build.yml/badge.svg)](https://github.com/davidgarciaaxz/projectdesktop-crm-migrator/actions/workflows/pcf-build.yml)

# Project Desktop CRM Migrator

## 📦 Proyectos en este Repositorio

### 1. **ProgressBarsIndicators PCF Control** ⭐ NUEVO
Control Power Apps Component Framework para visualizar barras de progreso con valores numéricos personalizables.

**Ubicación**: `PCF/ProgressBarsIndicators/`

**Para empezar**: Lee `PCF/ProgressBarsIndicators/00-START-HERE.md`

**Contenido**:
- ✅ Control PCF completo (React + Fluent UI v9)
- ✅ Solución administrada de Dataverse empaquetada
- ✅ Documentación exhaustiva (5 archivos)
- ✅ Script de despliegue automatizado
- ✅ Listo para producción

---

### 2. Otros Proyectos

#### **PCF Controls**
- `PCF/ExecutionTaskBoard/` — Task board visualization
- `PCF/ProjectRiskMatrix/` — Risk assessment matrix
- `PCF/ResourceCalendarViewer/` — Resource scheduling

#### **ProjectOpsExcelImporter**
Importador de datos Excel para operaciones de proyectos.

#### **MPPReader**
Lector de archivos Microsoft Project (.mpp).

#### **MultipleBaseLine**
Fotografías del proyecto (cabecera, tareas, dependencias, asignaciones y periodos) y plugin que impide modificar una línea base cerrada. Código en `MultipleBaseLine/`.

---

## 🚀 Quick Start

### Para el Control ProgressBarsIndicators:

```bash
# 1. Accede a la carpeta del control
cd PCF/ProgressBarsIndicators

# 2. Lee la guía de inicio
# Abre: 00-START-HERE.md

# 3. Para desplegar:
cd solution
.\Deploy-Solution.ps1 -Environment "https://tuorg.crm.dynamics.com"
```

**Tiempo estimado**: 15-20 minutos

---

## 📋 Estructura de Directorios

```
projectdesktop-crm-migrator/
├── PCF/
│   ├── ProgressBarsIndicators/     ← 🎯 NUEVO CONTROL
│   │   ├── 00-START-HERE.md        ← EMPIEZA AQUÍ
│   │   ├── solution/               ← Solución Dataverse
│   │   ├── components/             ← Componentes React
│   │   ├── strings/                ← Localización
│   │   └── [documentación]
│   ├── ExecutionTaskBoard/
│   ├── ProjectRiskMatrix/
│   └── ResourceCalendarViewer/
├── ProjectOpsExcelImporter/        ← Importador Excel
├── MPPReader/                      ← Lector .mpp
└── README.md                       ← Este archivo
```

---

## 📚 Documentación

Cada proyecto está autodocumentado en su propia carpeta. Para el control ProgressBarsIndicators:

| Archivo | Propósito |
|---------|----------|
| `00-START-HERE.md` | 👈 Punto de entrada |
| `README.md` | Documentación completa del control |
| `QUICK_REFERENCE.md` | Tabla de propiedades |
| `solution/QUICK_DEPLOY.md` | Despliegue en 3 pasos |
| `solution/SOLUTION_README.md` | Guía de despliegue |
| `SOLUTION_DEPLOYMENT.md` | Despliegue avanzado |
| `IMPLEMENTATION_SUMMARY.md` | Detalles técnicos |
| `ARTIFACTS_INDEX.md` | Inventario de archivos |

---

## ✅ Estado del Proyecto

| Componente | Estado |
|-----------|--------|
| PCF Control | ✅ Completado |
| Compilación | ✅ Success (0 errors) |
| Solución Administrada | ✅ Empaquetada |
| Documentación | ✅ Exhaustiva |
| Despliegue | ✅ Automatizado |
| Listo para Producción | ✅ SÍ |

---

## 🛠️ Requisitos Previos

- **Power Platform CLI (PAC)** v2.15.1+ (para despliegue)
- **.NET** 8.0+
- **Node.js** 16+
- Acceso a **entorno Dataverse**
- Permisos de **administrador de soluciones**

---

## 🆘 Ayuda

### Para ProgressBarsIndicators:
1. Abre `PCF/ProgressBarsIndicators/00-START-HERE.md`
2. Sigue los 3 pasos de despliegue
3. Revisa `QUICK_REFERENCE.md` para propiedades

### Para otros proyectos:
Consulta la documentación en sus respectivas carpetas.

---

## 📞 Contacto

Para soporte o consultas sobre los proyectos PCF, revisa la documentación incluida en cada carpeta de control.

---

**Última actualización**: 2026-12-04  
**Versión de Solución ProgressBarsIndicators**: 1.0.0.0  
**Publisher**: Axazure
