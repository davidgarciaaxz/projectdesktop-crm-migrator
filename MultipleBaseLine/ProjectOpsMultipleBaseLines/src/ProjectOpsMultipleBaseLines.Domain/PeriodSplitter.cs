using System;
using System.Collections.Generic;
using System.Linq;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    /// <summary>Working-day calendar of the project plus the conversions between UTC and the project's local day.</summary>
    public sealed class ProjectCalendar
    {
        public ProjectCalendar(Func<DateTime, bool> isWorkday, Func<DateTime, DateTime> toLocal, Func<DateTime, DateTime> toUtc, string? warning = null)
        {
            IsWorkday = isWorkday;
            ToLocal = toLocal;
            ToUtc = toUtc;
            Warning = warning;
        }

        public Func<DateTime, bool> IsWorkday { get; private set; }

        /// <summary>UTC instant to local date and time.</summary>
        public Func<DateTime, DateTime> ToLocal { get; private set; }

        /// <summary>Local date and time to UTC instant.</summary>
        public Func<DateTime, DateTime> ToUtc { get; private set; }

        /// <summary>Set when the project calendar could not be used and Monday-Friday was applied.</summary>
        public string? Warning { get; private set; }

        public static bool IsMondayToFriday(DateTime day)
        {
            return day.DayOfWeek != DayOfWeek.Saturday && day.DayOfWeek != DayOfWeek.Sunday;
        }
    }

    /// <summary>Monthly share of one task: Month is the first day of the month.</summary>
    public sealed class TaskPeriod
    {
        public Guid TaskId { get; set; }

        public DateTime Month { get; set; }

        public decimal Effort { get; set; }

        public decimal Labor { get; set; }

        public decimal Material { get; set; }

        public decimal Expense { get; set; }

        public decimal Total { get; set; }
    }

    /// <summary>
    /// Spreads the cost (labor, material, expense, total) and hours of a task over its working days between start and finish,
    /// grouped by month. Amounts are rounded to 2 decimals; the last month takes the remainder, so the months add up exactly to the task total.
    /// </summary>
    public static class PeriodSplitter
    {
        public static IReadOnlyList<TaskPeriod> Split(ScheduleTask task, ProjectCalendar calendar)
        {
            var result = new List<TaskPeriod>();
            if (!task.Start.HasValue || !task.Finish.HasValue)
                return result;

            var effort = task.Effort.HasValue ? (decimal)task.Effort.Value : 0m;
            var labor = task.LaborCost ?? 0m;
            var material = task.MaterialCost ?? 0m;
            var expense = task.ExpenseCost ?? 0m;
            var total = task.TotalCost ?? 0m;
            if (effort == 0m && labor == 0m && material == 0m && expense == 0m && total == 0m)
                return result;

            var startLocal = calendar.ToLocal(task.Start.Value);
            var finishLocal = calendar.ToLocal(task.Finish.Value);
            var first = startLocal.Date;
            var last = finishLocal.Date;
            // A finish at 00:00 is the end of the previous day.
            if (finishLocal.TimeOfDay == TimeSpan.Zero && finishLocal > startLocal)
                last = last.AddDays(-1);
            if (last < first)
                last = first;

            var days = new List<DateTime>();
            for (var day = first; day <= last; day = day.AddDays(1))
            {
                if (calendar.IsWorkday(day))
                    days.Add(day);
            }
            // No working day between start and finish (milestone on a weekend, empty calendar): count every day.
            if (days.Count == 0)
            {
                for (var day = first; day <= last; day = day.AddDays(1))
                    days.Add(day);
            }

            var months = days
                .GroupBy(day => new DateTime(day.Year, day.Month, 1))
                .OrderBy(group => group.Key)
                .Select(group => new { Month = group.Key, Count = group.Count() })
                .ToList();
            var counts = months.Select(item => item.Count).ToArray();
            var efforts = Allocate(effort, counts);
            var labors = Allocate(labor, counts);
            var materials = Allocate(material, counts);
            var expenses = Allocate(expense, counts);
            var totals = Allocate(total, counts);
            for (var index = 0; index < months.Count; index++)
            {
                result.Add(new TaskPeriod
                {
                    TaskId = task.Id,
                    Month = months[index].Month,
                    Effort = efforts[index],
                    Labor = labors[index],
                    Material = materials[index],
                    Expense = expenses[index],
                    Total = totals[index]
                });
            }
            return result;
        }

        /// <summary>Proportional shares rounded to 2 decimals; the last one is the remainder of Round(total, 2).</summary>
        public static decimal[] Allocate(decimal total, int[] counts)
        {
            var shares = new decimal[counts.Length];
            var days = counts.Sum();
            var target = Math.Round(total, 2);
            var assigned = 0m;
            for (var index = 0; index < counts.Length - 1; index++)
            {
                shares[index] = Math.Round(target * counts[index] / days, 2);
                assigned += shares[index];
            }
            shares[counts.Length - 1] = target - assigned;
            return shares;
        }
    }
}
