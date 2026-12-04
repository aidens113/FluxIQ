// A Flow declaring more attempts than a step may have is refused in plain words,
// wherever the runtime reads a declaration (t1131 H-1).
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS } from "../../../../components/automation/timing/index.ts";
import type { ExecutableFlow, AutomationStudioFlowNode } from "../../graph/index.ts";
import { validateExecutableFlow } from "../flow.ts";

const flowOf = (node: Partial<AutomationStudioFlowNode>, metadata?: ExecutableFlow["metadata"]): ExecutableFlow => ({
  flowId: "flow.g", name: "G", scope: { kind: "global" }, interface: { inputs: [], outputs: [] }, errors: [], variables: [], edges: [], ...(metadata ? { metadata } : {}),
  nodes: [{ id: "press", definitionId: "builtin.policy.action", label: "Press Save", ...node }]
});
const refused = (flow: ExecutableFlow) => validateExecutableFlow(flow).issues.filter((issue) => issue.code === "flow.too_many_attempts");

describe("t1131 H-1: the attempts a Flow may declare", () => {
  it.each([Number.MAX_SAFE_INTEGER, Number.MAX_VALUE, AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS + 1])("refuses %d wherever it is written, and says so plainly", (asked) => {
    expect(refused(flowOf({ parameterValues: { retry: { maxAttempts: asked, backoffMs: 100 } } }))).toEqual([{
      severity: "error", code: "flow.too_many_attempts", path: "nodes.0.parameterValues.retry.maxAttempts",
      message: `Step "Press Save" asks for too many attempts. A step can be tried at most ${AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS} times, the first try included.`
    }]);
    expect(refused(flowOf({ metadata: { retry: { attempts: asked } } })).map((issue) => issue.path)).toEqual(["nodes.0.metadata.retry.attempts"]);
    expect(refused(flowOf({ definitionId: "builtin.timing.retry", parameterValues: { attempts: asked } })).map((issue) => issue.path)).toEqual(["nodes.0.parameterValues.attempts"]);
    expect(refused(flowOf({}, { retry: { maxAttempts: asked } }))[0]).toMatchObject({ path: "metadata.retry.maxAttempts", message: expect.stringMatching(/^This Flow asks for too many attempts/u) });
    expect(validateExecutableFlow(flowOf({ parameterValues: { retry: { maxAttempts: asked } } })).ok).toBe(false);
  });

  it("takes every number of attempts a step may have, and leaves what is no number to the checks that own it", () => {
    for (const asked of [1, 25, 40, AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS]) {
      expect(refused(flowOf({ parameterValues: { retry: { maxAttempts: asked } }, metadata: { retry: { attempts: asked } } }, { retry: { maxAttempts: asked } }))).toEqual([]);
      expect(refused(flowOf({ definitionId: "builtin.timing.retry", parameterValues: { attempts: asked } }))).toEqual([]);
    }
    expect(refused(flowOf({ parameterValues: { retry: "often", attempts: 9_000 } }))).toEqual([]);
  });
});
