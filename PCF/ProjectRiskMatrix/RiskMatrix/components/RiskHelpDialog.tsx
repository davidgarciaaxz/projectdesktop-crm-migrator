import * as React from "react";
import * as ReactDOM from "react-dom";
import { getProbabilityBand, getSeverity } from "../utils/RiskCalculator";
import { HelpText } from "./HelpText";

interface RiskHelpDialogProps {
    onClose: () => void;
    getString: (key: string) => string;
}

interface Range {
    min: number;
    max: number;
}

const levels = [1, 2, 3, 4, 5];
const severities = ["Low", "Medium", "High", "Critical"] as const;
const maxScore = 25;

function collectRanges<T extends string | number>(
    values: number[],
    classify: (value: number) => T | null,
): Map<T, Range> {
    const ranges = new Map<T, Range>();
    values.forEach((value) => {
        const key = classify(value);
        if (key === null) {
            return;
        }
        const current = ranges.get(key);
        ranges.set(key, { min: current ? current.min : value, max: value });
    });
    return ranges;
}

export const RiskHelpDialog: React.FC<RiskHelpDialogProps> = ({ onClose, getString }) => {
    const closeRef = React.useRef<HTMLButtonElement>(null);
    const [portalNode, setPortalNode] = React.useState<HTMLDivElement | null>(null);

    React.useEffect(() => {
        const node = document.createElement("div");
        document.body.appendChild(node);
        setPortalNode(node);
        return () => {
            node.remove();
        };
    }, []);

    React.useEffect(() => {
        closeRef.current?.focus();
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                onClose();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [onClose, portalNode]);

    const probabilityRanges = collectRanges(Array.from({ length: 101 }, (_, index) => index), getProbabilityBand);
    const severityRanges = collectRanges(Array.from({ length: maxScore }, (_, index) => index + 1), getSeverity);

    const rows: { name: string; shows: string; how: React.ReactNode }[] = [
        {
            name: getString("Probability"),
            shows: getString("Help_Probability_Shows"),
            how: (
                <>
                    <HelpText text={getString("Help_Probability_How")} />
                    <ul>
                        {levels.map((level) => {
                            const range = probabilityRanges.get(level);
                            return range && (
                                <li key={level}>{`${level} ${getString(`Band_${level}`)}: ${range.min}–${range.max} %`}</li>
                            );
                        })}
                    </ul>
                </>
            ),
        },
        {
            name: getString("Impact"),
            shows: getString("Help_Impact_Shows"),
            how: (
                <>
                    <HelpText text={getString("Help_Impact_How")} />
                    <ul>
                        {levels.map((level) => <li key={level}>{`${level} ${getString(`Band_${level}`)}`}</li>)}
                    </ul>
                </>
            ),
        },
        {
            name: getString("Score"),
            shows: getString("Help_Score_Shows"),
            how: <HelpText text={getString("Help_Score_How")} />,
        },
        {
            name: getString("Severity"),
            shows: getString("Help_Severity_Shows"),
            how: (
                <>
                    <HelpText text={getString("Help_Severity_How")} />
                    <ul>
                        {severities.map((severity) => {
                            const range = severityRanges.get(severity);
                            if (!range) {
                                return null;
                            }
                            const text = range.max === maxScore ? `${range.min}+` : `${range.min}–${range.max}`;
                            return <li key={severity}>{`${getString(`Severity_${severity}`)}: ${text}`}</li>;
                        })}
                    </ul>
                </>
            ),
        },
        {
            name: getString("Matrix_Title"),
            shows: getString("Help_Matrix_Shows"),
            how: <HelpText text={getString("Help_Matrix_How")} />,
        },
        {
            name: getString("Register_Title"),
            shows: getString("Help_Register_Shows"),
            how: <HelpText text={getString("Help_Register_How")} />,
        },
        {
            name: getString("Report_Col_Showstopper"),
            shows: getString("Help_Showstopper_Shows"),
            how: <HelpText text={getString("Help_Showstopper_How")} />,
        },
        {
            name: getString("Help_Kpi_Name"),
            shows: getString("Help_Kpi_Shows"),
            how: <HelpText text={getString("Help_Kpi_How")} />,
        },
    ];

    if (!portalNode) {
        return null;
    }

    return ReactDOM.createPortal(
        <div className="risk-help__overlay" data-noprint="true" onClick={onClose}>
            <div
                className="risk-help"
                role="dialog"
                aria-modal="true"
                aria-labelledby="risk-help-title"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="risk-help__heading">
                    <h2 id="risk-help-title">{getString("Help_Title")}</h2>
                    <button type="button" className="risk-help__close" onClick={onClose} ref={closeRef}>
                        {getString("Help_Close")}
                    </button>
                </div>
                <table className="risk-help__table">
                    <colgroup>
                        <col style={{ width: "18%" }} />
                        <col style={{ width: "30%" }} />
                        <col style={{ width: "52%" }} />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>{getString("Help_Col_Element")}</th>
                            <th>{getString("Help_Col_Shows")}</th>
                            <th>{getString("Help_Col_How")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={row.name}>
                                <th scope="row">{row.name}</th>
                                <td>{row.shows}</td>
                                <td>{row.how}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>,
        portalNode,
    );
};
