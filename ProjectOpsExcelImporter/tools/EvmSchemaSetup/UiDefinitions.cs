namespace EvmSchemaSetup;

/// <summary>Form section. Columns = 1 or 2. If SubgridTable is set, the section holds one subgrid and Fields is ignored.</summary>
internal sealed record UiSection(string Name, int Columns, string[] Fields, string? SubgridTable = null, string? SubgridLookup = null);

internal sealed record UiTab(string Name, UiSection[] Sections);

/// <summary>Declarative UI definition of one existing table: default public view, quick find view and main form.</summary>
internal sealed record UiTable(
    string Name,
    string ViewName,
    string OrderColumn,
    bool OrderDescending,
    string[] ViewColumns,
    string[] SearchColumns,
    string[] HeaderFields,
    UiTab[] Tabs,
    string[]? ReadOnlyFields = null);

/// <summary>To cover another table, add a UiTable to All. Tables referenced by a subgrid must come before the table that hosts it.</summary>
internal static class UiDefinitions
{
    public static readonly UiTable[] All =
    {
        ReadOnlyExcept(SnapshotLine()),
        ReadOnlyExcept(Snapshot(), "axz_comment", "axz_eacmanual"),
        ReadOnlyExcept(OpeningBalance()),
        ReadOnlyExcept(TaskBaselinePeriod()),
        Threshold(),
        Closing() with { ReadOnlyFields = new[] { "axz_executedon", "axz_projectcount", "axz_okcount", "axz_skippedcount", "axz_errorcount", "axz_log" } }
    };

    /// <summary>Marks every field of the form (tabs and header, not subgrids) as read-only except the listed editable ones.</summary>
    private static UiTable ReadOnlyExcept(UiTable table, params string[] editable)
    {
        string[] fields = table.Tabs.SelectMany(t => t.Sections).SelectMany(s => s.Fields).Concat(table.HeaderFields).Distinct().ToArray();
        return table with { ReadOnlyFields = fields.Except(editable).ToArray() };
    }

    private static UiSection One(string name, params string[] fields) => new(name, 1, fields);

    private static UiSection Two(string name, params string[] fields) => new(name, 2, fields);

    private static UiSection Subgrid(string name, string table, string lookup) => new(name, 1, Array.Empty<string>(), table, lookup);

    private static UiTable SnapshotLine() => new(
        "axz_evmsnapshotline",
        "Active EVM Snapshot Lines",
        "axz_wbs",
        false,
        new[] { "axz_wbs", "axz_projecttaskid", "axz_bac", "axz_percentcomplete", "axz_pv", "axz_ev", "axz_ac", "axz_cv", "axz_sv", "axz_spi", "axz_cpi" },
        new[] { "axz_name", "axz_wbs" },
        new[] { "axz_evmsnapshotid", "axz_projecttaskid" },
        new[]
        {
            new UiTab("General", new[]
            {
                One("Task", "axz_name", "axz_projectid", "axz_projecttaskbaselineid", "axz_wbs"),
                Two("Cost", "axz_bac", "axz_percentcomplete", "axz_pv", "axz_ev", "axz_ac", "axz_cv", "axz_sv", "axz_spi", "axz_cpi"),
                Two("Hours", "axz_bachours", "axz_pvhours", "axz_evhours", "axz_achours")
            })
        });

    private static UiTable Snapshot() => new(
        "axz_evmsnapshot",
        "Active EVM Snapshots",
        "axz_periodstart",
        true,
        new[]
        {
            "axz_projectid", "axz_periodstart", "axz_cutoffdate", "axz_projectbaselineid", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_spi",
            "axz_cpi", "axz_eac", "axz_source"
        },
        new[] { "axz_name" },
        new[] { "axz_projectid", "axz_periodstart", "axz_cutoffdate", "axz_source" },
        new[]
        {
            new UiTab("General", new[]
            {
                One("Snapshot", "axz_name", "axz_projectbaselineid", "axz_evmethod", "axz_calculatedon", "axz_comment"),
                Two("Cost", "axz_bac", "axz_pv", "axz_ev", "axz_ac", "axz_sv", "axz_cv", "axz_spi", "axz_cpi", "axz_percentplanned",
                    "axz_percentcomplete"),
                Two("Actual cost breakdown", "axz_acopening", "axz_acprojectops", "axz_aclabor", "axz_acmaterial", "axz_acexpense",
                    "axz_acoutsidebaseline")
            }),
            new UiTab("Forecast", new[]
            {
                Two("Estimate at completion", "axz_eacmethod", "axz_eac", "axz_eaccpi", "axz_eacbudget", "axz_eaccpispi", "axz_eacmanual",
                    "axz_etc", "axz_vac", "axz_tcpi"),
                Two("Hours", "axz_bachours", "axz_pvhours", "axz_evhours", "axz_achours", "axz_svhours", "axz_spihours", "axz_cpihours"),
                Two("Earned schedule", "axz_esdays", "axz_atdays", "axz_svtdays", "axz_spit")
            }),
            new UiTab("Task detail", new[]
            {
                Subgrid("Lines", "axz_evmsnapshotline", "axz_evmsnapshotid")
            })
        });

