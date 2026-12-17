import * as React from "react";
import { Badge, Button, MessageBar, MessageBarBody, Spinner, Text, tokens } from "@fluentui/react-components";
import { DataService } from "../data/dataService";
import {
    isInProgress,
    PROJECT_ENTITY,
    STATE_INACTIVE,
    STATUS_CANCELLED,
    STATUS_COMPLETED,
    STATUS_DRAFT,
    STATUS_FAILED,
    STATUS_IMPORTING,
    STATUS_PENDING,
} from "../proa/importStatus";
import { ImportStatus, Translate } from "../proa/types";
import { StepHeader } from "./StepHeader";

export interface ITrackingViewProps {
    t: Translate;
    dataService: DataService;
    importId: string;
    /** Status already read by the caller (avoids a second read on load). */
    initial: ImportStatus | null;
    onOpenRecord: (entityName: string, id: string) => Promise<void>;
}

type BadgeColor = React.ComponentProps<typeof Badge>["color"];

const POLL_INTERVAL_MS = 5000;
const LOG_MAX_HEIGHT = 320;

const STATUS_VIEW: Record<number, { key: string; color: BadgeColor }> = {
    [STATUS_DRAFT]: { key: "Track_Status_Draft", color: "informative" },
    [STATUS_PENDING]: { key: "Track_Status_Pending", color: "informative" },
    [STATUS_IMPORTING]: { key: "Track_Status_Importing", color: "brand" },
    [STATUS_FAILED]: { key: "Track_Status_Failed", color: "danger" },
    [STATUS_COMPLETED]: { key: "Track_Status_Completed", color: "success" },
    [STATUS_CANCELLED]: { key: "Track_Status_Cancelled", color: "subtle" },
};

function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

function pad(n: number): string {
    return String(n).padStart(2, "0");
}

function formatDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

