using System;
using System.Collections.Generic;
using Axazure.ProjectOps.MultipleBaseLines;
using Xunit;

namespace Axazure.ProjectOps.MultipleBaseLines.Tests
{
    public sealed class WbsBuilderTests
    {
        [Fact]
        public void Numbers_children_under_their_parent_using_sort_order()
        {
            var root = Guid.NewGuid();
            var first = Guid.NewGuid();
            var second = Guid.NewGuid();
            var wbs = WbsBuilder.Build(new[]
            {
                Task(second, root, 20m, "B"),
                Task(root, null, 1m, "Root"),
                Task(first, root, 10m, "A")
            });

            Assert.Equal("1", wbs[root]);
            Assert.Equal("1.1", wbs[first]);
            Assert.Equal("1.2", wbs[second]);
        }

        [Fact]
        public void A_parent_outside_the_project_starts_a_new_root()
        {
            var task = Guid.NewGuid();
            var wbs = WbsBuilder.Build(new[] { Task(task, Guid.NewGuid(), 1m, "Orphan") });
            Assert.Equal("1", wbs[task]);
        }

        private static ScheduleTask Task(Guid id, Guid? parent, decimal order, string name)
        {
            return new ScheduleTask { Id = id, ParentTaskId = parent, SortOrder = order, Name = name };
        }
    }

    public sealed class BaselineLockTests
    {
        [Fact]
        public void The_maintenance_tag_matches_only_the_exact_value()
        {
            Assert.True(BaselineLock.IsMaintenanceTag("axz-baseline-maintenance"));
            Assert.False(BaselineLock.IsMaintenanceTag("axz-baseline-maintenance "));
            Assert.False(BaselineLock.IsMaintenanceTag(null));
        }

        [Fact]
        public void A_create_uses_the_header_on_the_payload()
        {
            var header = Guid.NewGuid();
            Assert.Equal(header, BaselineLock.HeaderId(false, true, Guid.NewGuid(), header, Guid.NewGuid()));
            Assert.Null(BaselineLock.HeaderId(false, true, Guid.NewGuid(), null, Guid.NewGuid()));
        }

        [Fact]
        public void An_update_uses_the_stored_header()
        {
            var stored = Guid.NewGuid();
            Assert.Equal(stored, BaselineLock.HeaderId(false, false, Guid.NewGuid(), Guid.NewGuid(), stored));
        }
    }

    public sealed class PeriodTests
    {
        internal static ProjectCalendar MondayToFriday()
        {
            return new ProjectCalendar(ProjectCalendar.IsMondayToFriday, utc => utc, local => local);
        }

        private static ScheduleTask Task(string start, string finish)
        {
            return new ScheduleTask
            {
                Id = Guid.NewGuid(),
                Start = DateTime.Parse(start, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal),
                Finish = DateTime.Parse(finish, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal)
            };
        }

        [Fact]
        public void Splits_by_working_days_and_the_months_add_up_exactly()
        {
            // Wed 2026-10-28 .. Tue 2026-11-03: working days Oct 28, 29, 30 | Nov 2, 3 = 3 + 2.
            var task = Task("2026-10-28T08:00:00Z", "2026-11-03T17:00:00Z");
            task.Effort = 100d; task.LaborCost = 1000m; task.MaterialCost = 200.01m; task.ExpenseCost = 0.01m; task.TotalCost = 1200.02m;

            var periods = PeriodSplitter.Split(task, MondayToFriday());

            Assert.Equal(2, periods.Count);
            Assert.Equal(new DateTime(2026, 10, 1), periods[0].Month);
            Assert.Equal(new DateTime(2026, 11, 1), periods[1].Month);
            Assert.Equal(600m, periods[0].Labor);
            Assert.Equal(400m, periods[1].Labor);
            Assert.Equal(60m, periods[0].Effort);
            Assert.Equal(1200.02m, periods[0].Total + periods[1].Total);
            Assert.Equal(200.01m, periods[0].Material + periods[1].Material);
            Assert.Equal(0.01m, periods[0].Expense + periods[1].Expense);
            Assert.Equal(100m, periods[0].Effort + periods[1].Effort);
        }

