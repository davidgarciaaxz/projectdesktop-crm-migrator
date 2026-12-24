import * as React from "react";
import { Spinner, mergeClasses } from "@fluentui/react-components";
import { TileDef } from "../model/tiles";
import { KpiHelpIcon } from "./HelpDialog";
import { TileView } from "./present";
import { DOT_COLOR, useStyles } from "./styles";

/** ok: opens its tab; muted: tab not found or hidden (greyed, with the reason as tooltip); static: navigation not available. */
export type TileMode = "ok" | "muted" | "static";

export interface TileProps {
    def: TileDef;
    name: string;
    view: TileView;
    mode: TileMode;
    /** Tooltip of the tile: why it is greyed, or the error of its query. */
    tooltip: string;
    helpText: string;
    helpLabel: string;
    openLabel: string;
    onOpen: (tile: TileDef) => void;
}

export const Tile: React.FC<TileProps> = ({ def, name, view, mode, tooltip, helpText, helpLabel, openLabel, onOpen }) => {
    const styles = useStyles();
    const [hover, setHover] = React.useState(false);
    const active = mode === "ok";
    const open = (): void => {
        if (active) onOpen(def);
    };
    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        if (active && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onOpen(def);
        }
    };
    return (
        <div
            className={mergeClasses(styles.tile, "tile", active && styles.tileActive, mode === "muted" && styles.tileMuted)}
            data-tile={def.key}
            data-mode={mode}
            role={active ? "button" : undefined}
            tabIndex={active ? 0 : undefined}
            title={tooltip || undefined}
            aria-disabled={mode === "muted" ? true : undefined}
            onClick={open}
            onKeyDown={onKeyDown}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            onFocus={() => setHover(true)}
            onBlur={() => setHover(false)}
        >
            {view.dot !== "none" && <span className={mergeClasses(styles.dot, "dot")} data-dot={view.dot} style={{ backgroundColor: DOT_COLOR[view.dot] }} />}
            <div className={styles.tileName}>
                <span className={styles.tileIcon} aria-hidden="true">{def.icon}</span>
                <span className={styles.tileLabel}>{name}</span>
                <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    <KpiHelpIcon text={helpText} label={helpLabel} />
                </span>
            </div>
            {view.loading ? <Spinner size="small" /> : (
                <>
                    {view.value !== "" && <div className={mergeClasses(styles.tileValue, "value")}>{view.value}</div>}
                    {view.detail !== "" && <div className={mergeClasses(styles.tileDetail, "detail")}>{view.detail}</div>}
                </>
            )}
            {active && hover && <span className={styles.open}>{openLabel}</span>}
        </div>
    );
};
