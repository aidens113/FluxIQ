// A Flow giving one pass of a Repeat more steps than a pass may be given is
// refused in plain words, where it is saved, imported and compiled (t1131 N1).
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS } from "../../../../components/automation/control-flow/index.ts";
import { compileFlowDefinition } from "../../dsl/index.ts";
import type { ExecutableFlow, AutomationStudioFlowNode } from "../../graph/index.ts";
import { validateExecutableFlow } from "../flow.ts";

const flowOf = (node: Partial<AutomationStudioFlowNode>): ExecutableFlow => ({
  flowId: "flow.g", name: "G", scope: { kind: "global" }, interface: { inputs: [], outputs: [] }, errors: [], variables: [], edges: [],
  nodes: [{ id: "again", definitionId: "builtin.control.repeat", label: "Next page", ...node }]
});
const refused = (flow: ExecutableFlow) => validateExecutableFlow(flow).issues.filter((issue) => issue.code === "flow.too_many_steps_per_pass");

describe("t1131 N1: the steps a Flow may give one pass of a Repeat", () => {
  it.each([Number.MAX_SAFE_INTEGER, Number.MAX_VALUE, AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS + 1])("refuses %d, and says so plainly", (asked) => {
    const flow = flowOf({ parameterValues: { maxStepsPerIteration: asked } });
    expect(refused(flow)).toEqual([{
      severity: "error", code: "flow.too_many_steps_per_pass", path: "nodes.0.parameterValues.maxStepsPerIteration",
      message: 'Step "Next page" gives each pass too many steps. One pass of a repeat can be given at most 10,000 steps, and a pass that gets somewhere needs none given.'
    }]);
    expect(validateExecutableFlow(flow).ok).toBe(false);
  });

  it("refuses it where a Flow written as code is compiled", () => {
    const compiled = compileFlowDefinition({ flowId: "flow.g", name: "G", nodes: flowOf({ parameterValues: { maxStepsPerIteration: Number.MAX_SAFE_INTEGER } }).nodes });
    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.filter((diagnostic) => diagnostic.code === "flow.too_many_steps_per_pass")).toMatchObject([{ severity: "error", path: "nodes.0.parameterValues.maxStepsPerIteration" }]);
  });

  it("takes every number a pass may be given, and leaves what is no number, and any other node, to the checks that own them", () => {
    for (const asked of [1, 50, 400, AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS]) expect(refused(flowOf({ parameterValues: { maxStepsPerIteration: asked } }))).toEqual([]);
    expect(refused(flowOf({ parameterValues: { maxStepsPerIteration: "many" } }))).toEqual([]);
    expect(refused(flowOf({}))).toEqual([]);
    // A For Each keeps the name for old declarations and nothing reads it there.
    expect(refused(flowOf({ definitionId: "builtin.control.for-each", parameterValues: { maxStepsPerIteration: Number.MAX_SAFE_INTEGER } }))).toEqual([]);
  });
});
