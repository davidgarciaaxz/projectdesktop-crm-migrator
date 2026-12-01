using System;
using Microsoft.Xrm.Sdk;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class ProjectBaselineCreatePlugin : IPlugin
    {
        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            var target = (Entity)context.InputParameters["Target"];
            var baseline = new OrganizationTrace(trace);
            var result = new ProjectBaselineService(
                new DataverseScheduleReader(service),
                new DataverseBaselineRepository(service, baseline),
                baseline).Generate(target.Id);

            trace.Trace("Generación " + result.Kind + " " + result.Message);
        }
    }

    public sealed class GenerateProjectBaselinePlugin : IPlugin
    {
        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            if (!context.InputParameters.Contains("BaselineId") || !(context.InputParameters["BaselineId"] is Guid baselineId) || baselineId == Guid.Empty)
                throw new InvalidPluginExecutionException("Indica la Project Baseline que hay que generar.");

            var baseline = new OrganizationTrace(trace);
            var result = new ProjectBaselineService(
                new DataverseScheduleReader(service),
                new DataverseBaselineRepository(service, baseline),
                baseline).Generate(baselineId);

            context.OutputParameters["Status"] = result.Kind.ToString();
            context.OutputParameters["Message"] = result.Message ?? string.Empty;
        }
    }

    internal sealed class OrganizationTrace : IBaselineTrace
    {
        private readonly ITracingService _trace;

        public OrganizationTrace(ITracingService trace)
        {
            _trace = trace;
        }

        public void Info(string message)
        {
            _trace.Trace(message);
        }

        public void Error(string message)
        {
            _trace.Trace(message);
        }
    }
}
