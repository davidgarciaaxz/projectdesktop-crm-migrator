namespace MppReaderTest.Models;

/// <summary>Output of the --evm-baseline mode (&lt;name&gt;.evm-baseline.json): earned value baseline per task and month. Serialized with camelCase names.</summary>
public sealed class EvmBaselineDump
{
    public int SchemaVersion { get; set; } = 1;
    public string SourceFile { get; set; } = "";
    public string? ProjectName { get; set; }
    public string GeneratedAt { get; set; } = "";
    public List<EvmBaselineInventoryDump> Baselines { get; set; } = new();
    public EvmBaselineSelectionDump? EvBaseline { get; set; }
    public EvmBaselineControlsDump Controls { get; set; } = new();
    public List<EvmTaskDump> Tasks { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
}

public sealed class EvmBaselineInventoryDump
{
    public int Number { get; set; }
    public string? SavedOn { get; set; }
    /// <summary>Leaf tasks with baseline cost or work &gt; 0.</summary>
    public int LeafTasks { get; set; }
    /// <summary>Assignments with baseline cost or work &gt; 0.</summary>
    public int Assignments { get; set; }
    /// <summary>Sum of the baseline cost of the leaf tasks (control D).</summary>
    public double TotalCost { get; set; }
}

public sealed class EvmBaselineSelectionDump
{
    public int Number { get; set; }
    /// <summary>"latestWithData" or "override".</summary>
    public string Selection { get; set; } = "";
    public string? SavedOn { get; set; }
}

public sealed class EvmBaselineControlsDump
{
    /// <summary>A: baseline cost of the project summary task (ID 0).</summary>
    public double? ProjectSummaryCost { get; set; }
    /// <summary>D: sum of the baseline cost of the leaf tasks.</summary>
    public double LeafTasksCost { get; set; }
    /// <summary>B: sum of the baseline cost of all assignments.</summary>
    public double AssignmentsCost { get; set; }
    /// <summary>Sum of the baseline fixed cost of the exported tasks.</summary>
    public double FixedCost { get; set; }
    /// <summary>Sum of the residual cost of the exported tasks.</summary>
    public double ResidualCost { get; set; }
    /// <summary>Sum of the monthly total cost of all exported tasks.</summary>
    public double MonthsTotal { get; set; }
}

public sealed class EvmTaskDump
{
    public int? TaskUniqueId { get; set; }
    public int? TaskId { get; set; }
    public string? OutlineNumber { get; set; }
    public string? Wbs { get; set; }
    public string? Name { get; set; }
    public string? BaselineStart { get; set; }
    public string? BaselineFinish { get; set; }
    /// <summary>Baseline cost of the task (budget at completion).</summary>
    public double Bac { get; set; }
    /// <summary>Baseline work of the task in hours.</summary>
    public double BaselineWork { get; set; }
    public double BaselineFixedCost { get; set; }
    /// <summary>"Start", "End" or "Prorated" (current accrual of the task).</summary>
    public string FixedCostAccrual { get; set; } = "Prorated";
    public double AssignmentsCost { get; set; }
    /// <summary>Bac - AssignmentsCost - BaselineFixedCost.</summary>
    public double ResidualCost { get; set; }
    public List<EvmAssignmentDump> Assignments { get; set; } = new();
    public List<EvmTaskMonthDump> Months { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
}

public sealed class EvmAssignmentDump
{
    public int? ResourceUniqueId { get; set; }
    public string? ResourceName { get; set; }
    /// <summary>"Work", "Material" or "Cost".</summary>
    public string? ResourceType { get; set; }
    public string? WorkContour { get; set; }
    public double BaselineCost { get; set; }
    /// <summary>Hours; only for Work resources.</summary>
    public double? BaselineWork { get; set; }
    /// <summary>Only for Material resources.</summary>
    public double? BaselineQuantity { get; set; }
    public List<EvmAssignmentMonthDump> Months { get; set; } = new();
}

public sealed class EvmAssignmentMonthDump
{
    public string Period { get; set; } = "";
    public double Cost { get; set; }
    public double Work { get; set; }
}

public sealed class EvmTaskMonthDump
{
    public string Period { get; set; } = "";
    public double AssignmentsCost { get; set; }
    public double FixedCost { get; set; }
    public double ResidualCost { get; set; }
    public double TotalCost { get; set; }
    public double Work { get; set; }
}
