# Proceso MPPReader

## Qué hace

MPPReader es una aplicación de consola de prueba que lee ficheros de Microsoft Project (`.mpp`) con MPXJ.Net 16.11.0. Inspecciona la información que la librería puede extraer y genera informes para analizar el contenido del proyecto.

El proceso:

1. Valida la extensión y existencia del fichero.
2. Lee el proyecto con MPXJ.Net.
3. Inspecciona tareas, recursos, asignaciones, calendarios, campos personalizados y otros datos disponibles.
4. Genera informes en texto, JSON y CSV en la carpeta indicada.

MPPReader es una herramienta de lectura y diagnóstico: no se conecta a Dynamics 365 ni a Dataverse, y no migra ni transforma el proyecto al modelo de Project Operations.

## Requisitos

- .NET 8 SDK.
- Un fichero `.mpp` accesible y no vacío.
- Restaurar los paquetes NuGet antes de la primera compilación. La primera compilación puede tardar varios minutos mientras se preparan las dependencias de MPXJ.Net.

## Compilar

En PowerShell, desde la carpeta `MPPReader`:

```powershell
dotnet restore .\MppReaderTest.sln
dotnet build .\MppReaderTest.sln
```

## Ejecutar

Desde `MPPReader`, se puede ejecutar directamente el proyecto:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- "C:\Temp\Proyecto.mpp"
```

También se puede especificar una carpeta de salida:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Resultado MPP"
```

Las comillas son necesarias cuando las rutas contienen espacios. Si no se indica carpeta de salida, se usa `output` dentro de la carpeta de ejecución actual.

### Parámetros y opciones

| Parámetro u opción | Obligatorio | Descripción |
|---|---:|---|
| `"<ruta .mpp>"` | Sí | Ruta del fichero Microsoft Project que se va a leer. Debe tener extensión `.mpp`. |
| `"<carpeta de salida>"` | No | Carpeta donde se escribirán los informes. |
| `--no-dynamic` | No | Desactiva el volcado diagnóstico de todos los campos dinámicos. |
| `--dynamic-json` | No | Incluye los valores del volcado dinámico dentro de `project-dump.json`. Puede generar un JSON muy grande. |

El volcado dinámico está activado por defecto. Sin `--dynamic-json`, sus valores se escriben en `dynamic-fields.csv`, mientras que el JSON contiene estadísticas del volcado.

### Ejemplos

Ejecución normal, con carpeta de salida predeterminada:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- "C:\Temp\Proyecto.mpp"
```

Indicar una carpeta de salida:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Informes"
```

Desactivar el volcado dinámico:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Informes" `
  --no-dynamic
```

Incluir también los valores dinámicos en el JSON:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Informes" `
  --dynamic-json
```

Consultar la ayuda:

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- --help
```

## Script PowerShell opcional

Si se guarda el siguiente script como `MPPReader/run-mppreader.ps1`, permite ejecutar el lector pasando sus parámetros:

```powershell
param(
    [Parameter(Mandatory = $true)]
    [string]$MppPath,

    [string]$OutputDirectory,

    [switch]$NoDynamic,

    [switch]$DynamicJson
)

$project = Join-Path $PSScriptRoot 'MppReaderTest\MppReaderTest.csproj'
$arguments = @('--project', $project, '--', $MppPath)

if ($OutputDirectory) {
    $arguments += $OutputDirectory
}

if ($NoDynamic) {
    $arguments += '--no-dynamic'
}

if ($DynamicJson) {
    $arguments += '--dynamic-json'
}

dotnet run @arguments
exit $LASTEXITCODE
```

Ejemplos de uso desde PowerShell, ejecutando desde la carpeta `MPPReader`:

```powershell
.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp"

.\run-mppreader.ps1 `
  -MppPath "C:\Temp\Proyecto.mpp" `
  -OutputDirectory "C:\Temp\Informes" `
  -NoDynamic

.\run-mppreader.ps1 `
  -MppPath "C:\Temp\Proyecto.mpp" `
  -OutputDirectory "C:\Temp\Informes" `
  -DynamicJson
```

## Ficheros generados

- `project-dump.txt`: informe de texto, también mostrado en consola.
- `project-dump.json`: informe estructurado con información del proyecto y resultados de inspección.
- `custom-fields.csv`: valores de campos personalizados.
- `dynamic-fields.csv`: valores del volcado dinámico; solo se genera si no se usa `--no-dynamic`.

## Códigos de salida

| Código | Significado |
|---:|---|
| `0` | Ejecución correcta. |
| `1` | Argumentos incorrectos u opción desconocida. |
| `2` | Fichero no encontrado. |
| `3` | Error leyendo el MPP, por ejemplo, formato no reconocido o fichero no soportado. |
| `4` | Error generando los ficheros de salida. |
| `5` | Error inesperado. |

## Consideraciones

- El contenido disponible depende de lo que MPXJ.Net pueda leer del fichero.
- El volcado dinámico puede generar muchos registros; incluirlos en el JSON puede producir ficheros de gran tamaño.
- Los informes son diagnósticos y no representan por sí mismos una validación definitiva ni una migración del proyecto.