    private static UiTable OpeningBalance() => new(
        "axz_evmopeningbalance",
        "Active EVM Opening Balances",
        "axz_outlinenumber",
        false,
        new[]
        {
            "axz_outlinenumber", "axz_taskname", "axz_actualcost", "axz_actuallaborcost", "axz_actualmaterialcost", "axz_actualfixedcost",
            "axz_actualwork", "axz_percentcomplete", "axz_cutoffdate", "axz_source", "axz_projectid"
        },
        new[] { "axz_taskname", "axz_outlinenumber", "axz_mpptaskuniqueid", "axz_name" },
        new[] { "axz_projectid", "axz_source", "axz_cutoffdate" },
        new[]
        {
            new UiTab("General", new[]
            {
                One("Task", "axz_projecttaskid", "axz_taskname", "axz_outlinenumber", "axz_mpptaskuniqueid"),
                Two("Actual cost at cutoff", "axz_actualcost", "axz_actuallaborcost", "axz_actualmaterialcost", "axz_actualfixedcost",
                    "axz_actualwork", "axz_percentcomplete"),
                One("Origin", "axz_sourcefile", "axz_name", "ownerid")
            })
        });

    private static UiTable TaskBaselinePeriod() => new(
        "axz_projecttaskbaselineperiod",
        "Active Task Baseline Periods",
        "axz_periodstart",
        false,
        new[]
        {
            "axz_name", "axz_projecttaskbaselineid", "axz_periodstart", "axz_laborcost", "axz_materialcost", "axz_expensecost",
            "axz_fixedcost", "axz_totalcost", "axz_effort"
        },
        new[] { "axz_name" },
        new[] { "axz_projectid", "axz_projectbaselineid", "axz_periodstart" },
        new[]
        {
            new UiTab("General", new[]
            {
                Two("Period", "axz_name", "axz_projecttaskbaselineid", "axz_periodstart", "axz_effort"),
                Two("Cost", "axz_laborcost", "axz_materialcost", "axz_expensecost", "axz_fixedcost", "axz_residualcost", "axz_totalcost")
            })
        });

    private static UiTable Closing() => new(
        "axz_evmclosing",
        "Active EVM Monthly Closings",
        "axz_reportingmonth",
        true,
        new[]
        {
            "axz_name", "axz_reportingmonth", "axz_closingdate", "axz_cutoffdate", "axz_status", "axz_executedon", "axz_okcount",
            "axz_skippedcount", "axz_errorcount"
        },
        new[] { "axz_name" },
        Array.Empty<string>(),
        new[]
        {
            new UiTab("General", new[]
            {
                Two("General", "axz_name", "axz_reportingmonth", "axz_closingdate", "axz_cutoffdate", "axz_status"),
                Two("Execution", "axz_executedon", "axz_projectcount", "axz_okcount", "axz_skippedcount", "axz_errorcount"),
                One("Log", "axz_log")
            })
        });

    private static UiTable Threshold() => new(
        "axz_evmthreshold",
        "Active EVM Thresholds",
        "axz_metric",
        false,
        new[] { "axz_name", "axz_metric", "axz_direction", "axz_amberlimit", "axz_redlimit" },
        new[] { "axz_name" },
        Array.Empty<string>(),
        new[]
        {
            new UiTab("General", new[]
            {
                Two("Threshold", "axz_name", "axz_metric", "axz_direction", "axz_amberlimit", "axz_redlimit", "ownerid")
            })
        });
}
