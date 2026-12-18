import * as React from "react";
import { Badge, Button, MessageBar, MessageBarBody, Text, tokens } from "@fluentui/react-components";
import { buildJson } from "../proa/analyzer";
import { downloadJson } from "../proa/download";
import { LimitIssue, LinkLimits, MAX_LINKS_PER_PROJECT, MAX_LINKS_PER_TASK, MAX_OUTLINE_LEVELS, MAX_TASKS } from "../proa/limits";
import { CheckStatus, ProaCheck, ProaFileInfo, ProaModel, Translate } from "../proa/types";
import { StepHeader } from "./StepHeader";
import { TaskReview } from "./TaskReview";

export interface IChecksStepProps {
    t: Translate;
    model: ProaModel;
    fileInfo: ProaFileInfo;
    onBack: () => void;
    onNext: () => void;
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

const MAX_LISTED = 10;

const renderIssueGroups = (t: Translate, issues: LimitIssue[], status: "err" | "warn"): React.ReactNode[] => {
    const groups = new Map<string, LimitIssue[]>();
    issues.forEach((issue) => groups.set(issue.rule, (groups.get(issue.rule) ?? []).concat(issue)));
    const out: React.ReactNode[] = [];
    groups.forEach((items, rule) => {
        out.push(
            <div key={`${status}-${rule}`} style={{ ...cardStyle, flexDirection: "row", alignItems: "flex-start", gap: tokens.spacingHorizontalM }}>
                <Badge appearance="filled" color={STATUS_COLOR[status]} style={{ minWidth: 64 }}>
                    {t(`Status_${status}`)}
                </Badge>
                <div style={{ flex: 1 }}>
                    <Text weight="semibold">{t(`Limit_${rule}_Title`)}</Text>
                    <ul style={{ margin: 0, paddingLeft: tokens.spacingHorizontalXL }}>
                        {items.slice(0, MAX_LISTED).map((item, i) => (
                            <li key={i}>
                                <Text size={200}>
                                    {t(`Limit_${rule}_Item`, ...item.params)}
                                    {item.reason ? ` ${t(item.reason.key, ...item.reason.params)}` : ""}
                                </Text>
                                {item.details && item.details.length > 0 && (
                                    <>
                                        <br />
                                        <Text size={200}>{t(`Limit_${rule}_Details`)}</Text>
                                        <ul style={{ margin: 0, paddingLeft: tokens.spacingHorizontalXL }}>
                                            {item.details.slice(0, MAX_LISTED).map((line, j) => (
                                                <li key={j}>
                                                    <Text size={200}>{line}</Text>
                                                </li>
                                            ))}
                                            {item.details.length > MAX_LISTED && (
                                                <li>
                                                    <Text size={200}>{t("Limits_More", item.details.length - MAX_LISTED)}</Text>
                                                </li>
                                            )}
                                        </ul>
                                    </>
                                )}
                            </li>
                        ))}
                        {items.length > MAX_LISTED && (
                            <li>
                                <Text size={200}>{t("Limits_More", items.length - MAX_LISTED)}</Text>
                            </li>
                        )}
                    </ul>
                </div>
            </div>,
        );
    });
    return out;
};

const LimitsBlock: React.FC<{ t: Translate; limits: LinkLimits }> = ({ t, limits }) => {
    const locale = t("Review_Locale");
    const num = (n: number): string => n.toLocaleString(locale);
    const cards: [string, string, boolean][] = [
        ["Limits_CardTasks", `${num(limits.finalTasks)} / ${num(MAX_TASKS)}`, limits.finalTasks > MAX_TASKS],
        ["Limits_CardLevels", `${num(limits.levels)} / ${num(MAX_OUTLINE_LEVELS)}`, limits.levels > MAX_OUTLINE_LEVELS],
        ["Limits_CardLinks", `${num(limits.finalLinks)} / ${num(MAX_LINKS_PER_PROJECT)}`, limits.finalLinks > MAX_LINKS_PER_PROJECT],
        ["Limits_CardMaxLinks", `${num(limits.maxLinksPerTask)} / ${num(MAX_LINKS_PER_TASK)}`, limits.maxLinksPerTask > MAX_LINKS_PER_TASK],
        ["Limits_CardBridges", num(limits.bridgesAdded), false],
        ["Limits_CardDuplicates", num(limits.discarded), false],
    ];
    return (
        <Section title={t("Limits_Title")}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: tokens.spacingHorizontalM }}>
                {cards.map(([key, value, over]) => (
                    <div key={key} style={cardStyle}>
                        <Text size={200}>{t(key)}</Text>
                        <Text size={600} weight="semibold" style={over ? { color: tokens.colorPaletteRedForeground1 } : undefined}>
                            {value}
                        </Text>
                    </div>
                ))}
            </div>
            <Text size={200}>{t("Limits_Summary", num(limits.inputLinks), num(limits.substituted), num(limits.discarded))}</Text>
            {limits.errors.length === 0 && limits.warnings.length === 0 && (
                <div style={{ ...cardStyle, flexDirection: "row", alignItems: "center", gap: tokens.spacingHorizontalM }}>
                    <Badge appearance="filled" color={STATUS_COLOR.ok} style={{ minWidth: 64 }}>
                        {t("Status_ok")}
                    </Badge>
                    <Text>{t("Limits_Ok")}</Text>
                </div>
            )}
            {renderIssueGroups(t, limits.errors, "err")}
            {renderIssueGroups(t, limits.warnings, "warn")}
        </Section>
    );
};

export const ChecksStep: React.FC<IChecksStepProps> = ({ t, model, fileInfo, onBack, onNext }) => {
    const { stats, ficha } = model;
    // Strict: the default option ("Import as is") decides; the "skip" variant is only checked again when creating the project.
    const limitsBlocked = model.limits.errors.length > 0;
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
                    {detail && !(c.list && c.list.length > 0) && (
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
            {limitsBlocked && (
                <MessageBar intent="error">
                    <MessageBarBody>{t("Limits_CannotContinue")}</MessageBarBody>
                </MessageBar>
            )}
            <StepHeader title={t("Step_Checks")}>
                <Button onClick={onBack}>{t("Nav_Back")}</Button>
                <Button onClick={onDownload}>{t("Nav_DownloadJson")}</Button>
                <Button appearance="primary" disabled={model.hasErr || limitsBlocked} onClick={onNext}>
                    {t("Nav_Next")}
                </Button>
            </StepHeader>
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

            <LimitsBlock t={t} limits={model.limits} />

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

        </div>
    );
};
