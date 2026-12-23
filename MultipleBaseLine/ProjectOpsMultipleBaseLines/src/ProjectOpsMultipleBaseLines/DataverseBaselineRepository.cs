using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    internal sealed class DataverseBaselineRepository : IProjectBaselineRepository
    {
        private readonly IOrganizationService _service;
        private readonly IBaselineTrace _trace;

        public DataverseBaselineRepository(IOrganizationService service, IBaselineTrace trace)
        {
            _service = service;
            _trace = trace;
        }

        public BaselineHeader? GetHeader(Guid baselineId)
        {
            // ColumnSet(true): works before and after axz_baselinetype exists (partial baselines, PMO OESIA 22/12/2026).
            var query = new QueryExpression("axz_projectbaseline")
            {
                ColumnSet = new ColumnSet(true),
                TopCount = 1
            };
            query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
            var entity = DataversePages.RetrieveAll(_service, query).FirstOrDefault();
            if (entity == null)
                return null;

            var owner = entity.GetAttributeValue<EntityReference>("ownerid");
            return new BaselineHeader
            {
                Id = entity.Id,
                ProjectId = Values.Lookup(entity, "axz_projectid") ?? Guid.Empty,
                OwnerId = owner == null ? Guid.Empty : owner.Id,
                OwnerType = owner == null ? "systemuser" : owner.LogicalName,
                Status = Values.Option(entity, "axz_status") ?? BaselineStatus.Creating,
                Name = Values.Text(entity, "axz_name"),
                IsPartial = Values.Option(entity, "axz_baselinetype") is int type && type % 10000 == 1
            };
        }

        public bool HasOtherCreating(Guid projectId, Guid baselineId)
        {
            var query = new QueryExpression("axz_projectbaseline")
            {
                ColumnSet = new ColumnSet("axz_projectbaselineid"),
                TopCount = 1
            };
            query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            query.Criteria.AddCondition("axz_status", ConditionOperator.Equal, BaselineStatus.Creating);
            query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.NotEqual, baselineId);
            return DataversePages.RetrieveAll(_service, query).Count > 0;
        }

        public void DeleteChildren(Guid baselineId)
        {
            Delete("axz_projecttaskbaselineperiod", baselineId);
            Delete("axz_resourceassignmentbaseline", baselineId);
            Delete("axz_projecttaskdependencybaseline", baselineId);
            Delete("axz_projecttaskbaseline", baselineId);
        }

        public IReadOnlyDictionary<Guid, Guid> CreateTaskSnapshots(BaselineHeader header, IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, string> wbs)
        {
            var map = new Dictionary<Guid, Guid>();
            var requests = new List<OrganizationRequest>();
            foreach (var task in tasks)
            {
                var snapshotId = Guid.NewGuid();
                map[task.Id] = snapshotId;
                var entity = Owned("axz_projecttaskbaseline", snapshotId, header);
                Values.Set(entity, "axz_name", string.IsNullOrWhiteSpace(task.Name) ? "Tarea" : task.Name);
                Values.Set(entity, "axz_sourceprojecttaskid", task.Id.ToString("D"));
                if (wbs.TryGetValue(task.Id, out var number))
                    Values.Set(entity, "axz_wbs", number);
                Values.Set(entity, "axz_outlinelevel", task.OutlineLevel);
                Values.Set(entity, "axz_sortorder", task.SortOrder);
                Values.Set(entity, "axz_start", task.Start);
                Values.Set(entity, "axz_finish", task.Finish);
                Values.Set(entity, "axz_duration", task.Duration);
                Values.Set(entity, "axz_effort", task.Effort);
                Values.Set(entity, "axz_effortcompleted", task.EffortCompleted);
                Values.Set(entity, "axz_effortremaining", task.EffortRemaining);
                Values.Set(entity, "axz_percentcomplete", task.PercentComplete);
                Values.Set(entity, "axz_priority", task.Priority);
                Values.Option(entity, "axz_schedulingmode", task.SchedulingMode);
                Values.Set(entity, "axz_ismilestone", task.IsMilestone);
                Values.Set(entity, "axz_issummary", task.IsSummary);
                Values.Money(entity, "axz_laborcost", task.LaborCost);
                Values.Money(entity, "axz_materialcost", task.MaterialCost);
                Values.Money(entity, "axz_expensecost", task.ExpenseCost);
                Values.Money(entity, "axz_totalcost", task.TotalCost);
                Values.Lookup(entity, "transactioncurrencyid", "transactioncurrency", task.CurrencyId);
                Values.Lookup(entity, "axz_projectid", "msdyn_project", header.ProjectId);
                Values.Lookup(entity, "axz_projectbaselineid", "axz_projectbaseline", header.Id);
                Values.Lookup(entity, "axz_projecttaskid", "msdyn_projecttask", task.Id);
                Values.Lookup(entity, "axz_parentprojecttaskid", "msdyn_projecttask", task.ParentTaskId);
                Values.Lookup(entity, "axz_roleid", "bookableresourcecategory", task.RoleId);
                requests.Add(new CreateRequest { Target = entity });
            }
            DataversePages.Execute(_service, requests);
            return map;
        }

        public void LinkParentSnapshots(IReadOnlyList<ScheduleTask> tasks, IReadOnlyDictionary<Guid, Guid> snapshotByTask)
        {
            var requests = new List<OrganizationRequest>();
            foreach (var task in tasks)
            {
                if (!task.ParentTaskId.HasValue || !snapshotByTask.TryGetValue(task.Id, out var snapshotId))
                    continue;
                if (!snapshotByTask.TryGetValue(task.ParentTaskId.Value, out var parentSnapshotId))
                    continue;
                var update = new Entity("axz_projecttaskbaseline", snapshotId);
                Values.Lookup(update, "axz_parenttaskbaselineid", "axz_projecttaskbaseline", parentSnapshotId);
                requests.Add(new UpdateRequest { Target = update });
            }
            DataversePages.Execute(_service, requests);
        }

        public int CreateDependencySnapshots(BaselineHeader header, IReadOnlyList<ScheduleDependency> dependencies, IReadOnlyDictionary<Guid, Guid> snapshotByTask)
        {
            var requests = new List<OrganizationRequest>();
            foreach (var dependency in dependencies)
            {
                var entity = Owned("axz_projecttaskdependencybaseline", Guid.NewGuid(), header);
                entity["axz_name"] = "Dependencia";
                Values.Set(entity, "axz_sourcedependencyid", dependency.Id.ToString("D"));
                Values.Option(entity, "axz_dependencytype", dependency.Type);
                Values.Set(entity, "axz_lag", dependency.Lag);
                Values.Lookup(entity, "axz_projectbaselineid", "axz_projectbaseline", header.Id);
                Values.Lookup(entity, "axz_predecessorprojecttaskid", "msdyn_projecttask", dependency.PredecessorTaskId);
                Values.Lookup(entity, "axz_successorprojecttaskid", "msdyn_projecttask", dependency.SuccessorTaskId);
                if (dependency.PredecessorTaskId.HasValue && snapshotByTask.TryGetValue(dependency.PredecessorTaskId.Value, out var predecessor))
                    Values.Lookup(entity, "axz_predecessortaskbaselineid", "axz_projecttaskbaseline", predecessor);
                if (dependency.SuccessorTaskId.HasValue && snapshotByTask.TryGetValue(dependency.SuccessorTaskId.Value, out var successor))
                    Values.Lookup(entity, "axz_successortaskbaselineid", "axz_projecttaskbaseline", successor);
                requests.Add(new CreateRequest { Target = entity });
            }
            DataversePages.Execute(_service, requests);
            return requests.Count;
        }

        public int CreateAssignmentSnapshots(
            BaselineHeader header,
            IReadOnlyList<ScheduleAssignment> assignments,
            IReadOnlyDictionary<Guid, Guid> snapshotByTask,
            IReadOnlyDictionary<Guid, TeamMember> teamMembers)
        {
            var requests = new List<OrganizationRequest>();
            foreach (var assignment in assignments)
            {
                if (!assignment.TaskId.HasValue || !snapshotByTask.TryGetValue(assignment.TaskId.Value, out var taskSnapshotId))
                {
                    _trace.Info("Asignación sin tarea de la fotografía: " + assignment.Id.ToString("D"));
                    continue;
                }

                TeamMember? team = null;
                if (assignment.TeamMemberId.HasValue)
                    teamMembers.TryGetValue(assignment.TeamMemberId.Value, out team);
                var entity = Owned("axz_resourceassignmentbaseline", Guid.NewGuid(), header);
                entity["axz_name"] = "Asignación";
                Values.Set(entity, "axz_sourceassignmentid", assignment.Id.ToString("D"));
                Values.Set(entity, "axz_start", assignment.Start);
                Values.Set(entity, "axz_finish", assignment.Finish);
                Values.Set(entity, "axz_effort", assignment.Effort);
                Values.Money(entity, "axz_cost", assignment.Cost);
                Values.Lookup(entity, "transactioncurrencyid", "transactioncurrency", assignment.CurrencyId);
                Values.Lookup(entity, "axz_projectbaselineid", "axz_projectbaseline", header.Id);
                Values.Lookup(entity, "axz_projecttaskbaselineid", "axz_projecttaskbaseline", taskSnapshotId);
                Values.Lookup(entity, "axz_resourceassignmentid", "msdyn_resourceassignment", assignment.Id);
                Values.Lookup(entity, "axz_resourceid", "bookableresource", assignment.ResourceId ?? team?.ResourceId);
                Values.Lookup(entity, "axz_projectteammemberid", "msdyn_projectteam", assignment.TeamMemberId);
                Values.Lookup(entity, "axz_roleid", "bookableresourcecategory", team?.RoleId);
                requests.Add(new CreateRequest { Target = entity });
            }
            DataversePages.Execute(_service, requests);
            return requests.Count;
        }

        public int CreatePeriodSnapshots(
            BaselineHeader header,
            IReadOnlyList<ScheduleTask> tasks,
            IReadOnlyList<TaskPeriod> periods,
            IReadOnlyDictionary<Guid, Guid> snapshotByTask,
            IReadOnlyDictionary<Guid, string> wbs,
            ProjectCalendar calendar)
        {
            var currency = tasks.ToDictionary(task => task.Id, task => task.CurrencyId);
            var names = tasks.ToDictionary(task => task.Id, task => task.Name);
            var userLocal = IsUserLocal("axz_projecttaskbaselineperiod", "axz_periodstart");
            var requests = new List<OrganizationRequest>();
            foreach (var period in periods)
            {
                if (!snapshotByTask.TryGetValue(period.TaskId, out var snapshotId))
                    continue;

                var label = wbs.TryGetValue(period.TaskId, out var number) ? number : names[period.TaskId];
                var name = label + " " + period.Month.ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture);
                var entity = Owned("axz_projecttaskbaselineperiod", Guid.NewGuid(), header);
                entity["axz_name"] = name.Length > 100 ? name.Substring(0, 100) : name;
                // Day 1 of the month; for a UserLocal column it is 00:00 local time expressed in UTC.
                entity["axz_periodstart"] = userLocal ? calendar.ToUtc(period.Month) : period.Month;
                entity["axz_effort"] = period.Effort;
                Values.Money(entity, "axz_laborcost", period.Labor);
                Values.Money(entity, "axz_materialcost", period.Material);
                Values.Money(entity, "axz_expensecost", period.Expense);
                Values.Money(entity, "axz_totalcost", period.Total);
                Values.Lookup(entity, "transactioncurrencyid", "transactioncurrency", currency[period.TaskId]);
                Values.Lookup(entity, "axz_projectid", "msdyn_project", header.ProjectId);
                Values.Lookup(entity, "axz_projectbaselineid", "axz_projectbaseline", header.Id);
                Values.Lookup(entity, "axz_projecttaskbaselineid", "axz_projecttaskbaseline", snapshotId);
                requests.Add(new CreateRequest { Target = entity });
            }
            DataversePages.Execute(_service, requests);
            return requests.Count;
        }

        private bool IsUserLocal(string table, string attribute)
        {
            try
            {
                var response = (RetrieveAttributeResponse)_service.Execute(new RetrieveAttributeRequest
                {
                    EntityLogicalName = table,
                    LogicalName = attribute,
                    RetrieveAsIfPublished = false
                });
                var metadata = response.AttributeMetadata as DateTimeAttributeMetadata;
                return metadata == null || metadata.DateTimeBehavior == null || metadata.DateTimeBehavior.Value == "UserLocal";
            }
            catch (Exception exception)
            {
                _trace.Info("No se pudo leer el DateTimeBehavior de " + table + "." + attribute + "; se asume UserLocal. " + exception.Message);
                return true;
            }
        }

        public void Complete(Guid baselineId, ProjectFacts project, int taskCount, int dependencyCount, int assignmentCount, decimal costFromTasks)
        {
            var update = new Entity("axz_projectbaseline", baselineId);
            Values.Set(update, "axz_projectstart", project.Start);
            Values.Set(update, "axz_projectfinish", project.Finish);
            Values.Set(update, "axz_projectduration", project.Duration);
            Values.Set(update, "axz_projecteffort", project.Effort);
            Values.Set(update, "axz_projectpercentcomplete", project.PercentComplete);
            Values.Money(update, "axz_projectcost", project.Cost ?? costFromTasks);
            Values.Lookup(update, "transactioncurrencyid", "transactioncurrency", project.CurrencyId);
            update["axz_taskcount"] = taskCount;
            update["axz_dependencycount"] = dependencyCount;
            update["axz_assignmentcount"] = assignmentCount;
            update["axz_status"] = new OptionSetValue(BaselineStatus.Completed);
            update["axz_errormessage"] = null;
            _service.Update(update);
        }

        public void MarkFailed(Guid baselineId, string message)
        {
            var update = new Entity("axz_projectbaseline", baselineId)
            {
                ["axz_status"] = new OptionSetValue(BaselineStatus.Failed),
                ["axz_errormessage"] = message ?? string.Empty
            };
            _service.Update(update);
        }

        private void Delete(string table, Guid baselineId)
        {
            var query = new QueryExpression(table)
            {
                ColumnSet = new ColumnSet("axz_name")
            };
            query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
            var requests = DataversePages.RetrieveAll(_service, query)
                .Select(entity => (OrganizationRequest)new DeleteRequest { Target = entity.ToEntityReference() })
                .ToList();
            DataversePages.Execute(_service, requests);
        }

        private static Entity Owned(string table, Guid id, BaselineHeader header)
        {
            var entity = new Entity(table, id);
            if (header.OwnerId != Guid.Empty)
                entity["ownerid"] = new EntityReference(header.OwnerType, header.OwnerId);
            return entity;
        }
    }
}
