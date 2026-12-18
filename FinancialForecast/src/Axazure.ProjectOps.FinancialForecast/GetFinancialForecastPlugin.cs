using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.FinancialForecast
{
    /// <summary>
    /// Custom API axz_GetFinancialForecast (function bound to msdyn_project).
    /// In: Measure (Int, required: 1 cost, 2 sales, 3 hours), Granularity (Int, required: 1 month, 2 day), FromDate (DateTime, optional), ToDate (DateTime, optional, inclusive local day).
    /// Out: ResultJson (String).
    /// Reads with system rights AFTER checking that the calling user can read the project.
    /// Config (unsecure, optional): Windows time zone id, default "Romance Standard Time".
    /// </summary>
    public class GetFinancialForecastPlugin : IPlugin
    {
        readonly string _zoneId;

        public GetFinancialForecastPlugin() : this(null) { }
        public GetFinancialForecastPlugin(string unsecureConfig) { _zoneId = string.IsNullOrWhiteSpace(unsecureConfig) ? "Romance Standard Time" : unsecureConfig.Trim(); }

        public void Execute(IServiceProvider sp)
        {
            var ctx = (IPluginExecutionContext)sp.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)sp.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)sp.GetService(typeof(IOrganizationServiceFactory));
            try
            {
                var target = ctx.InputParameters.Contains("Target") ? ctx.InputParameters["Target"] as EntityReference : null;
                if (target == null || target.LogicalName != "msdyn_project")
                    throw new InvalidPluginExecutionException("axz_GetFinancialForecast must be bound to msdyn_project.");

                int? measure = In<int?>(ctx, "Measure");
                int? granularity = In<int?>(ctx, "Granularity");
                if (!measure.HasValue || measure < 1 || measure > 3)
                    throw new InvalidPluginExecutionException("Measure must be 1 (cost), 2 (sales) or 3 (hours).");
                if (!granularity.HasValue || granularity < 1 || granularity > 2)
                    throw new InvalidPluginExecutionException("Granularity must be 1 (month) or 2 (day).");
                DateTime? from = Date(In<DateTime?>(ctx, "FromDate"));
                DateTime? to = Date(In<DateTime?>(ctx, "ToDate"));

                try { factory.CreateOrganizationService(ctx.UserId).Retrieve("msdyn_project", target.Id, new ColumnSet(false)); }
                catch (Exception ex) { throw new InvalidPluginExecutionException("You do not have read access to the project: " + ex.Message, ex); }
                var svc = factory.CreateOrganizationService(null);

                TimeZoneInfo zone;
                try { zone = ForecastSupport.ResolveZone(_zoneId); }
                catch (TimeZoneNotFoundException ex) { throw new InvalidPluginExecutionException(ex.Message, ex); }

                var assignments = Assignments(svc, target.Id, measure.Value);
                var team = Team(svc, target.Id);
                var tasks = Tasks(svc, target.Id);
                trace.Trace("Forecast data: assignments {0}, team {1}, tasks {2}", assignments.Count, team.Count, tasks.Count);

                var result = FinancialForecastCalculator.Calculate(measure.Value, granularity.Value, zone, from, to, assignments, tasks, team);
                trace.Trace("Forecast result: rows {0}, warnings {1}", result.Rows.Count, result.Warnings.Count);
                ctx.OutputParameters["ResultJson"] = result.ToJson(target.Id);
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException("Financial forecast calculation failed: " + ex.Message, ex);
            }
        }

        static T In<T>(IPluginExecutionContext c, string name) { object v; return c.InputParameters.TryGetValue(name, out v) && v is T ? (T)v : default(T); }

        /// <summary>Takes the calendar day as sent. A parameter that was not sent can arrive as DateTime.MinValue: treated as "not provided".</summary>
        static DateTime? Date(DateTime? d) { return d.HasValue && d.Value.Year > 1900 ? new DateTime(d.Value.Year, d.Value.Month, d.Value.Day) : (DateTime?)null; }

        static List<ForecastAssignment> Assignments(IOrganizationService svc, Guid projectId, int measure)
        {
            var cols = new List<string> { "msdyn_name", "msdyn_plannedwork", "msdyn_taskid", "msdyn_projectteamid", "msdyn_bookableresourceid" };
            string contour = measure == 1 ? "msdyn_plannedcostcontour" : measure == 2 ? "msdyn_plannedsalescontour" : null;
            if (contour != null) cols.Add(contour);
            var q = new QueryExpression("msdyn_resourceassignment") { ColumnSet = new ColumnSet(cols.ToArray()) };
            q.Criteria.AddCondition("msdyn_projectid", ConditionOperator.Equal, projectId);
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            return All(svc, q).Select(e => new ForecastAssignment
            {
                Id = e.Id,
                TaskId = Ref(e, "msdyn_taskid"),
                ProjectTeamId = Ref(e, "msdyn_projectteamid"),
                PlannedWorkJson = e.GetAttributeValue<string>("msdyn_plannedwork"),
                ContourJson = contour == null ? null : e.GetAttributeValue<string>(contour)
            }).ToList();
        }

        static Dictionary<Guid, ForecastTeamMember> Team(IOrganizationService svc, Guid projectId)
        {
            var q = new QueryExpression("msdyn_projectteam") { ColumnSet = new ColumnSet("msdyn_name", "msdyn_resourcecategory") };
            q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            var dict = new Dictionary<Guid, ForecastTeamMember>();
            foreach (var e in All(svc, q))
            {
                var role = e.GetAttributeValue<EntityReference>("msdyn_resourcecategory");
                dict[e.Id] = new ForecastTeamMember
                {
                    Name = e.GetAttributeValue<string>("msdyn_name") ?? "",
                    RoleId = role == null ? (Guid?)null : role.Id,
                    Role = role == null ? "" : role.Name ?? ""
                };
            }
            return dict;
        }

        static Dictionary<Guid, string> Tasks(IOrganizationService svc, Guid projectId)
        {
            var q = new QueryExpression("msdyn_projecttask") { ColumnSet = new ColumnSet("msdyn_subject") };
            q.Criteria.AddCondition("msdyn_project", ConditionOperator.Equal, projectId);
            return All(svc, q).ToDictionary(e => e.Id, e => e.GetAttributeValue<string>("msdyn_subject") ?? "");
        }

        static Guid? Ref(Entity e, string name) { var r = e.GetAttributeValue<EntityReference>(name); return r == null ? (Guid?)null : r.Id; }

        static List<Entity> All(IOrganizationService svc, QueryExpression q)
        {
            var all = new List<Entity>();
            q.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
            while (true)
            {
                var page = svc.RetrieveMultiple(q);
                all.AddRange(page.Entities);
                if (!page.MoreRecords) return all;
                q.PageInfo.PageNumber++;
                q.PageInfo.PagingCookie = page.PagingCookie;
            }
        }
    }
}
