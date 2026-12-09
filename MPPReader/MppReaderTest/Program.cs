using System.Text;
using MppReaderTest;
using MppReaderTest.Models;

const int ExitOk = 0;
const int ExitBadArguments = 1;
const int ExitFileNotFound = 2;
const int ExitReadError = 3;
const int ExitOutputError = 4;
const int ExitUnexpected = 5;

Console.OutputEncoding = Encoding.UTF8;

try
{
    var positional = args.Where(a => !a.StartsWith("--", StringComparison.Ordinal)).ToList();
    var flags = new HashSet<string>(args.Where(a => a.StartsWith("--", StringComparison.Ordinal)), StringComparer.OrdinalIgnoreCase);
    var unknownFlags = flags.Where(f => f is not ("--no-dynamic" or "--dynamic-json" or "--txt" or "--csv" or "--all" or "--debug-splits" or "--help")).ToList();

    if (flags.Contains("--help") || positional.Count == 0 || positional.Count > 2 || unknownFlags.Count > 0)
    {
        if (unknownFlags.Count > 0)
        {
            Console.Error.WriteLine($"Opción desconocida: {string.Join(", ", unknownFlags)}");
            return ExitBadArguments;
        }
        PrintUsage();
        return flags.Contains("--help") && positional.Count == 0 && unknownFlags.Count == 0 ? ExitOk : ExitBadArguments;
    }

    var mppPath = Path.GetFullPath(positional[0]);
    var outputDir = Path.GetFullPath(positional.Count > 1 ? positional[1] : Path.Combine(Environment.CurrentDirectory, "output"));
    var dynamicDump = !flags.Contains("--no-dynamic");
    var dynamicInJson = dynamicDump && flags.Contains("--dynamic-json");
    var debugSplits = flags.Contains("--debug-splits");
    
    // Determinar qué ficheros generar: por defecto solo JSON
    bool generateTxt = flags.Contains("--txt") || flags.Contains("--all");
    bool generateCsv = flags.Contains("--csv") || flags.Contains("--all");
    bool generateDynCsv = dynamicDump && (flags.Contains("--csv") || flags.Contains("--all"));

    // Derivar nombre de salida del nombre del MPP (sin extensión)
    var mppFileName = Path.GetFileNameWithoutExtension(mppPath);  // ej: "Test Importacion"
    var baseName = mppFileName;

    Console.WriteLine($"Leyendo '{mppPath}' con MPXJ.Net {ProjectInspector.MpxjVersion()}...");
    var read = MppProjectReader.Read(mppPath);
    switch (read.Failure)
    {
        case ReadFailureKind.InvalidArguments:
            Console.Error.WriteLine($"ERROR: {read.Message}");
            PrintUsage();
            return ExitBadArguments;
        case ReadFailureKind.FileNotFound:
            Console.Error.WriteLine($"ERROR: {read.Message}");
            return ExitFileNotFound;
        case ReadFailureKind.ReadError:
            Console.Error.WriteLine($"ERROR: {read.Message}");
            return ExitReadError;
    }

    ProjectDump dump;
    try
    {
        dump = new ProjectInspector(read.Project!, mppPath, read.ReaderName, dynamicDump, debugSplits).Inspect();
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine($"ERROR: fallo inesperado analizando el proyecto leído: {ex}");
        return ExitUnexpected;
    }

    var txtPath = generateTxt ? Path.Combine(outputDir, $"{baseName}.txt") : null;
    var jsonPath = Path.Combine(outputDir, $"{baseName}.json");
    var csvPath = generateCsv ? Path.Combine(outputDir, $"{baseName}.custom-fields.csv") : null;
    var dynCsvPath = generateDynCsv ? Path.Combine(outputDir, $"{baseName}.dynamic-fields.csv") : null;

    try
    {
        Directory.CreateDirectory(outputDir);
        dump.DynamicFields.ValuesIncludedInJson = dynamicInJson;
        
        // Generar informe: texto a archivo si se solicita, siempre a consola
        // ConsoleReportWriter.Write requiere TeeWriter, así que si no queremos archivo, 
        // creamos un TeeWriter que descarta la salida a archivo
        if (generateTxt && txtPath != null)
        {
            if (File.Exists(txtPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {txtPath}");
            using (var tee = new TeeWriter(txtPath))
            {
                ConsoleReportWriter.Write(dump, tee);
            }
        }
        else
        {
            // Crear un TeeWriter que solo va a consola (descarta archivo con un StreamWriter null)
            using (var nullStream = new StreamWriter(System.IO.Stream.Null, System.Text.Encoding.UTF8))
            {
                // TeeWriter no puede crearse sin un archivo; usamos un enfoque: 
                // Creamos un TeeWriter temporal a un archivo temporal que luego borramos
                var tempTxt = Path.Combine(outputDir, ".temp-console.txt");
                using (var tee = new TeeWriter(tempTxt))
                {
                    ConsoleReportWriter.Write(dump, tee);
                }
                // Borrar el archivo temporal si se creó
                try { File.Delete(tempTxt); } catch { }
            }
        }
        
        // Generar fichero CSV de campos personalizados si se solicita
        if (generateCsv && csvPath != null)
        {
            if (File.Exists(csvPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {csvPath}");
            CsvCustomFieldsWriter.Write(dump.CustomFieldValues, csvPath);
        }
        
        // Generar fichero CSV dinámico si se solicita
        if (generateDynCsv && dynCsvPath != null)
        {
            if (File.Exists(dynCsvPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {dynCsvPath}");
            CsvCustomFieldsWriter.WriteDynamic(dump.DynamicFieldValues, dynCsvPath);
        }
        
        // Generar JSON (siempre)
        if (File.Exists(jsonPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {jsonPath}");
        // Individual dynamic values can reach hundreds of thousands of rows; by default they only go to the CSV.
        if (!dynamicInJson) dump.DynamicFieldValues = new List<DynamicFieldValueDump>();
        JsonReportWriter.Write(dump, jsonPath);
    }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or System.Security.SecurityException or ArgumentException)
    {
        Console.Error.WriteLine($"ERROR generando los ficheros de salida en '{outputDir}': {ex.GetType().Name}: {ex.Message}");
        return ExitOutputError;
    }

    Console.WriteLine();
    Console.WriteLine("=== OUTPUT FILES ===");
    if (generateTxt && txtPath != null) Console.WriteLine($"  {txtPath}");
    Console.WriteLine($"  {jsonPath}");
    if (generateCsv && csvPath != null) Console.WriteLine($"  {csvPath}");
    if (generateDynCsv && dynCsvPath != null) Console.WriteLine($"  {dynCsvPath}");
    return ExitOk;
}
catch (Exception ex)
{
    Console.Error.WriteLine($"ERROR inesperado: {ex}");
    return ExitUnexpected;
}

static void PrintUsage()
{
    Console.WriteLine("Uso:");
    Console.WriteLine("  dotnet run -- \"<ruta al fichero .mpp>\" [\"<carpeta de salida>\"] [--txt] [--csv] [--all] [--no-dynamic] [--dynamic-json]");
    Console.WriteLine();
    Console.WriteLine("Parámetros posicionales:");
    Console.WriteLine("  <ruta al fichero .mpp>  Ruta completa o relativa al fichero .mpp a leer.");
    Console.WriteLine("  <carpeta de salida>     Opcional. Carpeta donde guardar los ficheros. Por defecto: .\\output");
    Console.WriteLine();
    Console.WriteLine("Opciones de salida (por defecto solo genera JSON):");
    Console.WriteLine("  --txt                   Genera también el informe de texto: <nombre>.txt");
    Console.WriteLine("  --csv                   Genera también CSV de campos personalizados: <nombre>.custom-fields.csv");
    Console.WriteLine("  --all                   Genera los tres ficheros: .txt, .json, .custom-fields.csv (y .dynamic-fields.csv si no es --no-dynamic)");
    Console.WriteLine();
    Console.WriteLine("Opciones de volcado dinámico:");
    Console.WriteLine("  --no-dynamic            Desactiva el volcado diagnóstico de todos los FieldType (acelera la ejecución).");
    Console.WriteLine("  --dynamic-json          Incluye cada valor del volcado dinámico en el JSON (puede generar ficheros de cientos de MB).");
    Console.WriteLine();
    Console.WriteLine("El nombre de salida se deriva del nombre del fichero .mpp (ej: 'Test Importacion.mpp' → 'Test Importacion.json').");
    Console.WriteLine("Códigos de salida: 0 OK, 1 argumentos, 2 fichero no encontrado, 3 error de lectura MPP, 4 error de salida, 5 inesperado.");
}
