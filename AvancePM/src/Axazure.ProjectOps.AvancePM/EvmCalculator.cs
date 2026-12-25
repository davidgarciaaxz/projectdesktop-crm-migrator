using System;
using System.Collections.Generic;
using System.Linq;

namespace Axazure.ProjectOps.AvancePM
{
    // Pure EVM logic (no Dataverse). Mirrors tools/EvmCalcCheck, plus: calendar-prorated PV in the cutoff month, EV methods, EAC methods,
    // hours and Earned Schedule. Amounts may be negative (MPP adjustment resources): nothing is filtered or forced to zero.

    public class EvmBaselineTask { public Guid Id; public Guid? TaskId; public int? MppUid; public string Name; public string Wbs; public decimal Bac, BacHours; }
    /// <summary>Labor/Material = axz_laborcost/axz_materialcost of the baseline month (0 if unknown); they only split EV by cost type.</summary>
    public class EvmPeriod { public Guid TaskBaselineId; public DateTime Month; public decimal Cost, Hours, Labor, Material; }
    /// <summary>Finish = msdyn_scheduledend as the local calendar day (null if empty); stored on the snapshot line as axz_plannedfinish.</summary>
    public class EvmTask { public Guid Id; public string Subject, Wbs; public decimal? Percent; public DateTime? Finish; }
    /// <summary>Labor/Material/Expense = axz_actuallaborcost/axz_actualmaterialcost/axz_actualfixedcost. Any difference with Cost goes to expense (with a warning).</summary>
    public class EvmOpening { public int? MppUid; public Guid? TaskId; public decimal Cost, Hours, Labor, Material, Expense; }
    /// <summary>Cost bucket of a PO actual (msdyn_transactionclassification: Time → Labor, Material → Material, Expense/other → Expense).</summary>
    public enum CostKind { Expense, Labor, Material }
    public class EvmActual { public Guid? TaskId; public decimal Amount, Hours; public CostKind Kind; }
    /// <summary>Planned cost of the current plan on a local day (labor from assignments, material/expense from estimate lines). Used for ETC (plan) and the forecast part of the S-curve.</summary>
    public class EvmForecastItem { public DateTime Day; public decimal Amount; }
    /// <summary>Forecast month after the cutoff: planned cost (ETC of the month) and EV expected to be earned in it.</summary>
    public class EvmForecastMonth { public DateTime Month; public decimal Cost, Ev; }

    public class EvmRow
    {
        public Guid? TaskId, BaselineTaskId;
        public int? MppUid;
        public string Name, Wbs;
        public decimal Bac, BacHours, Pv, PvHours, AcOpening, AcPo, AcOpeningHours, AcPoHours, AcLabor, AcMaterial, AcExpense;
        public decimal? Percent;   // axz_pmpercentcomplete of the task, null if unknown
        public DateTime? PlannedFinish;   // finish of the PO task at the cutoff (axz_plannedfinish); null when the row has no PO task
        public decimal Ev, EvHours;
        /// <summary>Baseline cost of the task by type (sum of all its baseline months) and EV split in the same proportion (A.19).</summary>
        public decimal BacLabor, BacMaterial, BacPeriods, EvLabor, EvMaterial;
        public decimal Ac { get { return AcOpening + AcPo; } }
        public decimal AcHours { get { return AcOpeningHours + AcPoHours; } }
        public decimal Sv { get { return Ev - Pv; } }
        public decimal Cv { get { return Ev - Ac; } }
        /// <summary>Rows without a baseline task have no BAC/PV/EV: their indices stay empty (only AC counts).</summary>
        public decimal? Spi { get { return BaselineTaskId.HasValue ? EvmCalculator.Div(Ev, Pv) : null; } }
        public decimal? Cpi { get { return BaselineTaskId.HasValue ? EvmCalculator.Div(Ev, Ac) : null; } }
    }

