using System;
using System.Collections.Generic;
using System.Linq;
using Axazure.ProjectOps.MultipleBaseLines;

namespace Axazure.ProjectOps.PartialBaseline
{
    /// <summary>What to take from the current plan for the selected tasks (axz_freezescope).</summary>
    public enum FreezeScope
    {
        /// <summary>Dates and cost: like "Set baseline / Selected tasks" in Project Desktop.</summary>
        DatesAndCost = 0,
        /// <summary>Dates from the plan, cost and hours kept from the current baseline.</summary>
        DatesOnly = 1,
        /// <summary>Cost and hours from the plan, dates kept from the current baseline.</summary>
        CostOnly = 2
    }

    /// <summary>One task row of a baseline (current or new). Key = the project task id, or the row id when the task no longer exists.</summary>
    public sealed class BaselineRow
    {
        public Guid Key { get; set; }

        /// <summary>Project task (msdyn_projecttask); null when the row has no task (deleted from the plan or never linked).</summary>
        public Guid? TaskId { get; set; }

        /// <summary>axz_sourceprojecttaskid as stored (MPP unique id or task GUID).</summary>
        public string SourceId { get; set; } = string.Empty;

        public string Wbs { get; set; } = string.Empty;

        /// <summary>Values of the row. Task.Id = Key, Task.ParentTaskId = parent project task.</summary>
        public ScheduleTask Task { get; set; } = new ScheduleTask();

        /// <summary>Baseline version in which the row was frozen (null = the new one).</summary>
        public Guid? FrozenInBaselineId { get; set; }

        /// <summary>True when the row is copied unchanged from the current baseline.</summary>
        public bool CarriedOver { get; set; }
    }

    /// <summary>Monthly period of a row. RawStart keeps the stored axz_periodstart of copied periods so they are written back unchanged.</summary>
    public sealed class RowPeriod
    {
        public Guid Key { get; set; }

        public DateTime Month { get; set; }

        public DateTime? RawStart { get; set; }

        public decimal Effort { get; set; }

        public decimal Labor { get; set; }

        public decimal Material { get; set; }

        public decimal Expense { get; set; }

        public decimal Total { get; set; }
    }

    public sealed class CurrentBaseline
    {
        public Guid Id { get; set; }

        public List<BaselineRow> Rows { get; set; } = new List<BaselineRow>();

        public List<RowPeriod> Periods { get; set; } = new List<RowPeriod>();

        /// <summary>TaskId = row Key.</summary>
        public List<ScheduleAssignment> Assignments { get; set; } = new List<ScheduleAssignment>();

        public List<ScheduleDependency> Dependencies { get; set; } = new List<ScheduleDependency>();
    }

    public sealed class PartialRequest
    {
        public FreezeScope Scope { get; set; }

        /// <summary>Project tasks marked by the PM. A marked summary task takes all its descendants.</summary>
        public IReadOnlyCollection<Guid> SelectedTaskIds { get; set; } = new Guid[0];

        /// <summary>"Roll up baselines: to all summary tasks" (Project Desktop, checked by default).</summary>
        public bool RollupAll { get; set; } = true;

        /// <summary>"Roll up baselines: from subtasks into selected summary tasks" (Project Desktop, checked by default).</summary>
        public bool RollupSelected { get; set; } = true;
    }

    public sealed class PartialPlan
    {
        public List<BaselineRow> Rows { get; set; } = new List<BaselineRow>();

        public List<RowPeriod> Periods { get; set; } = new List<RowPeriod>();

        public List<ScheduleAssignment> Assignments { get; set; } = new List<ScheduleAssignment>();

        public List<ScheduleDependency> Dependencies { get; set; } = new List<ScheduleDependency>();

        /// <summary>Leaf tasks frozen again from the plan.</summary>
        public HashSet<Guid> Refrozen { get; set; } = new HashSet<Guid>();

        /// <summary>Summary tasks recalculated from their children.</summary>
        public HashSet<Guid> RolledUp { get; set; } = new HashSet<Guid>();

        public List<string> Warnings { get; set; } = new List<string>();

        public DateTime? Start { get; set; }

        public DateTime? Finish { get; set; }

        public decimal Effort { get; set; }

        public decimal Cost { get; set; }
    }

