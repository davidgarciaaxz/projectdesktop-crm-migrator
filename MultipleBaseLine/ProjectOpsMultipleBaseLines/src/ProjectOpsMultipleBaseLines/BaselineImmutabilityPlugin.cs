using System;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class BaselineImmutabilityPlugin : IPlugin
    {
        private const string Period = "axz_projecttaskbaselineperiod";

        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            if (!TryTarget(context, out var name, out var id, out var onTarget) || name == null)
                return;
            if (name == Period && HasMaintenanceTag(context))
                return;

            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            var baselineId = HeaderId(service, context.MessageName, name, id, onTarget);
            if (baselineId.HasValue && LockedStatus(service, baselineId.Value))
                throw new InvalidPluginExecutionException("La Project Baseline completada no se puede modificar.");
        }

        private static bool TryTarget(IPluginExecutionContext context, out string? name, out Guid id, out Guid? onTarget)
        {
            name = null;
            id = Guid.Empty;
            onTarget = null;
            if (!context.InputParameters.Contains("Target"))
                return false;
            if (context.InputParameters["Target"] is Entity entity)
            {
                name = entity.LogicalName;
                id = entity.Id;
                onTarget = Values.Lookup(entity, "axz_projectbaselineid");
                return name != null;
            }
            if (context.InputParameters["Target"] is EntityReference reference)
            {
                name = reference.LogicalName;
                id = reference.Id;
                return name != null;
            }
            return false;
        }

        private static bool HasMaintenanceTag(IPluginExecutionContext context)
        {
            for (var current = context; current != null; current = current.ParentContext)
            {
                if (current.SharedVariables != null && current.SharedVariables.Contains("tag") && BaselineLock.IsMaintenanceTag(current.SharedVariables["tag"]))
                    return true;
            }
            return false;
        }

        private static Guid? HeaderId(IOrganizationService service, string message, string name, Guid id, Guid? onTarget)
        {
            var header = name == "axz_projectbaseline";
            var create = string.Equals(message, "Create", StringComparison.OrdinalIgnoreCase);
            Guid? stored = null;
            if (!header && !create && id != Guid.Empty)
                stored = Values.Lookup(service.Retrieve(name, id, new ColumnSet("axz_projectbaselineid")), "axz_projectbaselineid");
            return BaselineLock.HeaderId(header, create, id, onTarget, stored);
        }

        private static bool LockedStatus(IOrganizationService service, Guid baselineId)
        {
            var header = service.Retrieve("axz_projectbaseline", baselineId, new Microsoft.Xrm.Sdk.Query.ColumnSet("axz_status"));
            var status = Values.Option(header, "axz_status");
            return status.HasValue && BaselineStatus.IsImmutable(status.Value);
        }
    }
}