        [Fact]
        public void A_cost_that_does_not_divide_evenly_keeps_the_exact_total()
        {
            // 3 months of 21..23 working days and an amount with no even split.
            var task = Task("2026-09-01T08:00:00Z", "2026-11-30T17:00:00Z");
            task.TotalCost = 1000m;

            var periods = PeriodSplitter.Split(task, MondayToFriday());

            Assert.Equal(3, periods.Count);
            Assert.Equal(1000m, periods[0].Total + periods[1].Total + periods[2].Total);
        }

        [Fact]
        public void A_milestone_on_a_non_working_day_falls_back_to_calendar_days()
        {
            var task = Task("2026-10-31T08:00:00Z", "2026-10-31T08:00:00Z");   // Saturday
            task.TotalCost = 50m;

            var periods = PeriodSplitter.Split(task, MondayToFriday());

            Assert.Single(periods);
            Assert.Equal(50m, periods[0].Total);
        }

        [Fact]
        public void A_finish_at_midnight_belongs_to_the_previous_day()
        {
            var task = Task("2026-10-30T00:00:00Z", "2026-11-02T00:00:00Z");   // Fri .. Mon 00:00 -> only Friday works
            task.TotalCost = 100m;

            var periods = PeriodSplitter.Split(task, MondayToFriday());

            Assert.Single(periods);
            Assert.Equal(new DateTime(2026, 10, 1), periods[0].Month);
        }

        [Fact]
        public void Tasks_without_dates_or_amounts_have_no_periods()
        {
            Assert.Empty(PeriodSplitter.Split(new ScheduleTask { Id = Guid.NewGuid(), TotalCost = 10m }, MondayToFriday()));
            Assert.Empty(PeriodSplitter.Split(Task("2026-10-01T08:00:00Z", "2026-10-02T17:00:00Z"), MondayToFriday()));
        }
    }

    public sealed class ProjectBaselineServiceTests
    {
        [Fact]
        public void Copies_the_schedule_and_keeps_the_header_owner()
        {
            var baselineId = Guid.NewGuid();
            var projectId = Guid.NewGuid();
            var ownerId = Guid.NewGuid();
            var parent = Guid.NewGuid();
            var child = Guid.NewGuid();
            var dependency = Guid.NewGuid();
            var assignment = Guid.NewGuid();
            var teamId = Guid.NewGuid();
            var repository = new FakeRepository(new BaselineHeader
            {
                Id = baselineId,
                ProjectId = projectId,
                OwnerId = ownerId,
                OwnerType = "systemuser",
                Status = BaselineStatus.Creating,
                Name = "LB1"
            });
            var reader = new FakeReader
            {
                Project = new ProjectFacts { Duration = 12m, Effort = 40m, PercentComplete = 25m, Cost = 1000m },
                Tasks = new[]
                {
                    new ScheduleTask { Id = parent, Name = "Padre", SortOrder = 1m, TotalCost = 600m },
                    new ScheduleTask { Id = child, Name = "Hija", ParentTaskId = parent, SortOrder = 2m, TotalCost = 400m }
                },
                Dependencies = new[]
                {
                    new ScheduleDependency { Id = dependency, PredecessorTaskId = parent, SuccessorTaskId = child, Type = 192350000, Lag = 2m }
                },
                Assignments = new[]
                {
                    new ScheduleAssignment { Id = assignment, TaskId = child, TeamMemberId = teamId, Cost = 400m }
                },
                Team = new Dictionary<Guid, TeamMember>
                {
                    [teamId] = new TeamMember { Id = teamId, RoleId = Guid.NewGuid(), ResourceId = Guid.NewGuid() }
                }
            };

            var result = new ProjectBaselineService(reader, repository, new SilentTrace()).Generate(baselineId);

            Assert.Equal(GenerationKind.Completed, result.Kind);
            Assert.Equal(ownerId, repository.TaskOwner);
            Assert.Equal(2, repository.TaskCount);
            Assert.Equal(1, repository.DependencyCount);
            Assert.Equal(1, repository.AssignmentCount);
            Assert.Equal(parent, repository.LinkedParentTask);
            Assert.Equal(1000m, repository.StoredCost);
            Assert.Equal(BaselineStatus.Completed, repository.Header.Status);
        }

