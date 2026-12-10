using System;
using System.Collections.Generic;
using Axazure.ProjectOps.AvancePM;

// Self-check: `dotnet run`. Exits non-zero on failure.
TaskNode N(Guid id, Guid? p, bool s, decimal? pct, decimal eff) => new TaskNode { Id = id, ParentId = p, IsSummary = s, Pct = pct, Effort = eff };
void Eq(decimal? x, decimal y) { if (x != y) { Console.WriteLine($"FAIL {x} != {y}"); Environment.Exit(1); } }

var root = Guid.NewGuid(); var sub = Guid.NewGuid(); var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
// root -> [ sub -> [a 40% 40h, b 100% 80h], c 100% 120h ]
// sub = (40*40 + 100*80)/120 = 80 (simple average would be 70); root = (80*120 + 100*120)/240 = 90
var r = PmProgressCalculator.Calculate(new List<TaskNode> {
    N(root, null, true, null, 0), N(sub, root, true, null, 0),
    N(a, sub, false, 40, 40), N(b, sub, false, 100, 80), N(c, root, false, 100, 120) });
Eq(r.Summaries[sub], 80m); Eq(r.Summaries[root], 90m); Eq(r.Project, 90m);

// --- ActualDatesCalculator ---
void Ok(bool c, string m) { if (!c) { Console.WriteLine("FAIL " + m); Environment.Exit(1); } }
DateTime U(string s) => DateTime.SpecifyKind(DateTime.Parse(s, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal), DateTimeKind.Utc);
DateTime D(string s) => DateTime.SpecifyKind(DateTime.Parse(s), DateTimeKind.Unspecified);
var s1 = U("2026-12-01T08:00:00Z"); var f1 = U("2026-12-12T16:00:00Z");
ActualDatesInput In(decimal? pct, decimal? eff, DateTime? aS = null, DateTime? aF = null) =>
    new ActualDatesInput { Pct = pct, Effort = eff, ActualStart = aS, ActualFinish = aF, Start = s1, Today = D("2026-12-05") };
void Chk(string n, ActualDatesResult r, bool sw, string sv, bool fw, string fv)
{
    Ok(r.ActualStart.Write == sw && r.ActualStart.Value == (sv == null ? (DateTime?)null : D(sv)), n + " start");
    Ok(r.ActualFinish.Write == fw && r.ActualFinish.Value == (fv == null ? (DateTime?)null : D(fv)), n + " finish");
}
Chk("1", ActualDatesCalculator.Calculate(In(20, 0)), true, "2026-12-01", false, null);
Chk("2", ActualDatesCalculator.Calculate(In(0, 8)), true, "2026-12-01", false, null);
Chk("3", ActualDatesCalculator.Calculate(In(30, 0, D("2026-11-20"))), false, null, false, null);
Chk("4", ActualDatesCalculator.Calculate(In(0, 0, D("2026-12-01"), D("2026-12-12"))), true, null, true, null);
Chk("5", ActualDatesCalculator.Calculate(In(100, 8, D("2026-12-01"))), false, null, true, "2026-12-05");
Chk("6", ActualDatesCalculator.Calculate(In(100, 0)), true, "2026-12-01", true, "2026-12-05");
Chk("7", ActualDatesCalculator.Calculate(In(80, 8, D("2026-12-01"), D("2026-12-12"))), false, null, true, null);
var imp = In(100, 0); imp.TargetHasActualStart = true; imp.TargetHasActualFinish = true;
Chk("8", ActualDatesCalculator.Calculate(imp), false, null, false, null);
var sum = In(100, 0); sum.IsSummary = true;
Chk("9", ActualDatesCalculator.Calculate(sum), false, null, false, null);
var tzi = In(10, 0); tzi.Start = U("2026-11-29T23:30:00Z");
Chk("10", ActualDatesCalculator.Calculate(tzi), true, "2026-11-30", false, null);
var early = In(10, 0); early.Today = D("2026-11-20"); // progress before planned start: not in the future
Chk("11", ActualDatesCalculator.Calculate(early), true, "2026-11-20", false, null);
Ok(ActualDatesCalculator.TodayIn("Romance Standard Time", U("2026-11-29T23:30:00Z")) == D("2026-11-30"), "12 today tz");
Console.WriteLine("OK");
