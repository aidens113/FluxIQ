/** Parameters of `core.show_more`: a half-open range of one collapsed run's entries. */
export type CoreShowMoreParams = { run: string; startIndex: number; endIndexExclusive: number };

export type CoreShowMoreParamsResult = { success: true; data: CoreShowMoreParams } | { success: false; error: { issues: Array<{ path: string[]; message: string }> } };

/**
 * The parameter schema, zod-shaped (`safeParse`) so a caller can hand it to anything that takes a zod schema. `fluxiq`
 * does not depend on zod, so it is written by hand here; the contracts package is where a real zod schema would live.
 */
export const coreShowMoreParamsSchema = {
  safeParse(value: unknown): CoreShowMoreParamsResult {
    const issues: Array<{ path: string[]; message: string }> = [];
    const record = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
    if (!record) return { success: false, error: { issues: [{ path: [], message: "Expected an object." }] } };
    for (const key of Object.keys(record)) if (key !== "run" && key !== "startIndex" && key !== "endIndexExclusive") issues.push({ path: [key], message: "Unknown key." });
    if (typeof record.run !== "string" || record.run === "") issues.push({ path: ["run"], message: "Expected a run id." });
    if (!Number.isSafeInteger(record.startIndex) || (record.startIndex as number) < 0) issues.push({ path: ["startIndex"], message: "Expected a whole number from 0." });
    if (!Number.isSafeInteger(record.endIndexExclusive) || (record.endIndexExclusive as number) < 1) issues.push({ path: ["endIndexExclusive"], message: "Expected a whole number from 1." });
    if (issues.length > 0) return { success: false, error: { issues } };
    return { success: true, data: { run: record.run as string, startIndex: record.startIndex as number, endIndexExclusive: record.endIndexExclusive as number } };
  }
};
