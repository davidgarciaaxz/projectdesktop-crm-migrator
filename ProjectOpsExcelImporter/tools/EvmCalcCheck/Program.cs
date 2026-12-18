using System.Globalization;
using System.Text;
using Microsoft.PowerPlatform.Dataverse.Client;

namespace EvmCalcCheck;

// Read-only EVM check: computes BAC, PV, EV, AC and indices at a cutoff date from data already loaded in Dataverse. Writes nothing to Dataverse.
internal static class Program
{
    private const int MaxConsoleWarnings = 20;
    private static readonly CultureInfo Es = CultureInfo.GetCultureInfo("es-ES");

    private sealed record Options(Guid ProjectId, DateOnly Cutoff, Guid? BaselineId, string CsvPath);

    private static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        if (!TryParse(args, out Options? options, out string? error))
        {
            Console.WriteLine($"ERROR: {error}");
            Console.WriteLine("Usage: EvmCalcCheck --project <guid> --cutoff yyyy-MM-dd [--baseline <guid>] [--csv <path>]");
            return 1;
        }

        string? conn = Environment.GetEnvironmentVariable("DATAVERSE_CONN");
        if (string.IsNullOrWhiteSpace(conn))
        {
            Console.WriteLine("ERROR: missing environment variable DATAVERSE_CONN.");
            return 1;
        }

