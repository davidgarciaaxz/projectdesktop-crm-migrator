import * as React from "react";
import { mergeClasses } from "@fluentui/react-components";
import { Cutoff, GroupMode, LineGroup, LineState, Totals, consumptionLight, hasWarning } from "../model/budget";
import { GetString } from "../model/types";
import { EMPTY, Formatters, template } from "./format";
import { costTypeName, lightText, lightTip, lineLabel } from "./status";
import { LIGHT_COLOR, LIGHT_TONE, PILL_COLORS, useStyles } from "./styles";

export type ToggleHandler = (lineId: string) => void;

export interface BudgetTableProps {
    groups: readonly LineGroup[];
    totals: Totals;
    mode: GroupMode;
    onlyWarnings: boolean;
    expanded: ReadonlySet<string>;
    onToggle: ToggleHandler;
    cutoff: Cutoff;
    fmt: Formatters;
    getString: GetString;
}

const COLUMNS = 9;
const VARIANCE_COLORS = { over: "#C4314B", ok: "#107C10" };

interface ConsumptionProps {
    value: number | undefined;
    fmt: Formatters;
}

/** Consumption to date with a bar coloured by the thresholds. */
const Consumption: React.FC<ConsumptionProps> = ({ value, fmt }) => {
    const styles = useStyles();
    const light = consumptionLight(value);
    return (
        <>
            {fmt.percent(value)}
            <span className={styles.bar} aria-hidden="true">
                {light && <span className={styles.barPart} style={{ width: `${Math.min(100, (value ?? 0) * 100)}%`, backgroundColor: LIGHT_COLOR[light] }} />}
            </span>
        </>
    );
};

interface AmountsProps {
    totals: Pick<Totals, "amount" | "contingency" | "budgetToDate" | "actual" | "forecast" | "variance" | "consumptionToDate">;
    fmt: Formatters;
}

/** The seven amount cells shared by group, line and total rows. */
const Amounts: React.FC<AmountsProps> = ({ totals, fmt }) => {
    const styles = useStyles();
    return (
        <>
            <td className={styles.td}>{fmt.money(totals.amount)}</td>
            <td className={styles.td}>{totals.contingency ? fmt.money(totals.contingency) : EMPTY}</td>
            <td className={styles.td}>{fmt.money(totals.budgetToDate)}</td>
            <td className={styles.td}>{fmt.money(totals.actual)}</td>
            <td className={styles.td}><Consumption value={totals.consumptionToDate} fmt={fmt} /></td>
            <td className={styles.td}>{fmt.money(totals.forecast)}</td>
            <td className={styles.td} style={{ color: totals.variance < -0.005 ? VARIANCE_COLORS.over : VARIANCE_COLORS.ok }}>{fmt.money(totals.variance)}</td>
        </>
    );
};

interface MonthsProps {
    state: LineState;
    cutoff: Cutoff;
    fmt: Formatters;
    getString: GetString;
}

/** Monthly detail of a line: budget, actual (up to today's month) and forecast (from today's month). */
const Months: React.FC<MonthsProps> = ({ state, cutoff, fmt, getString }) => {
    const styles = useStyles();
    const months = state.line.months;
    if (months.length === 0) return <span className={styles.note}>{getString("monthNone")}</span>;
    const row = (labelKey: string, value: (index: number) => number | undefined): React.ReactElement => (
        <tr>
            <td className={mergeClasses(styles.monthCell, styles.left)}>{getString(labelKey)}</td>
            {months.map((month) => <td key={month.index} className={styles.monthCell}>{fmt.money(value(month.index))}</td>)}
        </tr>
    );
    const byIndex = new Map(months.map((month) => [month.index, month]));
    return (
        <table className={styles.monthTable}>
            <thead>
                <tr>
                    <td className={styles.monthCell} />
                    {months.map((month) => <td key={month.index} className={styles.monthCell}>{fmt.month(month.index)}</td>)}
                </tr>
            </thead>
            <tbody>
                {row("monthBudget", (index) => byIndex.get(index)?.amount)}
                {row("monthActual", (index) => index <= cutoff.currentMonth ? byIndex.get(index)?.actual : undefined)}
                {row("monthForecast", (index) => index >= cutoff.currentMonth ? byIndex.get(index)?.forecast : undefined)}
            </tbody>
        </table>
    );
};

interface LineRowProps {
    state: LineState;
    mode: GroupMode;
    open: boolean;
    onToggle: ToggleHandler;
    cutoff: Cutoff;
    fmt: Formatters;
    getString: GetString;
}

