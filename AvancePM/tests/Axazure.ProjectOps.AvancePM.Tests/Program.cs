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

// --- EvmCalculator ---
{
    var t1 = Guid.NewGuid(); var t2 = Guid.NewGuid(); var b1 = Guid.NewGuid(); var b2 = Guid.NewGuid();
    var bl = new List<EvmBaselineTask> {
        new EvmBaselineTask { Id = b1, TaskId = t1, Name = "A", Bac = 1000m },
        new EvmBaselineTask { Id = b2, TaskId = t2, Name = "Adj", Bac = -200m } };   // negative adjustment resource: kept
    var per = new List<EvmPeriod> {
        new EvmPeriod { TaskBaselineId = b1, Month = D("2026-09-01"), Cost = 400m }, new EvmPeriod { TaskBaselineId = b1, Month = D("2026-10-01"), Cost = 600m },
        new EvmPeriod { TaskBaselineId = b2, Month = D("2026-10-01"), Cost = -200m } };
    var tk = new List<EvmTask> { new EvmTask { Id = t1, Subject = "A", Percent = 50m }, new EvmTask { Id = t2, Subject = "Adj", Percent = 100m } };
    var op = new List<EvmOpening> { new EvmOpening { TaskId = t1, Cost = 300m } };
    var ac = new List<EvmActual> { new EvmActual { TaskId = t1, Amount = 100m }, new EvmActual { TaskId = null, Amount = 50m } };
    Func<DateTime, bool> monFri = d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday;
    var full = EvmCalculator.Calculate(D("2026-10-31"), 1, 1, null, bl, per, tk, op, ac, monFri);
    Eq(full.Bac, 800m); Eq(full.Pv, 800m); Eq(full.Ev, 300m);   // EV = 1000*50% + (-200)*100%
    Eq(full.Ac, 450m); Eq(full.AcOpening, 300m); Eq(full.AcPo, 150m); Eq(full.Sv, -500m); Eq(full.Cv, -150m);
    Eq(full.Spi, 0.375m); Eq(full.Cpi, 300m / 450m); Eq(full.Eac, 800m / (300m / 450m)); Eq(full.Vac, 800m - full.Eac.Value);
    Eq(full.Tcpi, 500m / 350m);
    // Mid-month cutoff: Oct 2026 has 22 working days; up to Oct 15 there are 11 -> half of October.
    var mid = EvmCalculator.Calculate(D("2026-10-15"), 1, 1, null, bl, per, tk, op, ac, monFri);
    Eq(mid.Pv, 400m + 0.5m * 400m);
    // Divisions by zero -> null (not 0)
    var none = EvmCalculator.Calculate(D("2026-08-31"), 1, 1, null, bl, per, tk, new List<EvmOpening>(), new List<EvmActual>(), monFri);
    Ok(none.Pv == 0m && none.Spi == null && none.Cpi == null && none.Eac == null && none.Etc == null, "evm nulls");
    // EV methods 2 (0/100) and 3 (50/50), EAC methods 2 and 4
    Eq(EvmCalculator.Calculate(D("2026-10-31"), 2, 2, null, bl, per, tk, op, ac, monFri).Ev, -200m);
    Eq(EvmCalculator.Calculate(D("2026-10-31"), 3, 4, 777m, bl, per, tk, op, ac, monFri).Ev, 500m - 200m);
    Eq(EvmCalculator.Calculate(D("2026-10-31"), 1, 2, null, bl, per, tk, op, ac, monFri).Eac, 450m + (800m - 300m));
    Eq(EvmCalculator.Calculate(D("2026-10-31"), 1, 4, 777m, bl, per, tk, op, ac, monFri).Eac, 777m);
    // Earned Schedule: cumulative PV Sep=400, Oct=800; EV 300 -> 300/400 of September (30 days) = 22.5 days
    Eq((decimal?)full.EsDays, 22.5m);
    // AC breakdown: labor + material + expense = AC; opening split 100/50/20 (+30 unsplit -> expense), PO actuals by kind
    var t3 = Guid.NewGuid();
    var tk3 = new List<EvmTask> { new EvmTask { Id = t1, Subject = "A", Percent = 50m }, new EvmTask { Id = t3, Subject = "NoBL", Percent = 40m } };
    var op3 = new List<EvmOpening> { new EvmOpening { TaskId = t1, Cost = 200m, Labor = 100m, Material = 50m, Expense = 20m } };
    var ac3 = new List<EvmActual> {
        new EvmActual { TaskId = t1, Amount = 10m, Kind = CostKind.Labor }, new EvmActual { TaskId = t3, Amount = 7m, Kind = CostKind.Material },
        new EvmActual { TaskId = t3, Amount = 3m, Kind = CostKind.Expense }, new EvmActual { TaskId = null, Amount = 5m } };
    var br = EvmCalculator.Calculate(D("2026-10-31"), 1, 1, null, bl, per, tk3, op3, ac3, monFri);
    Eq(br.Ac, 225m); Eq(br.AcLabor, 110m); Eq(br.AcMaterial, 57m); Eq(br.AcExpense, 58m); Eq(br.AcLabor + br.AcMaterial + br.AcExpense, br.Ac);
    Ok(br.Warnings.Exists(w => w.Contains("differs")), "opening residual warning");
    // Task without baseline: BAC/PV/EV 0, AC counted, SPI and CPI empty, percent taken from the task
    var nb = br.Rows.Find(x => x.TaskId == t3);
    Ok(nb.BaselineTaskId == null && nb.Bac == 0m && nb.Pv == 0m && nb.Ev == 0m && nb.Ac == 10m && nb.Spi == null && nb.Cpi == null && nb.Percent == 40m, "task without baseline");
    Ok(br.Rows.Find(x => x.TaskId == null && x.BaselineTaskId == null).Percent == null, "no task: percent empty");
}
Console.WriteLine("OK");
