import * as React from "react";
import {
    Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
} from "@fluentui/react-components";
import { PrintSections } from "./PrintReport";
import { palette } from "./palette";

export interface PrintDialogProps {
    title: string;
    intro: string;
    hint: string;
    sectionsLabel: string;
    labels: Record<keyof PrintSections, string>;
    sections: PrintSections;
    confirmLabel: string;
    cancelLabel: string;
    onChange: (sections: PrintSections) => void;
    onConfirm: () => void;
    onCancel: () => void;
}

const KEYS: (keyof PrintSections)[] = ["teamMap", "matrix", "directory"];

const styles: Record<string, React.CSSProperties> = {
    group: { display: "flex", flexDirection: "column", margin: "8px 0" },
    legend: { fontWeight: 600, marginBottom: "4px" },
    hint: { margin: "8px 0 0", fontSize: "12px", color: palette.textMuted },
};

export const PrintDialog: React.FC<PrintDialogProps> = ({
    title, intro, hint, sectionsLabel, labels, sections, confirmLabel, cancelLabel, onChange, onConfirm, onCancel,
}) => (
    <Dialog open onOpenChange={(_, change) => { if (!change.open) onCancel(); }}>
        <DialogSurface>
            <DialogBody>
                <DialogTitle>{title}</DialogTitle>
                <DialogContent>
                    <p style={{ margin: 0 }}>{intro}</p>
                    <div role="group" aria-label={sectionsLabel} style={styles.group}>
                        <span style={styles.legend}>{sectionsLabel}</span>
                        {KEYS.map((key) => (
                            <Checkbox
                                key={key}
                                label={labels[key]}
                                checked={sections[key]}
                                onChange={(_, change) => onChange({ ...sections, [key]: change.checked === true })}
                            />
                        ))}
                    </div>
                    <p style={styles.hint}>{hint}</p>
                </DialogContent>
                <DialogActions>
                    <Button appearance="primary" disabled={!KEYS.some((key) => sections[key])} onClick={onConfirm}>{confirmLabel}</Button>
                    <Button appearance="secondary" onClick={onCancel}>{cancelLabel}</Button>
                </DialogActions>
            </DialogBody>
        </DialogSurface>
    </Dialog>
);
