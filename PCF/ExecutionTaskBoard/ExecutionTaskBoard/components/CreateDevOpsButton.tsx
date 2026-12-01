import * as React from "react";
import {
    Button,
    Tooltip,
} from "@fluentui/react-components";
import { CloudLinkRegular } from "@fluentui/react-icons";

interface CreateDevOpsButtonProps {
    taskId: string;
    devOpsId?: string;
    allFieldsFilled: boolean;
    getString: (key: string) => string;
    onCreateDevOps: (taskId: string) => void;
}

export const CreateDevOpsButton: React.FC<CreateDevOpsButtonProps> = ({
    taskId,
    devOpsId,
    allFieldsFilled,
    getString,
    onCreateDevOps,
}) => {
    const isDisabled = !!devOpsId || !allFieldsFilled;
    const tooltipText = devOpsId
        ? "This execution task is already linked to a DevOps item"
        : !allFieldsFilled
            ? "Fill all required fields before creating a DevOps item"
            : "Create a new DevOps work item";

    return (
        <Tooltip content={tooltipText} relationship="label">
            <Button
                icon={<CloudLinkRegular />}
                appearance="secondary"
                disabled={isDisabled}
                onClick={() => onCreateDevOps(taskId)}
            >
                Create DevOps?
            </Button>
        </Tooltip>
    );
};
