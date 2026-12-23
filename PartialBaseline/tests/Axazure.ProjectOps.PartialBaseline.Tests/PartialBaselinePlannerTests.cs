using System;
using System.Collections.Generic;
using System.Linq;
using Axazure.ProjectOps.MultipleBaseLines;
using Axazure.ProjectOps.PartialBaseline;
using Xunit;

namespace Axazure.ProjectOps.PartialBaseline.Tests
{
    /// <summary>
    /// Plan: Root (summary) > A (leaf, 1.000 € Jan), B (leaf, 2.000 € Feb), Sub (summary) > C (leaf, 500 € Mar).
    /// Current baseline: the same, plus D (deleted from the plan, 300 €). Months on a Monday-Friday calendar, UTC = local.
    /// </summary>
    public sealed class PartialBaselinePlannerTests
    {
        private static readonly Guid Root = G(1), A = G(2), B = G(3), Sub = G(4), C = G(5), D = G(6), N1 = G(7), N2 = G(8);
        private static readonly Guid Baseline = G(100);

        private static Guid G(int n) => new Guid(n, 0, 0, new byte[8]);

        private static DateTime U(string day) => DateTime.SpecifyKind(DateTime.Parse(day, System.Globalization.CultureInfo.InvariantCulture), DateTimeKind.Utc);

        private static ProjectCalendar Calendar() => new ProjectCalendar(ProjectCalendar.IsMondayToFriday, utc => utc, local => local);

        private static ScheduleTask T(Guid id, Guid? parent, string start, string finish, decimal cost, double hours, bool summary = false, string? name = null)
        {
            return new ScheduleTask
            {
                Id = id, ParentTaskId = parent, Name = name ?? id.ToString("N").Substring(0, 4), SortOrder = id.GetHashCode(),
                Start = U(start), Finish = U(finish), Effort = hours, LaborCost = cost, TotalCost = cost, IsSummary = summary
            };
        }

        private static List<ScheduleTask> Plan(decimal costA = 1000m, string finishB = "2026-02-27T17:00:00")
        {
            return new List<ScheduleTask>
            {
                T(Root, null, "2026-01-05", "2026-03-31", costA + 2500m, 70, true),
                T(A, Root, "2026-01-05", "2026-01-30T17:00:00", costA, 20),
                T(B, Root, "2026-02-02", finishB, 2000m, 40),
                T(Sub, Root, "2026-03-02", "2026-03-31", 500m, 10, true),
                T(C, Sub, "2026-03-02", "2026-03-31", 500m, 10)
            };
        }

        /// <summary>Current baseline captured from the original plan plus the deleted task D.</summary>
        private static CurrentBaseline Current()
        {
            var tasks = Plan();
            tasks[0].TotalCost = 3800m; tasks[0].LaborCost = 3800m;
            tasks.Add(T(D, Root, "2026-01-05", "2026-01-30T17:00:00", 300m, 6));
            var current = new CurrentBaseline { Id = Baseline };
            foreach (var t in tasks)
            {
                current.Rows.Add(new BaselineRow { Key = t.Id, TaskId = t.Id, SourceId = t.Id.ToString("D"), Wbs = t.Name, Task = PartialBaselinePlanner.Clone(t), FrozenInBaselineId = Baseline });
                foreach (var p in PeriodSplitter.Split(t, Calendar()))
                    current.Periods.Add(new RowPeriod { Key = t.Id, Month = p.Month, RawStart = p.Month, Effort = p.Effort, Labor = p.Labor, Total = p.Total });
            }
            current.Assignments.Add(new ScheduleAssignment { Id = G(50), TaskId = A, Cost = 1000m });
            current.Dependencies.Add(new ScheduleDependency { Id = G(60), PredecessorTaskId = A, SuccessorTaskId = B, Type = 1 });
            return current;
        }

        private static PartialPlan Run(List<ScheduleTask> plan, FreezeScope scope, params Guid[] selected)
        {
            return PartialBaselinePlanner.Build(Current(), plan, new List<ScheduleDependency>(), new List<ScheduleAssignment>(),
                new PartialRequest { Scope = scope, SelectedTaskIds = selected }, Calendar());
        }

        private static BaselineRow Row(PartialPlan plan, Guid id) => plan.Rows.Single(r => r.Key == id);

        private static decimal Leaves(PartialPlan plan) => plan.Cost;

        [Fact]
        public void CA01_new_tasks_raise_the_BAC_by_their_cost_and_leave_the_rest()
        {
            var plan = Plan();
            plan.Add(T(N1, Root, "2026-04-01", "2026-04-30", 7000m, 100));
            plan.Add(T(N2, Root, "2026-04-01", "2026-04-30", 3000m, 50));
            var result = Run(plan, FreezeScope.DatesAndCost, N1, N2);
            Assert.Equal(3800m + 10000m, Leaves(result));
            Assert.True(Row(result, A).CarriedOver && Row(result, B).CarriedOver && Row(result, C).CarriedOver);
            Assert.Equal(13800m, Row(result, Root).Task.TotalCost);
            Assert.Equal(10000m, result.Periods.Where(p => p.Key == N1 || p.Key == N2).Sum(p => p.Total));
            Assert.Equal(new[] { N1, N2 }.OrderBy(x => x), result.Refrozen.OrderBy(x => x));
        }

