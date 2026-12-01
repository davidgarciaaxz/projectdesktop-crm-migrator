using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    internal sealed class DataverseScheduleReader : IProjectScheduleReader
    {
        private readonly IOrganizationService _service;

        public DataverseScheduleReader(IOrganizationService service)
        {
            _service = service;
        }

        public ProjectFacts ReadProject(Guid projectId)
        {
            var project = _service.Retrieve("msdyn_project", projectId, new ColumnSet(
                "msdyn_scheduledstart",
                "msdyn_finish",
                "msdyn_duration",
                "msdyn_effort",
                "msdyn_progress",
                "msdyn_totalplannedcost",
                "transactioncurrencyid"));
            return new ProjectFacts
            {
                Start = Values.Date(project, "msdyn_scheduledstart"),
                Finish = Values.Date(project, "msdyn_finish"),
                Duration = Values.Decimal(project, "msdyn_duration"),
                Effort = Values.Decimal(project, "msdyn_effort"),
                PercentComplete = Values.Decimal(project, "msdyn_progress"),
                Cost = Values.Decimal(project, "msdyn_totalplannedcost"),
                CurrencyId = Values.Lookup(project, "transactioncurrencyid")
            };
        }

        public IReadOnlyList<ScheduleTask> ReadTasks(Guid projectId)
        {
            var query = new QueryExpression("msdyn_projecttask")
            {
                ColumnSet = new ColumnSet(
                    "msdyn_subject",
                    "msdyn_parenttask",
                    "msdyn_outlinelevel",
                    "msdyn_displaysequence",
                    "msdyn_start",
                    "msdyn_finish",
                    "msdyn_duration",
                    "msdyn_effort",
                    "msdyn_effortcompleted",
                    "msdyn_effortremaining",
                    "msdyn_progress",
                    "msdyn_priority",
                    "msdyn_taskschedulemode",
                    "msdyn_ismilestone",
                    "msdyn_summary",
                    "msdyn_resourcecategory",
                    "msdyn_plannedcost",
                    "msdyn_plannedmaterialcost",
                    "msdyn_plannedexpensecost",
                    "msdyn_totalplannedcost",
                    "transactioncurrencyid")
            };
            query.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            return DataversePages.RetrieveAll(_service, query).Select(MapTask).ToList();
        }

        public IReadOnlyList<ScheduleDependency> ReadDependencies(Guid projectId)
        {
            var query = new QueryExpression("msdyn_projecttaskdependency")
            {
                ColumnSet = new ColumnSet(
                    "msdyn_predecessortask",
                    "msdyn_successortask",
                    "msdyn_linktype",
                    "msdyn_projecttaskdependencylinklag")
            };
            query.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            return DataversePages.RetrieveAll(_service, query).Select(MapDependency).ToList();
        }

        public IReadOnlyList<ScheduleAssignment> ReadAssignments(Guid projectId)
        {
            var query = new QueryExpression("msdyn_resourceassignment")
            {
                ColumnSet = new ColumnSet(
                    "msdyn_taskid",
                    "msdyn_bookableresourceid",
                    "msdyn_projectteamid",
                    "msdyn_effort",
                    "msdyn_plannedcost",
                    "msdyn_start",
                    "msdyn_finish",
                    "transactioncurrencyid")
            };
            query.Criteria.AddCondition("msdyn_projectid", ConditionOperator.Equal, projectId);
            return DataversePages.RetrieveAll(_service, query).Select(MapAssignment).ToList();
        }

        public IReadOnlyDictionary<Guid, TeamMember> ReadTeamMembers(IReadOnlyCollection<Guid> teamMemberIds)
        {
            var result = new Dictionary<Guid, TeamMember>();
            if (teamMemberIds == null || teamMemberIds.Count == 0)
                return result;

            var ids = teamMemberIds.Where(id => id != Guid.Empty).Distinct().ToList();
            for (var offset = 0; offset < ids.Count; offset += 200)
            {
                var chunk = ids.Skip(offset).Take(200).Cast<object>().ToArray();
                var query = new QueryExpression("msdyn_projectteam")
                {
                    ColumnSet = new ColumnSet("msdyn_resourcecategory", "msdyn_bookableresourceid")
                };
                query.Criteria.AddCondition("msdyn_projectteamid", ConditionOperator.In, chunk);
                foreach (var entity in DataversePages.RetrieveAll(_service, query))
                {
                    result[entity.Id] = new TeamMember
                    {
                        Id = entity.Id,
                        RoleId = Values.Lookup(entity, "msdyn_resourcecategory"),
                        ResourceId = Values.Lookup(entity, "msdyn_bookableresourceid")
                    };
                }
            }
            return result;
        }

        private static ScheduleTask MapTask(Entity entity)
        {
            return new ScheduleTask
            {
                Id = entity.Id,
                Name = Values.Text(entity, "msdyn_subject"),
                ParentTaskId = Values.Lookup(entity, "msdyn_parenttask"),
                OutlineLevel = Values.Integer(entity, "msdyn_outlinelevel"),
                SortOrder = Values.Decimal(entity, "msdyn_displaysequence") ?? 0m,
                Start = Values.Date(entity, "msdyn_start"),
                Finish = Values.Date(entity, "msdyn_finish"),
                Duration = Values.Double(entity, "msdyn_duration"),
                Effort = Values.Double(entity, "msdyn_effort"),
                EffortCompleted = Values.Decimal(entity, "msdyn_effortcompleted"),
                EffortRemaining = Values.Decimal(entity, "msdyn_effortremaining"),
                PercentComplete = Values.Decimal(entity, "msdyn_progress"),
                Priority = Values.Integer(entity, "msdyn_priority"),
                SchedulingMode = Values.Option(entity, "msdyn_taskschedulemode"),
                IsMilestone = Values.Boolean(entity, "msdyn_ismilestone"),
                IsSummary = Values.Boolean(entity, "msdyn_summary"),
                RoleId = Values.Lookup(entity, "msdyn_resourcecategory"),
                LaborCost = Values.Decimal(entity, "msdyn_plannedcost"),
                MaterialCost = Values.Decimal(entity, "msdyn_plannedmaterialcost"),
                ExpenseCost = Values.Decimal(entity, "msdyn_plannedexpensecost"),
                TotalCost = Values.Decimal(entity, "msdyn_totalplannedcost"),
                CurrencyId = Values.Lookup(entity, "transactioncurrencyid")
            };
        }

        private static ScheduleDependency MapDependency(Entity entity)
        {
            return new ScheduleDependency
            {
                Id = entity.Id,
                PredecessorTaskId = Values.Lookup(entity, "msdyn_predecessortask"),
                SuccessorTaskId = Values.Lookup(entity, "msdyn_successortask"),
                Type = Values.Option(entity, "msdyn_linktype"),
                Lag = Values.Integer(entity, "msdyn_projecttaskdependencylinklag") is int lag ? lag : (decimal?)null
            };
        }

        private static ScheduleAssignment MapAssignment(Entity entity)
        {
            return new ScheduleAssignment
            {
                Id = entity.Id,
                TaskId = Values.Lookup(entity, "msdyn_taskid"),
                ResourceId = Values.Lookup(entity, "msdyn_bookableresourceid"),
                TeamMemberId = Values.Lookup(entity, "msdyn_projectteamid"),
                Effort = Values.Decimal(entity, "msdyn_effort"),
                Cost = Values.Decimal(entity, "msdyn_plannedcost"),
                Start = Values.Date(entity, "msdyn_start"),
                Finish = Values.Date(entity, "msdyn_finish"),
                CurrencyId = Values.Lookup(entity, "transactioncurrencyid")
            };
        }
    }
}