    public class EvmResult
    {
        public List<EvmRow> Rows = new List<EvmRow>();
        public List<string> Warnings = new List<string>();
        public int EvMethod, EacMethod;
        public DateTime Cutoff;
        public decimal Bac, Pv, Ev, AcOpening, AcPo, Ac, AcLabor, AcMaterial, AcExpense, Sv, Cv, EacBudget;
        public decimal BacHours, PvHours, EvHours, AcHours, SvHours;
        // A.19: EV and CPI by cost type. EV of each task is split by the weight of labor and material in its baseline; CPI = EV of the type / AC of the type.
        public decimal EvLabor, EvMaterial;
        public decimal? CpiLabor, CpiMaterial;
        public decimal? Spi, Cpi, Eac, EacCpi, EacCpiSpi, EacManual, Etc, Vac, Tcpi, SpiHours, CpiHours;
        public decimal? PercentPlanned, PercentComplete;
        public decimal? EsDays, AtDays, SvtDays, Spit;
        // PMO OESIA 22/12/2026: EAC = AC + ETC of the current plan (main), BAC / CPI as "by performance" (secondary).
        public decimal? EtcPlan, EacPlan, VacPlan, VacCpi;
        // Earned Schedule in months (fractional ES), AT from the first month with PV of the current baseline, both included.
        public decimal? EsMonths, AtMonths, SvtMonths;
        // SCD = last month with PV; EAC_t = last month with planned cost; durations in months from the first PV month.
        public DateTime? Scd, Eact;
        public decimal? PdMonths, EactMonths, VactMonths, EactEsMonths, VactEsMonths;
        public List<EvmForecastMonth> Forecast;
    }

    public static class EvmCalculator
    {
        public static decimal? Div(decimal n, decimal d) { return d == 0m ? (decimal?)null : n / d; }

        /// <summary>Calendar day of a Dataverse date: UserLocal columns hold a UTC instant (converted to <paramref name="zone"/>),
        /// date-only ones the day itself. Kind Unspecified, as the snapshot's other date-only values (axz_cutoffdate).</summary>
        public static DateTime? LocalDay(DateTime? value, bool userLocal, TimeZoneInfo zone)
        {
            if (!value.HasValue) return null;
            DateTime day = userLocal ? TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(value.Value, DateTimeKind.Utc), zone).Date : value.Value.Date;
            return DateTime.SpecifyKind(day, DateTimeKind.Unspecified);
        }

        /// <param name="isWorkday">Project calendar. Used only to prorate the cutoff month.</param>
        /// <param name="eacManual">Project's manual EAC (method 4); null if empty.</param>
        public static EvmResult Calculate(DateTime cutoff, int evMethod, int eacMethod, decimal? eacManual,
            IList<EvmBaselineTask> baseline, IList<EvmPeriod> periods, IList<EvmTask> tasks, IList<EvmOpening> openings,
            IList<EvmActual> actuals, Func<DateTime, bool> isWorkday)
        {
            return Calculate(cutoff, evMethod, eacMethod, eacManual, baseline, periods, tasks, openings, actuals, isWorkday, null);
        }

