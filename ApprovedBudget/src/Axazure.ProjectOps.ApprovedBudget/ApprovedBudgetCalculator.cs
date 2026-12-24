using System;
using System.Collections.Generic;

namespace Axazure.ProjectOps.ApprovedBudget
{
    /// <summary>One msdyn_budgetline as read from Dataverse (no SDK types, so the tests run without Dataverse).</summary>
    public class BudgetLine
    {
        public int? Module;            // msdyn_module: 192350000 Cost
        public int? State;             // statecode: 0 Active
        public decimal? Amount;        // msdyn_amount (without contingency)
        public decimal? Contingency;   // msdyn_budgetcontingency
        public decimal? BudgetAmount;  // msdyn_budgetamount (amount + contingency)
    }

    /// <summary>Pure logic of the approved budget: total of the active cost lines and approval date in the configured time zone.</summary>
    public static class ApprovedBudgetCalculator
    {
        public const int CostModule = 192350000, ActiveState = 0, StatusApproved = 3;
        public const string DefaultTimeZone = "Romance Standard Time";

        /// <summary>Budget of a line WITH contingency: msdyn_budgetamount, or amount + contingency when it is empty.</summary>
        public static decimal LineAmount(BudgetLine l)
        {
            if (l == null) return 0m;
            if (l.BudgetAmount.HasValue) return l.BudgetAmount.Value;
            return (l.Amount ?? 0m) + (l.Contingency ?? 0m);
        }

        public static bool IsActiveCost(BudgetLine l)
        {
            return l != null && l.Module == CostModule && (l.State ?? ActiveState) == ActiveState;
        }

        /// <summary>Sum of the active cost lines, rounded to 2 decimals.</summary>
        public static decimal Total(IEnumerable<BudgetLine> lines)
        {
            decimal sum = 0m;
            if (lines != null)
                foreach (var l in lines)
                    if (IsActiveCost(l)) sum += LineAmount(l);
            return Math.Round(sum, 2);
        }

        /// <summary>Windows id first (plugin sandbox, .NET Framework), then the default, IANA id last (Linux/tests). Null if none exists.</summary>
        public static TimeZoneInfo FindZone(string id)
        {
            foreach (var z in new[] { string.IsNullOrWhiteSpace(id) ? DefaultTimeZone : id.Trim(), DefaultTimeZone, "Europe/Madrid" })
            {
                try { return TimeZoneInfo.FindSystemTimeZoneById(z); }
                catch (Exception) { }   // not found / invalid / malformed id: try the next one
            }
            return null;
        }

        /// <summary>Calendar day (Kind Unspecified, 00:00) of the approval instant in the zone; today in the zone when there is no approval date.
        /// Unspecified input is taken as UTC (what the SDK returns for UserLocal columns). Zone null = UTC.</summary>
        public static DateTime ApprovalDate(DateTime? approvedOn, DateTime nowUtc, TimeZoneInfo zone)
        {
            DateTime u = ToUtc(approvedOn.HasValue && approvedOn.Value.Year > 1900 ? approvedOn.Value : nowUtc);
            DateTime local = zone == null ? u : TimeZoneInfo.ConvertTimeFromUtc(u, zone);
            return DateTime.SpecifyKind(local.Date, DateTimeKind.Unspecified);
        }

        static DateTime ToUtc(DateTime d)
        {
            if (d.Kind == DateTimeKind.Local) return d.ToUniversalTime();
            return DateTime.SpecifyKind(d, DateTimeKind.Utc);
        }

        /// <summary>Equal when both round to the same 2 decimals; an empty current value is never equal.</summary>
        public static bool SameMoney(decimal? current, decimal value)
        {
            return current.HasValue && Math.Round(current.Value, 2) == Math.Round(value, 2);
        }

        /// <summary>Equal when both are the same calendar day; an empty current value is never equal.</summary>
        public static bool SameDate(DateTime? current, DateTime value)
        {
            return current.HasValue && current.Value.Date == value.Date;
        }
    }
}