        [Fact]
        public void Creates_monthly_periods_that_add_up_to_the_task_cost()
        {
            var repository = new FakeRepository(new BaselineHeader { Id = Guid.NewGuid(), ProjectId = Guid.NewGuid(), Status = BaselineStatus.Creating });
            var reader = new FakeReader
            {
                Tasks = new[]
                {
                    new ScheduleTask { Id = Guid.NewGuid(), Name = "A", Start = new DateTime(2026, 11, 16, 8, 0, 0, DateTimeKind.Utc), Finish = new DateTime(2026, 12, 11, 17, 0, 0, DateTimeKind.Utc), TotalCost = 2000m },
                    new ScheduleTask { Id = Guid.NewGuid(), Name = "Sin fechas", TotalCost = 500m }
                }
            };

            var result = new ProjectBaselineService(reader, repository, new SilentTrace()).Generate(repository.Header.Id);

            Assert.Equal(GenerationKind.Completed, result.Kind);
            Assert.Equal(2, repository.PeriodCount);
            Assert.Equal(2000m, repository.PeriodTotal);
        }

        [Fact]
        public void A_completed_baseline_is_not_regenerated()
        {
            var repository = new FakeRepository(new BaselineHeader
            {
                Id = Guid.NewGuid(),
                ProjectId = Guid.NewGuid(),
                Status = BaselineStatus.Completed
            });

            var result = new ProjectBaselineService(new FakeReader(), repository, new SilentTrace()).Generate(repository.Header.Id);

            Assert.Equal(GenerationKind.Immutable, result.Kind);
            Assert.Equal(0, repository.TaskCount);
            Assert.Equal(BaselineStatus.Completed, repository.Header.Status);
        }

        [Fact]
        public void A_read_failure_marks_the_baseline_as_failed_without_the_stack()
        {
            var repository = new FakeRepository(new BaselineHeader
            {
                Id = Guid.NewGuid(),
                ProjectId = Guid.NewGuid(),
                Status = BaselineStatus.Creating
            });
            var reader = new FakeReader { ThrowOnRead = true };

            var result = new ProjectBaselineService(reader, repository, new SilentTrace()).Generate(repository.Header.Id);

            Assert.Equal(GenerationKind.Failed, result.Kind);
            Assert.Equal(BaselineStatus.Failed, repository.Header.Status);
            Assert.StartsWith("No se pudo generar la Project Baseline.", repository.HeaderError);
            Assert.DoesNotContain(" at ", repository.HeaderError);
        }

        [Fact]
        public void A_header_read_failure_still_marks_the_baseline_as_failed()
        {
            var baselineId = Guid.NewGuid();
            var repository = new FakeRepository(new BaselineHeader
            {
                Id = baselineId,
                Status = BaselineStatus.Creating
            })
            {
                ThrowOnGet = true
            };

            var result = new ProjectBaselineService(new FakeReader(), repository, new SilentTrace()).Generate(baselineId);

            Assert.Equal(GenerationKind.Failed, result.Kind);
            Assert.Equal(baselineId, repository.MarkedFailedId);
            Assert.Equal(BaselineStatus.Failed, repository.Header.Status);
        }

        private sealed class SilentTrace : IBaselineTrace
        {
            public void Info(string message) { }
            public void Error(string message) { }
        }

        private sealed class FakeReader : IProjectScheduleReader
        {
            public ProjectFacts Project { get; set; } = new ProjectFacts();
            public IReadOnlyList<ScheduleTask> Tasks { get; set; } = new ScheduleTask[0];
            public IReadOnlyList<ScheduleDependency> Dependencies { get; set; } = new ScheduleDependency[0];
            public IReadOnlyList<ScheduleAssignment> Assignments { get; set; } = new ScheduleAssignment[0];
            public IReadOnlyDictionary<Guid, TeamMember> Team { get; set; } = new Dictionary<Guid, TeamMember>();
            public bool ThrowOnRead { get; set; }

            public ProjectFacts ReadProject(Guid projectId)
            {
                if (ThrowOnRead)
                    throw new InvalidOperationException("fallo de lectura");
                return Project;
            }