        /// <param name="forecast">Planned cost of the current plan per local day; null = not available (ETC/EAC plan and EAC_t stay empty).</param>
        public static EvmResult Calculate(DateTime cutoff, int evMethod, int eacMethod, decimal? eacManual,
            IList<EvmBaselineTask> baseline, IList<EvmPeriod> periods, IList<EvmTask> tasks, IList<EvmOpening> openings,
            IList<EvmActual> actuals, Func<DateTime, bool> isWorkday, IList<EvmForecastItem> forecast)
        {
            var res = new EvmResult { Cutoff = cutoff.Date, EvMethod = evMethod, EacMethod = eacMethod, EacManual = eacManual };
            var po = tasks.ToDictionary(t => t.Id);
            var byTask = new Dictionary<Guid, EvmRow>();
            var byMpp = new Dictionary<int, EvmRow>();
            var cutMonth = new DateTime(cutoff.Year, cutoff.Month, 1);
            decimal frac = CutoffMonthFraction(cutMonth, cutoff.Date, isWorkday);

            // PV per baseline task: full months before the cutoff month + prorated cutoff month.
            var pvCost = new Dictionary<Guid, decimal>();
            var pvHours = new Dictionary<Guid, decimal>();
            var split = new Dictionary<Guid, decimal[]>();   // baseline task -> { labor, material, total } over all months
            foreach (var p in periods)
            {
                decimal[] sp;
                if (!split.TryGetValue(p.TaskBaselineId, out sp)) split[p.TaskBaselineId] = sp = new decimal[3];
                sp[0] += p.Labor; sp[1] += p.Material; sp[2] += p.Cost;
                decimal f = p.Month < cutMonth ? 1m : p.Month == cutMonth ? frac : 0m;
                if (f == 0m) continue;
                decimal c, h;
                pvCost[p.TaskBaselineId] = (pvCost.TryGetValue(p.TaskBaselineId, out c) ? c : 0m) + p.Cost * f;
                pvHours[p.TaskBaselineId] = (pvHours.TryGetValue(p.TaskBaselineId, out h) ? h : 0m) + p.Hours * f;
            }

            foreach (var b in baseline)
            {
                var row = new EvmRow { TaskId = b.TaskId, BaselineTaskId = b.Id, MppUid = b.MppUid, Name = b.Name, Wbs = b.Wbs, Bac = b.Bac, BacHours = b.BacHours };
                decimal v;
                if (pvCost.TryGetValue(b.Id, out v)) row.Pv = v;
                if (pvHours.TryGetValue(b.Id, out v)) row.PvHours = v;
                decimal[] bs;
                if (split.TryGetValue(b.Id, out bs)) { row.BacLabor = bs[0]; row.BacMaterial = bs[1]; row.BacPeriods = bs[2]; }
                EvmTask t;
                if (b.TaskId.HasValue && po.TryGetValue(b.TaskId.Value, out t))
                {
                    row.Percent = t.Percent;
                    row.PlannedFinish = t.Finish;
                    if (string.IsNullOrWhiteSpace(row.Name)) row.Name = t.Subject;
                    if (string.IsNullOrWhiteSpace(row.Wbs)) row.Wbs = t.Wbs;
                }
                else res.Warnings.Add("Baseline task '" + b.Name + "' has no linked task in the project: percent complete empty (EV = 0).");
                res.Rows.Add(row);
                if (b.TaskId.HasValue && !byTask.ContainsKey(b.TaskId.Value)) byTask[b.TaskId.Value] = row;
                if (b.MppUid.HasValue && !byMpp.ContainsKey(b.MppUid.Value)) byMpp[b.MppUid.Value] = row;
            }

            int unsplit = 0;
            foreach (var o in openings)
            {
                EvmRow row = null;
                if (o.TaskId.HasValue) byTask.TryGetValue(o.TaskId.Value, out row);
                if (row == null && o.MppUid.HasValue) byMpp.TryGetValue(o.MppUid.Value, out row);
                if (row == null)
                {
                    EvmTask t = null;
                    if (o.TaskId.HasValue) po.TryGetValue(o.TaskId.Value, out t);
                    row = new EvmRow { TaskId = o.TaskId, MppUid = o.MppUid, Name = t != null ? t.Subject : "MPP " + o.MppUid, Wbs = t != null ? t.Wbs : null, Percent = t != null ? t.Percent : null,
                        PlannedFinish = t != null ? t.Finish : null };
                    res.Rows.Add(row);
                    if (o.TaskId.HasValue) byTask[o.TaskId.Value] = row;
                    if (o.MppUid.HasValue && !byMpp.ContainsKey(o.MppUid.Value)) byMpp[o.MppUid.Value] = row;
                }
                if (!row.MppUid.HasValue) row.MppUid = o.MppUid;
                row.AcOpening += o.Cost;
                row.AcOpeningHours += o.Hours;
                decimal rest = o.Cost - o.Labor - o.Material - o.Expense;   // keeps labor + material + expense = AC
                if (rest != 0m) { unsplit++; }
                row.AcLabor += o.Labor; row.AcMaterial += o.Material; row.AcExpense += o.Expense + rest;
            }

            if (unsplit > 0) res.Warnings.Add(unsplit + " opening balance row(s) where actual cost differs from labor + material + fixed: the difference is counted as expense.");
            EvmRow noTask = null;
            foreach (var a in actuals)
            {
                EvmRow row;
                if (a.TaskId.HasValue)
                {
                    if (!byTask.TryGetValue(a.TaskId.Value, out row))
                    {
                        EvmTask t;
                        po.TryGetValue(a.TaskId.Value, out t);
                        row = new EvmRow { TaskId = a.TaskId, Name = t != null ? t.Subject : a.TaskId.Value.ToString("D"), Wbs = t != null ? t.Wbs : null, Percent = t != null ? t.Percent : null,
                            PlannedFinish = t != null ? t.Finish : null };
                        res.Rows.Add(row);
                        byTask[a.TaskId.Value] = row;
                    }
                }
                else
                {
                    if (noTask == null)
                    {
                        noTask = new EvmRow { Name = "(actuals without task)" };
                        res.Rows.Add(noTask);
                        res.Warnings.Add("There are actuals without a task: included in AC under '(actuals without task)'.");
                    }
                    row = noTask;
                }
                row.AcPo += a.Amount;
                row.AcPoHours += a.Hours;
                if (a.Kind == CostKind.Labor) row.AcLabor += a.Amount; else if (a.Kind == CostKind.Material) row.AcMaterial += a.Amount; else row.AcExpense += a.Amount;
            }

            foreach (var r in res.Rows)
            {
                decimal pct = r.Percent ?? 0m, ratio = pct / 100m;
                switch (evMethod)
                {
                    case 2: ratio = pct >= 100m ? 1m : 0m; break;             // 0/100
                    case 3: ratio = pct >= 100m ? 1m : pct > 0m ? 0.5m : 0m; break; // 50/50
                }
                if (evMethod == 4) { r.Ev = r.Pv; r.EvHours = r.PvHours; }          // LOE: earned = planned
                else { r.Ev = r.Bac * ratio; r.EvHours = r.BacHours * ratio; }
                // Split EV by the weight of each type in the task baseline (rows with no baseline months keep EV by type 0).
                if (r.BacPeriods != 0m) { r.EvLabor = r.Ev * r.BacLabor / r.BacPeriods; r.EvMaterial = r.Ev * r.BacMaterial / r.BacPeriods; }
            }

            // Header: indices over totals, never an average of task indices.
            res.Bac = res.Rows.Sum(r => r.Bac); res.Pv = res.Rows.Sum(r => r.Pv); res.Ev = res.Rows.Sum(r => r.Ev);
            res.AcOpening = res.Rows.Sum(r => r.AcOpening); res.AcPo = res.Rows.Sum(r => r.AcPo); res.Ac = res.AcOpening + res.AcPo;
            res.AcLabor = res.Rows.Sum(r => r.AcLabor); res.AcMaterial = res.Rows.Sum(r => r.AcMaterial); res.AcExpense = res.Rows.Sum(r => r.AcExpense);
            res.BacHours = res.Rows.Sum(r => r.BacHours); res.PvHours = res.Rows.Sum(r => r.PvHours);
            res.EvHours = res.Rows.Sum(r => r.EvHours); res.AcHours = res.Rows.Sum(r => r.AcHours);
            res.Sv = res.Ev - res.Pv; res.Cv = res.Ev - res.Ac; res.SvHours = res.EvHours - res.PvHours;
            res.Spi = Div(res.Ev, res.Pv); res.Cpi = Div(res.Ev, res.Ac);
            res.EvLabor = res.Rows.Sum(r => r.EvLabor); res.EvMaterial = res.Rows.Sum(r => r.EvMaterial);
            res.CpiLabor = Div(res.EvLabor, res.AcLabor); res.CpiMaterial = Div(res.EvMaterial, res.AcMaterial);
            res.SpiHours = Div(res.EvHours, res.PvHours); res.CpiHours = Div(res.EvHours, res.AcHours);
            res.PercentPlanned = Div(res.Pv, res.Bac) * 100m; res.PercentComplete = Div(res.Ev, res.Bac) * 100m;

            res.EacCpi = res.Cpi.HasValue ? Div(res.Bac, res.Cpi.Value) : null;
            res.EacBudget = res.Ac + (res.Bac - res.Ev);
            decimal? cs = res.Cpi.HasValue && res.Spi.HasValue ? res.Cpi * res.Spi : null;
            res.EacCpiSpi = cs.HasValue && cs.Value != 0m ? res.Ac + (res.Bac - res.Ev) / cs.Value : (decimal?)null;
            switch (eacMethod)
            {
                case 2: res.Eac = res.EacBudget; break;
                case 3: res.Eac = res.EacCpiSpi; break;
                case 4: res.Eac = eacManual; break;
                default: res.Eac = res.EacCpi; break;   // 1, and 5 until the plan is known (set below)
            }
            res.Etc = res.Eac - res.Ac; res.Vac = res.Bac - res.Eac; res.Tcpi = Div(res.Bac - res.Ev, res.Bac - res.Ac);

            EarnedSchedule(res, periods, cutoff.Date);
            PlanForecast(res, forecast, cutoff.Date);
            ScheduleInMonths(res, periods, cutoff.Date, frac);
            if (eacMethod == 5)   // AC + ETC of the current plan (PMO OESIA default)
            {
                if (res.EacPlan.HasValue) res.Eac = res.EacPlan;
                else { res.Eac = res.EacCpi; res.Warnings.Add("EAC method 'AC + ETC (plan)': the plan's remaining cost is not available, EAC = BAC / CPI."); }
                res.Etc = res.Eac - res.Ac; res.Vac = res.Bac - res.Eac;
            }
            return res;
        }

