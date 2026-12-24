/**
 * Tabs of the hosting model-driven form, through the client API of the page (Xrm.Page.ui.tabs).
 * A PCF control has no supported API to change tab, so Xrm is looked up on window and then on window.parent; every call is
 * wrapped in try/catch and narrowed from unknown. When Xrm is not reachable the hub still shows its data and says that
 * navigation is not available.
 */
import { FormTab } from "../model/config";

/** Subset of Xrm.Controls.Tab used here. */
interface XrmTab {
    getName(): string;
    getLabel(): string;
    /** True when the tab object has no getVisible. */
    getVisible(): boolean;
    /** False when the tab object has no setVisible. */
    setVisible(visible: boolean): boolean;
    setFocus(): void;
}

/** Subset of Xrm.Page.ui.tabs (an ItemCollection): get() lists every tab, get(name) returns one or null. */
interface XrmTabCollection {
    list(): XrmTab[];
    byName(name: string): XrmTab | undefined;
}

/** Result of a click: done, tab not in the form, tab hidden that could not be shown, or the client API failed. */
export type FocusResult = "ok" | "notFound" | "hidden" | "error";

export interface FormNavigator {
    /** Tabs of the form (name, label, visibility), in form order. */
    tabs(): FormTab[];
    /** Shows the tab if it is hidden (setVisible(true)) and moves the form to it. */
    focus(name: string): FocusResult;
}

function member(value: unknown, key: string): unknown {
    if ((typeof value !== "object" && typeof value !== "function") || value === null) return undefined;
    try {
        return (value as Record<string, unknown>)[key];
    } catch {
        // Cross-origin parent window.
        return undefined;
    }
}

function isFunction(value: unknown): value is (...args: unknown[]) => unknown {
    return typeof value === "function";
}

/** A tab object of the client API, or undefined if it does not have the three methods. */
function asTab(value: unknown): XrmTab | undefined {
    const getName = member(value, "getName");
    const getLabel = member(value, "getLabel");
    const setFocus = member(value, "setFocus");
    const getVisible = member(value, "getVisible");
    const setVisible = member(value, "setVisible");
    if (!isFunction(getName) || !isFunction(getLabel) || !isFunction(setFocus)) return undefined;
    const call = (fn: (...args: unknown[]) => unknown, ...args: unknown[]): unknown => fn.call(value, ...args);
    return {
        getName: () => {
            const name = call(getName);
            return typeof name === "string" ? name : "";
        },
        getLabel: () => {
            const label = call(getLabel);
            return typeof label === "string" ? label : "";
        },
        getVisible: () => !isFunction(getVisible) || call(getVisible) !== false,
        setVisible: (visible) => {
            if (!isFunction(setVisible)) return false;
            call(setVisible, visible);
            return true;
        },
        setFocus: () => {
            call(setFocus);
        },
    };
}

function tabCollection(host: unknown): XrmTabCollection | undefined {
    const tabs = member(member(member(member(host, "Xrm"), "Page"), "ui"), "tabs");
    const get = member(tabs, "get");
    if (!isFunction(get)) return undefined;
    return {
        list: () => {
            const result = get.call(tabs);
            return Array.isArray(result) ? (result as unknown[]).flatMap((item) => asTab(item) ?? []) : [];
        },
        byName: (name) => asTab(get.call(tabs, name)),
    };
}

/** The window itself, then its parent (the form page when the control runs in a frame). */
function hosts(): unknown[] {
    const self: unknown = typeof window === "undefined" ? undefined : window;
    if (self === undefined) return [];
    const parent = member(self, "parent");
    return parent !== undefined && parent !== null && parent !== self ? [self, parent] : [self];
}

function findCollection(): XrmTabCollection | undefined {
    for (const host of hosts()) {
        try {
            const collection = tabCollection(host);
            if (collection && collection.list().length > 0) return collection;
        } catch {
            // Try the next host.
        }
    }
    return undefined;
}

function describe(tab: XrmTab): FormTab {
    let visible = true;
    try {
        visible = tab.getVisible();
    } catch {
        visible = true;
    }
    return { name: tab.getName(), label: tab.getLabel(), visible };
}

/**
 * Navigator over the form tabs, or undefined when Xrm.Page.ui.tabs is not available (or the form has no tabs).
 * Call it again on each click: the tab collection is looked up every time (tabs may be shown or hidden by form scripts).
 */
export function formNavigator(): FormNavigator | undefined {
    const collection = findCollection();
    if (!collection) return undefined;
    return {
        tabs: () => {
            try {
                return collection.list().map(describe);
            } catch {
                return [];
            }
        },
        focus: (name) => {
            let tab: XrmTab | undefined;
            try {
                tab = collection.byName(name) ?? collection.list().find((item) => item.getName() === name);
            } catch {
                return "error";
            }
            if (!tab) return "notFound";
            try {
                if (!tab.getVisible()) {
                    if (!tab.setVisible(true) || !tab.getVisible()) return "hidden";
                }
            } catch {
                return "hidden";
            }
            try {
                tab.setFocus();
                return "ok";
            } catch {
                return "error";
            }
        },
    };
}
