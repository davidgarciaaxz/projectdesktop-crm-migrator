using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>
    /// Custom API axz_RecalculatePMProgress (bound to msdyn_project).
    /// Recalculates axz_pmpercentcomplete on summary tasks and on the project. Writes only axz_ columns:
    /// no actuals, costs or billing impact; the standard msdyn_progress is untouched.
    /// Output: TasksProcessed, TasksUpdated, ProjectPercent.
    /// </summary>
    public class RecalculatePMProgressPlugin : IPlugin
    {
        const string Pm = "axz_pmpercentcomplete";
        const int BatchSize = 200;

        public void Execute(IServiceProvider sp)
        {
            var ctx = (IPluginExecutionContext)sp.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)sp.GetService(typeof(ITracingService));
            var svc = ((IOrganizationServiceFactory)sp.GetService(typeof(IOrganizationServiceFactory))).CreateOrganizationService(ctx.UserId);

            try
            {
                var target = ctx.InputParameters.Contains("Target") ? ctx.InputParameters["Target"] as EntityReference : null;
                if (target == null || target.LogicalName != "msdyn_project")
                    throw new InvalidPluginExecutionException("axz_RecalculatePMProgress must be bound to msdyn_project.");

                var tasks = Retrieve(svc, target.Id);
                trace.Trace("Tasks retrieved: {0}", tasks.Count);

                var nodes = tasks.Select(e => new TaskNode
                {
                    Id = e.Id,
                    ParentId = e.GetAttributeValue<EntityReference>("msdyn_parenttask")?.Id,
                    IsSummary = e.GetAttributeValue<bool>("msdyn_summary"),
                    Pct = e.GetAttributeValue<decimal?>(Pm),
                    Effort = Convert.ToDecimal(e.GetAttributeValue<double?>("msdyn_effort") ?? 0d),
                    Duration = Convert.ToDecimal(e.GetAttributeValue<double?>("msdyn_duration") ?? 0d),
                }).ToList();

                var res = PmProgressCalculator.Calculate(nodes);

                // update only summaries whose value changed
                var changed = new List<Entity>();
                foreach (var e in tasks)
                {
                    decimal v;
                    if (e.GetAttributeValue<bool>("msdyn_summary") && res.Summaries.TryGetValue(e.Id, out v)
                        && e.GetAttributeValue<decimal?>(Pm) != v)
                        changed.Add(new Entity("msdyn_projecttask", e.Id) { [Pm] = v });
                }

                for (var i = 0; i < changed.Count; i += BatchSize)
                {
                    var req = new ExecuteMultipleRequest
                    {
                        Settings = new ExecuteMultipleSettings { ContinueOnError = false, ReturnResponses = false },
                        Requests = new OrganizationRequestCollection()
                    };
                    foreach (var e in changed.Skip(i).Take(BatchSize)) req.Requests.Add(new UpdateRequest { Target = e });
                    svc.Execute(req);
                }

                if (res.Project.HasValue)
                    svc.Update(new Entity("msdyn_project", target.Id) { [Pm] = res.Project.Value });

                ctx.OutputParameters["TasksProcessed"] = tasks.Count;
                ctx.OutputParameters["TasksUpdated"] = changed.Count;
                ctx.OutputParameters["ProjectPercent"] = res.Project ?? 0m;
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException("PM progress recalculation failed: " + ex.Message, ex);
            }
        }

        static List<Entity> Retrieve(IOrganizationService svc, Guid projectId)
        {
            var q = new QueryExpression("msdyn_projecttask")
            {
                ColumnSet = new ColumnSet("msdyn_parenttask", "msdyn_summary", Pm, "msdyn_effort", "msdyn_duration"),
                PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 },
            };
            q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            var all = new List<Entity>();
            EntityCollection page;
            do
            {
                page = svc.RetrieveMultiple(q);
                all.AddRange(page.Entities);
                q.PageInfo.PageNumber++;
                q.PageInfo.PagingCookie = page.PagingCookie;
            } while (page.MoreRecords);
            return all;
        }
    }
}
