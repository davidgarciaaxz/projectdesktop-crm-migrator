import * as React from "react";
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody, mergeClasses,
} from "@fluentui/react-components";
import { GetString } from "../models";
import { EPSILON, Level } from "../workload/compute";
import { GridWindow, PeriodCell, ResourceRow, taskHours } from "../matrix/matrix";
import { ProjectAssignment } from "../services/AssignmentLoadService";
import { formatHours, formatPercent, formatRange, lastDayOf, periodTitle } from "./format";
import { LEVEL_COLORS, useStyles } from "./styles";

export interface DetailSelection {
    row: ResourceRow;
    cell: PeriodCell;
}

export interface DetailDialogProps {
    selection?: DetailSelection;
    grid: GridWindow;
    assignments?: ProjectAssignment[];
    assignmentsFailed: boolean;
    getString: GetString;
    locale: string;
    onClose: () => void;
}

const LEVEL_KEYS: Record<Level, string> = { none: "levelNone", green: "levelGreen", amber: "levelAmber", red: "levelRed" };

export const DetailDialog: React.FC<DetailDialogProps> = (props) => {
    const { selection, grid, assignments, assignmentsFailed, getString, locale, onClose } = props;
    const styles = useStyles();
    const hours = (value: number): string => formatHours(value, locale, getString);
    const tasks = React.useMemo(
        () => selection && assignments ? taskHours(assignments, selection.row.load, selection.cell.period) : [],
        [selection, assignments]);

    const renderBody = ({ row, cell }: DetailSelection): React.ReactElement => {
        const colors = LEVEL_COLORS[cell.level];
        const generic = row.member.generic;
        const percent = cell.ratio === undefined ? "—" : formatPercent(cell.ratio, locale);
        const bookingLines: { key: string; value: number; alert?: boolean }[] = [
            { key: "confirmed", value: cell.confirmed },
            { key: "proposed", value: cell.proposed },
            { key: "assigned", value: cell.assigned },
            { key: "unbooked", value: cell.unbooked, alert: cell.unbooked > EPSILON },
        ];
        return (
            <div className={styles.detailContent}>
                <div className={styles.detailSummary}>
                    <span>{getString("capacity")}: <strong>{hours(cell.capacity)}</strong></span>
                    <span>{getString("load")}: <strong>{hours(cell.load)}</strong></span>
                    <span>{getString("occupancy")}: <strong>{percent}</strong></span>
                    <span className={styles.chip} style={{ backgroundColor: colors.background, color: colors.color }}>{getString(LEVEL_KEYS[cell.level])}</span>
                </div>
                {row.capacityMissing && <MessageBar intent="warning"><MessageBarBody>{getString("noCalendarDetail")}</MessageBarBody></MessageBar>}
                {generic && <MessageBar intent="info"><MessageBarBody>{getString("genericDetail")}</MessageBarBody></MessageBar>}
                {generic && (
                    <span className={styles.muted}>
                        {getString(row.load.capacitySource === "standard" ? "capacityStandard" : "capacityMember")}
                    </span>
                )}

                <h4 className={styles.sectionTitle}>{getString("detailTasks")}</h4>
                {assignmentsFailed && <MessageBar intent="warning"><MessageBarBody>{getString("tasksError")}</MessageBarBody></MessageBar>}
                {!assignmentsFailed && tasks.length === 0 && <span className={styles.muted}>{getString("detailNoTasks")}</span>}
                {tasks.length > 0 && (
                    <table className={styles.detailTable}>
                        <thead>
                            <tr>
                                <th className={styles.detailHead}>{getString("detailTask")}</th>
                                <th className={mergeClasses(styles.detailHead, styles.number)}>{getString("detailHours")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {tasks.map((task) => (
                                <tr key={task.taskId || "none"}>
                                    <td className={styles.detailCell}>{task.name || getString("noTask")}</td>
                                    <td className={mergeClasses(styles.detailCell, styles.number)}>{hours(task.hours)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}

                {!generic && (<>
                    <h4 className={styles.sectionTitle}>{getString("detailBookings")}</h4>
                    <table className={styles.detailTable}>
                        <tbody>
                            {bookingLines.map((line) => (
                                <tr key={line.key}>
                                    <td className={styles.detailCell}>{getString(line.key)}</td>
                                    <td className={mergeClasses(styles.detailCell, styles.number, line.alert && styles.alert)}>{hours(line.value)}</td>
                                </tr>
                            ))}
                            <tr>
                                <td className={styles.detailCell}><strong>{getString("thisProjectLoad")}</strong></td>
                                <td className={mergeClasses(styles.detailCell, styles.number)}><strong>{hours(cell.thisLoad)}</strong></td>
                            </tr>
                        </tbody>
                    </table>

                    <h4 className={styles.sectionTitle}>{getString("detailOther")}</h4>
                    {cell.others.length === 0 && <span className={styles.muted}>{getString("detailNoOther")}</span>}
                    {cell.others.length > 0 && (
                        <table className={styles.detailTable}>
                            <thead>
                                <tr>
                                    <th className={styles.detailHead}>{getString("detailProject")}</th>
                                    <th className={mergeClasses(styles.detailHead, styles.number)}>{getString("detailHours")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {cell.others.map((other) => (
                                    <tr key={other.projectId || "none"}>
                                        <td className={styles.detailCell}>{other.name}</td>
                                        <td className={mergeClasses(styles.detailCell, styles.number)}>{hours(other.hours)}</td>
                                    </tr>
                                ))}
                                <tr>
                                    <td className={styles.detailCell}><strong>{getString("colTotal")}</strong></td>
                                    <td className={mergeClasses(styles.detailCell, styles.number)}><strong>{hours(cell.otherLoad)}</strong></td>
                                </tr>
                            </tbody>
                        </table>
                    )}
                </>)}
            </div>
        );
    };

    const title = selection
        ? `${selection.row.member.name} · ${periodTitle(selection.cell.period, grid, locale, getString)} `
            + `(${formatRange(selection.cell.period.start, lastDayOf(selection.cell.period), locale)})`
        : "";

    return (
        <Dialog modalType="modal" open={selection !== undefined} onOpenChange={(_event, data) => { if (!data.open) onClose(); }}>
            <DialogSurface className={styles.detailSurface}>
                <DialogBody>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogContent>{selection && renderBody(selection)}</DialogContent>
                    <DialogActions>
                        <Button appearance="secondary" onClick={onClose}>{getString("close")}</Button>
                    </DialogActions>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};
