using System;
using System.Collections.Generic;
using System.Linq;

namespace Axazure.ProjectOps.MultipleBaseLines
{
    public static class WbsBuilder
    {
        public static IReadOnlyDictionary<Guid, string> Build(IReadOnlyList<ScheduleTask> tasks)
        {
            var result = new Dictionary<Guid, string>();
            if (tasks == null || tasks.Count == 0)
                return result;

            var ids = new HashSet<Guid>(tasks.Select(task => task.Id));
            var children = new Dictionary<Guid, List<ScheduleTask>>();
            foreach (var task in tasks)
            {
                var parent = task.ParentTaskId.HasValue && ids.Contains(task.ParentTaskId.Value)
                    ? task.ParentTaskId.Value
                    : Guid.Empty;
                if (!children.TryGetValue(parent, out var list))
                {
                    list = new List<ScheduleTask>();
                    children.Add(parent, list);
                }
                list.Add(task);
            }

            foreach (var list in children.Values)
            {
                list.Sort(CompareTasks);
            }

            Walk(Guid.Empty, string.Empty, children, result);
            return result;
        }

        private static void Walk(Guid parent, string prefix, Dictionary<Guid, List<ScheduleTask>> children, Dictionary<Guid, string> result)
        {
            if (!children.TryGetValue(parent, out var list))
                return;

            for (var index = 0; index < list.Count; index++)
            {
                var number = string.IsNullOrEmpty(prefix)
                    ? (index + 1).ToString()
                    : prefix + "." + (index + 1).ToString();
                result[list[index].Id] = number;
                Walk(list[index].Id, number, children, result);
            }
        }

        private static int CompareTasks(ScheduleTask left, ScheduleTask right)
        {
            var order = left.SortOrder.CompareTo(right.SortOrder);
            if (order != 0)
                return order;
            return string.Compare(left.Name, right.Name, StringComparison.OrdinalIgnoreCase);
        }
    }
}
