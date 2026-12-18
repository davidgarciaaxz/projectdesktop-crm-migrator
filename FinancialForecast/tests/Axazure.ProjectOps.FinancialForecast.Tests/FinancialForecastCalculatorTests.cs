using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Axazure.ProjectOps.FinancialForecast;

namespace Axazure.ProjectOps.FinancialForecast.Tests
{
    public static class FinancialForecastCalculatorTests
    {
        const string LinproWork = "[{\"End\":\"\\/Date(1917183600000)\\/\",\"Hours\":8,\"Start\":\"\\/Date(1917154800000)\\/\"},{\"End\":\"\\/Date(1917270000000)\\/\",\"Hours\":9,\"Start\":\"\\/Date(1917237600000)\\/\"},{\"End\":\"\\/Date(1917343800000)\\/\",\"Hours\":5.5,\"Start\":\"\\/Date(1917324000000)\\/\"},{\"End\":\"\\/Date(1917615600000)\\/\",\"Hours\":9,\"Start\":\"\\/Date(1917583200000)\\/\"},{\"End\":\"\\/Date(1917702000000)\\/\",\"Hours\":9,\"Start\":\"\\/Date(1917669600000)\\/\"},{\"End\":\"\\/Date(1917788400000)\\/\",\"Hours\":9,\"Start\":\"\\/Date(1917756000000)\\/\"},{\"End\":\"\\/Date(1917865800000)\\/\",\"Hours\":6.5,\"Start\":\"\\/Date(1917842400000)\\/\"}]";
        const string LinproContour = "[{\"EndDateTime\":\"\\/Date(1917907200000)\\/\",\"StartDateTime\":\"\\/Date(1917129600000)\\/\",\"UnitPrice\":47.3}]";
        static readonly Guid Project = new Guid("11111111-1111-1111-1111-111111111111");
        static readonly Guid Task = new Guid("22222222-2222-2222-2222-222222222222");
        static readonly Guid TeamId = new Guid("33333333-3333-3333-3333-333333333333");
        static readonly Guid RoleId = new Guid("44444444-4444-4444-4444-444444444444");
        static readonly Guid AssignmentId = new Guid("55555555-5555-5555-5555-555555555555");
        static readonly TimeZoneInfo Madrid = ForecastSupport.ResolveZone(null);

        static int _failed;

        public static int Main()
        {
            Run("1 LINPRO real case", LinproRealCase);
            Run("2 two price bands", TwoPriceBands);
            Run("3 day without price", DayWithoutPrice);
            Run("4 23:30 UTC counts on next local day", LateUtcStart);
            Run("5 From/To filter", DateRangeFilter);
            Run("6 malformed JSON", MalformedJson);
            Run("7 empty planned work ignored silently", EmptyPlannedWork);
            Console.WriteLine(_failed == 0 ? "ALL TESTS PASSED" : _failed + " TEST(S) FAILED");
            return _failed == 0 ? 0 : 1;
        }

        static void Run(string name, Action test)
        {
            try { test(); Console.WriteLine("PASS " + name); }
            catch (Exception ex) { _failed++; Console.WriteLine("FAIL " + name + ": " + ex.Message); }
        }

        static void Check(bool ok, string message) { if (!ok) throw new Exception(message); }
        static void Eq<T>(T expected, T actual, string what) { Check(Equals(expected, actual), what + ": expected " + expected + " but was " + actual); }

