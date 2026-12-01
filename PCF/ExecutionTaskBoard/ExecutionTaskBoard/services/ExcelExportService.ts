import type { CellObject } from "@e965/xlsx";
import { IExecutionTask } from "../models/KanbanModels";

const SHEET_NAME = "ExecutionTasks";

const pad = (n: number): string => String(n).padStart(2, "0");

const fileStamp = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Exports the given tasks to an .xlsx file and triggers the browser download. */
export async function exportTasksToExcel(
    tasks: IExecutionTask[],
    getString: (key: string) => string
): Promise<void> {
    const XLSX = await import("@e965/xlsx");

    const headers = [
        getString("Col_Task"),
        getString("Col_Status"),
        getString("Col_Resource"),
        getString("Target_Date"),
        getString("Original_Estimate"),
        getString("Completed_Work"),
        getString("Remaining_Work"),
        getString("Col_Alert"),
    ];

    const rows = tasks.map((t) => [
        t.name,
        t.statusLabel,
        t.bookableResourceName?.trim() ? t.bookableResourceName : getString("Unassigned"),
        t.targetDate,
        t.originalEstimate,
        t.completedWork,
        t.remainingWork,
        t.alertLevel === "overdue"
            ? getString("Alert_Overdue")
            : t.alertLevel === "warning_7days"
            ? getString("Alert_Soon")
            : getString("Alert_None"),
    ]);

    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows], { cellDates: true });
    sheet["!cols"] = [{ wch: 40 }, { wch: 16 }, { wch: 28 }, { wch: 14 }, { wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 20 }];
    sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } }) };

    // Date-typed cells need an explicit display format.
    for (let r = 1; r <= rows.length; r++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c: 3 })] as CellObject | undefined;
        if (cell && cell.t === "d") cell.z = "yyyy-mm-dd";
    }

    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, SHEET_NAME);

    const data = XLSX.write(book, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    const blob = new Blob([data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ExecutionTasks_${fileStamp(new Date())}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
