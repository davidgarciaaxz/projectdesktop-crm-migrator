using System;
using System.Collections.Generic;
using Axazure.ProjectOps.AvancePM;

// Self-check: `dotnet run`. Exits non-zero on failure.
TaskNode N(Guid id, Guid? p, bool s, decimal? pct, decimal eff) => new TaskNode { Id = id, ParentId = p, IsSummary = s, Pct = pct, Effort = eff };
void Eq(decimal? x, decimal y) { if (x != y) { Console.WriteLine($"FAIL {x} != {y}"); Environment.Exit(1); } }

var root = Guid.NewGuid(); var sub = Guid.NewGuid(); var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
// root -> [ sub -> [a 40% 40h, b 100% 80h], c 100% 120h ]
// sub = (40*40 + 100*80)/120 = 80 (simple average would be 70); root = (80*120 + 100*120)/240 = 90
var r = PmProgressCalculator.Calculate(new List<TaskNode> {
    N(root, null, true, null, 0), N(sub, root, true, null, 0),
    N(a, sub, false, 40, 40), N(b, sub, false, 100, 80), N(c, root, false, 100, 120) });
Eq(r.Summaries[sub], 80m); Eq(r.Summaries[root], 90m); Eq(r.Project, 90m);
Console.WriteLine("OK");
