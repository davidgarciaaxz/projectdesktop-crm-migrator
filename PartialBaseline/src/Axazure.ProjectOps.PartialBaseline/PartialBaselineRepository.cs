using System;
using System.Collections.Generic;
using System.Linq;
using Axazure.ProjectOps.MultipleBaseLines;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.PartialBaseline
{
    /// <summary>Partial baseline header as written by the BaselineViewer dialog (or a script).</summary>
    public sealed class PartialHeader
    {
        public Guid Id { get; set; }
        public Guid ProjectId { get; set; }
        public Guid OwnerId { get; set; }
        public string OwnerType { get; set; } = "systemuser";
        public int Status { get; set; }
        public int? BaselineType { get; set; }
        public int? FreezeScope { get; set; }
        public string ScopeJson { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
    }

    /// <summary>Dataverse access of the partial baseline. Same tables and columns as the complete capture (MultipleBaseLine) plus the partial columns.</summary>
    internal sealed class PartialBaselineRepository
    {
        public const string Header = "axz_projectbaseline";
        public const string TaskRow = "axz_projecttaskbaseline";
        public const string Period = "axz_projecttaskbaselineperiod";
        public const string Assignment = "axz_resourceassignmentbaseline";
        public const string Dependency = "axz_projecttaskdependencybaseline";
        private const int Batch = 100;

        private readonly IOrganizationService _service;

        public PartialBaselineRepository(IOrganizationService service)
        {
            _service = service;
        }

        public PartialHeader? GetHeader(Guid id)
        {
            var entity = _service.Retrieve(Header, id, new ColumnSet(true));
            var owner = entity.GetAttributeValue<EntityReference>("ownerid");
            return new PartialHeader
            {
                Id = entity.Id,
                ProjectId = Values.Lookup(entity, "axz_projectid") ?? Guid.Empty,
                OwnerId = owner == null ? Guid.Empty : owner.Id,
                OwnerType = owner == null ? "systemuser" : owner.LogicalName,
                Status = Values.Option(entity, "axz_status") ?? BaselineStatus.Creating,
                BaselineType = Values.Option(entity, "axz_baselinetype"),
                FreezeScope = Values.Option(entity, "axz_freezescope"),
                ScopeJson = Values.Text(entity, "axz_scopejson"),
                Name = Values.Text(entity, "axz_name")
            };
        }

        /// <summary>Current baseline = highest number in Completed or Approved (same rule as the EVM), other than the new one.</summary>
        public Guid? CurrentBaselineId(Guid projectId, Guid exclude)
        {
            var query = new QueryExpression(Header) { ColumnSet = new ColumnSet("axz_baselinenumber", "axz_status") };
            query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            query.Criteria.AddCondition("axz_status", ConditionOperator.In, BaselineStatus.Completed, BaselineStatus.Approved);
            query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.NotEqual, exclude);
            var best = DataversePages.RetrieveAll(_service, query)
                .OrderByDescending(e => Values.Integer(e, "axz_baselinenumber") ?? -1)
                .FirstOrDefault();
            return best?.Id;
        }

        public CurrentBaseline ReadBaseline(Guid baselineId, ProjectCalendar calendar)
        {
            var result = new CurrentBaseline { Id = baselineId };
            var keyByRow = new Dictionary<Guid, Guid>();
            foreach (var e in All(TaskRow, baselineId))
            {
                var taskId = Values.Lookup(e, "axz_projecttaskid");
                var key = taskId ?? e.Id;
                keyByRow[e.Id] = key;
                result.Rows.Add(new BaselineRow
                {
                    Key = key,
                    TaskId = taskId,
                    SourceId = Values.Text(e, "axz_sourceprojecttaskid"),
                    Wbs = Values.Text(e, "axz_wbs"),
                    FrozenInBaselineId = Values.Lookup(e, "axz_frozeninbaselineid") ?? baselineId,
                    Task = new ScheduleTask
                    {
                        Id = key,
                        Name = Values.Text(e, "axz_name"),
                        ParentTaskId = Values.Lookup(e, "axz_parentprojecttaskid"),
                        OutlineLevel = Values.Integer(e, "axz_outlinelevel"),
                        SortOrder = Num(e, "axz_sortorder") ?? 0m,
                        Start = Values.Date(e, "axz_start"),
                        Finish = Values.Date(e, "axz_finish"),
                        Duration = (double?)Num(e, "axz_duration"),
                        Effort = (double?)Num(e, "axz_effort"),
                        EffortCompleted = Num(e, "axz_effortcompleted"),
                        EffortRemaining = Num(e, "axz_effortremaining"),
                        PercentComplete = Num(e, "axz_percentcomplete"),
                        Priority = Values.Integer(e, "axz_priority"),
                        SchedulingMode = Values.Option(e, "axz_schedulingmode"),
                        IsMilestone = Values.Boolean(e, "axz_ismilestone"),
                        IsSummary = Values.Boolean(e, "axz_issummary"),
                        RoleId = Values.Lookup(e, "axz_roleid"),
                        LaborCost = Num(e, "axz_laborcost"),
                        MaterialCost = Num(e, "axz_materialcost"),
                        ExpenseCost = Num(e, "axz_expensecost"),
                        TotalCost = Num(e, "axz_totalcost"),
                        CurrencyId = Values.Lookup(e, "transactioncurrencyid")
                    }
                });
            }

            var userLocal = IsUserLocal(Period, "axz_periodstart");
            foreach (var e in All(Period, baselineId))
            {
                var row = Values.Lookup(e, "axz_projecttaskbaselineid");
                var start = Values.Date(e, "axz_periodstart");
                if (!row.HasValue || !start.HasValue || !keyByRow.TryGetValue(row.Value, out var key))
                    continue;
                var day = userLocal ? calendar.ToLocal(start.Value).Date : start.Value.Date;
                result.Periods.Add(new RowPeriod
                {
                    Key = key,
                    Month = new DateTime(day.Year, day.Month, 1),
                    RawStart = start,
                    Effort = Num(e, "axz_effort") ?? 0m,
                    Labor = Num(e, "axz_laborcost") ?? 0m,
                    Material = Num(e, "axz_materialcost") ?? 0m,
                    Expense = Num(e, "axz_expensecost") ?? 0m,
                    Total = Num(e, "axz_totalcost") ?? 0m
                });
            }

            foreach (var e in All(Assignment, baselineId))
            {
                var row = Values.Lookup(e, "axz_projecttaskbaselineid");
                if (!row.HasValue || !keyByRow.TryGetValue(row.Value, out var key))
                    continue;
                var id = Values.Lookup(e, "axz_resourceassignmentid") ?? e.Id;
                result.Assignments.Add(new ScheduleAssignment
                {
                    Id = id,
                    TaskId = key,
                    ResourceId = Values.Lookup(e, "axz_resourceid"),
                    TeamMemberId = Values.Lookup(e, "axz_projectteammemberid"),
                    Effort = Num(e, "axz_effort"),
                    Cost = Num(e, "axz_cost"),
                    Start = Values.Date(e, "axz_start"),
                    Finish = Values.Date(e, "axz_finish"),
                    CurrencyId = Values.Lookup(e, "transactioncurrencyid")
                });
                CopiedRoles[id] = Values.Lookup(e, "axz_roleid");
            }

            foreach (var e in All(Dependency, baselineId))
            {
                Guid? pred = Values.Lookup(e, "axz_predecessorprojecttaskid");
                Guid? succ = Values.Lookup(e, "axz_successorprojecttaskid");
                var predRow = Values.Lookup(e, "axz_predecessortaskbaselineid");
                var succRow = Values.Lookup(e, "axz_successortaskbaselineid");
                if (!pred.HasValue && predRow.HasValue && keyByRow.TryGetValue(predRow.Value, out var pk)) pred = pk;
                if (!succ.HasValue && succRow.HasValue && keyByRow.TryGetValue(succRow.Value, out var sk)) succ = sk;
                Guid.TryParse(Values.Text(e, "axz_sourcedependencyid"), out var sourceId);
                result.Dependencies.Add(new ScheduleDependency
                {
                    Id = sourceId == Guid.Empty ? e.Id : sourceId,
                    PredecessorTaskId = pred,
                    SuccessorTaskId = succ,
                    Type = Values.Option(e, "axz_dependencytype"),
                    Lag = Num(e, "axz_lag")
                });
            }
            return result;
        }

        /// <summary>Role of the copied assignments (as stored in the current baseline).</summary>
        public Dictionary<Guid, Guid?> CopiedRoles { get; } = new Dictionary<Guid, Guid?>();

        public void DeleteChildren(Guid baselineId)
        {
            foreach (var table in new[] { Period, Assignment, Dependency, TaskRow })
            {
                var requests = All(table, baselineId, new ColumnSet(false))
                    .Select(e => (OrganizationRequest)new DeleteRequest { Target = e.ToEntityReference() }).ToList();
                DataversePages.Execute(_service, requests);
            }
        }

        /// <summary>Writes the new baseline. planTasks = tasks that still exist (lookups to deleted tasks are left empty).</summary>
        public void Write(PartialHeader header, Guid parentBaselineId, PartialPlan plan, ISet<Guid> planTaskIds,
            IReadOnlyDictionary<Guid, TeamMember> team, ProjectCalendar calendar)
        {
            Func<Guid?, Guid?> task = id => id.HasValue && planTaskIds.Contains(id.Value) ? id : null;
            var rowId = plan.Rows.ToDictionary(r => r.Key, r => Guid.NewGuid());
            var rows = new List<Entity>();
            foreach (var r in plan.Rows)
            {
                var t = r.Task;
                var e = Owned(TaskRow, rowId[r.Key], header);
                Values.Set(e, "axz_name", string.IsNullOrWhiteSpace(t.Name) ? "Tarea" : (t.Name.Length > 200 ? t.Name.Substring(0, 200) : t.Name));
                Values.Set(e, "axz_sourceprojecttaskid", r.SourceId);
                Values.Set(e, "axz_wbs", r.Wbs);
                Values.Set(e, "axz_outlinelevel", t.OutlineLevel);
                Values.Set(e, "axz_sortorder", t.SortOrder);
                Values.Set(e, "axz_start", t.Start);
                Values.Set(e, "axz_finish", t.Finish);
                Values.Set(e, "axz_duration", t.Duration);
                Values.Set(e, "axz_effort", t.Effort);
                Values.Set(e, "axz_effortcompleted", t.EffortCompleted);
                Values.Set(e, "axz_effortremaining", t.EffortRemaining);
                Values.Set(e, "axz_percentcomplete", t.PercentComplete);
                Values.Set(e, "axz_priority", t.Priority);
                Values.Option(e, "axz_schedulingmode", t.SchedulingMode);
                Values.Set(e, "axz_ismilestone", t.IsMilestone);
                Values.Set(e, "axz_issummary", t.IsSummary);
                Values.Money(e, "axz_laborcost", t.LaborCost);
                Values.Money(e, "axz_materialcost", t.MaterialCost);
                Values.Money(e, "axz_expensecost", t.ExpenseCost);
                Values.Money(e, "axz_totalcost", t.TotalCost);
                Values.Lookup(e, "transactioncurrencyid", "transactioncurrency", t.CurrencyId);
                Values.Lookup(e, "axz_projectid", "msdyn_project", header.ProjectId);
                Values.Lookup(e, "axz_projectbaselineid", Header, header.Id);
                Values.Lookup(e, "axz_projecttaskid", "msdyn_projecttask", task(r.TaskId));
                Values.Lookup(e, "axz_parentprojecttaskid", "msdyn_projecttask", task(t.ParentTaskId));
                if (t.ParentTaskId.HasValue && rowId.TryGetValue(t.ParentTaskId.Value, out var parentRow))
                    Values.Lookup(e, "axz_parenttaskbaselineid", TaskRow, parentRow);
                Values.Lookup(e, "axz_roleid", "bookableresourcecategory", t.RoleId);
                Values.Lookup(e, "axz_frozeninbaselineid", Header, r.CarriedOver ? (r.FrozenInBaselineId ?? parentBaselineId) : header.Id);
                e["axz_iscarriedover"] = r.CarriedOver;
                rows.Add(e);
            }
            CreateMultiple(TaskRow, rows);

            var userLocal = IsUserLocal(Period, "axz_periodstart");
            var wbs = plan.Rows.ToDictionary(r => r.Key, r => string.IsNullOrEmpty(r.Wbs) ? r.Task.Name : r.Wbs);
            var currency = plan.Rows.ToDictionary(r => r.Key, r => r.Task.CurrencyId);
            var periods = new List<Entity>();
            foreach (var p in plan.Periods)
            {
                if (!rowId.TryGetValue(p.Key, out var row))
                    continue;
                var name = wbs[p.Key] + " " + p.Month.ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture);
                var e = Owned(Period, Guid.NewGuid(), header);
                e["axz_name"] = name.Length > 100 ? name.Substring(0, 100) : name;
                e["axz_periodstart"] = p.RawStart ?? (userLocal ? calendar.ToUtc(p.Month) : p.Month);
                e["axz_effort"] = p.Effort;
                Values.Money(e, "axz_laborcost", p.Labor);
                Values.Money(e, "axz_materialcost", p.Material);
                Values.Money(e, "axz_expensecost", p.Expense);
                Values.Money(e, "axz_totalcost", p.Total);
                Values.Lookup(e, "transactioncurrencyid", "transactioncurrency", currency[p.Key]);
                Values.Lookup(e, "axz_projectid", "msdyn_project", header.ProjectId);
                Values.Lookup(e, "axz_projectbaselineid", Header, header.Id);
                Values.Lookup(e, "axz_projecttaskbaselineid", TaskRow, row);
                periods.Add(e);
            }
            CreateMultiple(Period, periods);

            var assignments = new List<Entity>();
            foreach (var a in plan.Assignments)
            {
                if (!a.TaskId.HasValue || !rowId.TryGetValue(a.TaskId.Value, out var row))
                    continue;
                TeamMember? member = null;
                if (a.TeamMemberId.HasValue) team.TryGetValue(a.TeamMemberId.Value, out member);
                CopiedRoles.TryGetValue(a.Id, out var copiedRole);
                var e = Owned(Assignment, Guid.NewGuid(), header);
                e["axz_name"] = "Asignación";
                Values.Set(e, "axz_sourceassignmentid", a.Id.ToString("D"));
                Values.Set(e, "axz_start", a.Start);
                Values.Set(e, "axz_finish", a.Finish);
                Values.Set(e, "axz_effort", a.Effort);
                Values.Money(e, "axz_cost", a.Cost);
                Values.Lookup(e, "transactioncurrencyid", "transactioncurrency", a.CurrencyId);
                Values.Lookup(e, "axz_projectbaselineid", Header, header.Id);
                Values.Lookup(e, "axz_projecttaskbaselineid", TaskRow, row);
                Values.Lookup(e, "axz_resourceassignmentid", "msdyn_resourceassignment", ExistingAssignment(a.Id));
                Values.Lookup(e, "axz_resourceid", "bookableresource", a.ResourceId ?? member?.ResourceId);
                Values.Lookup(e, "axz_projectteammemberid", "msdyn_projectteam", member != null ? a.TeamMemberId : null);
                Values.Lookup(e, "axz_roleid", "bookableresourcecategory", member?.RoleId ?? copiedRole);
                assignments.Add(e);
            }
            CreateMultiple(Assignment, assignments);

            var dependencies = new List<Entity>();
            foreach (var d in plan.Dependencies)
            {
                var e = Owned(Dependency, Guid.NewGuid(), header);
                e["axz_name"] = "Dependencia";
                Values.Set(e, "axz_sourcedependencyid", d.Id.ToString("D"));
                Values.Option(e, "axz_dependencytype", d.Type);
                Values.Set(e, "axz_lag", d.Lag);
                Values.Lookup(e, "axz_projectbaselineid", Header, header.Id);
                Values.Lookup(e, "axz_predecessorprojecttaskid", "msdyn_projecttask", task(d.PredecessorTaskId));
                Values.Lookup(e, "axz_successorprojecttaskid", "msdyn_projecttask", task(d.SuccessorTaskId));
                if (d.PredecessorTaskId.HasValue && rowId.TryGetValue(d.PredecessorTaskId.Value, out var pr))
                    Values.Lookup(e, "axz_predecessortaskbaselineid", TaskRow, pr);
                if (d.SuccessorTaskId.HasValue && rowId.TryGetValue(d.SuccessorTaskId.Value, out var sr))
                    Values.Lookup(e, "axz_successortaskbaselineid", TaskRow, sr);
                dependencies.Add(e);
            }
            CreateMultiple(Dependency, dependencies);
            LastCounts = new[] { rows.Count, periods.Count, assignments.Count, dependencies.Count };
        }

        /// <summary>Rows, periods, assignments, dependencies written by the last Write.</summary>
        public int[] LastCounts { get; private set; } = new int[4];

        /// <summary>Assignment ids that still exist in the plan (set by the plugin before Write).</summary>
        public ISet<Guid> PlanAssignmentIds { get; set; } = new HashSet<Guid>();

        private Guid? ExistingAssignment(Guid id)
        {
            return PlanAssignmentIds.Contains(id) ? id : (Guid?)null;
        }

        public void Complete(Guid baselineId, Guid parentBaselineId, PartialPlan plan, ProjectFacts project)
        {
            var update = new Entity(Header, baselineId);
            Values.Set(update, "axz_projectstart", plan.Start);
            Values.Set(update, "axz_projectfinish", plan.Finish);
            Values.Set(update, "axz_projecteffort", plan.Effort);
            Values.Set(update, "axz_projectpercentcomplete", project.PercentComplete);
            Values.Money(update, "axz_projectcost", plan.Cost);
            Values.Lookup(update, "transactioncurrencyid", "transactioncurrency", project.CurrencyId);
            Values.Lookup(update, "axz_parentbaselineid", Header, parentBaselineId);
            update["axz_taskcount"] = LastCounts[0];
            update["axz_assignmentcount"] = LastCounts[2];
            update["axz_dependencycount"] = LastCounts[3];
            update["axz_status"] = new OptionSetValue(BaselineStatus.Completed);
            var warnings = string.Join(" ", plan.Warnings);
            update["axz_errormessage"] = string.IsNullOrEmpty(warnings) ? null : (warnings.Length > 2000 ? warnings.Substring(0, 2000) : warnings);
            _service.Update(update);
        }

        public void MarkFailed(Guid baselineId, string message)
        {
            _service.Update(new Entity(Header, baselineId)
            {
                ["axz_status"] = new OptionSetValue(BaselineStatus.Failed),
                ["axz_errormessage"] = message.Length > 2000 ? message.Substring(0, 2000) : message
            });
        }

        private void CreateMultiple(string table, List<Entity> items)
        {
            for (var i = 0; i < items.Count; i += Batch)
            {
                var col = new EntityCollection(items.Skip(i).Take(Batch).ToList()) { EntityName = table };
                _service.Execute(new CreateMultipleRequest { Targets = col });
            }
        }

        private List<Entity> All(string table, Guid baselineId, ColumnSet? columns = null)
        {
            var query = new QueryExpression(table) { ColumnSet = columns ?? new ColumnSet(true) };
            query.Criteria.AddCondition("axz_projectbaselineid", ConditionOperator.Equal, baselineId);
            return DataversePages.RetrieveAll(_service, query);
        }

        private static Entity Owned(string table, Guid id, PartialHeader header)
        {
            var entity = new Entity(table, id);
            if (header.OwnerId != Guid.Empty)
                entity["ownerid"] = new EntityReference(header.OwnerType, header.OwnerId);
            return entity;
        }

        private static decimal? Num(Entity e, string name)
        {
            if (!e.Contains(name) || e[name] == null) return null;
            var v = e[name];
            if (v is Money m) return m.Value;
            if (v is decimal d) return d;
            if (v is double x) return (decimal)x;
            if (v is int n) return n;
            return null;
        }

        private bool IsUserLocal(string table, string attribute)
        {
            try
            {
                var response = (RetrieveAttributeResponse)_service.Execute(new RetrieveAttributeRequest { EntityLogicalName = table, LogicalName = attribute });
                var metadata = response.AttributeMetadata as DateTimeAttributeMetadata;
                return metadata == null || metadata.DateTimeBehavior == null || metadata.DateTimeBehavior.Value == "UserLocal";
            }
            catch (Exception)
            {
                return true;
            }
        }
    }
}
