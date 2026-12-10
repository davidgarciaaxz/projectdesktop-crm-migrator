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
    // "--baseline N" / "--baseline=N" carries a value, so it is extracted before splitting positional arguments and flags.
    int? baselineNumber = null;
    int? evBaselineNumber = null;
    DateTime? cutoffDate = null;
    var cleanArgs = new List<string>();
    for (var i = 0; i < args.Length; i++)
    {
        var arg = args[i];
        string? value = null;
        var optionName = "--baseline";
        if (arg.Equals("--cutoff", StringComparison.OrdinalIgnoreCase) || arg.StartsWith("--cutoff=", StringComparison.OrdinalIgnoreCase))
        {
            var text = arg.Length > "--cutoff".Length ? arg["--cutoff=".Length..] : (i + 1 < args.Length ? args[++i] : "");
            if (!DateTime.TryParseExact(text, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var parsedCutoff))
            {
                Console.Error.WriteLine($"ERROR: --cutoff requiere una fecha con formato yyyy-MM-dd (recibido '{text}').");
                return ExitBadArguments;
            }
            cutoffDate = parsedCutoff;
            continue;
        }
        if (arg.Equals("--baseline", StringComparison.OrdinalIgnoreCase))
        {
            value = i + 1 < args.Length ? args[++i] : "";
        }
        else if (arg.StartsWith("--baseline=", StringComparison.OrdinalIgnoreCase))
        {
            value = arg["--baseline=".Length..];
        }
        else if (arg.Equals("--evbaseline", StringComparison.OrdinalIgnoreCase))
        {
            optionName = "--evbaseline";
            value = i + 1 < args.Length ? args[++i] : "";
        }
        else if (arg.StartsWith("--evbaseline=", StringComparison.OrdinalIgnoreCase))
        {
            optionName = "--evbaseline";
            value = arg["--evbaseline=".Length..];
        }
        else
        {
            cleanArgs.Add(arg);
            continue;
        }

        if (!int.TryParse(value, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var parsed) || parsed > 10)
        {
            Console.Error.WriteLine($"ERROR: {optionName} requiere un número entre 0 y 10 (recibido '{value}').");
            return ExitBadArguments;
        }
        if (optionName == "--evbaseline") evBaselineNumber = parsed;
        else baselineNumber = parsed;
    }

    var positional = cleanArgs.Where(a => !a.StartsWith("--", StringComparison.Ordinal)).ToList();
    var flags = new HashSet<string>(cleanArgs.Where(a => a.StartsWith("--", StringComparison.Ordinal)), StringComparer.OrdinalIgnoreCase);
    var unknownFlags = flags.Where(f => f is not ("--no-dynamic" or "--dynamic-json" or "--txt" or "--csv" or "--all" or "--debug-splits" or "--baseline-probe" or "--evm-baseline" or "--evm-actuals" or "--help")).ToList();
    var baselineProbe = flags.Contains("--baseline-probe");
    var evmBaseline = flags.Contains("--evm-baseline");
    var evmActuals = flags.Contains("--evm-actuals");
    if (cutoffDate.HasValue && !evmActuals)
    {
        Console.Error.WriteLine("ERROR: --cutoff solo se puede usar junto con --evm-actuals.");
        return ExitBadArguments;
    }
    if (evmActuals && (baselineProbe || evmBaseline))
    {
        Console.Error.WriteLine("ERROR: --evm-actuals no se puede combinar con --baseline-probe ni con --evm-baseline.");
        return ExitBadArguments;
    }
    if (baselineNumber.HasValue && !baselineProbe)
    {
        Console.Error.WriteLine("ERROR: --baseline solo se puede usar junto con --baseline-probe.");
        return ExitBadArguments;
    }
    if (evBaselineNumber.HasValue && !evmBaseline)
    {
        Console.Error.WriteLine("ERROR: --evbaseline solo se puede usar junto con --evm-baseline.");
        return ExitBadArguments;
    }
    if (baselineProbe && evmBaseline)
    {
        Console.Error.WriteLine("ERROR: --baseline-probe y --evm-baseline no se pueden combinar.");
        return ExitBadArguments;
    }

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

    if (baselineProbe)
    {
        BaselineProbeDump probe;
        try
        {
            probe = new ProjectInspector(read.Project!, mppPath, read.ReaderName, false).RunBaselineProbe(mppPath, baselineNumber);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"ERROR: fallo inesperado en --baseline-probe: {ex}");
            return ExitUnexpected;
        }

        var probePath = Path.Combine(outputDir, $"{baseName}.baseline-probe.json");
        try
        {
            Directory.CreateDirectory(outputDir);
            if (File.Exists(probePath)) Console.WriteLine($"[Aviso] Sobrescribiendo {probePath}");
            ProjectInspector.WriteBaselineProbe(probe, probePath);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or System.Security.SecurityException or ArgumentException)
        {
            Console.Error.WriteLine($"ERROR generando los ficheros de salida en '{outputDir}': {ex.GetType().Name}: {ex.Message}");
            return ExitOutputError;
        }

        ProjectInspector.PrintBaselineProbe(probe, probePath);
        return ExitOk;
    }

    if (evmBaseline)
    {
        EvmBaselineDump evm;
        try
        {
            evm = new ProjectInspector(read.Project!, mppPath, read.ReaderName, false).RunEvmBaseline(mppPath, evBaselineNumber);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"ERROR: fallo inesperado en --evm-baseline: {ex}");
            return ExitUnexpected;
        }

        if (evm.EvBaseline == null)
        {
            ProjectInspector.PrintEvmBaseline(evm, "");
            return ExitOk;
        }

        var evmPath = Path.Combine(outputDir, $"{baseName}.evm-baseline.json");
        try
        {
            Directory.CreateDirectory(outputDir);
            if (File.Exists(evmPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {evmPath}");
            ProjectInspector.WriteEvmBaseline(evm, evmPath);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or System.Security.SecurityException or ArgumentException)
        {
            Console.Error.WriteLine($"ERROR generando los ficheros de salida en '{outputDir}': {ex.GetType().Name}: {ex.Message}");
            return ExitOutputError;
        }

        ProjectInspector.PrintEvmBaseline(evm, evmPath);
        return ExitOk;
    }

    if (evmActuals)
    {
        EvmActualsDump actuals;
        try
        {
            actuals = new ProjectInspector(read.Project!, mppPath, read.ReaderName, false).RunEvmActuals(mppPath, cutoffDate);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"ERROR: fallo inesperado en --evm-actuals: {ex}");
            return ExitUnexpected;
        }

        var actualsPath = Path.Combine(outputDir, $"{baseName}.evm-actuals.json");
        try
        {
            Directory.CreateDirectory(outputDir);
            if (File.Exists(actualsPath)) Console.WriteLine($"[Aviso] Sobrescribiendo {actualsPath}");
            ProjectInspector.WriteEvmActuals(actuals, actualsPath);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or System.Security.SecurityException or ArgumentException)
        {
            Console.Error.WriteLine($"ERROR generando los ficheros de salida en '{outputDir}': {ex.GetType().Name}: {ex.Message}");
            return ExitOutputError;
        }

        ProjectInspector.PrintEvmActuals(actuals, actualsPath);
        return ExitOk;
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
    Console.WriteLine("Modo diagnóstico de líneas base:");
    Console.WriteLine("  dotnet run -- \"<ruta .mpp>\" \"<carpeta de salida>\" --baseline-probe [--baseline N]");
    Console.WriteLine("  --baseline-probe        Inventario de líneas base 0-10 y reparto mensual de la elegida: <nombre>.baseline-probe.json. No genera el resto de salidas.");
    Console.WriteLine("  --baseline N            Usa la línea base N (0-10). Sin esta opción: la de fecha de guardado más reciente con datos.");
    Console.WriteLine();
    Console.WriteLine("Modo línea base del valor ganado (EVM):");
    Console.WriteLine("  dotnet run -- \"<ruta .mpp>\" \"<carpeta de salida>\" --evm-baseline [--evbaseline N]");
    Console.WriteLine("  --evm-baseline          Exporta la línea base por tarea hoja y mes: <nombre>.evm-baseline.json. No genera el resto de salidas.");
    Console.WriteLine("  --evbaseline N          Usa la línea base N (0-10); si no tiene datos, avisa y no genera fichero. Sin esta opción: la de número más alto con datos.");
    Console.WriteLine();
    Console.WriteLine("Modo coste real acumulado del valor ganado (EVM):");
    Console.WriteLine("  dotnet run -- \"<ruta .mpp>\" \"<carpeta de salida>\" --evm-actuals [--cutoff yyyy-MM-dd]");
    Console.WriteLine("  --evm-actuals           Exporta el coste real por tarea hoja a la fecha de corte y comprueba el trabajo real: <nombre>.evm-actuals.json. No genera el resto de salidas.");
    Console.WriteLine("  --cutoff yyyy-MM-dd     Fecha de corte. Sin esta opción: StatusDate del MPP; si no existe, 2026-10-31.");
    Console.WriteLine();
    Console.WriteLine("El nombre de salida se deriva del nombre del fichero .mpp (ej: 'Test Importacion.mpp' → 'Test Importacion.json').");
    Console.WriteLine("Códigos de salida: 0 OK, 1 argumentos, 2 fichero no encontrado, 3 error de lectura MPP, 4 error de salida, 5 inesperado.");
}
