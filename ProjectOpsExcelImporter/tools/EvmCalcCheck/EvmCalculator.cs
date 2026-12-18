namespace EvmCalcCheck;

internal sealed record ProjectInfo(string Name, DateTime? OpeningDate, DateTime? IgnoreActualsUntil);

internal sealed record BaselineHeader(Guid Id, string Name, int? Number, int? MppNumber, int? Status);

internal sealed record TaskBaselineRecord(Guid Id, Guid? PoTaskId, int? MppUniqueId, string Name, decimal Bac);

internal sealed record PeriodRecord(Guid TaskBaselineId, DateOnly Month, decimal TotalCost, decimal Effort);

internal sealed record PoTask(Guid Id, string Subject, decimal? PercentComplete);

internal sealed record OpeningRecord(int? MppUniqueId, Guid? PoTaskId, decimal ActualCost, decimal ActualWork);

/// <summary>Quantity is msdyn_quantity; IsHourUnit tells whether msdyn_unit is an hour unit (only those count for hours).</summary>
internal sealed record ActualRecord(Guid? TaskId, decimal Amount, DateOnly Day, decimal Quantity, bool IsHourUnit);

/// <summary>Working-day rule used to prorate the cutoff month; Source is "project calendar" or "Monday-Friday".</summary>
internal sealed record WorkdayCalendar(Func<DateOnly, bool> IsWorkday, string Source);

internal sealed class TaskRow
{
    public Guid? TaskId { get; set; }
    public int? MppUniqueId { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool HasBaseline { get; set; }
    public decimal Bac { get; set; }
    public decimal Pv { get; set; }

    /// <summary>Percent complete 0-100 (axz_pmpercentcomplete).</summary>
    public decimal Percent { get; set; }

    public decimal AcOpening { get; set; }
    public decimal AcPo { get; set; }
    public decimal BaselineHours { get; set; }
    public decimal ActualHoursOpening { get; set; }
    public decimal ActualHoursPo { get; set; }
    public decimal ActualHours => ActualHoursOpening + ActualHoursPo;
    public decimal Ev => Bac * Percent / 100m;
    public decimal Ac => AcOpening + AcPo;
}

internal sealed class EvmResult
{
    public List<TaskRow> Rows { get; } = [];
    public List<string> Warnings { get; } = [];
    public int BaselineTaskCount { get; set; }
    public int TasksWithOpening { get; set; }
    public int PoActualsNonHour { get; set; }
    public int CutoffMonthWorkdaysElapsed { get; set; }
    public int CutoffMonthWorkdaysTotal { get; set; }
    public decimal PoActualsNonHourAmount { get; set; }

    /// <summary>Sum of axz_effort of all the periods of the baseline (including periods whose task baseline is not in the list).</summary>
    public decimal BacHours { get; set; }

    public decimal AcHoursOpening => Rows.Sum(r => r.ActualHoursOpening);
    public decimal AcHoursPo => Rows.Sum(r => r.ActualHoursPo);
    public decimal AcHours => AcHoursOpening + AcHoursPo;
    public decimal? PctHours => Div(AcHours, BacHours);
    public decimal? PctEv => Div(Ev, Bac);
    public decimal? PctDiffPoints => PctHours is { } h && PctEv is { } e ? (h - e) * 100m : null;
    public decimal Bac => Rows.Sum(r => r.Bac);
    public decimal Pv => Rows.Sum(r => r.Pv);
    public decimal Ev => Rows.Sum(r => r.Ev);
    public decimal AcOpening => Rows.Sum(r => r.AcOpening);
    public decimal AcPo => Rows.Sum(r => r.AcPo);
    public decimal Ac => AcOpening + AcPo;
    public decimal Sv => Ev - Pv;
    public decimal Cv => Ev - Ac;
    public decimal? Spi => Div(Ev, Pv);
    public decimal? Cpi => Div(Ev, Ac);
    public decimal? Eac => Cpi is { } cpi ? Div(Bac, cpi) : null;
    public decimal? Etc => Eac - Ac;
    public decimal? Vac => Bac - Eac;
    public decimal? Tcpi => Div(Bac - Ev, Bac - Ac);