const LineRow = React.memo(function LineRow({ state, mode, open, onToggle, cutoff, fmt, getString }: LineRowProps) {
    const styles = useStyles();
    const line = state.line;
    const label = lineLabel(line, mode === "task", getString);
    const sub = mode === "task" ? costTypeName(line, getString) : line.description;
    const tip = lightTip(state.light, state.reasons, line.standardConsumption, getString, fmt);
    return (
        <>
            <tr className={styles.lineRow} onClick={() => onToggle(line.id)}>
                <td className={mergeClasses(styles.td, styles.left)} style={{ paddingLeft: "16px" }}>
                    <button type="button" className={styles.toggle} aria-expanded={open} aria-label={template(getString("expandLabel"), label)}
                        onClick={(event) => { event.stopPropagation(); onToggle(line.id); }}>
                        {open ? "▾" : "▸"}
                    </button>
                    <span className={styles.lineLabel} title={line.description || label}>{label}</span>
                    {sub !== "" && <span className={styles.sub}>{`· ${sub}`}</span>}
                </td>
                <td className={mergeClasses(styles.td, styles.left)}>
                    <span className={styles.pill} style={PILL_COLORS[LIGHT_TONE[state.light]]} title={tip}>{lightText(state.light, getString)}</span>
                </td>
                <Amounts
                    totals={{
                        amount: line.amount, contingency: line.contingency, budgetToDate: state.budgetToDate, actual: line.actual,
                        forecast: line.forecast, variance: state.variance, consumptionToDate: state.consumptionToDate,
                    }}
                    fmt={fmt}
                />
            </tr>
            {open && (
                <tr className={styles.monthRow}>
                    <td className={mergeClasses(styles.td, styles.left)} colSpan={COLUMNS} style={{ paddingLeft: "32px" }}>
                        <Months state={state} cutoff={cutoff} fmt={fmt} getString={getString} />
                    </td>
                </tr>
            )}
        </>
    );
});

export const BudgetTable: React.FC<BudgetTableProps> = (props) => {
    const { groups, totals, mode, onlyWarnings, expanded, onToggle, cutoff, fmt, getString } = props;
    const styles = useStyles();
    const head = (text: string, left = false, tip?: string): React.ReactElement => (
        <th key={text} className={mergeClasses(styles.th, left && styles.left)} title={tip}>{text}</th>
    );
    const visible = groups
        .map((group) => ({ group, states: onlyWarnings ? group.states.filter(hasWarning) : group.states }))
        .filter((entry) => entry.states.length > 0);
    return (
        <div className={styles.scroller}>
            <table className={styles.table}>
                <thead>
                    <tr>
                        {head(getString(mode === "type" ? "colLineType" : "colLineTask"), true)}
                        {head(getString("colStatus"), true, getString("colStatusTip"))}
                        {head(getString("colBudget"), false, getString("colBudgetTip"))}
                        {head(getString("colContingency"))}
                        {head(getString("colBudgetToDate"), false, template(getString("colBudgetToDateTip"), fmt.day(cutoff.closedEnd)))}
                        {head(getString("colActual"))}
                        {head(getString("colConsumption"), false, getString("colConsumptionTip"))}
                        {head(getString("colForecast"))}
                        {head(getString("colVariance"), false, getString("colVarianceTip"))}
                    </tr>
                </thead>
                <tbody>
                    {visible.length === 0 && (
                        <tr><td className={mergeClasses(styles.td, styles.left)} colSpan={COLUMNS}>{getString("noWarningRows")}</td></tr>
                    )}
                    {visible.map(({ group, states }) => (
                        <React.Fragment key={group.key}>
                            <tr className={styles.groupRow}>
                                <td className={mergeClasses(styles.td, styles.left)}>
                                    {group.label}
                                    <span className={styles.sub}>{template(getString("groupCount"), String(group.states.length))}</span>
                                </td>
                                <td className={styles.td} />
                                <Amounts totals={group.totals} fmt={fmt} />
                            </tr>
                            {states.map((state) => (
                                <LineRow key={state.line.id} state={state} mode={mode} open={expanded.has(state.line.id)} onToggle={onToggle}
                                    cutoff={cutoff} fmt={fmt} getString={getString} />
                            ))}
                        </React.Fragment>
                    ))}
                    <tr className={styles.totalRow}>
                        <td className={mergeClasses(styles.td, styles.left)}>{getString("total")}</td>
                        <td className={styles.td} />
                        <Amounts totals={totals} fmt={fmt} />
                    </tr>
                </tbody>
            </table>
        </div>
    );
};