    /// <summary>
    /// Partial baseline (PMO OESIA 22/12/2026, FDD 2.2 / 3.23 / 5.21): a new complete version that copies the current baseline and freezes again
    /// only the selected tasks from the current plan, like "Set baseline / Selected tasks" of Project Desktop. Pure logic, no Dataverse.
    /// Rules: selected leaves are overwritten entirely (dates, cost, hours and monthly spread, also past months) according to the scope;
    /// unselected tasks are copied as they are; tasks deleted from the plan stay; new tasks enter only if selected; summaries are recalculated
    /// from their children according to the roll-up options.
    /// </summary>
    public static class PartialBaselinePlanner
    {
        public static PartialPlan Build(
            CurrentBaseline current,
            IReadOnlyList<ScheduleTask> planTasks,
            IReadOnlyList<ScheduleDependency> planDependencies,
            IReadOnlyList<ScheduleAssignment> planAssignments,
            PartialRequest request,
            ProjectCalendar calendar)
        {
            var result = new PartialPlan();
            var plan = planTasks.ToDictionary(task => task.Id);
            var children = new Dictionary<Guid, List<Guid>>();
            foreach (var task in planTasks)
            {
                if (!task.ParentTaskId.HasValue || !plan.ContainsKey(task.ParentTaskId.Value))
                    continue;
                if (!children.TryGetValue(task.ParentTaskId.Value, out var list))
                    children[task.ParentTaskId.Value] = list = new List<Guid>();
                list.Add(task.Id);
            }
            Func<Guid, bool> isSummary = id => (plan[id].IsSummary ?? false) || children.ContainsKey(id);

            // 1. Selection: a marked summary takes its descendants; only leaves are frozen again.
            var marked = new HashSet<Guid>(request.SelectedTaskIds.Where(plan.ContainsKey));
            foreach (var id in request.SelectedTaskIds.Where(id => !plan.ContainsKey(id)))
                result.Warnings.Add("Selected task " + id.ToString("D") + " is not in the project plan: ignored.");
            var selectedSummaries = new HashSet<Guid>(marked.Where(isSummary));
            var leaves = new HashSet<Guid>();
            var stack = new Stack<Guid>(marked);
            while (stack.Count > 0)
            {
                var id = stack.Pop();
                if (children.TryGetValue(id, out var list))
                {
                    foreach (var child in list)
                        stack.Push(child);
                }
                if (!isSummary(id))
                    leaves.Add(id);
            }

            var oldByTask = current.Rows.Where(row => row.TaskId.HasValue)
                .GroupBy(row => row.TaskId!.Value).ToDictionary(group => group.Key, group => group.First());
            var wbs = WbsBuilder.Build(planTasks);

            // 2. Summaries to recalculate.
            var rollup = new HashSet<Guid>();
            foreach (var leaf in leaves)
            {
                for (var parent = plan[leaf].ParentTaskId; parent.HasValue && plan.ContainsKey(parent.Value); parent = plan[parent.Value].ParentTaskId)
                {
                    if (request.RollupAll || (request.RollupSelected && selectedSummaries.Contains(parent.Value)))
                        rollup.Add(parent.Value);
                }
            }

            // 3. Leaves frozen again from the plan.
            var rows = new Dictionary<Guid, BaselineRow>();
            var periods = new List<RowPeriod>();
            foreach (var id in leaves)
            {
                var source = plan[id];
                oldByTask.TryGetValue(id, out var old);
                var values = Clone(source);
                if (old != null && request.Scope == FreezeScope.DatesOnly)
                {
                    values.Effort = old.Task.Effort;
                    values.LaborCost = old.Task.LaborCost;
                    values.MaterialCost = old.Task.MaterialCost;
                    values.ExpenseCost = old.Task.ExpenseCost;
                    values.TotalCost = old.Task.TotalCost;
                }
                else if (old != null && request.Scope == FreezeScope.CostOnly)
                {
                    values.Start = old.Task.Start;
                    values.Finish = old.Task.Finish;
                    values.Duration = old.Task.Duration;
                    values.IsMilestone = old.Task.IsMilestone;
                }
                rows[id] = new BaselineRow
                {
                    Key = id,
                    TaskId = id,
                    SourceId = old != null && !string.IsNullOrEmpty(old.SourceId) ? old.SourceId : id.ToString("D"),
                    Wbs = wbs.TryGetValue(id, out var number) ? number : old?.Wbs ?? string.Empty,
                    Task = values,
                    CarriedOver = false
                };
                foreach (var period in PeriodSplitter.Split(values, calendar))
                    periods.Add(FromTaskPeriod(id, period));
                result.Refrozen.Add(id);
            }

            // 4. Everything else from the current baseline, unchanged (also tasks deleted from the plan).
            foreach (var old in current.Rows)
            {
                if (rows.ContainsKey(old.Key) || rollup.Contains(old.Key))
                    continue;
                rows[old.Key] = Copy(old);
            }
            foreach (var period in current.Periods)
            {
                if (rows.TryGetValue(period.Key, out var row) && row.CarriedOver)
                    periods.Add(period);
            }

            // 5. Summaries recalculated bottom-up from their children in the new baseline.
            var childrenInNew = new Dictionary<Guid, List<Guid>>();
            Action<Guid, Guid> link = (parent, child) =>
            {
                if (!childrenInNew.TryGetValue(parent, out var list))
                    childrenInNew[parent] = list = new List<Guid>();
                list.Add(child);
            };
            foreach (var row in rows.Values)
            {
                if (row.Task.ParentTaskId.HasValue)
                    link(row.Task.ParentTaskId.Value, row.Key);
            }
            foreach (var id in rollup.OrderByDescending(id => Depth(plan, id)))
            {
                oldByTask.TryGetValue(id, out var old);
                var values = Clone(plan[id]);
                var kids = childrenInNew.TryGetValue(id, out var list) ? list.Where(rows.ContainsKey).Select(k => rows[k]).ToList() : new List<BaselineRow>();
                values.Start = Min(kids.Select(k => k.Task.Start));
                values.Finish = Max(kids.Select(k => k.Task.Finish));
                values.Effort = kids.Count == 0 ? (double?)null : kids.Sum(k => k.Task.Effort ?? 0d);
                values.LaborCost = kids.Sum(k => k.Task.LaborCost ?? 0m);
                values.MaterialCost = kids.Sum(k => k.Task.MaterialCost ?? 0m);
                values.ExpenseCost = kids.Sum(k => k.Task.ExpenseCost ?? 0m);
                values.TotalCost = kids.Sum(k => k.Task.TotalCost ?? 0m);
                values.IsSummary = true;
                var row = new BaselineRow
                {
                    Key = id,
                    TaskId = id,
                    SourceId = old != null && !string.IsNullOrEmpty(old.SourceId) ? old.SourceId : id.ToString("D"),
                    Wbs = wbs.TryGetValue(id, out var number) ? number : old?.Wbs ?? string.Empty,
                    Task = values,
                    CarriedOver = false
                };
                rows[id] = row;
                var keys = new HashSet<Guid>(kids.Select(k => k.Key));
                periods.AddRange(periods.Where(p => keys.Contains(p.Key)).GroupBy(p => p.Month).OrderBy(g => g.Key).Select(g => new RowPeriod
                {
                    Key = id,
                    Month = g.Key,
                    Effort = g.Sum(p => p.Effort),
                    Labor = g.Sum(p => p.Labor),
                    Material = g.Sum(p => p.Material),
                    Expense = g.Sum(p => p.Expense),
                    Total = g.Sum(p => p.Total)
                }).ToList());
                result.RolledUp.Add(id);
                if (row.Task.ParentTaskId.HasValue && !(childrenInNew.TryGetValue(row.Task.ParentTaskId.Value, out var siblings) && siblings.Contains(id)))
                    link(row.Task.ParentTaskId.Value, id);
            }

            // 6. Assignments: plan for the leaves frozen again (except "dates only", which keeps the cost of the current baseline), copy for the rest.
            var fromPlan = new HashSet<Guid>(leaves.Where(id => !(request.Scope == FreezeScope.DatesOnly && oldByTask.ContainsKey(id))));
            result.Assignments.AddRange(current.Assignments.Where(a => a.TaskId.HasValue && rows.ContainsKey(a.TaskId.Value) && !fromPlan.Contains(a.TaskId.Value)));
            result.Assignments.AddRange(planAssignments.Where(a => a.TaskId.HasValue && fromPlan.Contains(a.TaskId.Value)));

            // 7. Dependencies: copy those not touching a refrozen leaf; from the plan those touching one, when both ends are in the new baseline.
            var seen = new HashSet<string>();
            Func<ScheduleDependency, string> pair = d => d.PredecessorTaskId + "|" + d.SuccessorTaskId;
            Func<Guid?, bool> inNew = id => id.HasValue && rows.ContainsKey(id.Value);
            Func<ScheduleDependency, bool> touches = d => (d.PredecessorTaskId.HasValue && leaves.Contains(d.PredecessorTaskId.Value))
                || (d.SuccessorTaskId.HasValue && leaves.Contains(d.SuccessorTaskId.Value));
            foreach (var dependency in current.Dependencies.Where(d => !touches(d)).Concat(planDependencies.Where(touches)))
            {
                if (inNew(dependency.PredecessorTaskId) && inNew(dependency.SuccessorTaskId) && seen.Add(pair(dependency)))
                    result.Dependencies.Add(dependency);
            }

            result.Rows = rows.Values.OrderBy(row => row.Wbs, WbsComparer.Instance).ToList();
            result.Periods = periods;
            var leafRows = result.Rows.Where(row => !(row.Task.IsSummary ?? false) && !childrenInNew.ContainsKey(row.Key)).ToList();
            result.Start = Min(leafRows.Select(row => row.Task.Start));
            result.Finish = Max(leafRows.Select(row => row.Task.Finish));
            result.Effort = leafRows.Sum(row => (decimal)(row.Task.Effort ?? 0d));
            result.Cost = leafRows.Sum(row => row.Task.TotalCost ?? 0m);
            if (leaves.Count == 0)
                result.Warnings.Add("No task selected: the new baseline is a copy of the current one.");
            return result;
        }

