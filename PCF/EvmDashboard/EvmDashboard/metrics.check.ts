import { selfCheck } from "./metrics";

const failures = selfCheck();
if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exit(1);
}
console.log("evm metrics ok");
