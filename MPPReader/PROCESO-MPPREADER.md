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

## Generar ejecutable (.exe) independiente

Para generar un fichero `.exe` que se pueda ejecutar sin .NET SDK instalado:

```powershell
dotnet publish .\MppReaderTest\MppReaderTest.csproj -c Release -r win-x64 --self-contained false
```

El .exe se generará en `MppReaderTest\bin\Release\net8.0\win-x64\publish\MppReaderTest.exe`.

Para un ejecutable completamente independiente (que incluya .NET Runtime):

```powershell
dotnet publish .\MppReaderTest\MppReaderTest.csproj -c Release -r win-x64 --self-contained true
```

Una vez compilado, el `.exe` se puede copiar a una carpeta compartida (ej: `C:\OESIA\Tools\MppReader\`) y ejecutar desde cualquier ubicación sin necesidad de .NET SDK.

## Ejecutar

Existen tres formas de ejecutar MPPReader:

### Opción 1: Con `dotnet run` (requiere .NET SDK)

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

### Opción 2: Ejecutable .exe (sin SDK requerido)

Después de compilar con `dotnet publish`, el .exe se puede ejecutar desde PowerShell:

```powershell
& "C:\OESIA\Tools\MppReader\MppReaderTest.exe" "C:\Temp\Proyecto.mpp"
```

Con carpeta de salida:

```powershell
& "C:\OESIA\Tools\MppReader\MppReaderTest.exe" "C:\Temp\Proyecto.mpp" "C:\Temp\Resultado MPP"
```

Con opciones:

```powershell
& "C:\OESIA\Tools\MppReader\MppReaderTest.exe" `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Resultado MPP" `
  --txt --all
```

**Nota:** Las comillas alrededor de la ruta del .exe son necesarias si contiene espacios. Las comillas son necesarias en las rutas cuando éstas contienen espacios.

### Opción 3: Script PowerShell (recomendado)

Crear un script `run-mppreader.ps1` en la carpeta `MPPReader` (ver sección [Script PowerShell opcional](#script-powershell-opcional)) permite ejecutar de forma más limpia:

```powershell
.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp" -OutputDirectory "C:\Temp\Resultado" -All
```



### Parámetros y opciones

| Parámetro u opción | Obligatorio | Descripción |
|---|---:|---|
| `"<ruta .mpp>"` | Sí | Ruta del fichero Microsoft Project que se va a leer. Debe tener extensión `.mpp`. |
| `"<carpeta de salida>"` | No | Carpeta donde se escribirán los informes. Por defecto: `.\output` |
| `--txt` | No | Genera también el informe de texto: `<nombre>.txt`. |
| `--csv` | No | Genera también el CSV de campos personalizados: `<nombre>.custom-fields.csv`. |
| `--all` | No | Genera los tres ficheros: `.txt`, `.json`, `.custom-fields.csv` (y `.dynamic-fields.csv` si no es `--no-dynamic`). |
| `--no-dynamic` | No | Desactiva el volcado diagnóstico de todos los campos dinámicos. |
| `--dynamic-json` | No | Incluye los valores del volcado dinámico dentro del JSON. Puede generar un JSON muy grande. |

**Por defecto, solo se genera el JSON** (con el nombre del fichero `.mpp`). El informe de texto y el CSV de campos personalizados son opcionales: usa `--txt` y `--csv`, o `--all` para los tres.

El volcado dinámico está activado por defecto. Sin `--dynamic-json`, sus valores se escriben en `dynamic-fields.csv`, mientras que el JSON contiene estadísticas del volcado.

**Nombre de salida**: derivado automáticamente del nombre del fichero `.mpp` (ej: `Proyecto Ejemplo.mpp` → `Proyecto Ejemplo.json`).

### Ejemplos

**Con `dotnet run`:**

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- "C:\Temp\Proyecto.mpp"
# Genera: Proyecto.json
```

```powershell
dotnet run --project .\MppReaderTest\MppReaderTest.csproj -- `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Informes" `
  --txt
# Genera: Proyecto.txt y Proyecto.json
```

**Con .exe (sin SDK):**

```powershell
& "C:\OESIA\Tools\MppReader\MppReaderTest.exe" "C:\Temp\Proyecto.mpp"
# Genera: Proyecto.json
```

```powershell
& "C:\OESIA\Tools\MppReader\MppReaderTest.exe" `
  "C:\Temp\Proyecto.mpp" `
  "C:\Temp\Informes" `
  --all
# Genera: Proyecto.txt, Proyecto.json, Proyecto.custom-fields.csv
```

**Con script:**

```powershell
.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp"
# Genera: Proyecto.json

.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp" -All
# Genera los tres ficheros
```

## Script PowerShell opcional

Si se guarda el siguiente script como `MPPReader/run-mppreader.ps1`, permite ejecutar el lector pasando sus parámetros:

```powershell
param(
    [Parameter(Mandatory = $true)]
    [string]$MppPath,

    [string]$OutputDirectory,

    [switch]$Txt,

    [switch]$Csv,

    [switch]$All,

    [switch]$NoDynamic,

    [switch]$DynamicJson
)

$project = Join-Path $PSScriptRoot 'MppReaderTest\MppReaderTest.csproj'
$arguments = @('--project', $project, '--', $MppPath)

if ($OutputDirectory) {
    $arguments += $OutputDirectory
}

if ($Txt) {
    $arguments += '--txt'
}

if ($Csv) {
    $arguments += '--csv'
}

if ($All) {
    $arguments += '--all'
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
# Solo JSON

.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp" -OutputDirectory "C:\Temp\Informes" -All
# Los tres ficheros

.\run-mppreader.ps1 -MppPath "C:\Temp\Proyecto.mpp" -All -NoDynamic
# CSV y TXT sin volcado dinámico
```

## Ficheros generados

**Por defecto:** `<nombre>.json`

**Con opciones:**
- `<nombre>.txt` — informe de texto (con `--txt` o `--all`)
- `<nombre>.json` — informe estructurado siempre
- `<nombre>.custom-fields.csv` — valores de campos personalizados (con `--csv` o `--all`)
- `<nombre>.dynamic-fields.csv` — valores del volcado dinámico (con `--csv` o `--all`, si no es `--no-dynamic`)

Donde `<nombre>` es el nombre del fichero `.mpp` sin extensión (ej: `Proyecto Ejemplo.mpp` → `Proyecto Ejemplo.json`).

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
