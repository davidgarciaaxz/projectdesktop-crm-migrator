import { MonthlyBaselineRow } from "./api";
import { csvNumber, csvText, sortMonthly } from "./costExport";
import { monthKey, selfCheck } from "./metrics";

function costExportCheck(): string[] {
    const failures: string[] = [];
    const assert = (condition: boolean, message: string): void => {
        if (!condition) failures.push(message);
    };
    const row = (wbs: string, month: string): MonthlyBaselineRow => ({
        wbs, task: wbs, month, labor: null, material: null, expense: null, total: null, hours: null,
    });
    const sorted = sortMonthly([row("1.10", "2026-01"), row("1.2", "2026-02"), row("1.2", "2026-01")]);
    assert(sorted.map((item) => `${item.wbs}@${item.month}`).join() === "1.2@2026-01,1.2@2026-02,1.10@2026-01", "export: natural WBS then month");
    assert(csvNumber(1234.5) === "1234,5" && csvNumber(-0.456) === "-0,46" && csvNumber(null) === "", "export: csv decimal comma");
    assert(csvText("=SUM(A1)") === "'=SUM(A1)" && csvText("-x") === "'-x" && csvText("@a") === "'@a", "export: csv apostrophe");
    assert(csvText("\tx") === "'\tx" && csvText("+1") === "'+1" && csvText("Task") === "Task", "export: csv apostrophe tab and plus");
    assert(monthKey("2026-03-01T00:00:00Z") === "2026-03" && monthKey(null) === null, "export: month yyyy-MM");
    return failures;
}

const failures = [...selfCheck(), ...costExportCheck()];
if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exit(1);
}
console.log("evm metrics ok");
