import * as React from "react";

export const Fragment = React.Fragment;

export function jsx(type: React.ElementType, props: Record<string, unknown> | null, key?: string): React.ReactElement {
    const { children, ...rest } = props ?? {};
    if (key !== undefined) rest.key = key;
    return React.createElement(type, rest, children as React.ReactNode);
}

export const jsxs = jsx;