        private static int Depth(IReadOnlyDictionary<Guid, ScheduleTask> plan, Guid id)
        {
            var depth = 0;
            for (var parent = plan[id].ParentTaskId; parent.HasValue && plan.ContainsKey(parent.Value) && depth < 100; parent = plan[parent.Value].ParentTaskId)
                depth++;
            return depth;
        }

        private static DateTime? Min(IEnumerable<DateTime?> values)
        {
            var list = values.Where(v => v.HasValue).Select(v => v!.Value).ToList();
            return list.Count == 0 ? (DateTime?)null : list.Min();
        }

        private static DateTime? Max(IEnumerable<DateTime?> values)
        {
            var list = values.Where(v => v.HasValue).Select(v => v!.Value).ToList();
            return list.Count == 0 ? (DateTime?)null : list.Max();
        }

        private static RowPeriod FromTaskPeriod(Guid key, TaskPeriod period)
        {
            return new RowPeriod
            {
                Key = key,
                Month = period.Month,
                Effort = period.Effort,
                Labor = period.Labor,
                Material = period.Material,
                Expense = period.Expense,
                Total = period.Total
            };
        }

        private static BaselineRow Copy(BaselineRow old)
        {
            return new BaselineRow
            {
                Key = old.Key,
                TaskId = old.TaskId,
                SourceId = old.SourceId,
                Wbs = old.Wbs,
                Task = Clone(old.Task),
                FrozenInBaselineId = old.FrozenInBaselineId,
                CarriedOver = true
            };
        }