        static string MsDate(DateTime utc) { return "\\/Date(" + (long)(utc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds + ")\\/"; }
        static DateTime Utc(int y, int m, int d, int h = 0, int mi = 0) { return new DateTime(y, m, d, h, mi, 0, DateTimeKind.Utc); }
        static string Work(params Tuple<DateTime, double>[] w)
        {
            return "[" + string.Join(",", w.Select(x => "{\"Start\":\"" + MsDate(x.Item1) + "\",\"End\":\"" + MsDate(x.Item1.AddHours(8)) + "\",\"Hours\":"
                + x.Item2.ToString(CultureInfo.InvariantCulture) + "}")) + "]";
        }
        static string Band(DateTime s, DateTime e, string price) { return "{\"StartDateTime\":\"" + MsDate(s) + "\",\"EndDateTime\":\"" + MsDate(e) + "\",\"UnitPrice\":" + price + "}"; }

        static ForecastResult Calc(int measure, int granularity, string work, string contour, DateTime? from = null, DateTime? to = null)
        {
            var a = new ForecastAssignment { Id = AssignmentId, TaskId = Task, ProjectTeamId = TeamId, PlannedWorkJson = work, ContourJson = contour };
            var tasks = new Dictionary<Guid, string> { { Task, "Design" } };
            var team = new Dictionary<Guid, ForecastTeamMember> { { TeamId, new ForecastTeamMember { Name = "Ana", RoleId = RoleId, Role = "Consultant" } } };
            return FinancialForecastCalculator.Calculate(measure, granularity, Madrid, from, to, new[] { a }, tasks, team);
        }

        static void LinproRealCase()
        {
            var r = Calc(1, 1, LinproWork, LinproContour);
            Eq(1, r.Rows.Count, "rows");
            Eq("2030-10", r.Rows[0].Period, "period");
            Eq(56m, r.Rows[0].Hours, "hours");
            Eq(2648.80m, Math.Round(r.Rows[0].Amount, 2), "amount");
            Eq(0, r.Warnings.Count, "warnings");
            Console.WriteLine("  ResultJson: " + r.ToJson(Project));

            Eq(56m, Calc(3, 1, LinproWork, null).Rows[0].Amount, "measure 3 amount");
            var d = Calc(1, 2, LinproWork, LinproContour);
            Eq(7, d.Rows.Count, "daily rows");
            Eq("2030-10-02", d.Rows[0].Period, "first day");
            Eq(8m, d.Rows[0].Hours, "first day hours");
            Eq(378.40m, Math.Round(d.Rows[0].Amount, 2), "first day amount");
        }

        static void TwoPriceBands()
        {
            var work = Work(Tuple.Create(Utc(2030, 10, 2, 7), 8d), Tuple.Create(Utc(2030, 10, 3, 7), 8d));
            string contour = "[" + Band(Utc(2030, 10, 1), Utc(2030, 10, 3), "46.15") + "," + Band(Utc(2030, 10, 3), Utc(2030, 11, 1), "47.30") + "]";
            var r = Calc(1, 2, work, contour);
            Eq(369.20m, r.Rows[0].Amount, "first day at 46.15");
            Eq(378.40m, r.Rows[1].Amount, "second day at 47.30");
            Eq(0, r.Warnings.Count, "warnings");
        }

        static void DayWithoutPrice()
        {
            var work = Work(Tuple.Create(Utc(2030, 10, 2, 7), 8d), Tuple.Create(Utc(2030, 10, 3, 7), 8d));
            var r = Calc(1, 2, work, "[" + Band(Utc(2030, 10, 1), Utc(2030, 10, 3), "46.15") + "]");
            Eq(0m, r.Rows[1].Amount, "amount without price");
            Eq(8m, r.Rows[1].Hours, "hours kept");
            Eq(1, r.Warnings.Count, "warnings");
            Check(r.Warnings[0].Contains(AssignmentId.ToString("D")) && r.Warnings[0].Contains("2030-10-03"), "warning text: " + r.Warnings[0]);
        }

        static void LateUtcStart()
        {
            var work = Work(Tuple.Create(Utc(2030, 10, 2, 23, 30), 4d), Tuple.Create(Utc(2030, 10, 31, 23, 30), 2d));
            var contour = "[" + Band(Utc(2030, 10, 1), Utc(2031, 1, 1), "10") + "]";
            var d = Calc(1, 2, work, contour);
            Eq("2030-10-03", d.Rows[0].Period, "local day (CEST)");
            Eq("2030-11-01", d.Rows[1].Period, "local day (CET)");
            Eq("2030-11", Calc(3, 1, work, null).Rows[1].Period, "month rollover");
        }

        static void DateRangeFilter()
        {
            var r = Calc(3, 2, LinproWork, null, new DateTime(2030, 10, 3), new DateTime(2030, 10, 7));
            Eq(3, r.Rows.Count, "rows in range");
            Eq("2030-10-03", r.Rows[0].Period, "first");
            Eq("2030-10-07", r.Rows[2].Period, "last (ToDate inclusive)");
        }

        static void EmptyPlannedWork()
        {
            foreach (var empty in new[] { "[]", null, "", "   " })
            {
                var r = Calc(1, 1, empty, LinproContour);
                Eq(0, r.Rows.Count, "rows for '" + empty + "'");
                Eq(0, r.Warnings.Count, "warnings for '" + empty + "'");
            }
        }

        static void MalformedJson()
        {
            foreach (var bad in new[] { "null", "[{\"Start\":", "not json" })
            {
                var r = Calc(1, 1, bad, LinproContour);
                Eq(0, r.Rows.Count, "rows for '" + bad + "'");
                Eq(1, r.Warnings.Count, "warnings for '" + bad + "'");
                Check(r.Warnings[0].Contains("planned work is malformed"), "warning text: " + r.Warnings[0]);
            }
            var c = Calc(1, 1, LinproWork, "{broken");
            Eq(0, c.Rows.Count, "rows with bad contour");
            Eq(1, c.Warnings.Count, "warnings with bad contour");
        }
    }
}