export const TrackingView: React.FC<ITrackingViewProps> = ({ t, dataService, importId, initial, onOpenRecord }) => {
    const [status, setStatus] = React.useState<ImportStatus | null>(initial);
    const [error, setError] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const mounted = React.useRef(true);
    const logRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const refresh = React.useCallback(async (): Promise<void> => {
        try {
            const next = await dataService.getImportStatus(importId);
            if (!mounted.current) return;
            setStatus(next);
            setError("");
        } catch (e) {
            if (mounted.current) setError(errorMessage(e));
        }
    }, [dataService, importId]);

    React.useEffect(() => {
        if (!initial) void refresh();
    }, [initial, refresh]);

    const inProgress = status ? isInProgress(status.statuscode) : false;
    React.useEffect(() => {
        if (!inProgress) return undefined;
        const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [inProgress, refresh]);

    const log = status?.log ?? "";
    React.useEffect(() => {
        const el = logRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [log]);

    const act = async (action: () => Promise<void>): Promise<void> => {
        setBusy(true);
        try {
            await action();
            await refresh();
        } catch (e) {
            if (mounted.current) setError(errorMessage(e));
        } finally {
            if (mounted.current) setBusy(false);
        }
    };

    const onCancel = (): void => {
        if (!window.confirm(t("Track_CancelConfirm"))) return;
        void act(async () => {
            await dataService.deletePayloadNotes(importId);
            await dataService.setStatus(importId, STATUS_CANCELLED, STATE_INACTIVE);
        });
    };

    const onRetry = (): void => {
        void act(() => dataService.setStatus(importId, STATUS_PENDING));
    };

    const onOpenProject = (projectId: string): void => {
        onOpenRecord(PROJECT_ENTITY, projectId).catch((e: unknown) => {
            if (mounted.current) setError(errorMessage(e));
        });
    };

    if (!status) {
        return error ? (
            <MessageBar intent="error">
                <MessageBarBody>{t("Data_Error", error)}</MessageBarBody>
            </MessageBar>
        ) : (
            <Spinner size="small" label={t("Track_Loading")} labelPosition="after" />
        );
    }

    const view = STATUS_VIEW[status.statuscode] ?? STATUS_VIEW[STATUS_DRAFT];
    const formatDateTime = (iso: string): string => (iso ? new Date(iso).toLocaleString(t("Review_Locale")) : "");
    const none = t("Checks_None");
    const started = status.startedOn ? new Date(status.startedOn).getTime() : NaN;
    const finished = status.completedOn ? new Date(status.completedOn).getTime() : NaN;
    const duration = Number.isNaN(started) || Number.isNaN(finished) ? "" : formatDuration(finished - started);
    const isFailed = status.statuscode === STATUS_FAILED;
    const canCancel = status.statuscode === STATUS_PENDING || isFailed;
    const rows: [string, string][] = [
        [t("Checks_Project"), status.projectDisplayName || status.projectName || none],
        [t("Checks_Code"), status.projectCode || none],
        [t("File_Name"), status.fileName || none],
        [t("Track_Started"), formatDateTime(status.startedOn) || none],
        [t("Track_Finished"), formatDateTime(status.completedOn) || none],
        [t("Track_Duration"), duration || none],
        [t("Track_ProcessedBy"), status.processedBy || none],
        [t("Card_Tasks"), String(status.taskCount)],
        [t("Card_Links"), String(status.dependencyCount)],
        [t("Card_Warnings"), String(status.warningCount)],
    ];

    return (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL }}>
            <StepHeader title={status.name || t("Track_Title")}>
                {canCancel && (
                    <Button disabled={busy} onClick={onCancel}>
                        {t("Track_Cancel")}
                    </Button>
                )}
                {isFailed && (
                    <Button appearance="primary" disabled={busy} onClick={onRetry}>
                        {t("Track_Retry")}
                    </Button>
                )}
                {status.statuscode === STATUS_COMPLETED && status.projectId && (
                    <Button appearance="primary" onClick={() => onOpenProject(status.projectId)}>
                        {t("Track_OpenProject")}
                    </Button>
                )}
                <Button disabled={busy} onClick={() => void refresh()}>
                    {t("Nav_Refresh")}
                </Button>
            </StepHeader>

            {error && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Data_Error", error)}</MessageBarBody>
                </MessageBar>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: tokens.spacingHorizontalM }}>
                <Badge appearance="filled" color={view.color} size="large">
                    {t(view.key)}
                </Badge>
                {status.statuscode === STATUS_PENDING && (
                    <Spinner size="tiny" label={t("Track_WaitingWorker")} labelPosition="after" />
                )}
                {status.statuscode === STATUS_IMPORTING && (
                    <Spinner size="tiny" label={t("Track_Importing")} labelPosition="after" />
                )}
            </div>

            {isFailed && (
                <MessageBar intent="error">
                    <MessageBarBody>{status.errorMessage || t("Track_NoErrorMessage")}</MessageBarBody>
                </MessageBar>
            )}

            <div
                style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(140px, 1fr) 3fr",
                    gap: tokens.spacingVerticalXS,
                    maxWidth: 720,
                }}
            >
                {rows.map(([label, value]) => (
                    <React.Fragment key={label}>
                        <Text weight="semibold" size={200}>
                            {label}
                        </Text>
                        <Text size={200} style={{ overflowWrap: "anywhere" }}>
                            {value}
                        </Text>
                    </React.Fragment>
                ))}
            </div>

            {status.log && (
                <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS }}>
                    <Text weight="semibold">{t("Track_Log")}</Text>
                    <div
                        ref={logRef}
                        style={{
                            fontFamily: tokens.fontFamilyMonospace,
                            fontSize: tokens.fontSizeBase200,
                            whiteSpace: "pre-wrap",
                            overflowWrap: "anywhere",
                            maxHeight: LOG_MAX_HEIGHT,
                            overflowY: "auto",
                            padding: tokens.spacingHorizontalM,
                            background: tokens.colorNeutralBackground3,
                            border: `1px solid ${tokens.colorNeutralStroke2}`,
                            borderRadius: tokens.borderRadiusMedium,
                        }}
                    >
                        {status.log}
                    </div>
                </div>
            )}
        </div>
    );
};