        /// <summary>ETC (plan) = planned cost after the cutoff day; EAC (plan) = AC + ETC; VAC (plan) = BAC − EAC. Also the monthly forecast for the S-curve:
        /// cost per month after the cutoff (the rest of the cutoff month goes to the cutoff month) and the EV still to earn (BAC − EV) spread in proportion to that cost.</summary>
        static void PlanForecast(EvmResult r, IList<EvmForecastItem> forecast, DateTime cutoff)
        {
            r.VacCpi = r.EacCpi.HasValue ? r.Bac - r.EacCpi.Value : (decimal?)null;
            if (forecast == null) return;
            var future = forecast.Where(f => f.Day.Date > cutoff).ToList();
            decimal etc = future.Sum(f => f.Amount);
            r.EtcPlan = etc; r.EacPlan = r.Ac + etc; r.VacPlan = r.Bac - r.EacPlan;
            var months = future.GroupBy(f => new DateTime(f.Day.Year, f.Day.Month, 1)).OrderBy(g => g.Key)
                .Select(g => new EvmForecastMonth { Month = g.Key, Cost = g.Sum(f => f.Amount) }).Where(m => m.Cost != 0m).ToList();
            decimal remainingEv = r.Bac - r.Ev;
            foreach (var m in months) m.Ev = etc == 0m ? 0m : remainingEv * m.Cost / etc;
            r.Forecast = months;
            // EAC_t = last month with planned cost (the cutoff month when nothing is left).
            var cutMonth = new DateTime(cutoff.Year, cutoff.Month, 1);
            r.Eact = months.Count > 0 ? months[months.Count - 1].Month : cutMonth;
        }

