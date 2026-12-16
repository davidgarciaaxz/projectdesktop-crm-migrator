using System;
using System.Collections.Generic;
using System.Linq;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public sealed class ProjectBaselineService
    {
        private readonly IProjectScheduleReader _reader;
        private readonly IProjectBaselineRepository _repository;
        private readonly IBaselineTrace _trace;

        public ProjectBaselineService(IProjectScheduleReader reader, IProjectBaselineRepository repository, IBaselineTrace trace)
        {
            _reader = reader;
            _repository = repository;
            _trace = trace;
        }

        public GenerationResult Generate(Guid baselineId)
        {
            BaselineHeader? header = null;
            try
            {
                header = _repository.GetHeader(baselineId);
                if (header == null)
                    return GenerationResult.Fail("No se ha encontrado la Project Baseline.");

                if (!BaselineStatus.CanGenerate(header.Status))
                    return GenerationResult.Immutable();

                if (header.ProjectId == Guid.Empty)
                    return Fail(header, "La Project Baseline no tiene proyecto.");

                if (_repository.HasOtherCreating(header.ProjectId, header.Id))
                    return Fail(header, "Ya hay otra Project Baseline en creación para este proyecto.");

                var project = _reader.ReadProject(header.ProjectId);
                var tasks = _reader.ReadTasks(header.ProjectId);
                var dependencies = _reader.ReadDependencies(header.ProjectId);
                var assignments = _reader.ReadAssignments(header.ProjectId);
                var teamIds = assignments
                    .Where(item => item.TeamMemberId.HasValue)
                    .Select(item => item.TeamMemberId.GetValueOrDefault())
                    .Distinct()
                    .ToArray();
                var team = _reader.ReadTeamMembers(teamIds);

                _trace.Info("Lectura: tareas=" + tasks.Count + " dependencias=" + dependencies.Count + " asignaciones=" + assignments.Count);
                _repository.DeleteChildren(header.Id);

                var wbs = WbsBuilder.Build(tasks);
                var snapshots = _repository.CreateTaskSnapshots(header, tasks, wbs);
                _repository.LinkParentSnapshots(tasks, snapshots);
                var dependencyCount = _repository.CreateDependencySnapshots(header, dependencies, snapshots);
                var assignmentCount = _repository.CreateAssignmentSnapshots(header, assignments, snapshots, team);
                var periodCount = CreatePeriods(header, tasks, snapshots, wbs);
                _trace.Info("Periodos mensuales creados=" + periodCount);
                var costFromTasks = tasks.Aggregate(0m, (total, task) => total + (task.TotalCost ?? 0m));
                _repository.Complete(header.Id, project, snapshots.Count, dependencyCount, assignmentCount, costFromTasks);
                _trace.Info("Project Baseline completada. Tareas=" + snapshots.Count);
                return GenerationResult.Ok();
            }
            catch (Exception exception)
            {
                _trace.Error(exception.ToString());
                var message = FunctionalError.From(exception);
                try
                {
                    _repository.MarkFailed(baselineId, message);
                }
                catch (Exception markException)
                {
                    _trace.Error(markException.ToString());
                }
                return GenerationResult.Fail(message);
            }
        }

        private int CreatePeriods(
            BaselineHeader header,
            IReadOnlyList<ScheduleTask> tasks,
            IReadOnlyDictionary<Guid, Guid> snapshots,
            IReadOnlyDictionary<Guid, string> wbs)
        {
            var dated = tasks.Where(task => task.Start.HasValue && task.Finish.HasValue).ToList();
            if (dated.Count == 0)
                return 0;

            var from = dated.Min(task => task.Start.GetValueOrDefault());
            var to = dated.Max(task => task.Finish.GetValueOrDefault());
            var calendar = _reader.ReadCalendar(header.ProjectId, from, to);
            if (calendar.Warning != null)
                _trace.Info(calendar.Warning);

            var periods = new List<TaskPeriod>();
            foreach (var task in tasks)
            {
                if (!task.Start.HasValue || !task.Finish.HasValue)
                    _trace.Info("Tarea sin fechas, sin periodos: " + task.Id.ToString("D"));
                periods.AddRange(PeriodSplitter.Split(task, calendar));
            }
            return _repository.CreatePeriodSnapshots(header, tasks, periods, snapshots, wbs, calendar);
        }

        private GenerationResult Fail(BaselineHeader header, string message)
        {
            _trace.Error(message);
            _repository.MarkFailed(header.Id, message);
            return GenerationResult.Fail(message);
        }
    }

    public static class FunctionalError
    {
        public const int MaxLength = 2000;

        public static string From(Exception exception)
        {
            if (exception == null)
                return "No se pudo generar la Project Baseline. Error desconocido.";

            var detail = string.IsNullOrWhiteSpace(exception.Message)
                ? exception.GetType().Name
                : exception.Message.Trim();
            var message = "No se pudo generar la Project Baseline. " + detail;
            if (message.Length > MaxLength)
                message = message.Substring(0, MaxLength);
            return message;
        }
    }
}
