import { dataLineageSchema, dataStepSchema, type DataStep } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it, vi } from "vitest";
import type { JsonValue } from "../../../../../core/index.ts";
import { PipelineError as ServiceError } from "../../../../../framework/automation-service/service/pipelines/index.ts";
import { executePureDataStep, PipelineError, ProcessingError, type ProcessingContext, type ProcessingRecord, type PureDataStep } from "../index.ts";

const context: ProcessingContext = { runId: "run.one", flowId: "flow.one", inputs: {} };
const step = (value: Record<string, unknown>): PureDataStep => dataStepSchema.parse({ id: "operation", ...value }) as PureDataStep;
const record = (data: ProcessingRecord["data"], index = 0): ProcessingRecord => ({ data, lineage: [{ pointer: "", runId: "run.one", stepId: "source", source: { kind: "read", readId: `read.${index}` } }] });

describe("pure data kernels", () => {
  it("processes complete late rows and long source fields before explicit selection", () => {
    const text = "x".repeat(80 * 1024);
    const source = Array.from({ length: 10002 }, (_, index) => record({ id: index, hidden: index === 10001 ? "match" : "other", text: index === 10001 ? text : "kept" }, index));
    const before = structuredClone(source);
    const kept = executePureDataStep(step({ kind: "filter", where: { op: "eq", args: [{ field: "hidden" }, { value: "match" }] } }), source, context);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toBe(source[10001]);
    expect(kept[0]?.data.text).toBe(text);
    expect(executePureDataStep(step({ kind: "limit", count: 1, offset: 10001 }), source, context)[0]).toBe(source[10001]);
    expect(source).toEqual(before);
  });

  it("retains every contributor and duplicate lineage entry in grouped output", () => {
    const source = Array.from({ length: 10002 }, (_, index) => record({ group: "same", value: index }, index));
    source[0]!.lineage.push(source[0]!.lineage[0]!);
    const originalFirst = [...source[0]!.lineage];
    const out = executePureDataStep(step({ kind: "aggregate", groupBy: ["group"], measures: [{ name: "count", op: "count" }, { name: "values", op: "collect", field: "value" }] }), source, context);
    expect(out[0]?.data.count).toBe(10002);
    expect(out[0]?.data.values).toHaveLength(10002);
    expect(out[0]?.lineage).toHaveLength(10004);
    expect(out[0]?.lineage[0]).toBe(out[0]?.lineage[1]);
    const derived = out[0]!.lineage.at(-1)!;
    expect(derived.source.kind === "derived" && derived.source.from).toHaveLength(10002);
    expect(dataLineageSchema.safeParse(derived).success).toBe(true);
    expect(source[0]!.lineage).toEqual(originalFirst);
  });

  it("handles deep structural equality/dedupe and safe explicit projection", () => {
    let nested: JsonValue = { text: "whole" };
    for (let index = 0; index < 12000; index += 1) nested = { next: nested };
    const source = [record({ nested, hidden: "retain" }), record({ nested, hidden: "other" }, 1)];
    expect(executePureDataStep(step({ kind: "dedupe", key: ["nested"] }), source, context)).toHaveLength(1);
    expect(executePureDataStep(step({ kind: "filter", where: { op: "eq", args: [{ field: "nested" }, { value: nested }] } }), source, context)).toHaveLength(2);
    const object = JSON.parse('{"__proto__":{"field":"nested"},"visible":{"field":"hidden"}}') as Record<string, unknown>;
    const made = executePureDataStep(step({ kind: "transform", expression: { object } }), source, context);
    expect(Object.hasOwn(made[0]!.data, "__proto__")).toBe(true);
    expect(made[0]!.data["__proto__"]).toBe(nested);
    expect(Object.getPrototypeOf(made[0]!.data)).toBe(Object.prototype);
    expect(source[0]!.data.hidden).toBe("retain");
  });

  it("expands/selects without mutating parents and safely writes reserved aliases", () => {
    const source = [record({ values: [1, null, { text: "b" }, []], marker: "kept" })];
    const expanded = executePureDataStep(step({ kind: "expand", from: { field: "values" }, as: "__proto__", indexAs: "constructor" }), source, context);
    expect(expanded.map((row) => row.data["__proto__"])).toEqual([1, null, { text: "b" }, []]);
    expect(expanded.map((row) => row.data["constructor"])).toEqual([0, 1, 2, 3]);
    expect(expanded.every((row) => Object.getPrototypeOf(row.data) === Object.prototype)).toBe(true);
    const selected = executePureDataStep(step({ kind: "json_select", path: [{ key: "values" }, { each: true }], as: "item", pointerAs: "pointer" }), source, context);
    expect(selected.map((row) => row.data.pointer)).toEqual(["/values/0", "/values/1", "/values/2", "/values/3"]);
    expect(executePureDataStep(step({ kind: "expand", from: { value: [] }, as: "item" }), source, context)).toEqual([]);
    expect(() => executePureDataStep(step({ kind: "expand", from: { value: null }, as: "item" }), source, context)).toThrow();
    expect(source[0]!.data.values).toEqual([1, null, { text: "b" }, []]);
  });

  it("refuses I/O variants even when an untyped caller supplies unrelated ports", () => {
    const callback = vi.fn();
    const supplied = { ...context, ports: { sdk: { transform: callback }, callFlow: callback, writeDataset: callback } };
    const impure: DataStep[] = [
      dataStepSchema.parse({ id: "a", kind: "map", target: { fluxNode: "some.flow" }, inputs: {} }),
      dataStepSchema.parse({ id: "b", kind: "transform", callback: "external" }),
      dataStepSchema.parse({ id: "c", kind: "join", with: { dataset: { datasetId: "foreign" } }, on: [{ left: "id", right: "id" }] }),
      dataStepSchema.parse({ id: "d", kind: "sink", to: { kind: "dataset", name: "copy" } })
    ];
    for (const declared of impure) expect(() => executePureDataStep(declared as PureDataStep, [record({ id: 1 })], supplied, [])).toThrow();
    expect(callback).not.toHaveBeenCalled();
    expect(PipelineError).toBe(ServiceError);
    expect(ProcessingError).toBe(ServiceError);
    expect(new ProcessingError("example", "refused").name).toBe("PipelineError");
  });
});