        /// <summary>Earned Schedule in months (PMI): ES = C + (EV − PV_C) / (PV_C+1 − PV_C), C = complete months whose cumulative PV ≤ EV.
        /// AT = months from the first month with PV up to the cutoff month, both included (cutoff month prorated with <paramref name="cutoffFraction"/>).
        /// PD = months from the first to the last month with PV; SCD = last month with PV. EAC_t (plan) and VAC_t (plan) use the last month with planned cost;
        /// EAC_t (ES) = PD / SPI(t) and VAC_t (ES) = PD − EAC_t (ES). Negative VAC_t = finishing later than planned.</summary>
        static void ScheduleInMonths(EvmResult r, IList<EvmPeriod> periods, DateTime cutoff, decimal cutoffFraction)
        {
            var byMonth = periods.GroupBy(p => p.Month).OrderBy(g => g.Key).Select(g => new { Month = g.Key, Cost = g.Sum(p => p.Cost) }).ToList();
            int first = byMonth.FindIndex(m => m.Cost != 0m), last = byMonth.FindLastIndex(m => m.Cost != 0m);
            if (first < 0) return;
            DateTime start = byMonth[first].Month;
            var plan = new List<decimal>();
            for (DateTime m = start; m <= byMonth[last].Month; m = m.AddMonths(1))
            {
                var hit = byMonth.FirstOrDefault(x => x.Month == m);
                plan.Add(hit == null ? 0m : hit.Cost);
            }
            r.PdMonths = plan.Count;
            r.Scd = byMonth[last].Month;

            decimal es = plan.Count, before = 0m;
            for (int i = 0; i < plan.Count; i++)
            {
                decimal next = before + plan[i];
                if (r.Ev < next)
                {
                    es = i + (next == before ? 0m : Math.Max(0m, Math.Min(1m, (r.Ev - before) / (next - before))));
                    break;
                }
                before = next;
            }
            var cutMonth = new DateTime(cutoff.Year, cutoff.Month, 1);
            int monthsBefore = (cutMonth.Year - start.Year) * 12 + cutMonth.Month - start.Month;
            decimal at = monthsBefore < 0 ? 0m : monthsBefore + cutoffFraction;
            if (at > 0m)
            {
                r.EsMonths = es; r.AtMonths = at; r.SvtMonths = es - at; r.Spit = es / at;
                if (r.Spit.Value != 0m) { r.EactEsMonths = r.PdMonths / r.Spit.Value; r.VactEsMonths = r.PdMonths - r.EactEsMonths; }
            }
            if (r.Eact.HasValue)
            {
                r.EactMonths = (r.Eact.Value.Year - start.Year) * 12 + r.Eact.Value.Month - start.Month + 1;
                r.VactMonths = r.PdMonths - r.EactMonths;
            }
        }

