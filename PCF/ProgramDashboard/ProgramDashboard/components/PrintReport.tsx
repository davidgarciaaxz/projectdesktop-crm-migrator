import * as React from "react";
import { FluentProvider, Theme } from "@fluentui/react-components";
import { MetricKey, ThresholdRule, fill } from "../metrics";
import { ForecastSource, ProgramBundle, ScheduleData } from "../models";
import { BudgetSummary } from "../programBudget";
import { ProgramGroup, ProgramSummary } from "../programMetrics";
import { RiskRow } from "../programRisks";
import { ProgramTrend } from "../programTrend";
import { BudgetTab, ForecastLoadView } from "./BudgetTab";
import { formatDay } from "./format";
import { palette } from "./palette";
import { PRINT_WIDTH_PX } from "./print";
import { ScheduleTab } from "./ScheduleTab";
import { SummaryTab } from "./SummaryTab";
import { TrendTab } from "./TrendTab";

/** Each part of the report is either its data or the message of the error that stopped it from loading. */
export type PrintPart<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

export interface PrintTrendView {
    trend: ProgramTrend;
    risks: RiskRow[];
}

export interface PrintReportProps {
    /** Portfolio mode: projects grouped by program and program name by project id. Null / undefined in program mode. */
    groups: ProgramGroup[] | null;
    programNames?: ReadonlyMap<string, string>;
    program: ProgramBundle["program"];
    projects: ProgramBundle["projects"];
    currency: string;
    summary: ProgramSummary;
    budget: BudgetSummary;
    forecastSource: ForecastSource;
    forecastLoad?: ForecastLoadView;
    rules: Partial<Record<MetricKey, ThresholdRule>>;
    schedule: PrintPart<ScheduleData>;
    trend: PrintPart<PrintTrendView>;
    printedOn: string;
    theme: Theme;
    locale: string;
    getString: (key: string) => string;
    rootRef: React.Ref<HTMLDivElement>;
}

const noop = (): void => undefined;
const errorStyle: React.CSSProperties = { margin: 0, color: palette.bad, fontSize: "13px" };
const sectionTitleStyle: React.CSSProperties = { margin: "8px 0 0", fontSize: "16px", fontWeight: 600, color: palette.tealText };

/** Print-only report: the four tabs one after another, each on its own page with the program header and the source footer. */
export const PrintReport: React.FC<PrintReportProps> = ({
    groups, programNames, program, projects, currency, summary, budget, forecastSource, forecastLoad, rules, schedule, trend, printedOn, theme, locale, getString, rootRef,
}) => {
    const dash = getString("Dash");
    const programCrumb = program.portfolio ? `${program.portfolio} › ${getString("CrumbProgram")}` : getString("CrumbProgram");
    const crumb = groups ? getString("CrumbPortfolio") : programCrumb;
    const meta: string[] = [];
    if (program.company) meta.push(fill(getString("MetaCompany"), program.company));
    if (program.owner) meta.push(fill(getString("MetaOwner"), program.owner));
    if (summary.cutoffDate) meta.push(fill(getString("MetaCutoff"), formatDay(locale, summary.cutoffDate, dash)));
    meta.push(fill(getString("PrintedOn"), printedOn));

    const section = (label: string, body: React.ReactNode, subtitle?: string): React.ReactNode => (
        <section data-print-section="">
            <header className="program-report-header">
                <p>{crumb}</p>
                <h1>{program.name || getString("Unnamed")}</h1>
                <p>{meta.join(" · ")}</p>
                <h2 style={sectionTitleStyle}>{getString(label)}</h2>
                {subtitle ? <p>{subtitle}</p> : null}
            </header>
            {body}
            <p className="program-report-footer">{getString("PrintSource")}</p>
        </section>
    );

    const scheduleBody = schedule.error === undefined
        ? (
            <ScheduleTab
                projects={projects}
                data={schedule.data}
                locale={locale}
                getString={getString}
                printWidth={PRINT_WIDTH_PX}
                programNames={programNames}
            />
        )
        : <p style={errorStyle}>{fill(getString("ScheduleLoadError"), schedule.error)}</p>;
    const trendBody = trend.error === undefined ? (
        <TrendTab
            trend={trend.data.trend}
            risks={trend.data.risks}
            rules={rules}
            projectTotal={projects.length}
            locale={locale}
            getString={getString}
            printWidth={PRINT_WIDTH_PX}
            programNames={programNames}
        />
    ) : <p style={errorStyle}>{fill(getString("TrendLoadError"), trend.error)}</p>;

    return (
        <FluentProvider theme={theme} ref={rootRef}>
            {section(
                "TabSummary",
                <SummaryTab
                    summary={summary}
                    rules={rules}
                    currency={currency}
                    locale={locale}
                    getString={getString}
                    onOpenProject={noop}
                    groups={groups}
                    onOpenProgram={noop}
                />,
            )}
            {section("TabSchedule", scheduleBody)}
            {section(
                "TabBudget",
                <BudgetTab budget={budget} currency={currency} locale={locale} getString={getString} source={forecastSource} forecastLoad={forecastLoad} />,
                fill(getString("ForecastSourceHeader"), getString(forecastSource === "financial" ? "ForecastSourceFinancial" : "ForecastSourceEac")),
            )}
            {section("TabTrend", trendBody)}
        </FluentProvider>
    );
};
