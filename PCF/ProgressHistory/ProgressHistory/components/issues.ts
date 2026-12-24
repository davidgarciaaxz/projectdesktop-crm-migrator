import { BEHIND_LIMIT, JUMP_LIMIT, RowState } from "../model/rules";
import { GetString } from "../model/types";
import { template } from "./format";

export type PillTone = "error" | "warning" | "ok";

export interface IssuePill {
    text: string;
    tip: string;
    tone: PillTone;
}

/** Warning pill of a leaf row (undefined: nothing to show). Same texts in the grid and in the Excel file. */
export function issuePill(row: RowState, getString: GetString): IssuePill | undefined {
    switch (row.issue) {
        case "invalid":
            return { text: getString("issueRange"), tip: getString("issueRangeTip"), tone: "error" };
        case "back":
            return { text: getString("issueBack"), tip: template(getString("issueBackTip"), String(row.previous)), tone: "error" };
        case "jump":
            return { text: template(getString("issueJump"), String(JUMP_LIMIT)), tip: template(getString("issueJumpTip"), String(JUMP_LIMIT)), tone: "warning" };
        case "behind": {
            const gap = String((row.plan ?? 0) - (row.value ?? 0));
            return { text: template(getString("issueBehind"), gap), tip: template(getString("issueBehindTip"), String(BEHIND_LIMIT)), tone: "warning" };
        }
        case "ok":
            return { text: getString("issueOk"), tip: getString("issueOkTip"), tone: "ok" };
        default:
            return undefined;
    }
}