        /// <summary>Share of the cutoff month already elapsed, by working days of the project calendar (month with no working days: 1 only when the cutoff is the last day).</summary>
        public static decimal CutoffMonthFraction(DateTime monthStart, DateTime cutoff, Func<DateTime, bool> isWorkday)
        {
            int total = 0, elapsed = 0;
            int days = DateTime.DaysInMonth(monthStart.Year, monthStart.Month);
            for (int i = 0; i < days; i++)
            {
                DateTime d = monthStart.AddDays(i);
                if (!isWorkday(d)) continue;
                total++;
                if (d <= cutoff) elapsed++;
            }
            if (total == 0) return cutoff >= monthStart.AddDays(days - 1) ? 1m : 0m;
            return (decimal)elapsed / total;
        }

        // Standard Earned Schedule (calendar days): ES = time at which the cumulative PV curve equals today's EV; AT = days elapsed since the plan start.
        // ponytail: linear interpolation inside the month, plan start = first month with planned cost.
        static void EarnedSchedule(EvmResult r, IList<EvmPeriod> periods, DateTime cutoff)
        {
            var byMonth = periods.GroupBy(p => p.Month).OrderBy(g => g.Key).Select(g => new { Month = g.Key, Cost = g.Sum(p => p.Cost) }).ToList();
            if (byMonth.Count == 0) return;
            DateTime start = byMonth[0].Month;
            decimal cum = 0m;
            double es = 0;
            bool found = false;
            foreach (var m in byMonth)
            {
                decimal next = cum + m.Cost;
                int len = DateTime.DaysInMonth(m.Month.Year, m.Month.Month);
                double before = (m.Month - start).TotalDays;
                if (r.Ev < next || m == byMonth[byMonth.Count - 1])
                {
                    double share = next == cum ? 0 : (double)Math.Max(0m, Math.Min(1m, (r.Ev - cum) / (next - cum)));
                    es = before + share * len; found = true; break;
                }
                cum = next;
            }
            if (!found) return;
            double at = Math.Max(0, (cutoff - start).TotalDays + 1);
            r.EsDays = (decimal)es; r.AtDays = (decimal)at; r.SvtDays = (decimal)(es - at);
            r.Spit = at == 0 ? (decimal?)null : (decimal)(es / at);
        }
    }
}
