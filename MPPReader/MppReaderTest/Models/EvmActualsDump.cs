namespace MppReaderTest.Models;

/// <summary>Output of the --evm-actuals mode (&lt;name&gt;.evm-actuals.json): accumulated actual cost per leaf task at the cutoff date. Serialized with camelCase names.</summary>
public sealed class EvmActualsDump
{
    public int SchemaVersion { get; set; } = 1;
    public string MppFile { get; set; } = "";
    public string GeneratedAt { get; set; } = "";
    /// <summary>Cutoff date (yyyy-MM-dd) used for the opening balance.</summary>
    public string CutoffDate { get; set; } = "";
    /// <summary>"cli" (--cutoff), "statusDate" (ProjectProperties.StatusDate) or "default".</summary>
    public string CutoffSource { get; set; } = "";
    public string? StatusDate { get; set; }
    public EvmActualsControlsDump Controls { get; set; } = new();
    public EvmActualsWorkCheckDump WorkCheck { get; set; } = new();
    public List<EvmActualsTaskDump> Tasks { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
}

public sealed class EvmActualsTotalsDump
{
    public double ActualCost { get; set; }
    public double Acwp { get; set; }
    public double Bcwp { get; set; }
    public double Bcws { get; set; }
    /// <summary>Hours.</summary>
    public double Work { get; set; }
    /// <summary>Hours.</summary>
    public double ActualWork { get; set; }
}

public sealed class EvmActualsControlsDump
{
    /// <summary>Sum over the leaf tasks.</summary>
    public EvmActualsTotalsDump LeafTasks { get; set; } = new();
    /// <summary>Values of the project summary task (ID 0); null when it does not exist.</summary>
    public EvmActualsTotalsDump? ProjectSummary { get; set; }
}

public sealed class EvmActualsWorkCheckDump
{
    /// <summary>Leaf tasks with |WorkGap| &gt; 0.5 h.</summary>
    public int TasksWithGap { get; set; }
    public double SumAbsWorkGap { get; set; }
    /// <summary>Tasks with ActualWork &gt; 0 and (PercentComplete = 0, or PercentComplete = 100 and ActualWork &lt; Work).</summary>
    public int InconsistentTasks { get; set; }
}

public sealed class EvmActualsTaskDump
{
    public int? UniqueId { get; set; }
    public int? Id { get; set; }
    public string? Wbs { get; set; }
    public string? Name { get; set; }
    public string? Start { get; set; }
    public string? Finish { get; set; }
    public string? ActualStart { get; set; }
    public string? ActualFinish { get; set; }
    public double PercentComplete { get; set; }
    public double PercentWorkComplete { get; set; }
    public double PhysicalPercentComplete { get; set; }
    /// <summary>Hours.</summary>
    public double Work { get; set; }
    /// <summary>Hours.</summary>
    public double ActualWork { get; set; }
    /// <summary>Work * PercentComplete / 100.</summary>
    public double ExpectedActualWork { get; set; }
    /// <summary>ActualWork - ExpectedActualWork.</summary>
    public double WorkGap { get; set; }
    public double Cost { get; set; }
    public double ActualCost { get; set; }
    public double Acwp { get; set; }
    public double Bcwp { get; set; }
    public double Bcws { get; set; }
    public double ActualLaborCost { get; set; }
    public double ActualMaterialCost { get; set; }
    public double ActualCostResourceCost { get; set; }
    /// <summary>ActualCost - sum of the assignments' actual cost.</summary>
    public double ActualFixedCost { get; set; }
    public List<EvmActualsAssignmentDump> Assignments { get; set; } = new();
}

public sealed class EvmActualsAssignmentDump
{
    public int? ResourceUniqueId { get; set; }
    public string? ResourceName { get; set; }
    /// <summary>"Work", "Material" or "Cost".</summary>
    public string? ResourceType { get; set; }
    /// <summary>Hours.</summary>
    public double Work { get; set; }
    /// <summary>Hours.</summary>
    public double ActualWork { get; set; }
    public double Cost { get; set; }
    public double ActualCost { get; set; }
}
