using System;
using System.Collections.Generic;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>An existing line (by id) that must be overwritten with the new line at NewIndex.</summary>
    public class SnapshotLineUpdate
    {
        public Guid ExistingId;
        public int NewIndex;
    }

    /// <summary>Result of <see cref="SnapshotLineReconciler.Plan"/>. If Reconcilable is false the other lists are empty.</summary>
    public class SnapshotLinePlan
    {
        public bool Reconcilable;
        public string Reason;
        public List<SnapshotLineUpdate> Updates = new List<SnapshotLineUpdate>();
        /// <summary>Indexes (into the new keys) of lines that do not exist yet.</summary>
        public List<int> CreateIndexes = new List<int>();
        /// <summary>Existing lines whose key is no longer in the new set.</summary>
        public List<Guid> DeleteIds = new List<Guid>();
    }

    /// <summary>
    /// Pure matching of the existing lines of a snapshot against the newly calculated ones, by line key.
    /// If any key is repeated (old or new) the lines cannot be matched safely: Reconcilable = false and the caller replaces everything.
    /// </summary>
    public static class SnapshotLineReconciler
    {
        public static SnapshotLinePlan Plan(IList<KeyValuePair<Guid, string>> oldLines, IList<string> newKeys)
        {
            var plan = new SnapshotLinePlan();
            var oldByKey = new Dictionary<string, Guid>(StringComparer.Ordinal);
            foreach (var o in oldLines)
            {
                if (o.Value == null || oldByKey.ContainsKey(o.Value)) return NotReconcilable(plan, "duplicate or empty key in existing lines");
                oldByKey[o.Value] = o.Key;
            }

            var seenNew = new HashSet<string>(StringComparer.Ordinal);
            for (int i = 0; i < newKeys.Count; i++)
            {
                if (newKeys[i] == null || !seenNew.Add(newKeys[i])) return NotReconcilable(plan, "duplicate or empty key in new lines");
            }

            for (int i = 0; i < newKeys.Count; i++)
            {
                Guid existingId;
                if (oldByKey.TryGetValue(newKeys[i], out existingId)) plan.Updates.Add(new SnapshotLineUpdate { ExistingId = existingId, NewIndex = i });
                else plan.CreateIndexes.Add(i);
            }
            foreach (var o in oldLines)
            {
                if (!seenNew.Contains(o.Value)) plan.DeleteIds.Add(o.Key);
            }
            plan.Reconcilable = true;
            return plan;
        }

        static SnapshotLinePlan NotReconcilable(SnapshotLinePlan plan, string reason)
        {
            plan.Reconcilable = false;
            plan.Reason = reason;
            plan.Updates.Clear(); plan.CreateIndexes.Clear(); plan.DeleteIds.Clear();
            return plan;
        }
    }
}
