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
        public decimal Duration; // days, fallback weight when Effort is 0
    }

    /// <summary>
    /// Bottom-up weighted PM progress. Pure logic, no CRM dependencies.
    /// Leaf weight = Duration, 0 if Duration is 0 (milestones don't count). Effort is ignored.
    /// Summary = sum(child pct * child weight) / sum(child weight); its weight = sum of children weights.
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

            // returns (weighted sum, weight)
            Tuple<decimal, decimal> Eval(TaskNode t)
            {
                if (!visiting.Add(t.Id)) throw new InvalidOperationException("Cycle in task hierarchy at " + t.Id);
                decimal sum = 0, weight = 0;
                List<TaskNode> kids;
                if (t.IsSummary && children.TryGetValue(t.Id, out kids))
                {
                    foreach (var k in kids) { var r = Eval(k); sum += r.Item1; weight += r.Item2; }
                    res.Summaries[t.Id] = weight == 0 ? 0m : Math.Round(sum / weight, 2);
                }
                else if (t.IsSummary) { res.Summaries[t.Id] = 0m; } // summary without children
                else
                {
                    weight = t.Duration > 0 ? t.Duration : 0m;
                    sum = (t.Pct ?? 0m) * weight;
                }
                visiting.Remove(t.Id);
                return Tuple.Create(sum, weight);
            }

            decimal ps = 0, pw = 0;
            var roots = tasks.Where(t => !t.ParentId.HasValue || !byId.ContainsKey(t.ParentId.Value)).ToList();
            foreach (var r in roots) { var e = Eval(r); ps += e.Item1; pw += e.Item2; }
            if (roots.Count > 0) res.Project = pw == 0 ? 0m : Math.Round(ps / pw, 2);
            return res;
        }
    }
}
