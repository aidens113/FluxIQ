// The lineage a result carries is never silently dropped: it is joined into coarser entries first (t1131 finding 16).
import type { DataLineage } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { fluxNodeResultLineage } from "../result-lineage.ts";

const read = (pointer: string, stepId: string): DataLineage => ({ pointer, runId: "run_1", flowId: "flow_1", stepId, source: { kind: "read", readId: stepId } });

describe("the lineage a result carries", () => {
  it("is every entry while they fit", () => {
    const lineage = [read("/0/title", "read"), read("/1/title", "read")];
    expect(fluxNodeResultLineage(lineage)).toEqual(lineage);
  });

  it("t1131 finding 16: past the list joins entries per output value and source, so every source stays named", () => {
    const lineage = Array.from({ length: 3_000 }, (_, at) => read(`/${at}/title`, at % 2 === 0 ? "read-a" : "read-b"));
    const kept = fluxNodeResultLineage(lineage);
    expect(kept.length).toBeLessThanOrEqual(1_000);
    expect(new Set(kept.map((entry) => entry.stepId))).toEqual(new Set(["read-a", "read-b"]));
  });

  it("t1131 finding 16: where the outputs themselves are many, one entry per source stands for the whole", () => {
    const lineage = Array.from({ length: 5_000 }, (_, at) => read(`/${at}/title`, `read-${at % 3}`));
    const kept = fluxNodeResultLineage(lineage);
    expect(kept.map((entry) => [entry.pointer, entry.stepId]).sort()).toEqual([["", "read-0"], ["", "read-1"], ["", "read-2"]]);
  });
});
