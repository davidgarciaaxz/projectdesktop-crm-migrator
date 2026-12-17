import * as React from "react";
import { Button, MessageBar, MessageBarBody, Spinner, Text, tokens } from "@fluentui/react-components";
import { analyzeXml, sha256Hex } from "../proa/analyzer";
import { ProaAnalysis, ProaFileInfo, Translate } from "../proa/types";

export interface IFileStepProps {
    t: Translate;
    fileInfo: ProaFileInfo | null;
    analysis: ProaAnalysis | null;
    onAnalyzed: (info: ProaFileInfo | null, result: ProaAnalysis | null) => void;
    onNext: () => void;
}

const HASH_PREFIX_LENGTH = 12;

function readText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => reject(new Error("read error"));
        reader.readAsText(file, "utf-8");
    });
}

export const FileStep: React.FC<IFileStepProps> = ({ t, fileInfo, analysis, onAnalyzed, onNext }) => {
    const [busy, setBusy] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);
    const [errorKey, setErrorKey] = React.useState("");
    const inputRef = React.useRef<HTMLInputElement>(null);

    const handleFile = async (file: File): Promise<void> => {
        setErrorKey("");
        if (!/\.xml$/i.test(file.name)) {
            setErrorKey("File_NotXml");
            return;
        }
        setBusy(true);
        try {
            const text = await readText(file);
            const result = analyzeXml(text, file.name);
            const hash = await sha256Hex(text);
            onAnalyzed({ name: file.name, sizeBytes: file.size, hash }, result);
        } catch {
            onAnalyzed(null, null);
            setErrorKey("File_ReadError");
        } finally {
            setBusy(false);
        }
    };

    const onInputChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void handleFile(file);
    };

    const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0] as File | undefined;
        if (file) void handleFile(file);
    };

    const blocking = analysis?.model === null;
    const canContinue = !!analysis?.model && fileInfo !== null;

    return (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalM }}>
            <Text size={500} weight="semibold">
                {t("File_Title")}
            </Text>
            <div
                onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: tokens.spacingVerticalXXL,
                    border: `2px dashed ${dragging ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke1}`,
                    borderRadius: tokens.borderRadiusMedium,
                    background: dragging ? tokens.colorBrandBackground2 : tokens.colorNeutralBackground2,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: tokens.spacingVerticalS,
                }}
            >
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
                </svg>
                <Text>{t("File_DropHint")}</Text>
                <Text size={200}>{t("File_Or")}</Text>
                <Button appearance="primary" disabled={busy} onClick={() => inputRef.current?.click()}>
                    {t("File_Select")}
                </Button>
                <input ref={inputRef} type="file" accept=".xml" onChange={onInputChange} style={{ display: "none" }} />
            </div>

            {busy && <Spinner size="small" label={t("File_Reading")} style={{ width: "100%" }} />}
            {errorKey && (
                <MessageBar intent="error">
                    <MessageBarBody>{t(errorKey)}</MessageBarBody>
                </MessageBar>
            )}
            {blocking && analysis && (
                <MessageBar intent="error">
                    <MessageBarBody>
                        <strong>{t("File_Blocking")}. </strong>
                        {analysis.msgs.map((m) => t(m.code, ...m.params)).join(" ")}
                    </MessageBarBody>
                </MessageBar>
            )}
            {fileInfo && (
                <div style={{ display: "flex", gap: tokens.spacingHorizontalXXL, flexWrap: "wrap" }}>
                    <div>
                        <Text size={200}>{t("File_Name")}</Text>
                        <br />
                        <Text weight="semibold">{fileInfo.name}</Text>
                    </div>
                    <div>
                        <Text size={200}>{t("File_Size")}</Text>
                        <br />
                        <Text weight="semibold">{t("File_SizeKb", (fileInfo.sizeBytes / 1024).toFixed(1))}</Text>
                    </div>
                    <div>
                        <Text size={200}>{t("File_Hash")}</Text>
                        <br />
                        <Text weight="semibold" font="monospace">
                            {fileInfo.hash.slice(0, HASH_PREFIX_LENGTH)}
                        </Text>
                    </div>
                </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Button appearance="primary" disabled={!canContinue || busy} onClick={onNext}>
                    {t("Nav_Next")}
                </Button>
            </div>
        </div>
    );
};
