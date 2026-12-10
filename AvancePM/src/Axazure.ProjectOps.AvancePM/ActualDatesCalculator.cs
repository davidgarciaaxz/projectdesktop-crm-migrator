using System;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>Effective values (Target, else pre-image). Start/Finish/Actual* come from the pre-image; Start/Finish are UTC.</summary>
    public class ActualDatesInput
    {
        public bool IsSummary;
        public decimal? Pct;                // axz_pmpercentcomplete, 0-100
        public decimal? Effort;             // msdyn_effortcompleted
        public DateTime? ActualStart, ActualFinish;
        public DateTime? Start;             // msdyn_start (UTC)
        public DateTime Today;              // today as a date in the configured time zone (see TodayIn)
        public bool TargetHasActualStart, TargetHasActualFinish;
    }

    /// <summary>What to write: Write=false -> leave untouched; Write=true, Value=null -> clear; otherwise set Value (date only, Kind Unspecified).</summary>
    public struct DateChange
    {
        public bool Write;
        public DateTime? Value;
    }

    public class ActualDatesResult
    {
        public DateChange ActualStart, ActualFinish;
        public string TimeZoneWarning;
    }

    /// <summary>Pure logic for axz_actualstart / axz_actualfinish (MS Project style: set once, not moved on reschedule).</summary>
    public static class ActualDatesCalculator
    {
        public const string DefaultTimeZone = "Romance Standard Time";

        /// <summary>Today's date in the given zone (UTC date if the zone is not usable).</summary>
        public static DateTime TodayIn(string timeZoneId, DateTime utcNow)
        {
            var tz = Find(timeZoneId);
            var u = DateTime.SpecifyKind(utcNow, DateTimeKind.Utc);
            return DateTime.SpecifyKind((tz == null ? u : TimeZoneInfo.ConvertTimeFromUtc(u, tz)).Date, DateTimeKind.Unspecified);
        }

        static TimeZoneInfo Find(string id)
        {
            try { return TimeZoneInfo.FindSystemTimeZoneById(string.IsNullOrWhiteSpace(id) ? DefaultTimeZone : id.Trim()); }
            catch (Exception ex) when (ex is TimeZoneNotFoundException || ex is InvalidTimeZoneException) { return null; }
        }

        public static ActualDatesResult Calculate(ActualDatesInput i, string timeZoneId = null)
        {
            var res = new ActualDatesResult();
            if (i.IsSummary) return res;

            var tz = Find(timeZoneId);
            if (tz == null) res.TimeZoneWarning = "Time zone '" + timeZoneId + "' not usable, using UTC date.";
            var today = DateTime.SpecifyKind(i.Today.Date, DateTimeKind.Unspecified);

            var pct = i.Pct ?? 0m;
            var hasProgress = pct > 0m || (i.Effort ?? 0m) > 0m;
            var hasStart = i.ActualStart.HasValue;
            var startAfter = hasStart; // actual start once this run is applied

            if (!i.TargetHasActualStart)
            {
                if (hasProgress && !hasStart) { res.ActualStart = Earliest(i.Start, tz, today); startAfter = res.ActualStart.Write; }
                else if (!hasProgress && hasStart) { res.ActualStart = new DateChange { Write = true }; startAfter = false; }
            }
            else startAfter = true; // value supplied by caller

            if (!i.TargetHasActualFinish)
            {
                var hasFinish = i.ActualFinish.HasValue;
                if (pct >= 100m && !hasFinish)
                {
                    res.ActualFinish = new DateChange { Write = true, Value = today };
                    // finish with no start: fill start too
                    if (res.ActualFinish.Write && !startAfter && !i.TargetHasActualStart)
                        res.ActualStart = Earliest(i.Start, tz, today);
                }
                else if (pct < 100m && hasFinish) res.ActualFinish = new DateChange { Write = true };
            }
            return res;
        }

        // Actual start = earliest of planned start and today (never in the future). Null planned start: write nothing.
        static DateChange Earliest(DateTime? utc, TimeZoneInfo tz, DateTime today)
        {
            var c = Set(utc, tz);
            if (c.Write && c.Value.Value > today) c.Value = today;
            return c;
        }

        static DateChange Set(DateTime? utc, TimeZoneInfo tz)
        {
            if (!utc.HasValue) return default(DateChange); // null source date: write nothing
            var u = DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc);
            var d = (tz == null ? u : TimeZoneInfo.ConvertTimeFromUtc(u, tz)).Date;
            return new DateChange { Write = true, Value = DateTime.SpecifyKind(d, DateTimeKind.Unspecified) };
        }
    }
}
