import * as React from "react";
import { Combobox, Field, Option, Spinner } from "@fluentui/react-components";
import { DataService } from "../data/dataService";
import { Translate, UserRef } from "../proa/types";

export interface IUserPickerProps {
    t: Translate;
    dataService: DataService | null;
    label: string;
    required?: boolean;
    value: UserRef | null;
    hint?: string;
    warning?: string;
    onSelect: (user: UserRef | null) => void;
    onError: (message: string) => void;
}

const MIN_CHARS = 2;
const DEBOUNCE_MS = 300;

export const UserPicker: React.FC<IUserPickerProps> = ({ t, dataService, label, required, value, hint, warning, onSelect, onError }) => {
    const [query, setQuery] = React.useState<string | null>(null);
    const [results, setResults] = React.useState<UserRef[]>([]);
    const [loading, setLoading] = React.useState(false);

    React.useEffect(() => {
        const text = (query ?? "").trim();
        if (!dataService || text.length < MIN_CHARS) {
            setResults([]);
            setLoading(false);
            return undefined;
        }
        let cancelled = false;
        const run = async (): Promise<void> => {
            setLoading(true);
            try {
                const found = await dataService.findUsers(text);
                if (!cancelled) setResults(found);
            } catch (e) {
                if (!cancelled) onError(e instanceof Error ? e.message : String(e));
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        const timer = window.setTimeout(() => void run(), DEBOUNCE_MS);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [query, dataService, onError]);

    const options = value && !results.some((u) => u.id === value.id) ? [value, ...results] : results;
    const searched = (query ?? "").trim().length >= MIN_CHARS;

    return (
        <Field
            label={label}
            required={required}
            hint={hint}
            validationState={warning ? "warning" : "none"}
            validationMessage={warning}
        >
            <Combobox
                disabled={!dataService}
                placeholder={t("Project_UserSearchHint")}
                value={query ?? value?.fullName ?? ""}
                selectedOptions={value ? [value.id] : []}
                onChange={(e) => {
                    const text = e.target.value;
                    setQuery(text);
                    if (!text) onSelect(null);
                }}
                onOptionSelect={(_e, data) => {
                    const user = options.find((u) => u.id === data.optionValue);
                    if (user) onSelect(user);
                    setQuery(null);
                }}
                onOpenChange={(_e, data) => {
                    if (!data.open) setQuery(null);
                }}
            >
                {options.map((u) => (
                    <Option key={u.id} value={u.id} text={u.fullName}>
                        {u.email ? `${u.fullName} · ${u.email}` : u.fullName}
                    </Option>
                ))}
                {loading && (
                    <Option key="__loading" value="__loading" disabled text="">
                        <Spinner size="extra-tiny" />
                    </Option>
                )}
                {!loading && searched && options.length === 0 && (
                    <Option key="__none" value="__none" disabled text="">
                        {t("Project_UserNoResults")}
                    </Option>
                )}
            </Combobox>
        </Field>
    );
};
