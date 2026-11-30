// Real canonical result-graph output through the model presenter: the presenter
// is the subject, the t1110 runner and its sealed-read fixture supply the data.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../core/index.ts";
import { automationStudioResultDataGraphData, createResultDataGraphSource, resultDataGraphDigest, runAutomationStudioResultDataGraph } from "../engine/automation/data-graph/index.ts";
import { binding, declaration, sealedRead } from "../engine/automation/data-graph/tests/index.ts";
import { createModelJsonPresenter } from "../runtime/model-presentation/index.ts";
import { canonical, drain } from "../runtime/model-presentation/tests/drain.ts";

describe("model presentation of real canonical result-graph output", () => {
  it("drains the complete processed records exactly at low and high allowances without changing the result", async () => {
    let deep: JsonValue = { text: "PRIVATE_DEEP_é😀".repeat(4000) };
    for (let depth = 0; depth < 12_000; depth += 1) deep = { next: deep };
    const rows = Array.from({ length: 10_002 }, (_, id) => ({ id, keep: id % 2 === 0 || id === 10_001, zero: 0, none: null, empty: "", ...(id === 10_001 ? { deep, lateOnly: "LATE_ONLY_VALUE" } : {}) }));
    const read = await sealedRead(rows, "capture.presented");
    const value = declaration([{ id: "kept", kind: "filter", where: { field: "keep" } }]);
    const result = await runAutomationStudioResultDataGraph({ value, revision: 1, runId: "run", resolveSource: async () => createResultDataGraphSource({ binding, occurrences: [{ occurrenceId: "actual.read", read }] }) });
    if (result.status !== "succeeded") throw new Error("graph failed: " + result.issues.map((issue) => issue.code).join(","));
    expect(result.graphDigest).toBe(resultDataGraphDigest(value));
    const output = automationStudioResultDataGraphData.of(result)!.output;
    if (output.kind !== "records") throw new Error("records expected");
    const data = Object.freeze(output.records.map((record) => record.data));
    expect(data).toHaveLength(5_002);
    const before = canonical(data);
    const serializedResult = JSON.stringify(result);

    const presenter = createModelJsonPresenter();
    const authority = { owner: {}, generation: {} };
    const { handle } = presenter.retain(authority, { kind: "records", records: data });
    for (const allowance of [240, 40_000]) {
      const records = await drain(presenter, authority, handle, "records", "", allowance);
      expect(records.records.size).toBe(5_002);
      for (const [index, text] of records.records) expect(text).toBe(canonical(data[index]));
      expect(records.records.get(5_001)).toContain("LATE_ONLY_VALUE");
      expect((await drain(presenter, authority, handle, "json", "", allowance)).json).toBe(before);
      if (allowance === 240) expect(records.pages.length).toBeGreaterThan(100);
    }
    expect(canonical(data)).toBe(before);
    expect(JSON.stringify(result)).toBe(serializedResult);
    expect(serializedResult).not.toContain("LATE_ONLY_VALUE");
    expect(automationStudioResultDataGraphData.of(result)!.output).toBe(output);
  }, 300_000);
});
