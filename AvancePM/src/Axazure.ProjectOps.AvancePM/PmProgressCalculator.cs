using System;
using System.Collections.Generic;
using System.Linq;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>Task node, input to the calculator. Pct is 0-100; null counts as 0 (leaf only).</summary>
    public sealed class TaskNode
    {
        public Guid Id;
        public Guid? ParentId;
        public bool IsSummary;
        public decimal? Pct;
        public decimal Effort;   // hours
        public decimal Duration; // days, fallback weight when the children's total Effort is 0
    }

    /// <summary>
    /// Bottom-up weighted PM progress. Pure logic, no CRM dependencies.
    /// Rule (OESIA PMO decision, 2026-12-22): a summary (and the project) is the average of its children weighted by
    /// work (Effort, hours); a summary child's work = sum of its descendant leaves' work. If the children's total work is 0,
    /// weight by Duration (a summary child's duration = sum of its descendant leaves' duration); if that is 0 too, simple average.
    /// Leaves keep their own pct. Results rounded to 2 decimals.
    /// Los resúmenes sin hojas no cuentan (22/12/2026).
    /// </summary>
    public static class PmProgressCalculator
    {
        public sealed class Result
        {
            /// <summary>Calculated pct for every summary task (id -> pct, 2 decimals).</summary>
            public Dictionary<Guid, decimal> Summaries = new Dictionary<Guid, decimal>();
            /// <summary>Project-level pct; null when the project has no tasks.</summary>
            public decimal? Project;
        }

        public static Result Calculate(IReadOnlyCollection<TaskNode> tasks)
        {
            var byId = tasks.ToDictionary(t => t.Id);
            var children = tasks.Where(t => t.ParentId.HasValue && byId.ContainsKey(t.ParentId.Value))
                                .GroupBy(t => t.ParentId.Value)
                                .ToDictionary(g => g.Key, g => g.ToList());
            var res = new Result();
            var visiting = new HashSet<Guid>();

            var noLeaves = Tuple.Create(0m, 0m, 0m, false);

            // returns (unrounded pct, work, duration, has descendant leaves)
            Tuple<decimal, decimal, decimal, bool> Eval(TaskNode t)
            {
                if (!visiting.Add(t.Id)) throw new InvalidOperationException("Cycle in task hierarchy at " + t.Id);
                Tuple<decimal, decimal, decimal, bool> node;
                List<TaskNode> kids;
                if (t.IsSummary)
                {
                    // Every child is evaluated (cycle check, its own pct); children without leaves are left out of the average.
                    var counted = children.TryGetValue(t.Id, out kids) ? kids.Select(Eval).Where(k => k.Item4).ToList() : null;
                    node = counted != null && counted.Count > 0 ? Aggregate(counted) : noLeaves; // no counted children: as a summary without children
                    res.Summaries[t.Id] = Math.Round(node.Item1, 2);
                }
                else node = Tuple.Create(t.Pct ?? 0m, Math.Max(t.Effort, 0m), Math.Max(t.Duration, 0m), true);
                visiting.Remove(t.Id);
                return node;
            }

            var roots = tasks.Where(t => !t.ParentId.HasValue || !byId.ContainsKey(t.ParentId.Value)).ToList();
            if (roots.Count > 0)
            {
                var counted = roots.Select(Eval).Where(r => r.Item4).ToList();
                res.Project = counted.Count > 0 ? Math.Round(Aggregate(counted).Item1, 2) : 0m;
            }
            return res;
        }

        // Work-weighted average; fallback to duration when total work is 0, then to simple average.
        private static Tuple<decimal, decimal, decimal, bool> Aggregate(IList<Tuple<decimal, decimal, decimal, bool>> items)
        {
            decimal work = items.Sum(i => i.Item2), duration = items.Sum(i => i.Item3);
            decimal pct;
            if (work > 0) pct = items.Sum(i => i.Item1 * i.Item2) / work;
            else if (duration > 0) pct = items.Sum(i => i.Item1 * i.Item3) / duration;
            else pct = items.Average(i => i.Item1);
            return Tuple.Create(pct, work, duration, true);
        }
    }
}
