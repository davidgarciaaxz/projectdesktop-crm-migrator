using System;
using System.Collections.Generic;
using Axazure.ProjectOps.AvancePM;

// Self-check: `dotnet run`. Exits non-zero on failure.
// PmProgressCalculator weights children by work (Effort, hours) -> Duration (days) when total work is 0 -> simple average.
TaskNode N(Guid id, Guid? p, bool s, decimal? pct, decimal dur, decimal eff = 0) => new TaskNode { Id = id, ParentId = p, IsSummary = s, Pct = pct, Duration = dur, Effort = eff };
void Eq(decimal? x, decimal y, string name = null) { if (x != y) { Console.WriteLine($"FAIL {name ?? "(unnamed check)"}: expected {y}, got {(x.HasValue ? x.ToString() : "null")}"); Environment.Exit(1); } }

var root = Guid.NewGuid(); var sub = Guid.NewGuid(); var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
// No work anywhere -> duration fallback at every level.
// root -> [ sub -> [a 40% 40d, b 100% 80d], c 100% 120d ]
// sub = (40*40 + 100*80)/120 = 80 (simple average would be 70); root = (80*120 + 100*120)/240 = 90
var r = PmProgressCalculator.Calculate(new List<TaskNode> {
    N(root, null, true, null, 0), N(sub, root, true, null, 0),
    N(a, sub, false, 40, 40), N(b, sub, false, 100, 80), N(c, root, false, 100, 120) });
