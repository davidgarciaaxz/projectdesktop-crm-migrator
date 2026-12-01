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
