using System;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class ProjectBaselinePreCreatePlugin : IPlugin
    {
        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            var target = (Entity)context.InputParameters["Target"];
            var project = Values.Lookup(target, "axz_projectid");
            if (!project.HasValue)
                throw new InvalidPluginExecutionException("La Project Baseline tiene que pertenecer a un proyecto.");

            if (HasCreating(service, project.Value))
                throw new InvalidPluginExecutionException("Ya hay una Project Baseline en creación para este proyecto.");

            if (!target.Contains("axz_status"))
                target["axz_status"] = new OptionSetValue(BaselineStatus.Creating);
            if (!target.Contains("axz_source"))
                target["axz_source"] = new OptionSetValue(BaselineSource.Manual);
            if (!target.Contains("axz_baselinedate"))
                target["axz_baselinedate"] = DateTime.UtcNow;
            if (!target.Contains("axz_baselinenumber"))
                target["axz_baselinenumber"] = NextNumber(service, project.Value);

            trace.Trace("Cabecera inicializada para el proyecto " + project.Value.ToString("D"));
        }

        private static bool HasCreating(IOrganizationService service, Guid projectId)
        {
            var query = new QueryExpression("axz_projectbaseline")
            {
                ColumnSet = new ColumnSet("axz_projectbaselineid"),
                TopCount = 1
            };
            query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            query.Criteria.AddCondition("axz_status", ConditionOperator.Equal, BaselineStatus.Creating);
            return service.RetrieveMultiple(query).Entities.Count > 0;
        }

        private static int NextNumber(IOrganizationService service, Guid projectId)
        {
            var query = new QueryExpression("axz_projectbaseline")
            {
                ColumnSet = new ColumnSet("axz_baselinenumber"),
                TopCount = 1
            };
            query.Criteria.AddCondition("axz_projectid", ConditionOperator.Equal, projectId);
            query.AddOrder("axz_baselinenumber", OrderType.Descending);
            var existing = service.RetrieveMultiple(query).Entities;
            if (existing.Count == 0)
                return 1;
            return (Values.Integer(existing[0], "axz_baselinenumber") ?? 0) + 1;
        }
    }
}