Eq(r.Summaries[sub], 80m, "PmProgress weighted summary 'sub'"); Eq(r.Summaries[root], 90m, "PmProgress weighted summary 'root'"); Eq(r.Project, 90m, "PmProgress project pct");
{
    // Work weighting: A 10h 100%, B 30h 0%, equal durations -> 25 (duration would give 50)
    var s = Guid.NewGuid();
    var w = PmProgressCalculator.Calculate(new List<TaskNode> { N(s, null, true, null, 0), N(Guid.NewGuid(), s, false, 100, 5, 10), N(Guid.NewGuid(), s, false, 0, 5, 30) });
    Eq(w.Summaries[s], 25m, "PmProgress work weighting"); Eq(w.Project, 25m, "PmProgress work weighting project");
    // No work: duration fallback, 1d 100% and 3d 0% -> 25
    var d = PmProgressCalculator.Calculate(new List<TaskNode> { N(s, null, true, null, 0), N(Guid.NewGuid(), s, false, 100, 1), N(Guid.NewGuid(), s, false, 0, 3) });
    Eq(d.Summaries[s], 25m, "PmProgress duration fallback");
    // No work, no duration: simple average -> 50
    var m = PmProgressCalculator.Calculate(new List<TaskNode> { N(s, null, true, null, 0), N(Guid.NewGuid(), s, false, 100, 0), N(Guid.NewGuid(), s, false, 0, 0) });
    Eq(m.Summaries[s], 50m, "PmProgress simple average fallback");
    // Summary of summaries: root -> [ sx -> [x1 10h 100% 10d, x2 10h 0% 10d] (50%, work 20h), y 60h 100% 1d ]
    // root = (50*20 + 100*60)/80 = 87.5 (by duration it would be 52.38, simple average 75)
    var rt = Guid.NewGuid(); var sx = Guid.NewGuid();
    var h = PmProgressCalculator.Calculate(new List<TaskNode> {
        N(rt, null, true, null, 0), N(sx, rt, true, null, 0),
        N(Guid.NewGuid(), sx, false, 100, 10, 10), N(Guid.NewGuid(), sx, false, 0, 10, 10), N(Guid.NewGuid(), rt, false, 100, 1, 60) });
    Eq(h.Summaries[sx], 50m, "PmProgress nested child summary"); Eq(h.Summaries[rt], 87.5m, "PmProgress nested root by work"); Eq(h.Project, 87.5m, "PmProgress nested project");
    // Empty child summary (no leaves) is left out: leaf 100% without work or duration + empty summary -> 100 (was 50)
    var es = Guid.NewGuid();
    var e = PmProgressCalculator.Calculate(new List<TaskNode> { N(s, null, true, null, 0), N(Guid.NewGuid(), s, false, 100, 0), N(es, s, true, null, 0) });
    Eq(e.Summaries[s], 100m, "PmProgress empty child summary excluded"); Eq(e.Summaries[es], 0m, "PmProgress empty summary pct"); Eq(e.Project, 100m, "PmProgress empty child summary project");
}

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
// --- EvmCalculator: EV and CPI by cost type (A.19) ---
{
    var ta = Guid.NewGuid(); var tb = Guid.NewGuid(); var ba = Guid.NewGuid(); var bb = Guid.NewGuid();
    // A: BAC 1000 = labor 600 + material 400 (two months), 50 % -> EV 500 = labor 300 + material 200. B: labor only 200, 100 % -> EV 200 labor.
    var bl = new List<EvmBaselineTask> { new EvmBaselineTask { Id = ba, TaskId = ta, Name = "A", Bac = 1000m }, new EvmBaselineTask { Id = bb, TaskId = tb, Name = "B", Bac = 200m } };
    var per = new List<EvmPeriod> {
        new EvmPeriod { TaskBaselineId = ba, Month = D("2026-09-01"), Cost = 500m, Labor = 300m, Material = 200m },
        new EvmPeriod { TaskBaselineId = ba, Month = D("2026-12-01"), Cost = 500m, Labor = 300m, Material = 200m },
        new EvmPeriod { TaskBaselineId = bb, Month = D("2026-09-01"), Cost = 200m, Labor = 200m } };
    var tk = new List<EvmTask> { new EvmTask { Id = ta, Subject = "A", Percent = 50m }, new EvmTask { Id = tb, Subject = "B", Percent = 100m } };
    var op = new List<EvmOpening> { new EvmOpening { TaskId = ta, Cost = 800m, Labor = 400m, Material = 400m } };
    var ac = new List<EvmActual> { new EvmActual { TaskId = tb, Amount = 100m, Kind = CostKind.Labor } };
    Func<DateTime, bool> wd = d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday;
    var k = EvmCalculator.Calculate(D("2026-10-31"), 1, 1, null, bl, per, tk, op, ac, wd);
    Eq(k.Ev, 700m, "EV by type: total"); Eq(k.EvLabor, 500m, "EV labor"); Eq(k.EvMaterial, 200m, "EV material");
    Eq(k.CpiLabor, 1m, "CPI labor = 500 / 500"); Eq(k.CpiMaterial, 0.5m, "CPI material = 200 / 400");
    // No material AC -> CPI material empty, never 0 or infinity
    var k2 = EvmCalculator.Calculate(D("2026-10-31"), 1, 1, null, bl, per, tk, new List<EvmOpening>(), ac, wd);
    Ok(k2.CpiMaterial == null && k2.CpiLabor == 5m, "CPI by type without AC of the type (labor 500 / 100)");
}
// --- EvmCalculator: ETC/EAC of the plan, Earned Schedule in months, SCD / EAC_t / VAC_t (PMO OESIA 22/12/2026) ---
{
    var tk1 = Guid.NewGuid(); var bk1 = Guid.NewGuid();
    var bl = new List<EvmBaselineTask> { new EvmBaselineTask { Id = bk1, TaskId = tk1, Name = "A", Bac = 400m } };
    var per = new List<EvmPeriod>();
    foreach (var m in new[] { "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01" }) per.Add(new EvmPeriod { TaskBaselineId = bk1, Month = D(m), Cost = 100m });
    var tk = new List<EvmTask> { new EvmTask { Id = tk1, Subject = "A", Percent = 37.5m } };   // EV = 150
    var op = new List<EvmOpening> { new EvmOpening { TaskId = tk1, Cost = 160m } };
    var fc = new List<EvmForecastItem> {
        new EvmForecastItem { Day = D("2026-02-10"), Amount = 999m },   // before the cutoff: not ETC
        new EvmForecastItem { Day = D("2026-03-15"), Amount = 100m },
        new EvmForecastItem { Day = D("2026-05-10"), Amount = 150m } };
    Func<DateTime, bool> wd = d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday;
    var x = EvmCalculator.Calculate(D("2026-02-28"), 1, 1, null, bl, per, tk, op, new List<EvmActual>(), wd, fc);
    Eq(x.Ev, 150m, "plan EV"); Eq(x.EtcPlan, 250m, "ETC plan"); Eq(x.EacPlan, 410m, "EAC plan = AC + ETC"); Eq(x.VacPlan, -10m, "VAC plan");
    Eq(x.VacCpi, 400m - 400m / (150m / 160m), "VAC by performance");
    Eq(x.EsMonths, 1.5m, "ES months (fractional)"); Eq(x.AtMonths, 2m, "AT months"); Eq(x.SvtMonths, -0.5m, "SV_t months"); Eq(x.Spit, 0.75m, "SPI(t)");
    Eq(x.PdMonths, 4m, "PD months"); Ok(x.Scd == D("2026-04-01"), "SCD = last month with PV"); Ok(x.Eact == D("2026-05-01"), "EAC_t = last month with planned cost");
    Eq(x.EactMonths, 5m, "EAC_t months"); Eq(x.VactMonths, -1m, "VAC_t months");
    Ok(x.EactEsMonths.HasValue && Math.Abs(x.EactEsMonths.Value - 16m / 3m) < 0.0001m, "EAC_t by ES = PD / SPI(t)");
    Ok(x.VactEsMonths.HasValue && Math.Abs(x.VactEsMonths.Value + 4m / 3m) < 0.0001m, "VAC_t by ES");
    Ok(x.Forecast.Count == 2 && x.Forecast[0].Cost == 100m && x.Forecast[0].Ev == 100m && x.Forecast[1].Ev == 150m, "forecast months and future EV");
    // EAC method 5 = AC + ETC (plan); without forecast it falls back to BAC / CPI
    var e5 = EvmCalculator.Calculate(D("2026-02-28"), 1, 5, null, bl, per, tk, op, new List<EvmActual>(), wd, fc);
    Eq(e5.Eac, 410m, "EAC method 5"); Eq(e5.Etc, 250m, "ETC method 5"); Eq(e5.Vac, -10m, "VAC method 5");
    Eq(EvmCalculator.Calculate(D("2026-02-28"), 1, 5, null, bl, per, tk, op, new List<EvmActual>(), wd).Eac, x.EacCpi.Value, "EAC method 5 fallback");
    // Without forecast data: plan fields empty, ES still calculated; old overload unchanged
    var y = EvmCalculator.Calculate(D("2026-02-28"), 1, 1, null, bl, per, tk, op, new List<EvmActual>(), wd);
    Ok(y.EtcPlan == null && y.EacPlan == null && y.Eact == null && y.EactMonths == null && y.EsMonths == 1.5m, "no forecast");
    // Nothing left to do: ETC 0, EAC = AC, EAC_t = cutoff month
    var z = EvmCalculator.Calculate(D("2026-02-28"), 1, 1, null, bl, per, tk, op, new List<EvmActual>(), wd, new List<EvmForecastItem>());
    Ok(z.EtcPlan == 0m && z.EacPlan == 160m && z.Eact == D("2026-02-01"), "empty forecast");
    // EV beyond the whole plan: ES = PD
    var tkDone = new List<EvmTask> { new EvmTask { Id = tk1, Subject = "A", Percent = 100m } };
    Eq(EvmCalculator.Calculate(D("2026-02-28"), 1, 1, null, bl, per, tkDone, op, new List<EvmActual>(), wd, fc).EsMonths, 4m, "ES capped at PD");
}
// --- EvmCalculator: planned finish of the task on each line (axz_plannedfinish, «Qué ha cambiado» phase 2) ---
{
    var tf = Guid.NewGuid(); var tActual = Guid.NewGuid(); var tOpen = Guid.NewGuid(); var bf = Guid.NewGuid(); var bOrphan = Guid.NewGuid();
    var bl = new List<EvmBaselineTask> {
        new EvmBaselineTask { Id = bf, TaskId = tf, Name = "F", Bac = 100m },
        new EvmBaselineTask { Id = bOrphan, TaskId = Guid.NewGuid(), Name = "Baseline only", Bac = 50m } };   // no PO task
    var tk = new List<EvmTask> {
        new EvmTask { Id = tf, Subject = "F", Percent = 10m, Finish = D("2027-03-15") },
        new EvmTask { Id = tActual, Subject = "Actual only", Finish = D("2027-04-30") },
        new EvmTask { Id = tOpen, Subject = "Opening only" } };   // task without finish
    var op = new List<EvmOpening> { new EvmOpening { TaskId = tOpen, Cost = 5m } };
    var ac = new List<EvmActual> { new EvmActual { TaskId = tActual, Amount = 7m }, new EvmActual { TaskId = null, Amount = 1m } };
    Func<DateTime, bool> wd = d => d.DayOfWeek != DayOfWeek.Saturday && d.DayOfWeek != DayOfWeek.Sunday;
    var pf = EvmCalculator.Calculate(D("2026-12-31"), 1, 1, null, bl, new List<EvmPeriod>(), tk, op, ac, wd);
    Ok(pf.Rows.Find(x => x.BaselineTaskId == bf).PlannedFinish == D("2027-03-15"), "planned finish: baseline row with PO task");
    Ok(pf.Rows.Find(x => x.BaselineTaskId == bOrphan).PlannedFinish == null, "planned finish: baseline-only row stays empty");
    Ok(pf.Rows.Find(x => x.TaskId == tActual).PlannedFinish == D("2027-04-30"), "planned finish: row created by an actual");
    Ok(pf.Rows.Find(x => x.TaskId == tOpen).PlannedFinish == null, "planned finish: task without finish");
    Ok(pf.Rows.Find(x => x.TaskId == null && x.BaselineTaskId == null).PlannedFinish == null, "planned finish: actuals without task");
    // msdyn_scheduledend (UserLocal, UTC instant) → local day; a date-only value keeps its day; Kind Unspecified as axz_cutoffdate.
    TimeZoneInfo madrid;
    try { madrid = TimeZoneInfo.FindSystemTimeZoneById("Romance Standard Time"); } catch (TimeZoneNotFoundException) { madrid = TimeZoneInfo.FindSystemTimeZoneById("Europe/Madrid"); }
    var late = EvmCalculator.LocalDay(U("2027-03-14T23:30:00Z"), true, madrid);
    Ok(late == D("2027-03-15") && late.Value.Kind == DateTimeKind.Unspecified, "local day of a UTC finish after 23:00 UTC (winter, UTC+1)");
    Ok(EvmCalculator.LocalDay(U("2027-06-30T16:00:00Z"), true, madrid) == D("2027-06-30"), "local day of a summer finish");
    Ok(EvmCalculator.LocalDay(D("2027-03-14"), false, madrid) == D("2027-03-14"), "date-only finish keeps its day");
    Ok(EvmCalculator.LocalDay(null, true, madrid) == null, "empty finish");
}
// --- SnapshotLineReconciler ---
{
    KeyValuePair<Guid, string> OL(Guid id, string k) => new KeyValuePair<Guid, string>(id, k);
    var i1 = Guid.NewGuid(); var i2 = Guid.NewGuid(); var i3 = Guid.NewGuid();
    var oldL = new List<KeyValuePair<Guid, string>> { OL(i1, "a"), OL(i2, "b"), OL(i3, "c") };
    // all match: only updates, in new order
    var p1 = SnapshotLineReconciler.Plan(oldL, new List<string> { "c", "a", "b" });
    Ok(p1.Reconcilable && p1.Updates.Count == 3 && p1.CreateIndexes.Count == 0 && p1.DeleteIds.Count == 0, "reconcile all match");
    Ok(p1.Updates[0].ExistingId == i3 && p1.Updates[0].NewIndex == 0 && p1.Updates[1].ExistingId == i1 && p1.Updates[2].ExistingId == i2, "reconcile ids");
    // new lines
    var p2 = SnapshotLineReconciler.Plan(oldL, new List<string> { "a", "b", "c", "d", "e" });
    Ok(p2.Reconcilable && p2.Updates.Count == 3 && p2.CreateIndexes.Count == 2 && p2.CreateIndexes[0] == 3 && p2.CreateIndexes[1] == 4 && p2.DeleteIds.Count == 0, "reconcile new");
    // surplus lines
    var p3 = SnapshotLineReconciler.Plan(oldL, new List<string> { "b" });
    Ok(p3.Reconcilable && p3.Updates.Count == 1 && p3.Updates[0].ExistingId == i2 && p3.CreateIndexes.Count == 0 && p3.DeleteIds.Count == 2 && p3.DeleteIds.Contains(i1) && p3.DeleteIds.Contains(i3), "reconcile surplus");
    // mix: a kept, b and c deleted, d new
    var p4 = SnapshotLineReconciler.Plan(oldL, new List<string> { "d", "a" });
    Ok(p4.Reconcilable && p4.Updates.Count == 1 && p4.Updates[0].ExistingId == i1 && p4.Updates[0].NewIndex == 1 && p4.CreateIndexes.Count == 1 && p4.CreateIndexes[0] == 0 && p4.DeleteIds.Count == 2, "reconcile mix");
    // no old lines / no new lines
    var p5 = SnapshotLineReconciler.Plan(new List<KeyValuePair<Guid, string>>(), new List<string> { "a" });
    Ok(p5.Reconcilable && p5.Updates.Count == 0 && p5.CreateIndexes.Count == 1, "reconcile empty old");
    var p6 = SnapshotLineReconciler.Plan(oldL, new List<string>());
    Ok(p6.Reconcilable && p6.DeleteIds.Count == 3, "reconcile empty new");
    // duplicate key in new lines / in old lines: not reconcilable
    var p7 = SnapshotLineReconciler.Plan(oldL, new List<string> { "a", "a" });
    Ok(!p7.Reconcilable && p7.Updates.Count == 0 && p7.CreateIndexes.Count == 0 && p7.DeleteIds.Count == 0, "reconcile duplicate new");
    var p8 = SnapshotLineReconciler.Plan(new List<KeyValuePair<Guid, string>> { OL(i1, "a"), OL(i2, "a") }, new List<string> { "a" });
    Ok(!p8.Reconcilable, "reconcile duplicate old");
}
Console.WriteLine("OK");
