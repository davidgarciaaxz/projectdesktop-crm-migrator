import * as React from "react";
import { mergeClasses } from "@fluentui/react-components";
import { RowState } from "../model/rules";
import { GetString } from "../model/types";
import { EMPTY, Formatters, template } from "./format";
import { issuePill } from "./issues";
import { BAR_COLORS, PILL_COLORS, useStyles } from "./styles";

export type EditHandler = (id: string, value: string) => void;

export interface ProgressGridProps {
    /** Visible rows only (leaf rows that pass the filters and their summary tasks). */
    rows: readonly RowState[];
    fmt: Formatters;
    getString: GetString;
    /** Header of the previous progress column (date of the saved progress). */
    previousTitle: string;
    /** Header of the plan column (end of the closing month). */
    planTitle: string;
    disabled: boolean;
    onPercent: EditHandler;
    onComment: EditHandler;
}

const INDENT_PX = 16;
const percentText = (value: number | undefined): string => value === undefined ? EMPTY : `${value} %`;

interface ProgressBarProps {
    previous: number;
    value: number;
}

/** Saved progress (blue) and the increment of this month (green). */
const ProgressBar: React.FC<ProgressBarProps> = ({ previous, value }) => {
    const styles = useStyles();
    const base = Math.max(0, Math.min(100, previous, value));
    const increment = Math.max(0, Math.min(100, value) - previous);
    return (
        <span className={styles.bar} aria-hidden="true">
            <span className={styles.barPart} style={{ left: 0, width: `${base}%`, backgroundColor: BAR_COLORS.previous }} />
            <span className={styles.barPart} style={{ left: `${previous}%`, width: `${increment}%`, backgroundColor: BAR_COLORS.increment }} />
        </span>
    );
};

interface TaskCellProps {
    row: RowState;
    getString: GetString;
}

const TaskCell: React.FC<TaskCellProps> = ({ row, getString }) => {
    const styles = useStyles();
    return (
        <td className={mergeClasses(styles.td, styles.left)} style={{ paddingLeft: `${6 + row.indent * INDENT_PX}px` }}>
            <span className={styles.task} title={row.subject}>
                {row.milestone && <span className={styles.milestone} title={getString("milestone")}>◆</span>}
                {row.subject}
            </span>
        </td>
    );
};

interface GroupRowProps {
    row: RowState;
    fmt: Formatters;
    getString: GetString;
}

/** Summary task: grey, read only (its progress is recalculated by the server). */
const GroupRow = React.memo(function GroupRow({ row, fmt, getString }: GroupRowProps) {
    const styles = useStyles();
    return (
        <tr className={styles.groupRow} title={getString("summaryTip")}>
            <td className={mergeClasses(styles.td, styles.left)}>{row.outline}</td>
            <TaskCell row={row} getString={getString} />
            <td className={styles.td}>{fmt.day(row.start)}</td>
            <td className={styles.td}>{fmt.day(row.finish)}</td>
            <td className={styles.td} />
            <td className={styles.td}>{percentText(row.current)}</td>
            <td className={styles.td} colSpan={5} />
        </tr>
    );
});

interface LeafRowProps {
    row: RowState;
    fmt: Formatters;
    getString: GetString;
    disabled: boolean;
    onPercent: EditHandler;
    onComment: EditHandler;
}

const LeafRow = React.memo(function LeafRow({ row, fmt, getString, disabled, onPercent, onComment }: LeafRowProps) {
    const styles = useStyles();
    const pill = issuePill(row, getString);
    const needsComment = row.issue === "jump" || row.issue === "behind";
    const percentBad = row.issue === "invalid" || row.issue === "back";
    return (
        <tr className={row.dirty ? styles.dirtyRow : undefined}>
            <td className={mergeClasses(styles.td, styles.left, styles.outline)}>{row.outline}</td>
            <TaskCell row={row} getString={getString} />
            <td className={styles.td}>{fmt.day(row.start)}</td>
            <td className={styles.td}>{fmt.day(row.finish)}</td>
            <td className={styles.td}>
                {fmt.money(row.bac)}
                {row.weight !== undefined && <span className={styles.sub}>{`${fmt.number(row.weight)} %`}</span>}
            </td>
            <td className={styles.td}>{percentText(row.previous)}</td>
            <td className={mergeClasses(styles.td, styles.muted)}>{percentText(row.plan)}</td>
            <td className={styles.td}>
                <span className={styles.percentCell}>
                    <input
                        type="text"
                        inputMode="numeric"
                        maxLength={3}
                        className={mergeClasses(styles.input, percentBad && styles.inputBad)}
                        value={row.text}
                        disabled={disabled}
                        aria-label={template(getString("newPercentLabel"), row.subject)}
                        aria-invalid={percentBad}
                        onChange={(event) => onPercent(row.id, event.target.value)}
                    />
                    <span>%</span>
                    <ProgressBar previous={row.previous} value={row.value ?? row.current} />
                </span>
            </td>
            <td className={styles.td}>{row.delta ? fmt.money(row.evMonth) : EMPTY}</td>
            <td className={mergeClasses(styles.td, styles.left)}>
                {pill && <span className={styles.pill} style={PILL_COLORS[pill.tone]} title={pill.tip}>{pill.text}</span>}
            </td>
            <td className={mergeClasses(styles.td, styles.left)}>
                {row.lastComment !== "" && (
                    <span className={styles.lastComment} title={template(getString("lastCommentTip"), row.lastComment)}
                        aria-label={template(getString("lastCommentTip"), row.lastComment)}>💬</span>
                )}
                <input
                    type="text"
                    className={mergeClasses(styles.input, styles.comment, needsComment && row.dirty && styles.inputRequired)}
                    value={row.comment}
                    disabled={disabled}
                    placeholder={needsComment ? getString("commentRequired") : getString("commentOptional")}
                    aria-label={template(getString("commentLabel"), row.subject)}
                    onChange={(event) => onComment(row.id, event.target.value)}
                />
            </td>
        </tr>
    );
});

export const ProgressGrid: React.FC<ProgressGridProps> = (props) => {
    const { rows, fmt, getString, previousTitle, planTitle, disabled, onPercent, onComment } = props;
    const styles = useStyles();
    const head = (text: string, left = false, tip?: string): React.ReactElement => (
        <th key={text} className={mergeClasses(styles.th, left && styles.left)} title={tip}>{text}</th>
    );
    return (
        <div className={styles.scroller}>
            <table className={styles.table}>
                <thead>
                    <tr>
                        {head(getString("colOutline"), true)}
                        {head(getString("colTask"), true)}
                        {head(getString("colStart"))}
                        {head(getString("colFinish"))}
                        {head(getString("colWeight"), false, getString("colWeightTip"))}
                        {head(previousTitle, false, getString("colPreviousTip"))}
                        {head(planTitle, false, getString("colPlanTip"))}
                        {head(getString("colNew"), false, getString("colNewTip"))}
                        {head(getString("colEv"), false, getString("colEvTip"))}
                        {head(getString("colWarning"), true)}
                        {head(getString("colComment"), true)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => row.leaf
                        ? <LeafRow key={row.id} row={row} fmt={fmt} getString={getString} disabled={disabled} onPercent={onPercent} onComment={onComment} />
                        : <GroupRow key={row.id} row={row} fmt={fmt} getString={getString} />)}
                </tbody>
            </table>
        </div>
    );
};
