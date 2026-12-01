import { mapRecordToTask } from "../services/TaskMapper";
import { IKanbanColumn } from "../models/KanbanModels";

// Mock the normalizeId utility
jest.mock("../utils/ids", () => ({
    normalizeId: (id: string) => id.replace(/[{}]/g, "").toLowerCase(),
}));

// Mock computeAlertLevel
jest.mock("../services/TaskAlertService", () => ({
    computeAlertLevel: () => ({ alertLevel: "none", daysDiff: 0 }),
}));

describe("TaskMapper - stateItemId to statusValue mapping", () => {
    const mockColumns: IKanbanColumn[] = [
        { value: 1, label: "Open" },
        { value: 2, label: "In Progress" },
        { value: 3, label: "Closed" },
    ];

    const createMockRecord = (
        id: string,
        name: string,
        stateItemId: string,
        stateItemName: string
    ): any => {
        return {
            getRecordId: () => id,
            getValue: (field: string) => {
                switch (field) {
                    case "axz_name":
                        return name;
                    case "axz_description":
                        return `Description for ${name}`;
                    case "axz_stateitemid":
                        return {
                            id: stateItemId,
                            name: stateItemName,
                        };
                    case "statecode":
                        return 0;
                    case "axz_target_date":
                        return new Date();
                    case "axz_bookableresourceid":
                        return null;
                    default:
                        return null;
                }
            },
            getFormattedValue: () => null,
        };
    };

    it("should map stateItemId GUID to consistent statusValue", () => {
        const stateItemGuid = "12345678-1234-5678-1234-567812345678";
        const record = createMockRecord(
            "task-1",
            "Task 1",
            stateItemGuid,
            "In Progress"
        );

        const task = mapRecordToTask(record, mockColumns, "Unnamed", new Date());

        // First 8 chars of GUID "12345678" converted to hex should be a stable number
        const expectedStatusValue = parseInt("12345678", 16);

        expect(task.stateItemId).toBe("12345678-1234-5678-1234-567812345678");
        expect(task.statusValue).toBe(expectedStatusValue);
        expect(task.statusLabel).toBe("In Progress");
    });

    it("should map multiple tasks with same stateItem to same statusValue", () => {
        const inProgressGuid = "87654321-4321-8765-4321-876543218765";

        const record1 = createMockRecord(
            "task-1",
            "Task 1",
            inProgressGuid,
            "In Progress"
        );
        const record2 = createMockRecord(
            "task-2",
            "Task 2",
            inProgressGuid,
            "In Progress"
        );

        const task1 = mapRecordToTask(record1, mockColumns, "Unnamed", new Date());
        const task2 = mapRecordToTask(record2, mockColumns, "Unnamed", new Date());

        expect(task1.statusValue).toBe(task2.statusValue);
        expect(task1.statusLabel).toBe("In Progress");
        expect(task2.statusLabel).toBe("In Progress");
    });

    it("should fallback to first column when stateItem is missing", () => {
        const record = {
            getRecordId: () => "task-no-state",
            getValue: (field: string) => {
                if (field === "axz_name") return "Task Without State";
                if (field === "statecode") return 0;
                return null;
            },
            getFormattedValue: () => null,
        };

        const task = mapRecordToTask(record, mockColumns, "Unnamed", new Date());

        expect(task.statusValue).toBe(mockColumns[0].value);
        expect(task.statusLabel).toBe("Open");
        expect(task.stateItemId).toBeUndefined();
    });

    it("should handle real project data structure", () => {
        // Simulating your 3 tasks from project d4e4ac2c-a964-4667-bdfe-a206157ca8a0
        const inProgressStateGuid = "aaaabbbb-cccc-dddd-eeee-111122223333";
        
        const tasks = [
            createMockRecord(
                "exec-task-1",
                "Task 1: Implement Feature",
                inProgressStateGuid,
                "In Progress"
            ),
            createMockRecord(
                "exec-task-2",
                "Task 2: Review Code",
                inProgressStateGuid,
                "In Progress"
            ),
            createMockRecord(
                "exec-task-3",
                "Task 3: Testing",
                inProgressStateGuid,
                "In Progress"
            ),
        ];

        const mappedTasks = tasks.map((t) =>
            mapRecordToTask(t, mockColumns, "Unnamed", new Date())
        );

        // All 3 should have same statusValue (same stateItemId)
        expect(mappedTasks[0].statusValue).toBe(mappedTasks[1].statusValue);
        expect(mappedTasks[1].statusValue).toBe(mappedTasks[2].statusValue);

        // All should have "In Progress" label
        expect(mappedTasks.every((t) => t.statusLabel === "In Progress")).toBe(true);

        // All should have same stateItemId
        expect(
            mappedTasks.every((t) => t.stateItemId === inProgressStateGuid)
        ).toBe(true);
    });

    it("should generate dynamic column from stateItemId", () => {
        const inProgressGuid = "87654321-4321-8765-4321-876543218765";
        const record = createMockRecord(
            "task-1",
            "Task 1",
            inProgressGuid,
            "In Progress"
        );

        const task = mapRecordToTask(record, mockColumns, "Unnamed", new Date());
        const expectedStatusValue = parseInt("87654321", 16);

        // Simulate what index.ts does to create extra columns
        const known = new Set(mockColumns.map((c) => c.value));
        const extra: IKanbanColumn[] = [];

        if (!known.has(task.statusValue)) {
            extra.push({ value: task.statusValue, label: task.statusLabel });
        }

        expect(extra).toHaveLength(1);
        expect(extra[0].value).toBe(expectedStatusValue);
        expect(extra[0].label).toBe("In Progress");
    });
});
