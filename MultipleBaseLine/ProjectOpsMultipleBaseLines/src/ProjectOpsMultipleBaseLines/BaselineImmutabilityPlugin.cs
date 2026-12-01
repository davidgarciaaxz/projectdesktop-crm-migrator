using System;
using Microsoft.Xrm.Sdk;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class BaselineImmutabilityPlugin : IPlugin
    {
        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            var reference = Reference(context);
            if (reference == null)
                return;

            if (IsLocked(service, reference))
                throw new InvalidPluginExecutionException("La Project Baseline completada no se puede modificar.");
        }

        private static EntityReference? Reference(IPluginExecutionContext context)
        {
            if (context.InputParameters.Contains("Target") && context.InputParameters["Target"] is Entity target)
                return target.ToEntityReference();
            if (context.InputParameters.Contains("Target") && context.InputParameters["Target"] is EntityReference reference)
                return reference;
            return null;
        }

        private static bool IsLocked(IOrganizationService service, EntityReference reference)
        {
            if (reference.LogicalName == "axz_projectbaseline")
                return LockedStatus(service, reference.Id);

            var child = service.Retrieve(reference.LogicalName, reference.Id, new Microsoft.Xrm.Sdk.Query.ColumnSet("axz_projectbaselineid"));
            var parent = Values.Lookup(child, "axz_projectbaselineid");
            return parent.HasValue && LockedStatus(service, parent.Value);
        }

        private static bool LockedStatus(IOrganizationService service, Guid baselineId)
        {
            var header = service.Retrieve("axz_projectbaseline", baselineId, new Microsoft.Xrm.Sdk.Query.ColumnSet("axz_status"));
            var status = Values.Option(header, "axz_status");
            return status.HasValue && BaselineStatus.IsImmutable(status.Value);
        }
    }
}