    private static decimal? Div(decimal numerator, decimal divisor) => divisor == 0m ? null : numerator / divisor;
}

internal static class EvmCalculator
{
    public static EvmResult Calculate(
        DateOnly cutoff,
        IReadOnlyList<TaskBaselineRecord> baselineTasks,
        IReadOnlyList<PeriodRecord> periods,
        IReadOnlyList<PoTask> poTasks,
        IReadOnlyList<OpeningRecord> openings,
        IReadOnlyList<ActualRecord> actuals,
        Func<DateOnly, bool> isWorkday)
    {
        EvmResult result = new();
        Dictionary<Guid, PoTask> poById = poTasks.ToDictionary(t => t.Id);
        Dictionary<Guid, TaskRow> byTask = [];
        Dictionary<int, TaskRow> byMpp = [];
        DateOnly cutoffMonth = new(cutoff.Year, cutoff.Month, 1);

        // PV per baseline task: full months before the cutoff month + cutoff-month period prorated by working days (same rule as AvancePM).
        decimal fraction = CutoffMonthFraction(cutoffMonth, cutoff, isWorkday, out int elapsed, out int total);
        result.CutoffMonthWorkdaysElapsed = elapsed;
        result.CutoffMonthWorkdaysTotal = total;
        Dictionary<Guid, decimal> pvByBaselineTask = periods
            .Where(p => p.Month <= cutoffMonth)
            .GroupBy(p => p.TaskBaselineId)
            .ToDictionary(g => g.Key, g => g.Sum(p => p.TotalCost * (p.Month < cutoffMonth ? 1m : fraction)));

        Dictionary<Guid, decimal> hoursByBaselineTask = periods
            .GroupBy(p => p.TaskBaselineId)
            .ToDictionary(g => g.Key, g => g.Sum(p => p.Effort));
        result.BacHours = periods.Sum(p => p.Effort);

        foreach (TaskBaselineRecord bt in baselineTasks)
        {
            TaskRow row = new()
            {
                TaskId = bt.PoTaskId,
                MppUniqueId = bt.MppUniqueId,
                Name = bt.Name,
                HasBaseline = true,
                Bac = bt.Bac,
                Pv = pvByBaselineTask.GetValueOrDefault(bt.Id),
                BaselineHours = hoursByBaselineTask.GetValueOrDefault(bt.Id)
            };
            if (bt.PoTaskId is { } poId && poById.TryGetValue(poId, out PoTask? po))
            {
                row.Percent = po.PercentComplete ?? 0m;
                if (string.IsNullOrWhiteSpace(row.Name)) row.Name = po.Subject;
            }
            else
            {
                result.Warnings.Add($"Baseline task '{bt.Name}' (MPP {bt.MppUniqueId?.ToString() ?? "-"}) has no linked task in the project: percent complete = 0.");
            }
            result.Rows.Add(row);
            if (bt.PoTaskId is { } linked) byTask.TryAdd(linked, row);
            if (bt.MppUniqueId is { } uid) byMpp.TryAdd(uid, row);
        }
        result.BaselineTaskCount = baselineTasks.Count;
        decimal mappedHours = result.Rows.Sum(r => r.BaselineHours);
        if (mappedHours != result.BacHours)
        {
            result.Warnings.Add($"Baseline period hours not linked to a baseline task: {(result.BacHours - mappedHours).ToString("N2", System.Globalization.CultureInfo.GetCultureInfo("es-ES"))} (counted in BAC hours, not in the per-task CSV).");
        }

        HashSet<TaskRow> withOpening = [];
        foreach (OpeningRecord o in openings)
        {
            TaskRow? row = null;
            if (o.PoTaskId is { } poId) byTask.TryGetValue(poId, out row);
            if (row is null && o.MppUniqueId is { } uid) byMpp.TryGetValue(uid, out row);
            if (row is null)
            {
                string subject = o.PoTaskId is { } id && poById.TryGetValue(id, out PoTask? po) ? po.Subject : $"MPP {o.MppUniqueId}";
                row = new TaskRow { TaskId = o.PoTaskId, MppUniqueId = o.MppUniqueId, Name = subject };
                result.Rows.Add(row);
                if (o.PoTaskId is { } newTaskId) byTask.TryAdd(newTaskId, row);
                if (o.MppUniqueId is { } newUid) byMpp.TryAdd(newUid, row);
            }
            row.MppUniqueId ??= o.MppUniqueId;
            row.AcOpening += o.ActualCost;
            row.ActualHoursOpening += o.ActualWork;
            withOpening.Add(row);
        }
        result.TasksWithOpening = withOpening.Count;

        TaskRow? noTaskRow = null;
        foreach (ActualRecord a in actuals)
        {
            TaskRow? row = null;
            if (a.TaskId is { } taskId)
            {
                if (!byTask.TryGetValue(taskId, out row))
                {
                    string subject = poById.TryGetValue(taskId, out PoTask? po) ? po.Subject : taskId.ToString("D");
                    row = new TaskRow { TaskId = taskId, Name = subject };
                    result.Rows.Add(row);
                    byTask[taskId] = row;
                }
            }
            else
            {
                if (noTaskRow is null)
                {
                    noTaskRow = new TaskRow { Name = "(actuals without task)" };
                    result.Rows.Add(noTaskRow);
                    result.Warnings.Add("There are actuals without a task: they are included in AC under the row '(actuals without task)'.");
                }
                row = noTaskRow;
            }
            row.AcPo += a.Amount;
            if (a.IsHourUnit) row.ActualHoursPo += a.Quantity;
            else
            {
                result.PoActualsNonHour++;
                result.PoActualsNonHourAmount += a.Amount;
            }
        }
        return result;
    }

    /// <summary>Share of the cutoff month already elapsed, by working days of the whole month (month with no working days: 1 only when the cutoff is the last day).</summary>
    private static decimal CutoffMonthFraction(DateOnly monthStart, DateOnly cutoff, Func<DateOnly, bool> isWorkday, out int elapsed, out int total)
    {
        total = 0;
        elapsed = 0;
        int days = DateTime.DaysInMonth(monthStart.Year, monthStart.Month);
        for (int i = 0; i < days; i++)
        {
            DateOnly d = monthStart.AddDays(i);
            if (!isWorkday(d)) continue;
            total++;
            if (d <= cutoff) elapsed++;
        }
        if (total == 0) return cutoff >= monthStart.AddDays(days - 1) ? 1m : 0m;
        return (decimal)elapsed / total;
    }
}
