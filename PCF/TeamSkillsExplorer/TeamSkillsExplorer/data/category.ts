export interface CategorySplit {
    name: string;
    category: string | null;
}

/** Splits a comma separated list of codes ("IS, IJ,OP") into distinct non-empty codes. */
export function parseCategoryCodes(raw: string): string[] {
    const seen = new Set<string>();
    const codes: string[] = [];
    for (const part of raw.split(",")) {
        const code = part.trim();
        if (code && !seen.has(code.toLowerCase())) {
            seen.add(code.toLowerCase());
            codes.push(code);
        }
    }
    return codes;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a function that reads the professional category from the end of a resource name.
 * Accepted endings (case-insensitive): "Name (IS)", "Name - IS", "Name_IS" and "Name IS".
 */
export function buildCategorySplitter(codes: string[]): (rawName: string) => CategorySplit {
    const matchers = [...codes]
        .sort((a, b) => b.length - a.length)
        .map((code) => {
            const escaped = escapeRegExp(code);
            const pattern = `^(.+?)(?:\\s*\\(\\s*${escaped}\\s*\\)|\\s*[-–_]\\s*${escaped}|\\s+${escaped})$`;
            return { code, regex: new RegExp(pattern, "i") };
        });
    return (rawName: string): CategorySplit => {
        const name = rawName.trim();
        for (const matcher of matchers) {
            const base = matcher.regex.exec(name)?.[1]?.trim();
            if (base) return { name: base, category: matcher.code };
        }
        return { name, category: null };
    };
}
