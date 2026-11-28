import { describe, expect, it } from "vitest";
import { dataLineageSchema, type DataLineage } from "../index.ts";

describe("complete source contributor lineage", () => {
  it("roundtrips every contributor and long source pointer without altering input", () => {
    const pointer = "/nested".repeat(12000);
    const from = Array.from({ length: 10002 }, (_, index) => index === 10001 ? pointer : `/rows/${index}`);
    from.push(from[0]!);
    const value: DataLineage = { pointer, runId: "run.one", stepId: "group", source: { kind: "derived", from } };
    const before = structuredClone(value);
    const parsed = dataLineageSchema.safeParse(value);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual(before);
    expect(value).toEqual(before);
    expect(parsed.data.source.kind === "derived" && parsed.data.source.from).toHaveLength(10003);
  });
});
