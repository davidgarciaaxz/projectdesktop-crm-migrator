using System;
using Microsoft.Xrm.Sdk;

namespace Axazure.ProjectOps.AvancePM
{
    /// <summary>
    /// Update of msdyn_projecttask, PreOperation (20), sync. Fills axz_actualstart / axz_actualfinish on the Target only.
    /// Unsecure config (optional): Windows time zone id, default "Romance Standard Time".
    /// </summary>
    public class ActualDatesPlugin : IPlugin
    {
        const string Entity_ = "msdyn_projecttask", PreImageName = "PreImage";
        const string Pct = "axz_pmpercentcomplete", Effort = "msdyn_effortcompleted", AStart = "axz_actualstart", AFinish = "axz_actualfinish";
        readonly string _tz;

        public ActualDatesPlugin(string unsecureConfig, string secureConfig) { _tz = unsecureConfig; }

        public void Execute(IServiceProvider sp)
        {
            var ctx = (IPluginExecutionContext)sp.GetService(typeof(IPluginExecutionContext));
            var trace = (ITracingService)sp.GetService(typeof(ITracingService));
            try
            {
                if (ctx.MessageName != "Update" || ctx.PrimaryEntityName != Entity_ || ctx.Stage != 20) return;
                var target = ctx.InputParameters.Contains("Target") ? ctx.InputParameters["Target"] as Entity : null;
                if (target == null) return;
                Entity pre;
                if (!ctx.PreEntityImages.TryGetValue(PreImageName, out pre) || pre == null)
                { trace.Trace("ActualDates: PreImage missing, skipped."); return; }

                var input = new ActualDatesInput
                {
                    IsSummary = Eff(target, pre, "msdyn_summary") is bool b && b,
                    Pct = Dec(Eff(target, pre, Pct)),
                    Effort = Dec(Eff(target, pre, Effort)),
                    ActualStart = Dt(pre, AStart),
                    ActualFinish = Dt(pre, AFinish),
                    Start = Dt(pre, "msdyn_start"),
                    Today = ActualDatesCalculator.TodayIn(_tz, DateTime.UtcNow),
                    TargetHasActualStart = target.Contains(AStart),
                    TargetHasActualFinish = target.Contains(AFinish),
                };
                trace.Trace("ActualDates in: summary={0} pct={1} effort={2} aStart={3} aFinish={4} start={5} today={6} tgtStart={7} tgtFinish={8} tz={9}",
                    input.IsSummary, input.Pct, input.Effort, input.ActualStart, input.ActualFinish, input.Start, input.Today,
                    input.TargetHasActualStart, input.TargetHasActualFinish, _tz ?? ActualDatesCalculator.DefaultTimeZone);

                var r = ActualDatesCalculator.Calculate(input, _tz);
                if (r.TimeZoneWarning != null) trace.Trace(r.TimeZoneWarning);
                Apply(target, AStart, r.ActualStart);
                Apply(target, AFinish, r.ActualFinish);
                trace.Trace("ActualDates out: start write={0} value={1}; finish write={2} value={3}",
                    r.ActualStart.Write, r.ActualStart.Value, r.ActualFinish.Write, r.ActualFinish.Value);
            }
            catch (InvalidPluginExecutionException) { throw; }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException("Actual dates calculation failed: " + ex.Message, ex);
            }
        }

        static void Apply(Entity target, string attr, DateChange c) { if (c.Write) target[attr] = c.Value; }

        // Type-agnostic reads: field types vary (double/decimal/int, OptionSetValue...).
        static decimal? Dec(object v)
        {
            if (v == null) return null;
            if (v is Money m) return m.Value;
            if (v is OptionSetValue o) return o.Value;
            return Convert.ToDecimal(v, System.Globalization.CultureInfo.InvariantCulture);
        }

        static DateTime? Dt(Entity e, string attr) { return e.Contains(attr) ? e[attr] as DateTime? : null; }

        // Target value wins when the attribute is present (even null); otherwise pre-image.
        static object Eff(Entity target, Entity pre, string attr)
        {
            return target.Contains(attr) ? target[attr] : (pre.Contains(attr) ? pre[attr] : null);
        }
    }
}
