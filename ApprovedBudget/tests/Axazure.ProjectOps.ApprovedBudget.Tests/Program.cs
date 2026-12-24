using System;
using System.Collections.Generic;
using System.Globalization;
using Axazure.ProjectOps.ApprovedBudget;

// Self-check: `dotnet run`. Exits non-zero on failure.
int failures = 0;
void Ok(bool c, string m) { if (c) Console.WriteLine("OK   " + m); else { Console.WriteLine("FAIL " + m); failures++; } }
void Eq(decimal x, decimal y, string m) => Ok(x == y, m + $" (expected {y}, got {x})");
DateTime U(string s) => DateTime.SpecifyKind(DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal), DateTimeKind.Utc);
DateTime D(string s) => DateTime.SpecifyKind(DateTime.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture), DateTimeKind.Unspecified);
const int Cost = ApprovedBudgetCalculator.CostModule, Sales = 192350001;
BudgetLine L(decimal amount, decimal contingency, decimal? budgetAmount, int module = ApprovedBudgetCalculator.CostModule, int state = 0) =>
    new BudgetLine { Module = module, State = state, Amount = amount, Contingency = contingency, BudgetAmount = budgetAmount };

// DEV ZZ-TEST, budget "Version - 1.1": 7 cost lines, amount 60628.50 + contingency 3031.43 = 63659.93.
// Line A is the real one; the other 6 are split so that the totals match DEV.
var lines = new List<BudgetLine> {
    L(39143m, 1957.15m, 41100.15m),
    L(8000m, 400m, 8400m), L(5000m, 250m, 5250m), L(3500m, 175m, 3675m),
    L(2500m, 125m, 2625m), L(1500m, 75m, 1575m), L(985.50m, 49.28m, 1034.78m) };
decimal amount = 0, contingency = 0; foreach (var l in lines) { amount += l.Amount.Value; contingency += l.Contingency.Value; }
Eq(amount, 60628.50m, "DEV amount total");
Eq(contingency, 3031.43m, "DEV contingency total");
Eq(ApprovedBudgetCalculator.LineAmount(lines[0]), 41100.15m, "line A with contingency");
Eq(ApprovedBudgetCalculator.Total(lines), 63659.93m, "approved budget = sum of msdyn_budgetamount (with contingency)");

// Null msdyn_budgetamount -> amount + contingency.
var fallback = new List<BudgetLine>(lines);
fallback[0] = L(39143m, 1957.15m, null);
Eq(ApprovedBudgetCalculator.LineAmount(fallback[0]), 41100.15m, "line A fallback amount + contingency");
Eq(ApprovedBudgetCalculator.Total(fallback), 63659.93m, "total with a null budgetamount line");
Eq(ApprovedBudgetCalculator.LineAmount(new BudgetLine { Module = Cost, Amount = 100m }), 100m, "fallback with null contingency");
Eq(ApprovedBudgetCalculator.LineAmount(new BudgetLine { Module = Cost }), 0m, "all empty line = 0");

// Sales lines and inactive cost lines are ignored.
var mixed = new List<BudgetLine>(lines) { L(99999m, 1m, 100000m, Sales), L(5000m, 250m, 5250m, Cost, 1), new BudgetLine { Module = null, BudgetAmount = 7m } };
Eq(ApprovedBudgetCalculator.Total(mixed), 63659.93m, "sales, inactive and module-less lines ignored");
Eq(ApprovedBudgetCalculator.Total(new List<BudgetLine>()), 0m, "no lines = 0");
Eq(ApprovedBudgetCalculator.Total(null), 0m, "null lines = 0");
Eq(ApprovedBudgetCalculator.Total(new[] { L(0.005m, 0m, 0.005m), L(0.001m, 0m, 0.001m) }), 0.01m, "total rounded to 2 decimals");

// Dates in Madrid (Romance Standard Time; Europe/Madrid fallback on Linux).
var zone = ApprovedBudgetCalculator.FindZone("Romance Standard Time");
Ok(zone != null, "zone Romance Standard Time found");
Ok(ApprovedBudgetCalculator.FindZone("No/Such Zone") != null, "unknown zone id falls back to the default");
var now = U("2026-06-01T10:00:00Z");
var dev = ApprovedBudgetCalculator.ApprovalDate(U("2026-12-24T16:45:19Z"), now, zone);
Ok(dev == D("2026-12-24") && dev.Kind == DateTimeKind.Unspecified, "DEV approved 2026-12-24T16:45:19Z -> 2026-12-24 (Unspecified)");
Ok(ApprovedBudgetCalculator.ApprovalDate(U("2026-12-31T23:30:00Z"), now, zone) == D("2027-01-01"), "UTC 31/12 23:30 -> 01/01 next year (winter +1)");
Ok(ApprovedBudgetCalculator.ApprovalDate(U("2026-12-31T22:30:00Z"), now, zone) == D("2026-12-31"), "UTC 31/12 22:30 -> 31/12 (winter +1)");
Ok(ApprovedBudgetCalculator.ApprovalDate(DateTime.SpecifyKind(new DateTime(2026, 12, 31, 23, 30, 0), DateTimeKind.Unspecified), now, zone) == D("2027-01-01"), "Unspecified kind taken as UTC");
Ok(ApprovedBudgetCalculator.ApprovalDate(null, U("2026-06-30T22:30:00Z"), zone) == D("2026-07-01"), "no approval date -> today in the zone (summer +2)");
Ok(ApprovedBudgetCalculator.ApprovalDate(null, U("2026-06-30T21:30:00Z"), zone) == D("2026-06-30"), "no approval date, before local midnight");
Ok(ApprovedBudgetCalculator.ApprovalDate(U("2026-12-31T23:30:00Z"), now, null) == D("2026-12-31"), "zone null = UTC date");

// Equality (only update the project when something differs).
Ok(ApprovedBudgetCalculator.SameMoney(63659.93m, 63659.93m), "same money");
Ok(ApprovedBudgetCalculator.SameMoney(63659.9299m, 63659.93m), "same money after rounding to 2 decimals");
Ok(!ApprovedBudgetCalculator.SameMoney(63659.92m, 63659.93m), "different money");
Ok(!ApprovedBudgetCalculator.SameMoney(null, 0m), "empty money differs from 0");
Ok(ApprovedBudgetCalculator.SameDate(D("2026-12-24"), D("2026-12-24")), "same date");
Ok(ApprovedBudgetCalculator.SameDate(DateTime.SpecifyKind(new DateTime(2026, 12, 24), DateTimeKind.Utc), D("2026-12-24")), "same date, other kind");
Ok(!ApprovedBudgetCalculator.SameDate(D("2026-12-23"), D("2026-12-24")), "different date");
Ok(!ApprovedBudgetCalculator.SameDate(null, D("2026-12-24")), "empty date differs");

Console.WriteLine(failures == 0 ? "All ApprovedBudget checks passed." : failures + " check(s) failed.");
return failures == 0 ? 0 : 1;
