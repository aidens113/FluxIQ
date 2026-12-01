import { expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import * as canonical from "../../../graph-run.ts";
import { runAutomationStudioResultDataGraph } from "../../index.ts";
import { declaration } from "../../tests/index.ts";

it("returns malformed joins as structured refusal before resolver or canonical execution", async () => {
  const resolveSource = vi.fn();
  const execute = vi.spyOn(canonical, "runAutomationStudioGraph");
  try {
    for (const withValue of [undefined, null, 1]) {
      const step: JsonObject = { id: "join", kind: "join", on: [{ left: "id", right: "id" }] };
      if (withValue !== undefined) step.with = withValue;
      const result = await runAutomationStudioResultDataGraph({ value: declaration([step]), revision: 1, runId: "run", resolveSource });
      expect(result).toMatchObject({ status: "failed", issues: [{ code: "data_graph.parameters_invalid" }] });
    }
    expect(resolveSource).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  } finally { execute.mockRestore(); }
});

it("refuses cyclic/throwing/accessor caller inputs without rejecting or invoking source/execution callbacks", async () => {
  const resolveSource = vi.fn();
  const execute = vi.spyOn(canonical, "runAutomationStudioGraph");
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  let getterCalls = 0;
  const getter = Object.defineProperty({}, "hidden", { enumerable: true, get() {
    getterCalls += 1;
    throw new Error("PRIVATE_GETTER_TEXT");
  } });
  const proxy = new Proxy({}, { getPrototypeOf() { throw new Error("PRIVATE_PROXY_TEXT"); } });
  try {
    for (const inputs of [cycle, getter, proxy]) {
      const result = await runAutomationStudioResultDataGraph({ value: declaration(), revision: 1, runId: "run", resolveSource, inputs: inputs as JsonObject });
      expect(result).toMatchObject({ status: "failed", issues: [{ code: "data_graph.invalid_inputs" }] });
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE_(?:GETTER|PROXY)_TEXT/u);
    }
    expect(getterCalls).toBe(0);
    expect(resolveSource).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  } finally { execute.mockRestore(); }
});
