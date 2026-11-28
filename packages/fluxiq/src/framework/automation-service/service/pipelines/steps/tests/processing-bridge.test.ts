import { describe, expect, it, vi } from "vitest";
import { runPipeline } from "../../run/index.ts";
import type { PipelineRunContext } from "../../types.ts";

describe("service compatibility around portable kernels", () => {
  it("runs the new operations through the existing pipeline dispatcher on retained input", async () => {
    const roots = [{ values: [{ text: "none", id: 1 }, { text: "code 42", id: 2 }], hidden: "complete" }];
    const before = structuredClone(roots);
    const readDataset = vi.fn(async () => []);
    const context: PipelineRunContext = { runId: "run.one", projectId: "project.one", pipeline: "pure.new", inputs: { roots }, ports: { readDataset } };
    const outcome = await runPipeline({
      name: "pure.new", source: { kind: "input", field: "roots" },
      steps: [
        { id: "pick", kind: "json_select", path: [{ key: "values" }, { each: true }], as: "item" },
        { id: "shape", kind: "transform", expression: { object: { id: { field: "item.id" }, text: { field: "item.text" } } } },
        { id: "match", kind: "regex", from: { field: "text" }, pattern: "(?P<number>\\d+)", as: "parsed", mode: "all" },
        { id: "keep", kind: "filter", where: { field: "parsed.matched" } }
      ]
    }, context);
    expect(outcome.records).toHaveLength(1);
    expect(outcome.records[0]?.data).toMatchObject({ id: 2, parsed: { matched: true, matches: [{ text: "42", named: { number: "42" } }] } });
    expect(roots).toEqual(before);
    expect(readDataset).not.toHaveBeenCalled();
  });

  it("expands all values, with empty arrays representing an explicit empty result", async () => {
    const run = (items: Array<null | number>) => runPipeline({ name: "pure.expand", source: { kind: "input", field: "rows" }, steps: [{ id: "expand", kind: "expand", from: { field: "items" }, as: "item" }] }, { runId: "run.one", projectId: "project.one", pipeline: "pure.expand", inputs: { rows: [{ items }] }, ports: {} });
    expect((await run([null, 0, 0])).records.map((record) => record.data.item)).toEqual([null, 0, 0]);
    expect((await run([])).records).toEqual([]);
  });
});