            public IReadOnlyList<ScheduleTask> ReadTasks(Guid projectId) => Tasks;
            public IReadOnlyList<ScheduleDependency> ReadDependencies(Guid projectId) => Dependencies;
            public IReadOnlyList<ScheduleAssignment> ReadAssignments(Guid projectId) => Assignments;
            public IReadOnlyDictionary<Guid, TeamMember> ReadTeamMembers(IReadOnlyCollection<Guid> teamMemberIds) => Team;
            public ProjectCalendar ReadCalendar(Guid projectId, DateTime fromUtc, DateTime toUtc) => PeriodTests.MondayToFriday();
        }

        private sealed class FakeRepository : IProjectBaselineRepository
        {
            public FakeRepository(BaselineHeader header)
            {
                Header = header;
            }

            public BaselineHeader Header { get; private set; }
            public string HeaderError { get; private set; } = string.Empty;
            public Guid TaskOwner { get; private set; }
            public int TaskCount { get; private set; }
            public int DependencyCount { get; private set; }
            public int AssignmentCount { get; private set; }
            public Guid LinkedParentTask { get; private set; }
            public decimal StoredCost { get; private set; }

            public bool ThrowOnGet { get; set; }
            public Guid MarkedFailedId { get; private set; }

            public BaselineHeader? GetHeader(Guid baselineId)
            {
                if (ThrowOnGet)
                    throw new InvalidOperationException("fallo de cabecera");
                return Header.Id == baselineId ? Header : null;
            }
            public bool HasOtherCreating(Guid projectId, Guid baselineId) => false;
            public void DeleteChildren(Guid baselineId) { }

            public IReadOnlyDictionary<Guid, Guid> CreateTaskSnapshots(BaselineHeader header, IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, string> wbs)
            {
                TaskOwner = header.OwnerId;
                TaskCount = tasks.Count;
                var map = new Dictionary<Guid, Guid>();
                foreach (var task in tasks)
                    map[task.Id] = Guid.NewGuid();
                return map;
            }

            public void LinkParentSnapshots(IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, Guid> snapshotByTask)
            {
                foreach (var task in tasks)
                {
                    if (task.ParentTaskId.HasValue)
                        LinkedParentTask = task.ParentTaskId.Value;
                }
            }

            public int CreateDependencySnapshots(BaselineHeader header, IReadOnlyList<ScheduleDependency> dependencies, IReadOnlyDictionary<Guid, Guid> snapshotByTask)
            {
                DependencyCount = dependencies.Count;
                return dependencies.Count;
            }

            public int CreateAssignmentSnapshots(BaselineHeader header, IReadOnlyList<ScheduleAssignment> assignments, IReadOnlyDictionary<Guid, Guid> snapshotByTask, IReadOnlyDictionary<Guid, TeamMember> teamMembers)
            {
                AssignmentCount = assignments.Count;
                return assignments.Count;
            }

            public int PeriodCount { get; private set; }
            public decimal PeriodTotal { get; private set; }

            public int CreatePeriodSnapshots(BaselineHeader header, IReadOnlyList<ScheduleTask> tasks, IReadOnlyList<TaskPeriod> periods, IReadOnlyDictionary<Guid, Guid> snapshotByTask, IReadOnlyDictionary<Guid, string> wbs, ProjectCalendar calendar)
            {
                PeriodCount = periods.Count;
                PeriodTotal = 0m;
                foreach (var period in periods)
                    PeriodTotal += period.Total;
                return periods.Count;
            }

            public void Complete(Guid baselineId, ProjectFacts project, int taskCount, int dependencyCount, int assignmentCount, decimal costFromTasks)
            {
                Header.Status = BaselineStatus.Completed;
                StoredCost = project.Cost ?? costFromTasks;
                TaskCount = taskCount;
                DependencyCount = dependencyCount;
                AssignmentCount = assignmentCount;
            }

            public void MarkFailed(Guid baselineId, string message)
            {
                MarkedFailedId = baselineId;
                Header.Status = BaselineStatus.Failed;
                HeaderError = message;
            }
        }
    }
}
