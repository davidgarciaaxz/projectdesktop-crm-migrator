using System;
using System.Collections.Generic;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class BaselineHeader
    {
        public Guid Id { get; set; }

        public Guid ProjectId { get; set; }

        public Guid OwnerId { get; set; }

        public string OwnerType { get; set; } = "systemuser";

        public int Status { get; set; }

        public string Name { get; set; } = string.Empty;
    }

    public sealed class ProjectFacts
    {
        public DateTime? Start { get; set; }

        public DateTime? Finish { get; set; }

        public decimal? Duration { get; set; }

        public decimal? Effort { get; set; }

        public decimal? PercentComplete { get; set; }

        public decimal? Cost { get; set; }

        public Guid? CurrencyId { get; set; }
    }

    public sealed class ScheduleTask
    {
        public Guid Id { get; set; }

        public string Name { get; set; } = string.Empty;

        public Guid? ParentTaskId { get; set; }

        public int? OutlineLevel { get; set; }

        public decimal SortOrder { get; set; }

        public DateTime? Start { get; set; }

        public DateTime? Finish { get; set; }

        public double? Duration { get; set; }

        public double? Effort { get; set; }

        public decimal? EffortCompleted { get; set; }

        public decimal? EffortRemaining { get; set; }

        public decimal? PercentComplete { get; set; }

        public int? Priority { get; set; }

        public int? SchedulingMode { get; set; }

        public bool? IsMilestone { get; set; }

        public bool? IsSummary { get; set; }

        public Guid? RoleId { get; set; }

        public decimal? LaborCost { get; set; }

        public decimal? MaterialCost { get; set; }

        public decimal? ExpenseCost { get; set; }

        public decimal? TotalCost { get; set; }

        public Guid? CurrencyId { get; set; }
    }

    public sealed class ScheduleDependency
    {
        public Guid Id { get; set; }

        public Guid? PredecessorTaskId { get; set; }

        public Guid? SuccessorTaskId { get; set; }

        public int? Type { get; set; }

        public decimal? Lag { get; set; }
    }

    public sealed class ScheduleAssignment
    {
        public Guid Id { get; set; }

        public Guid? TaskId { get; set; }

        public Guid? ResourceId { get; set; }

        public Guid? TeamMemberId { get; set; }

        public decimal? Effort { get; set; }

        public decimal? Cost { get; set; }

        public DateTime? Start { get; set; }

        public DateTime? Finish { get; set; }

        public Guid? CurrencyId { get; set; }
    }

    public sealed class TeamMember
    {
        public Guid Id { get; set; }

        public Guid? RoleId { get; set; }

        public Guid? ResourceId { get; set; }
    }

    public interface IBaselineTrace
    {
        void Info(string message);

        void Error(string message);
    }

    public interface IProjectScheduleReader
    {
        ProjectFacts ReadProject(Guid projectId);

        IReadOnlyList<ScheduleTask> ReadTasks(Guid projectId);

        IReadOnlyList<ScheduleDependency> ReadDependencies(Guid projectId);

        IReadOnlyList<ScheduleAssignment> ReadAssignments(Guid projectId);

        IReadOnlyDictionary<Guid, TeamMember> ReadTeamMembers(IReadOnlyCollection<Guid> teamMemberIds);

        /// <summary>Working days of the project calendar (msdyn_calendarid) between two UTC instants; Monday-Friday with a warning when it cannot be read.</summary>
        ProjectCalendar ReadCalendar(Guid projectId, DateTime fromUtc, DateTime toUtc);
    }

    public interface IProjectBaselineRepository
    {
        BaselineHeader? GetHeader(Guid baselineId);

        bool HasOtherCreating(Guid projectId, Guid baselineId);

        void DeleteChildren(Guid baselineId);

        IReadOnlyDictionary<Guid, Guid> CreateTaskSnapshots(BaselineHeader header, IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, string> wbs);

        void LinkParentSnapshots(IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, Guid> snapshotByTask);

        int CreateDependencySnapshots(BaselineHeader header, IReadOnlyList<ScheduleDependency> dependencies, IReadOnlyDictionary<Guid, Guid> snapshotByTask);

        int CreateAssignmentSnapshots(BaselineHeader header, IReadOnlyList<ScheduleAssignment> assignments, IReadOnlyDictionary<Guid, Guid> snapshotByTask, IReadOnlyDictionary<Guid, TeamMember> teamMembers);

        int CreatePeriodSnapshots(BaselineHeader header, IReadOnlyList<ScheduleTask> tasks, IReadOnlyList<TaskPeriod> periods, IReadOnlyDictionary<Guid, Guid> snapshotByTask, IReadOnlyDictionary<Guid, string> wbs, ProjectCalendar calendar);

        void Complete(Guid baselineId, ProjectFacts project, int taskCount, int dependencyCount, int assignmentCount, decimal costFromTasks);

        void MarkFailed(Guid baselineId, string message);
    }
}