        [Fact]
        public void CA02_unselected_tasks_keep_every_value_and_period()
        {
            var current = Current();
            var result = Run(Plan(costA: 1500m), FreezeScope.DatesAndCost, A);
            foreach (var id in new[] { B, C, Sub, D })
            {
                var before = current.Rows.Single(r => r.Key == id).Task;
                var after = Row(result, id);
                Assert.True(after.CarriedOver);
                Assert.Equal(before.TotalCost, after.Task.TotalCost);
                Assert.Equal(before.Start, after.Task.Start);
                Assert.Equal(before.Finish, after.Task.Finish);
                Assert.Equal(current.Periods.Where(p => p.Key == id).Sum(p => p.Total), result.Periods.Where(p => p.Key == id).Sum(p => p.Total));
            }
            Assert.Equal(1500m, Row(result, A).Task.TotalCost);
            Assert.False(Row(result, A).CarriedOver);
        }

        [Fact]
        public void CA03_dates_only_keeps_cost_and_cost_only_keeps_dates()
        {
            var plan = Plan(costA: 1500m, finishB: "2026-03-31T17:00:00");
            var dates = Run(plan, FreezeScope.DatesOnly, A, B);
            Assert.Equal(1000m, Row(dates, A).Task.TotalCost);
            Assert.Equal(U("2026-03-31T17:00:00"), Row(dates, B).Task.Finish);
            Assert.Equal(2000m, dates.Periods.Where(p => p.Key == B).Sum(p => p.Total));
            Assert.Equal(2, dates.Periods.Count(p => p.Key == B));   // February and March
            Assert.Equal(3800m, Leaves(dates));

            var cost = Run(plan, FreezeScope.CostOnly, A, B);
            Assert.Equal(1500m, Row(cost, A).Task.TotalCost);
            Assert.Equal(U("2026-02-27T17:00:00"), Row(cost, B).Task.Finish);
            Assert.Single(cost.Periods, p => p.Key == B);
            Assert.Equal(4300m, Leaves(cost));
        }

        [Fact]
        public void CA04_only_the_ancestors_of_selected_tasks_are_rolled_up()
        {
            var result = Run(Plan(costA: 1500m), FreezeScope.DatesAndCost, A);
            Assert.Contains(Root, result.RolledUp);
            Assert.DoesNotContain(Sub, result.RolledUp);
            Assert.True(Row(result, Sub).CarriedOver);
            Assert.Equal(1500m + 2000m + 500m + 300m, Row(result, Root).Task.TotalCost);   // D (deleted) is still a child
            Assert.Equal(Row(result, Root).Task.TotalCost, result.Periods.Where(p => p.Key == Root).Sum(p => p.Total));
        }

        [Fact]
        public void Without_roll_up_the_summaries_are_copied()
        {
            var result = PartialBaselinePlanner.Build(Current(), Plan(costA: 1500m), new List<ScheduleDependency>(), new List<ScheduleAssignment>(),
                new PartialRequest { SelectedTaskIds = new[] { A }, RollupAll = false, RollupSelected = false }, Calendar());
            Assert.True(Row(result, Root).CarriedOver);
            Assert.Equal(3800m, Row(result, Root).Task.TotalCost);
        }

        [Fact]
        public void A_marked_summary_takes_its_leaves()
        {
            var result = Run(Plan(), FreezeScope.DatesAndCost, Sub);
            Assert.Contains(C, result.Refrozen);
            Assert.Contains(Sub, result.RolledUp);
            Assert.Contains(Root, result.RolledUp);
        }

        [Fact]
        public void A_task_deleted_from_the_plan_stays_and_unselected_new_tasks_do_not_enter()
        {
            var plan = Plan();
            plan.Add(T(N1, Root, "2026-04-01", "2026-04-30", 7000m, 100));
            var result = Run(plan, FreezeScope.DatesAndCost, A);
            Assert.True(Row(result, D).CarriedOver);
            Assert.DoesNotContain(result.Rows, r => r.Key == N1);
            Assert.Equal(3800m, Leaves(result));
        }

        [Fact]
        public void Assignments_and_dependencies_of_copied_tasks_are_kept()
        {
            var result = Run(Plan(), FreezeScope.DatesAndCost, C);
            Assert.Contains(result.Assignments, a => a.Id == G(50));
            Assert.Contains(result.Dependencies, d => d.Id == G(60));
            var refrozenA = Run(Plan(), FreezeScope.DatesAndCost, A);
            Assert.DoesNotContain(refrozenA.Assignments, a => a.Id == G(50));   // replaced by the plan's (none here)
            Assert.DoesNotContain(refrozenA.Dependencies, d => d.Id == G(60));
        }

        [Fact]
        public void Scope_json_is_read_with_defaults()
        {
            var r = ScopeParser.Parse("{\"tasks\":[\"" + A.ToString("D") + "\",\"" + B.ToString("D") + "\"],\"rollupAll\":false}");
            Assert.Equal(2, r.SelectedTaskIds.Count);
            Assert.False(r.RollupAll);
            Assert.True(r.RollupSelected);
            Assert.Empty(ScopeParser.Parse("").SelectedTaskIds);
        }
    }
}
