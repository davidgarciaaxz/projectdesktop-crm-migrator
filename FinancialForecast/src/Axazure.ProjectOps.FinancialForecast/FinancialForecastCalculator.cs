using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace Axazure.ProjectOps.FinancialForecast
{
    public class ForecastAssignment
    {
        public Guid Id;
        public Guid? TaskId;
        public Guid? ProjectTeamId;
        public string PlannedWorkJson;
        /// <summary>Cost or sales contour (price per hour). Ignored when Measure = 3.</summary>
        public string ContourJson;
    }

    public class ForecastTeamMember
    {
        public string Name;
        public Guid? RoleId;
        public string Role;
    }

    public class ForecastRow
    {
        public string Period;
        public Guid? TaskId;
        public string TaskName;
        public Guid? ProjectTeamId;
        public string Member;
        public Guid? RoleId;
        public string Role;
        public decimal Hours;
        public decimal Amount;
    }

    public class ForecastResult
    {
        public int Measure;
        public int Granularity;
        public string TimeZoneId;
        public int Assignments;
        public List<ForecastRow> Rows = new List<ForecastRow>();
        public List<string> Warnings = new List<string>();
        public decimal TotalHours;
        public decimal TotalAmount;

        public string ToJson(Guid projectId)
        {
            var sb = new StringBuilder("{");
            sb.Append("\"projectId\":").Append(ForecastSupport.Quote(projectId.ToString("D")));
            sb.Append(",\"measure\":").Append(Measure.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"granularity\":").Append(Granularity.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"timeZone\":").Append(ForecastSupport.Quote(TimeZoneId));
            sb.Append(",\"rows\":[").Append(string.Join(",", Rows.Select(r =>
                "{\"period\":" + ForecastSupport.Quote(r.Period)
                + ",\"taskId\":" + Id(r.TaskId) + ",\"taskName\":" + ForecastSupport.Quote(r.TaskName)
                + ",\"projectTeamId\":" + Id(r.ProjectTeamId) + ",\"member\":" + ForecastSupport.Quote(r.Member)
                + ",\"roleId\":" + Id(r.RoleId) + ",\"role\":" + ForecastSupport.Quote(r.Role)
                + ",\"hours\":" + ForecastSupport.Num2(r.Hours) + ",\"amount\":" + ForecastSupport.Num2(r.Amount) + "}")));
            sb.Append("],\"totals\":{\"hours\":").Append(ForecastSupport.Num2(TotalHours));
            sb.Append(",\"amount\":").Append(ForecastSupport.Num2(TotalAmount)).Append('}');
            sb.Append(",\"assignments\":").Append(Assignments.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"warnings\":[").Append(string.Join(",", Warnings.Select(w => ForecastSupport.Quote(w)))).Append("]}");
            return sb.ToString();
        }

        static string Id(Guid? g) { return g.HasValue ? ForecastSupport.Quote(g.Value.ToString("D")) : "null"; }
    }

    /// <summary>Planned labor per period: hours × price per hour. Pure logic, no Dataverse access.</summary>
    public static class FinancialForecastCalculator
    {
        public const int MaxWarnings = 50;
        static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        static readonly Regex MsDate = new Regex(@"Date\(\s*(-?\d+)\s*(?:[+-]\d{4})?\s*\)", RegexOptions.Compiled);

        class PriceBand { public DateTime Start, End; public decimal Price; }
        class Acc { public string Period; public Guid? TaskId, TeamId; public decimal Hours, Amount; }

        /// <param name="measure">1 = cost, 2 = sales, 3 = hours.</param>
        /// <param name="granularity">1 = month, 2 = day.</param>
        /// <param name="fromDate">First local day included (optional).</param>
        /// <param name="toDate">Last local day included (optional).</param>
        public static ForecastResult Calculate(int measure, int granularity, TimeZoneInfo zone, DateTime? fromDate, DateTime? toDate,
            IEnumerable<ForecastAssignment> assignments, IDictionary<Guid, string> taskNames, IDictionary<Guid, ForecastTeamMember> team)
        {
            if (measure < 1 || measure > 3) throw new ArgumentOutOfRangeException("measure", "Measure must be 1 (cost), 2 (sales) or 3 (hours).");
            if (granularity < 1 || granularity > 2) throw new ArgumentOutOfRangeException("granularity", "Granularity must be 1 (month) or 2 (day).");
            taskNames = taskNames ?? new Dictionary<Guid, string>();
            team = team ?? new Dictionary<Guid, ForecastTeamMember>();
            var res = new ForecastResult { Measure = measure, Granularity = granularity, TimeZoneId = zone.Id };
            DateTime? from = fromDate.HasValue ? fromDate.Value.Date : (DateTime?)null;
            DateTime? to = toDate.HasValue ? toDate.Value.Date : (DateTime?)null;
            string format = granularity == 1 ? "yyyy-MM" : "yyyy-MM-dd";
            var acc = new Dictionary<string, Acc>();

            foreach (var a in assignments ?? new ForecastAssignment[0])
            {
                res.Assignments++;
                if (string.IsNullOrWhiteSpace(a.PlannedWorkJson) || a.PlannedWorkJson.Trim() == "[]") continue;
                List<PriceBand> bands = null;
                if (measure != 3)
                {
                    bands = ParseBands(a.ContourJson);
                    if (bands == null) { Warn(res, "Assignment " + a.Id.ToString("D") + " ignored: price contour is empty or malformed."); continue; }
                }
                var work = ParseWork(a.PlannedWorkJson);
                if (work == null) { Warn(res, "Assignment " + a.Id.ToString("D") + " ignored: planned work is malformed."); continue; }

                foreach (var w in work)
                {
                    DateTime day = TimeZoneInfo.ConvertTimeFromUtc(w.Item1, zone).Date;
                    if ((from.HasValue && day < from.Value) || (to.HasValue && day > to.Value)) continue;
                    decimal amount = w.Item2;
                    if (measure != 3)
                    {
                        var band = bands.FirstOrDefault(b => b.Start <= w.Item1 && w.Item1 < b.End);
                        if (band == null)
                        {
                            amount = 0m;
                            Warn(res, "Assignment " + a.Id.ToString("D") + ": no price for " + day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "; amount 0.");
                        }
                        else amount = w.Item2 * band.Price;
                    }
                    string period = day.ToString(format, CultureInfo.InvariantCulture);
                    string key = period + "|" + a.TaskId + "|" + a.ProjectTeamId;
                    Acc x;
                    if (!acc.TryGetValue(key, out x)) acc[key] = x = new Acc { Period = period, TaskId = a.TaskId, TeamId = a.ProjectTeamId };
                    x.Hours += w.Item2;
                    x.Amount += amount;
                }
            }

            foreach (var x in acc.Values)
            {
                string taskName = null, member = null, role = null; Guid? roleId = null;
                if (x.TaskId.HasValue) taskNames.TryGetValue(x.TaskId.Value, out taskName);
                ForecastTeamMember m;
                if (x.TeamId.HasValue && team.TryGetValue(x.TeamId.Value, out m)) { member = m.Name; role = m.Role; roleId = m.RoleId; }
                res.Rows.Add(new ForecastRow
                {
                    Period = x.Period, TaskId = x.TaskId, TaskName = taskName ?? "", ProjectTeamId = x.TeamId,
                    Member = member ?? "", RoleId = roleId, Role = role ?? "", Hours = x.Hours, Amount = x.Amount
                });
            }
            res.Rows = res.Rows.OrderBy(r => r.Period, StringComparer.Ordinal).ThenBy(r => r.TaskName, StringComparer.OrdinalIgnoreCase)
                .ThenBy(r => r.Member, StringComparer.OrdinalIgnoreCase).ToList();
            res.TotalHours = res.Rows.Sum(r => r.Hours);
            res.TotalAmount = res.Rows.Sum(r => r.Amount);
            return res;
        }

        static void Warn(ForecastResult r, string message) { if (r.Warnings.Count < MaxWarnings) r.Warnings.Add(message); }

        /// <summary>Accepts "\/Date(ms)\/", "/Date(ms)/" and "/Date(ms+0000)/". Returns UTC.</summary>
        public static bool TryParseMsDate(object value, out DateTime utc)
        {
            utc = default(DateTime);
            var s = value as string;
            if (s == null) return false;
            var m = MsDate.Match(s);
            long ms;
            if (!m.Success || !long.TryParse(m.Groups[1].Value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out ms)) return false;
            try { utc = Epoch.AddMilliseconds(ms); return true; }
            catch (ArgumentOutOfRangeException) { return false; }
        }

        static bool Get(object o, string key, out object v)
        {
            v = null;
            var d = o as Dictionary<string, object>;
            return d != null && d.TryGetValue(key, out v);
        }

        /// <summary>Null = empty or malformed document. Entries without valid Start/Hours are skipped.</summary>
        static List<Tuple<DateTime, decimal>> ParseWork(string json)
        {
            object root;
            var list = ForecastSupport.TryParseJson(json, out root) ? root as List<object> : null;
            if (list == null) return null;
            var result = new List<Tuple<DateTime, decimal>>();
            foreach (var item in list)
            {
                object s, h; DateTime start;
                if (Get(item, "Start", out s) && TryParseMsDate(s, out start) && Get(item, "Hours", out h) && h is decimal)
                    result.Add(Tuple.Create(start, (decimal)h));
            }
            return result;
        }

        static List<PriceBand> ParseBands(string json)
        {
            object root;
            var list = ForecastSupport.TryParseJson(json, out root) ? root as List<object> : null;
            if (list == null) return null;
            var result = new List<PriceBand>();
            foreach (var item in list)
            {
                object s, e, p; DateTime start, end;
                if (Get(item, "StartDateTime", out s) && TryParseMsDate(s, out start) && Get(item, "EndDateTime", out e) && TryParseMsDate(e, out end)
                    && Get(item, "UnitPrice", out p) && p is decimal)
                    result.Add(new PriceBand { Start = start, End = end, Price = (decimal)p });
            }
            return result;
        }
    }
}
