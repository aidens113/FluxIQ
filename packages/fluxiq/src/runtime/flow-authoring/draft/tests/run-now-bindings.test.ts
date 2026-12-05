// A call that runs now may name where a value comes from: it is sent this run's values, and its step keeps the bindings (t1144).
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioFlowDraftBindingContext } from "../binding-forms.ts";
import { automationStudioFlowDraftRunNowBindings as runNow } from "../run-now-bindings.ts";
import type { AutomationStudioFlowDraftStep } from "../step.ts";

const lookup: AutomationStudioFlowDraftStep = {
  position: 1, id: "d3", iteration: 1, callId: "find", actionId: "store.find", toolId: "core.run_node",
  input: { node: "store.find", parameters: { name: { $state: { path: "name", fallback: "pine shim" } } } }, effect: "observe", effectApplied: true, proposes: true, disposition: "kept"
};
/** What the lookup answered in this run: its rows, held as a read holds them, out of every copy of the answer. */
const answered = (): JsonObject => {
  const outputs: JsonObject = {};
  Object.defineProperty(outputs, "rows", { value: [{ code: "S-4406", name: "pine shim" }], enumerable: false });
  return outputs;
};
const context = (over: Partial<AutomationStudioFlowDraftBindingContext> = {}): AutomationStudioFlowDraftBindingContext => ({
  steps: [lookup], nodeOf: () => ({ outputs: [{ id: "rows" }] }),
  inputs: { units: 7, volume: 45, pin: "4321" }, secrets: new Set(["pin"]),
  outputsOf: (id) => (id === "d3" ? answered() : undefined), ...over
});

describe("a call that runs now with bindings", () => {
  it("is sent the run's input and what the earlier step answered, and keeps each binding (WD-3, WD-4)", () => {
    const ran = runNow({ code: { $step: 1, output: "rows", path: "0.code" }, count: { $input: "units" }, y: 45, note: "fixed" }, context());
    expect(ran).toEqual({
      sent: { code: "S-4406", count: 7, y: 45, note: "fixed" },
      bound: { code: { $state: { path: "$step.d3.rows.0.code" } }, count: { $state: { path: "units", fallback: 7 } }, y: 45, note: "fixed" }
    });
  });

  it("is sent a secret by its name, and keeps no default for it", () => {
    const ran = runNow({ text: { $input: "pin" } }, context());
    expect(ran).toEqual({ sent: { text: "4321" }, bound: { text: { $state: { path: "pin" } } } });
  });

  it("refuses a row, which only a repeat's pass has, and a state binding that names nothing this run holds", () => {
    expect(runNow({ a: { $row: "code" }, b: { $state: { path: "item.code" } }, c: { $state: { path: "somewhere" } } }, context())).toEqual({
      refused: [{ path: "a", reason: "row_needs_write" }, { path: "b", reason: "row_needs_write" }, { path: "c", reason: "malformed" }]
    });
  });

  it("refuses, by where it sits, a binding the run cannot resolve: a row the answer lacks, a step that answered nothing, an unknown input", () => {
    expect(runNow({ code: { $step: 1, output: "rows", path: "1.code" } }, context())).toEqual({ refused: [{ path: "code", reason: "unresolved" }] });
    expect(runNow({ code: { $step: 1, output: "rows", path: "0.code" } }, context({ outputsOf: () => undefined }))).toEqual({ refused: [{ path: "code", reason: "unresolved" }] });
    expect(runNow({ count: { $input: "count" } }, context())).toEqual({ refused: [{ path: "count", reason: "input_unknown" }] });
  });

  it("without the draft, an earlier step's output is refused as before", () => {
    expect(runNow({ code: { $step: 1, output: "rows", path: "0.code" } })).toEqual({ refused: [{ path: "code", reason: "step_binding_not_yet" }] });
  });
});
