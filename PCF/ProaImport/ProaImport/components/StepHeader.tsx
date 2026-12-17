import * as React from "react";
import { Text, tokens } from "@fluentui/react-components";

export interface IStepHeaderProps {
    title: string;
    below?: React.ReactNode;
    children?: React.ReactNode;
}

const NARROW_WIDTH = 600;

export const StepHeader: React.FC<IStepHeaderProps> = ({ title, below, children }) => {
    const ref = React.useRef<HTMLDivElement>(null);
    const [narrow, setNarrow] = React.useState(false);

    React.useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const update = (): void => setNarrow(el.clientWidth < NARROW_WIDTH);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <div ref={ref} style={{ width: "100%", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS }}>
            <div
                style={{
                    display: "flex",
                    flexDirection: narrow ? "column" : "row",
                    alignItems: narrow ? "stretch" : "center",
                    justifyContent: "space-between",
                    gap: tokens.spacingVerticalS,
                }}
            >
                <Text size={500} weight="semibold">
                    {title}
                </Text>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>{children}</div>
            </div>
            {below}
        </div>
    );
};
