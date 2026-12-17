import * as React from "react";
import { Badge, Button, MessageBar, MessageBarBody, Text, tokens } from "@fluentui/react-components";
import { buildJson } from "../proa/analyzer";
import { CheckStatus, ProaCheck, ProaFileInfo, ProaModel, Translate } from "../proa/types";
import { TaskReview } from "./TaskReview";

export interface IChecksStepProps {
    t: Translate;
    model: ProaModel;
    fileInfo: ProaFileInfo;
    onBack: () => void;
}

type BadgeColor = "success" | "warning" | "danger" | "informative";

const STATUS_COLOR: Record<CheckStatus, BadgeColor> = {
    ok: "success",
    warn: "warning",
    err: "danger",
    info: "informative",
};

const cardStyle: React.CSSProperties = {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalM,
    background: tokens.colorNeutralBackground2,
    display: "flex",
    flexDirection: "column",
};

function downloadJson(content: string, fileName: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

const Section: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, action, children }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: tokens.spacingHorizontalM }}>
            <Text size={400} weight="semibold">
                {title}
            </Text>
            {action}
        </div>
        {children}
    </div>
);

export const ChecksStep: React.FC<IChecksStepProps> = ({ t, model, fileInfo, onBack }) => {
    const { stats, ficha } = model;
    const [showReview, setShowReview] = React.useState(false);
    const reviewButton = (
        <Button appearance="secondary" onClick={() => setShowReview(true)} disabled={showReview}>
            {t("Review_Open")}
        </Button>
    );
    const cards: [string, number][] = [
        ["Card_Tasks", stats.tasks],
        ["Card_Summaries", stats.summ],
        ["Card_Leaf", stats.leaf],
        ["Card_Milestones", stats.ms],
        ["Card_Links", stats.links],
        ["Card_Levels", stats.levels],
        ["Card_Notes", stats.notes],
        ["Card_Warnings", stats.warn],
    ];

    const onDownload = (): void => {
        const json = buildJson(model, fileInfo.name, {
            name: model.projName,
            code: model.code,
            startDate: "",
            projectManagerLogin: ficha["JEFE DE PROYECTO"] || "",
            technicalLeadLogin: ficha["RESPONSABLE TECNICO"] || "",
            fileHash: fileInfo.hash,
        });
        downloadJson(JSON.stringify(json, null, 1), `${model.code || model.projName}-proa.json`);
    };

    const renderCheck = (c: ProaCheck): React.ReactNode => {
        const detail = c.detailKey ? t(c.detailKey, ...c.params) : "";
        return (
            <div key={c.id} style={{ ...cardStyle, flexDirection: "row", alignItems: "flex-start", gap: tokens.spacingHorizontalM }}>
                <Badge appearance="filled" color={STATUS_COLOR[c.status]} style={{ minWidth: 64 }}>
                    {t(`Status_${c.status}`)}
                </Badge>
                <div style={{ flex: 1 }}>
                    <Text weight="semibold">{t(`Check_${c.id}_Title`)}</Text>
                    {detail && (
                        <>
                            <br />
                            <Text size={200}>{detail}</Text>
                        </>
                    )}
                    {c.list && c.list.length > 0 && (
                        <details style={{ marginTop: tokens.spacingVerticalXS }}>
                            <summary>{detail}</summary>
                            <ul style={{ margin: 0, paddingLeft: tokens.spacingHorizontalXL }}>
                                {c.list.map((item, i) => (
                                    <li key={i}>
                                        <Text size={200}>{item}</Text>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                </div>
            </div>
        );
    };

    return (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL }}>
            <div style={{ display: "flex", gap: tokens.spacingHorizontalXXL, flexWrap: "wrap" }}>
                {(
                    [
                        ["Checks_Project", model.projName],
                        ["Checks_Code", model.code],
                        ["Checks_Template", model.template],
                    ] as [string, string][]
                ).map(([key, value]) => (
                    <div key={key}>
                        <Text size={200}>{t(key)}</Text>
                        <br />
                        <Text weight="semibold" size={400}>
                            {value || t("Checks_None")}
                        </Text>
                    </div>
                ))}
            </div>

            {model.hasErr && (
                <MessageBar intent="warning">
                    <MessageBarBody>{t("Checks_HasErrors")}</MessageBarBody>
                </MessageBar>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: tokens.spacingHorizontalM }}>
                {cards.map(([key, value]) => (
                    <div key={key} style={cardStyle}>
                        <Text size={200}>{t(key)}</Text>
                        <Text size={600} weight="semibold">
                            {value}
                        </Text>
                    </div>
                ))}
            </div>

            <Section title={t("Checks_ListTitle")} action={reviewButton}>
                {showReview && <TaskReview t={t} model={model} onClose={() => setShowReview(false)} />}
                {model.checks.map(renderCheck)}
            </Section>

            <Section title={t("Checks_Blocks")}>
                {stats.blocks.map((b, i) => (
                    <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: tokens.spacingHorizontalM }}>
                        <Text>{b.name}</Text>
                        <Text size={200}>{t("Checks_BlockTasks", b.count)}</Text>
                    </div>
                ))}
            </Section>

            <Section title={t("Checks_Ficha")}>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(160px, 1fr) 3fr", gap: tokens.spacingVerticalXS }}>
                    {Object.entries(ficha).map(([k, v]) => (
                        <React.Fragment key={k}>
                            <Text weight="semibold" size={200}>
                                {k}
                            </Text>
                            <Text size={200} style={{ whiteSpace: "pre-wrap" }}>
                                {v}
                            </Text>
                        </React.Fragment>
                    ))}
                </div>
            </Section>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: tokens.spacingHorizontalM }}>
                <Button onClick={onBack}>{t("Nav_Back")}</Button>
                <Button onClick={onDownload}>{t("Nav_DownloadJson")}</Button>
                <Button appearance="primary" disabled>
                    {t("Nav_Next")}
                </Button>
            </div>
        </div>
    );
};
