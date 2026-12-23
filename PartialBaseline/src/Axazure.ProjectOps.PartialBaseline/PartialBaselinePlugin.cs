using System;
using System.Collections.Generic;
using System.Linq;
using Axazure.ProjectOps.MultipleBaseLines;
using Microsoft.Xrm.Sdk;

namespace Axazure.ProjectOps.PartialBaseline
{
    /// <summary>
    /// Create of axz_projectbaseline, post-operation, ASYNCHRONOUS. Acts only on partial headers (axz_baselinetype = Partial) in Creating:
    /// copies the current baseline and freezes again the tasks of axz_scopejson ({"tasks":["guid",...],"rollupAll":true,"rollupSelected":true})
    /// with the mode of axz_freezescope. The complete capture (MultipleBaseLine) skips partial headers.
    /// </summary>
    public sealed class PartialBaselinePlugin : IPlugin
    {
        /// <summary>EvmSchemaSetup creates the options as publisher prefix × 10000 + position (DEV: 401460000…), so only the position is compared.
        /// axz_baselinetype: 0 Complete, 1 Partial. axz_freezescope: 0 Dates and cost, 1 Dates only, 2 Cost only.</summary>
        public static int Position(int? value) { return value.HasValue ? value.Value % 10000 : -1; }

        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var service = factory.CreateOrganizationService(null);
            if (!(context.InputParameters["Target"] is Entity target) || target.LogicalName != PartialBaselineRepository.Header)
                return;

            var repository = new PartialBaselineRepository(service);
            var header = repository.GetHeader(target.Id);
            if (header == null || Position(header.BaselineType) != 1)
                return;
            if (header.Status != BaselineStatus.Creating)
            {
                trace.Trace("Partial baseline not in Creating: nothing to do.");
                return;
            }

            try
            {
                var parentId = repository.CurrentBaselineId(header.ProjectId, header.Id)
                    ?? throw new InvalidPluginExecutionException("El proyecto no tiene una línea base vigente (completada o aprobada) de la que partir.");
                var request = ScopeParser.Parse(header.ScopeJson);
                request.Scope = Position(header.FreezeScope) == 1 ? FreezeScope.DatesOnly
                    : Position(header.FreezeScope) == 2 ? FreezeScope.CostOnly : FreezeScope.DatesAndCost;
                if (request.SelectedTaskIds.Count == 0)
                    throw new InvalidPluginExecutionException("La línea base parcial no tiene tareas seleccionadas.");

                var reader = new DataverseScheduleReader(service);
                var project = reader.ReadProject(header.ProjectId);
                var tasks = reader.ReadTasks(header.ProjectId);
                var dependencies = reader.ReadDependencies(header.ProjectId);
                var assignments = reader.ReadAssignments(header.ProjectId);
                var dated = tasks.Where(t => t.Start.HasValue && t.Finish.HasValue).ToList();
                var from = dated.Count == 0 ? DateTime.UtcNow : dated.Min(t => t.Start!.Value);
                var to = dated.Count == 0 ? DateTime.UtcNow : dated.Max(t => t.Finish!.Value);
                var calendar = reader.ReadCalendar(header.ProjectId, from, to);
                if (calendar.Warning != null) trace.Trace(calendar.Warning);

                var current = repository.ReadBaseline(parentId, calendar);
                trace.Trace("Partial baseline: current " + parentId.ToString("D") + " rows=" + current.Rows.Count + " periods=" + current.Periods.Count
                    + "; plan tasks=" + tasks.Count + "; selected=" + request.SelectedTaskIds.Count + "; scope=" + request.Scope);

                var plan = PartialBaselinePlanner.Build(current, tasks, dependencies, assignments, request, calendar);
                var teamIds = plan.Assignments.Where(a => a.TeamMemberId.HasValue).Select(a => a.TeamMemberId!.Value).Distinct().ToArray();
                var team = reader.ReadTeamMembers(teamIds);

                repository.PlanAssignmentIds = new HashSet<Guid>(assignments.Select(a => a.Id));
                repository.DeleteChildren(header.Id);
                repository.Write(header, parentId, plan, new HashSet<Guid>(tasks.Select(t => t.Id)), team, calendar);
                repository.Complete(header.Id, parentId, plan, project);
                trace.Trace("Partial baseline completed: refrozen=" + plan.Refrozen.Count + " rolled up=" + plan.RolledUp.Count
                    + " rows/periods/assignments/dependencies=" + string.Join("/", repository.LastCounts) + " cost=" + plan.Cost);
            }
            catch (Exception exception)
            {
                trace.Trace(exception.ToString());
                repository.MarkFailed(header.Id, "No se pudo generar la línea base parcial. " + exception.Message);
            }
        }
    }
}
