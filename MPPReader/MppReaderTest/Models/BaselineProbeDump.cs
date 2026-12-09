namespace MppReaderTest.Models;

/// <summary>Output of the --baseline-probe diagnostic mode (baseline-probe.json). Serialized with camelCase names.</summary>
public sealed class BaselineProbeDump
{
    public string File { get; set; } = "";
    public List<BaselineInventoryDump> Baselines { get; set; } = new();
    public BaselineChosenDump? Chosen { get; set; }
    public BaselineControlsDump Controls { get; set; } = new();
    public List<BaselineMonthDump> MonthlyTotals { get; set; } = new();
    public List<BaselineAssignmentDump> Assignments { get; set; } = new();
    /// <summary>Control D: sum of the chosen baseline cost of the leaf tasks (no summary tasks, no project summary task).</summary>
    public double? ControlD { get; set; }
    /// <summary>Leaf tasks with baseline cost &gt; 0 and no current assignment.</summary>
    public int LeafWithoutAssignmentsCount { get; set; }
    /// <summary>Sum of the baseline cost of the leaf tasks with baseline cost &gt; 0 and no current assignment.</summary>
    public double LeafWithoutAssignmentsLB { get; set; }
    /// <summary>Leaf tasks with |taskLB - asgLB| &gt;= 1 and summary tasks with |ownLB| &gt;= 1.</summary>
    public List<BaselineTaskGapDump> TaskGaps { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
}

public sealed class BaselineTaskGapDump
{
    /// <summary>"leaf" or "summary".</summary>
    public string Kind { get; set; } = "leaf";
    public int? TaskUid { get; set; }
    public string? Name { get; set; }
    /// <summary>Number of current assignments of the task.</summary>
    public int Assignments { get; set; }
    /// <summary>Baseline cost of the task.</summary>
    public double TaskLB { get; set; }
    /// <summary>Leaf tasks: sum of the baseline cost of the task's assignments (all of them).</summary>
    public double? AsgLB { get; set; }
    /// <summary>Leaf tasks: TaskLB - AsgLB.</summary>
    public double? Dif { get; set; }
    /// <summary>Baseline fixed cost of the task (Task.GetBaselineFixedCost(n)).</summary>
    public double? BaselineFixedCost { get; set; }
    /// <summary>Summary tasks: TaskLB minus the TaskLB of its direct children.</summary>
    public double? OwnLB { get; set; }
    public string? BaselineStart { get; set; }
    public string? BaselineFinish { get; set; }
}

public sealed class BaselineInventoryDump
{
    public int Number { get; set; }
    public string? SavedOn { get; set; }
    public int TasksWithData { get; set; }
    public int AssignmentsWithData { get; set; }
    public double? ProjectBaselineCost { get; set; }
}

public sealed class BaselineChosenDump
{
    public int Number { get; set; }
    /// <summary>"latestWithData" or "parameter".</summary>
    public string Reason { get; set; } = "";
    public string? SavedOn { get; set; }
}

public sealed class BaselineControlsDump
{
    /// <summary>Baseline cost of the project summary task (ID 0).</summary>
    public double? A { get; set; }
    /// <summary>Sum of the baseline cost of all assignments.</summary>
    public double B { get; set; }
    /// <summary>Sum of the monthly baseline cost distribution of all assignments.</summary>
    public double C { get; set; }
    public double? DiffAB { get; set; }
    public double? DiffABPct { get; set; }
    public double DiffBC { get; set; }
    public double? DiffBCPct { get; set; }
    public Dictionary<string, int> ByCostSource { get; set; } = new();
    public int Contoured { get; set; }
    public int Flat { get; set; }
    public List<BaselineTopDiffDump> TopDiffs { get; set; } = new();
}

public sealed class BaselineTopDiffDump
{
    public int? TaskUid { get; set; }
    public int? ResourceUid { get; set; }
    public string? ResourceType { get; set; }
    public string? WorkContour { get; set; }
    public string CostSource { get; set; } = "";
    public double BaselineCost { get; set; }
    public double MonthlyCost { get; set; }
    public double Diff { get; set; }
}

public sealed class BaselineMonthDump
{
    public string Month { get; set; } = "";
    public double Cost { get; set; }
    public double Work { get; set; }
}

public sealed class BaselineAssignmentDump
{
    public int? TaskUid { get; set; }
    public int? ResourceUid { get; set; }
    public string? ResourceType { get; set; }
    public string? WorkContour { get; set; }
    public string? Start { get; set; }
    public string? Finish { get; set; }
    public double Cost { get; set; }
    public double Work { get; set; }
    /// <summary>"timephased", "derivedFromWork" or "none".</summary>
    public string CostSource { get; set; } = "none";
    /// <summary>How the monthly data was obtained: "raw" (GetRawTimephasedBaseline*), "calculated" (GetTimephasedBaseline* by month) or "none".</summary>
    public string TimephasedMethod { get; set; } = "none";
    public List<BaselineMonthDump> Months { get; set; } = new();
}