        public static ScheduleTask Clone(ScheduleTask task)
        {
            return new ScheduleTask
            {
                Id = task.Id,
                Name = task.Name,
                ParentTaskId = task.ParentTaskId,
                OutlineLevel = task.OutlineLevel,
                SortOrder = task.SortOrder,
                Start = task.Start,
                Finish = task.Finish,
                Duration = task.Duration,
                Effort = task.Effort,
                EffortCompleted = task.EffortCompleted,
                EffortRemaining = task.EffortRemaining,
                PercentComplete = task.PercentComplete,
                Priority = task.Priority,
                SchedulingMode = task.SchedulingMode,
                IsMilestone = task.IsMilestone,
                IsSummary = task.IsSummary,
                RoleId = task.RoleId,
                LaborCost = task.LaborCost,
                MaterialCost = task.MaterialCost,
                ExpenseCost = task.ExpenseCost,
                TotalCost = task.TotalCost,
                CurrencyId = task.CurrencyId
            };
        }
    }

    public static class ScopeParser
    {
        /// <summary>{"tasks":["guid",...],"rollupAll":true,"rollupSelected":true}; a plain list of GUIDs (comma, semicolon or space) is also accepted.</summary>
        public static PartialRequest Parse(string json)
        {
            var request = new PartialRequest();
            if (string.IsNullOrWhiteSpace(json))
                return request;
            var ids = new List<Guid>();
            foreach (System.Text.RegularExpressions.Match match in System.Text.RegularExpressions.Regex.Matches(json,
                @"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
                ids.Add(Guid.Parse(match.Value));
            request.SelectedTaskIds = ids.Distinct().ToList();
            request.RollupAll = !System.Text.RegularExpressions.Regex.IsMatch(json, "\"rollupAll\"\\s*:\\s*false", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            request.RollupSelected = !System.Text.RegularExpressions.Regex.IsMatch(json, "\"rollupSelected\"\\s*:\\s*false", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            return request;
        }
    }

    /// <summary>Orders "1.2" before "1.10"; empty WBS last.</summary>
    public sealed class WbsComparer : IComparer<string>
    {
        public static readonly WbsComparer Instance = new WbsComparer();

        public int Compare(string? left, string? right)
        {
            if (string.IsNullOrEmpty(left)) return string.IsNullOrEmpty(right) ? 0 : 1;
            if (string.IsNullOrEmpty(right)) return -1;
            var a = left!.Split('.');
            var b = right!.Split('.');
            for (var i = 0; i < Math.Min(a.Length, b.Length); i++)
            {
                int x, y;
                var bothNumbers = int.TryParse(a[i], out x) & int.TryParse(b[i], out y);
                var order = bothNumbers ? x.CompareTo(y) : string.CompareOrdinal(a[i], b[i]);
                if (order != 0) return order;
            }
            return a.Length.CompareTo(b.Length);
        }
    }
}
