using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.ApprovedBudget
{
    /// <summary>
    /// msdyn_budget Update (filtering attribute statuscode, PostImage "post": statuscode, msdyn_project, msdyn_budgetapproveddate)
    /// and msdyn_budget Create; both PostOperation (40), synchronous.
    /// When the budget is Approved (statuscode 3): msdyn_project.axz_approvedbudget = sum of msdyn_budgetamount of the active cost lines
    /// (amount + contingency when empty) and axz_approvedbudgetdate = msdyn_budgetapproveddate as a calendar day in the time zone (today if empty).
    /// The project is only updated when a value differs. Reads and writes with system rights.
    /// Expected cases (not approved, no project, depth) return without throwing; unexpected errors throw InvalidPluginExecutionException.
    /// Config (unsecure, optional): Windows time zone id, default "Romance Standard Time".
    /// </summary>
    public class ApprovedBudgetPlugin : IPlugin
    {
        const string Budget = "msdyn_budget", Project = "msdyn_project", PostImageName = "post";
        const string Status = "statuscode", ProjectLookup = "msdyn_project", ApprovedDate = "msdyn_budgetapproveddate";
        const string ApprovedBudgetField = "axz_approvedbudget", ApprovedDateField = "axz_approvedbudgetdate";
        readonly string _zoneId;

        public ApprovedBudgetPlugin() : this(null) { }
        public ApprovedBudgetPlugin(string unsecureConfig) { _zoneId = string.IsNullOrWhiteSpace(unsecureConfig) ? ApprovedBudgetCalculator.DefaultTimeZone : unsecureConfig.Trim(); }
        public ApprovedBudgetPlugin(string unsecureConfig, string secureConfig) : this(unsecureConfig) { }

        public void Execute(IServiceProvider sp)
        {
            var ctx = (IPluginExecutionContext)sp.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)sp.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)sp.GetService(typeof(IOrganizationServiceFactory));
            try
            {
                if (ctx.PrimaryEntityName != Budget || (ctx.MessageName != "Update" && ctx.MessageName != "Create")) return;
                // The standard approval runs through Project Operations actions (depth 2-3); writing the project never re-triggers msdyn_budget, so only a deep chain is skipped.
                if (ctx.Depth > 6) { trace.Trace("ApprovedBudget: depth {0} > 6, skipped.", ctx.Depth); return; }
                var target = ctx.InputParameters.Contains("Target") ? ctx.InputParameters["Target"] as Entity : null;
                if (target == null) return;
                Guid budgetId = target.Id != Guid.Empty ? target.Id : ctx.PrimaryEntityId;

                // Create: the Target holds the values. Update: PostImage, then Target.
                Entity post = null;
                if (ctx.MessageName == "Update" && (!ctx.PostEntityImages.TryGetValue(PostImageName, out post) || post == null))
                    trace.Trace("ApprovedBudget: PostImage '{0}' missing, reading the budget.", PostImageName);
                var svc = factory.CreateOrganizationService(null);

                if (ctx.MessageName == "Update" && post == null)
                    post = svc.Retrieve(Budget, budgetId, new ColumnSet(Status, ProjectLookup, ApprovedDate));
                var source = post ?? target;

                var status = Value(target, source, Status) as OptionSetValue;
                if (status == null || status.Value != ApprovedBudgetCalculator.StatusApproved)
                { trace.Trace("ApprovedBudget: status {0}, not Approved; nothing to do.", status == null ? "(empty)" : status.Value.ToString()); return; }

                var project = Value(target, source, ProjectLookup) as EntityReference;
                if (project == null && ctx.MessageName == "Create")
                    project = svc.Retrieve(Budget, budgetId, new ColumnSet(ProjectLookup)).GetAttributeValue<EntityReference>(ProjectLookup);
                if (project == null) { trace.Trace("ApprovedBudget: budget {0} has no project; nothing to do.", budgetId); return; }

                var lines = Lines(svc, budgetId);
                decimal total = ApprovedBudgetCalculator.Total(lines);
                var zone = ApprovedBudgetCalculator.FindZone(_zoneId);
                if (zone == null) trace.Trace("ApprovedBudget: time zone '{0}' not found, nor the defaults; using UTC.", _zoneId);
                var approvedOn = Value(target, source, ApprovedDate) as DateTime?;
                DateTime day = ApprovedBudgetCalculator.ApprovalDate(approvedOn, DateTime.UtcNow, zone);
                trace.Trace("ApprovedBudget: budget {0}, project {1}, lines {2} (active cost {3}), total {4}, approved on {5} -> {6:yyyy-MM-dd} ({7})",
                    budgetId, project.Id, lines.Count, lines.Count(ApprovedBudgetCalculator.IsActiveCost), total, approvedOn, day, zone == null ? "UTC" : zone.Id);

                var current = svc.Retrieve(Project, project.Id, new ColumnSet(ApprovedBudgetField, ApprovedDateField));
                var currentMoney = current.GetAttributeValue<Money>(ApprovedBudgetField);
                var currentDate = current.GetAttributeValue<DateTime?>(ApprovedDateField);
                bool sameMoney = ApprovedBudgetCalculator.SameMoney(currentMoney == null ? (decimal?)null : currentMoney.Value, total);
                bool sameDate = ApprovedBudgetCalculator.SameDate(currentDate, day);
                if (sameMoney && sameDate) { trace.Trace("ApprovedBudget: project already up to date; no update."); return; }

                var upd = new Entity(Project, project.Id);
                if (!sameMoney) upd[ApprovedBudgetField] = new Money(total);
                if (!sameDate) upd[ApprovedDateField] = DateTime.SpecifyKind(day.Date, DateTimeKind.Unspecified);
                svc.Update(upd);
                trace.Trace("ApprovedBudget: project updated (budget {0} -> {1}, date {2} -> {3:yyyy-MM-dd}).",
                    currentMoney == null ? "(empty)" : currentMoney.Value.ToString(), total, currentDate, day);
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException("Approved budget update failed: " + ex.Message, ex);
            }
        }

        /// <summary>Target value wins when present (Update in the same request); otherwise the image / retrieved record.</summary>
        static object Value(Entity target, Entity source, string name)
        {
            if (target.Contains(name)) return target[name];
            return source != null && source.Contains(name) ? source[name] : null;
        }

        /// <summary>All lines of the budget, read now (lines saved in the same transaction are visible in PostOperation); the calculator filters cost/active.</summary>
        static List<BudgetLine> Lines(IOrganizationService svc, Guid budgetId)
        {
            var q = new QueryExpression("msdyn_budgetline") { ColumnSet = new ColumnSet("msdyn_module", "statecode", "msdyn_amount", "msdyn_budgetcontingency", "msdyn_budgetamount") };
            q.Criteria.AddCondition("msdyn_budget", ConditionOperator.Equal, budgetId);
            q.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
            var list = new List<BudgetLine>();
            while (true)
            {
                var page = svc.RetrieveMultiple(q);
                list.AddRange(page.Entities.Select(e => new BudgetLine
                {
                    Module = Int(e, "msdyn_module"),
                    State = Int(e, "statecode"),
                    Amount = Dec(e, "msdyn_amount"),
                    Contingency = Dec(e, "msdyn_budgetcontingency"),
                    BudgetAmount = Dec(e, "msdyn_budgetamount")
                }));
                if (!page.MoreRecords) return list;
                q.PageInfo.PageNumber++;
                q.PageInfo.PagingCookie = page.PagingCookie;
            }
        }

        static int? Int(Entity e, string name)
        {
            object v; if (!e.Attributes.TryGetValue(name, out v) || v == null) return null;
            if (v is OptionSetValue) return ((OptionSetValue)v).Value;
            if (v is int) return (int)v;
            return null;
        }

        static decimal? Dec(Entity e, string name)
        {
            object v; if (!e.Attributes.TryGetValue(name, out v) || v == null) return null;
            if (v is Money) return ((Money)v).Value;
            if (v is decimal) return (decimal)v;
            if (v is double) return (decimal)(double)v;
            if (v is int) return (int)v;
            return null;
        }
    }
}