        try
        {
            using ServiceClient client = new(conn);
            if (!client.IsReady)
            {
                Console.WriteLine($"ERROR: could not connect to Dataverse. LastError: {client.LastError}");
                Console.WriteLine($"LastException: {client.LastException}");
                return 1;
            }
            return Run(client, options!);
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ERROR: {ex.Message}");
            return 1;
        }
    }

    private static int Run(ServiceClient client, Options options)
    {
        DataverseReader reader = new(client);
        ProjectInfo project = reader.ReadProject(options.ProjectId);

        List<BaselineHeader> headers = reader.ReadHeaders(options.ProjectId);
        BaselineHeader? header = ChooseHeader(headers, options.ProjectId, options.BaselineId, out string how);
        if (header is null)
        {
            Console.WriteLine(how);
            return 1;
        }
        if (options.BaselineId is not null && !IsCurrentStatus(header.Status))
        {
            Console.WriteLine($"WARNING: baseline given with --baseline has status {StatusLabel(header.Status)}, not Completed or Approved.");
        }

        List<TaskBaselineRecord> baselineTasks = reader.ReadTaskBaselines(header.Id);
        List<PeriodRecord> periods = reader.ReadPeriods(header.Id);
        List<PoTask> poTasks = reader.ReadPoTasks(options.ProjectId);
        List<OpeningRecord> openings = reader.ReadOpeningBalances(options.ProjectId);
        (List<ActualRecord> actuals, int actualsRead) = reader.ReadActuals(options.ProjectId, options.Cutoff, project.IgnoreActualsUntil);

        WorkdayCalendar workdays = reader.ReadWorkdays(options.ProjectId, options.Cutoff);
        EvmResult result = EvmCalculator.Calculate(options.Cutoff, baselineTasks, periods, poTasks, openings, actuals, workdays.IsWorkday);
        List<string> warnings = [.. reader.Warnings, .. result.Warnings];

        Console.WriteLine($"Project: {project.Name} ({options.ProjectId:D})");
        Console.WriteLine($"Baseline: {header.Name} | id {header.Id:D} | number {header.Number?.ToString() ?? "-"} | MPP number {header.MppNumber?.ToString() ?? "-"} | status {StatusLabel(header.Status)}");
        Console.WriteLine($"Selection: {how}");
        Console.WriteLine($"Cutoff: {options.Cutoff:yyyy-MM-dd}");
        string cutoffMonth = options.Cutoff.ToString("yyyy-MM", CultureInfo.InvariantCulture);
        Console.WriteLine($"Cutoff month: {cutoffMonth}, working days {result.CutoffMonthWorkdaysElapsed} of {result.CutoffMonthWorkdaysTotal} ({workdays.Source})");
        Console.WriteLine($"Opening date: {project.OpeningDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "-"} | ignore actuals created until: "
            + (project.IgnoreActualsUntil?.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture) ?? "-"));
        Console.WriteLine();
        PrintTotals(result, actualsRead, actuals.Count, warnings.Count);
        PrintWarnings(warnings);

        WriteCsv(options.CsvPath, result.Rows);
        Console.WriteLine();
        Console.WriteLine($"CSV: {Path.GetFullPath(options.CsvPath)}");
        return 0;
    }

    private static bool IsCurrentStatus(int? status)
        => status is DataverseReader.BaselineStatusCompleted or DataverseReader.BaselineStatusApproved;

    private static string StatusLabel(int? status) => status switch
    {
        1 => "Creating (1)",
        DataverseReader.BaselineStatusCompleted => "Completed (2)",
        3 => "Failed (3)",
        DataverseReader.BaselineStatusApproved => "Approved (4)",
        5 => "Superseded (5)",
        null => "-",
        _ => $"Unknown ({status})"
    };

    private static BaselineHeader? ChooseHeader(List<BaselineHeader> headers, Guid projectId, Guid? explicitId, out string how)
    {
        if (explicitId is { } id)
        {
            BaselineHeader? match = headers.FirstOrDefault(h => h.Id == id);
            how = match is null ? $"ERROR: baseline {id:D} does not belong to the project." : "given with --baseline";
            return match;
        }

        List<BaselineHeader> current = headers.Where(h => IsCurrentStatus(h.Status)).ToList();
        if (current.Count == 0)
        {
            how = $"There is no current baseline (Completed or Approved) for project {projectId:D}";
            return null;
        }
        how = current.Count == 1 ? "the only current baseline" : $"highest baseline number among {current.Count} current baselines";
        return current.OrderByDescending(h => h.Number ?? -1).ThenByDescending(h => h.MppNumber ?? -1).First();
    }

    private static void PrintTotals(EvmResult r, int actualsRead, int actualsIncluded, int warningCount)
    {
        (string Label, string Value)[] lines =
        [
            ("BAC", Money(r.Bac)),
            ("PV", Money(r.Pv)),
            ("EV", Money(r.Ev)),
            ("AC", Money(r.Ac)),
            ("  opening balance", Money(r.AcOpening)),
            ("  PO actuals", Money(r.AcPo)),
            ("SV = EV - PV", Money(r.Sv)),
            ("CV = EV - AC", Money(r.Cv)),
            ("SPI", Ratio(r.Spi)),
            ("CPI", Ratio(r.Cpi)),
            ("EAC", Money(r.Eac)),
            ("ETC", Money(r.Etc)),
            ("VAC", Money(r.Vac)),
            ("TCPI", Ratio(r.Tcpi)),
            ("Baseline tasks", r.BaselineTaskCount.ToString(Es)),
            ("Tasks with opening bal.", r.TasksWithOpening.ToString(Es)),
            ("PO actuals read/included", $"{actualsRead.ToString(Es)} / {actualsIncluded.ToString(Es)}"),
            ("Warnings", warningCount.ToString(Es)),
            ("BAC hours", Hours(r.BacHours)),
            ("AC hours", Hours(r.AcHours)),
            ("  opening balance", Hours(r.AcHoursOpening)),
            ("  PO actuals", Hours(r.AcHoursPo)),
            ("% hours", Pct(r.PctHours)),
            ("% EV", Pct(r.PctEv)),
            ("% hours - % EV (pts)", Points(r.PctDiffPoints))
        ];
        foreach ((string label, string value) in lines) Console.WriteLine($"{label,-26}{value,18}");
        if (r.PoActualsNonHour > 0)
        {
            Console.WriteLine($"Hours note: {r.PoActualsNonHour.ToString(Es)} PO actuals (amount {Money(r.PoActualsNonHourAmount)}) have no hour unit and are not counted in AC hours.");
        }
    }

    private static void PrintWarnings(List<string> warnings)
    {
        if (warnings.Count == 0) return;
        Console.WriteLine();
        Console.WriteLine("Warnings:");
        foreach (string w in warnings.Take(MaxConsoleWarnings)) Console.WriteLine($"  - {w}");
        if (warnings.Count > MaxConsoleWarnings) Console.WriteLine($"  ... and {warnings.Count - MaxConsoleWarnings} more.");
    }

    private static void WriteCsv(string path, List<TaskRow> rows)
    {
        StringBuilder sb = new();
        sb.AppendLine("mppUniqueId;taskId;nombre;bac;pct;pv;ev;acOpening;acPo;ac;baselineHours;actualHours");
        IEnumerable<TaskRow> ordered = rows.OrderBy(r => r.MppUniqueId ?? int.MaxValue).ThenBy(r => r.Name, StringComparer.CurrentCultureIgnoreCase);
        foreach (TaskRow r in ordered)
        {
            string[] fields =
            [
                r.MppUniqueId?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
                r.TaskId?.ToString("D") ?? string.Empty,
                Escape(r.Name),
                Csv(r.Bac), Csv(r.Percent), Csv(r.Pv), Csv(r.Ev), Csv(r.AcOpening), Csv(r.AcPo), Csv(r.Ac), Csv(r.BaselineHours), Csv(r.ActualHours)
            ];
            sb.AppendLine(string.Join(';', fields));
        }
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
    }

    private static string Escape(string text)
        => text.IndexOfAny([';', '"', '\r', '\n']) >= 0 ? $"\"{text.Replace("\"", "\"\"")}\"" : text;

    private static string Csv(decimal value) => value.ToString("0.00", Es);
    private static string Money(decimal value) => value.ToString("N2", Es);
    private static string Money(decimal? value) => value is { } v ? Money(v) : "n/d";
    private static string Hours(decimal value) => value.ToString("N2", Es);
    private static string Pct(decimal? value) => value is { } v ? (v * 100m).ToString("N2", Es) + " %" : "n/d";
    private static string Points(decimal? value) => value is { } v ? v.ToString("N2", Es) : "n/d";
    private static string Ratio(decimal? value) => value is { } v ? v.ToString("N2", Es) : "n/d";

    private static bool TryParse(string[] args, out Options? options, out string? error)
    {
        options = null;
        error = null;
        Guid? project = null;
        DateOnly? cutoff = null;
        Guid? baseline = null;
        string? csv = null;
        for (int i = 0; i < args.Length; i++)
        {
            string name = args[i];
            if (i + 1 >= args.Length)
            {
                error = $"missing value for {name}.";
                return false;
            }
            string value = args[++i];
            switch (name)
            {
                case "--project" when Guid.TryParse(value, out Guid p): project = p; break;
                case "--baseline" when Guid.TryParse(value, out Guid b): baseline = b; break;
                case "--cutoff" when DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out DateOnly c): cutoff = c; break;
                case "--csv": csv = value; break;
                default:
                    error = $"invalid argument or value: {name} {value}";
                    return false;
            }
        }
        if (project is null || cutoff is null)
        {
            error = "--project <guid> and --cutoff yyyy-MM-dd are required.";
            return false;
        }
        options = new Options(project.Value, cutoff.Value, baseline, csv ?? $"evm-calc-{cutoff.Value:yyyy-MM-dd}.csv");
        return true;
    }
}
