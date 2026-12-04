// A command whose answer was lost, and whose client says it is still running
// when the client gateway asks it by command id, is never made again while it
// runs: not by the effect check, not by the retries, on a graph run (a saved
// Flow's playback, a trial) or outside one (a build exploring or testing its
// draft). What has not ended shows nothing yet, so a look that finds nothing
// proves nothing, and a second command could do it twice. The check may still
// find it done; otherwise it stays uncertain and the run stops there.
//
// The failure is the one the gateway reads such a command as
// (`client-gateway/service/command-reconcile/reconciled-result.ts`).

import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/runtime";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDocument } from "../../fixture-contracts.ts";
import type { AutomationStudioFlowEdge, AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import type { AutomationNodeExpectationEvaluation } from "../../../../../components/automation/index.ts";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE } from "../../../../../client-gateway/index.ts";
import { clientGatewayReconciledResult } from "../../../../../client-gateway/service/command-reconcile/index.ts";
import { automationStudioAssessAttemptFault, automationStudioDispatchWithNodeRetries, automationStudioRunEffectCheck, runAutomationStudioGraph, type AutomationStudioEffectCheckResult, type AutomationStudioGraphExecutionOptions, type AutomationStudioNodeAttemptTrace } from "../../../index.ts";

/** What the gateway hands back for a command whose client says it is still running. */
const RUNNING: AutomationStudioFailureRecord = clientGatewayReconciledResult("command.1", { commandId: "command.1", state: "running" }, 1_000).failure as AutomationStudioFailureRecord;
/** The same loss where the client could say nothing of it. */
const LOST: AutomationStudioFailureRecord = { ...RUNNING, code: "client_gateway.answer_lost" };

const CART_HOLDS: JsonObject = { conditions: [{ fact: "cart", op: "exists" }], mode: "all" };

function press(id: string, extra: Partial<AutomationStudioFlowNode> = {}): AutomationStudioFlowNode {
  return { id, definitionId: "builtin.policy.action", parameterValues: { outputId: "activate-element", parameters: { elementId: id }, expectedState: CART_HOLDS }, ...extra };
}

function edge(sourceNodeId: string, targetNodeId: string): AutomationStudioFlowEdge {
  return { id: `${sourceNodeId}.success.${targetNodeId}`, sourceNodeId, targetNodeId, sourcePortId: "success", targetPortId: "in" };
}

function flow(add: AutomationStudioFlowNode): AutomationStudioFlowDocument {
  const nodes = [{ id: "start", definitionId: "builtin.control.start" }, add, { id: "done", definitionId: "builtin.control.end" }];
  return { schemaVersion: "0.1", flowId: "flow.running", ownerKind: "routine", ownerId: "routine.running", name: "Running", createdAt: 1, updatedAt: 1, nodes, edges: nodes.slice(1).map((node, index) => edge(nodes[index]!.id, node.id)) };
}

/** Each press of `add` loses its answer with `failure` and lands nothing; the page's check then finds no cart (`not_landed`), or the cart when `lands`. */
function options(presses: string[], failure: AutomationStudioFailureRecord, lands = false): AutomationStudioGraphExecutionOptions {
  let cart = false;
  return {
    delay: async () => undefined,
    now: () => 1_000,
    currentSubflowId: "main",
    hostRuntime: { capabilities: [], expectationEvaluator: (): AutomationNodeExpectationEvaluation => ({ passed: cart, checkedConditionCount: 1 }) },
    effectDispatcher: (effect) => {
      presses.push(/"elementId":"([^"]+)"/u.exec(JSON.stringify(effect.payload ?? null))?.[1] ?? "?");
      if (lands) cart = true;
      return { status: "failed", route: "failed", message: "The command's answer was lost.", failure };
    }
  };
}

function failed(failure: AutomationStudioFailureRecord, extra: Partial<AutomationStudioNodeAttemptTrace> = {}): AutomationStudioNodeAttemptTrace {
  return { attemptId: "add.attempt.1", nodeId: "add", definitionId: "builtin.policy.action", startedAt: 1, status: "failed", route: "failed", inputs: {}, outputs: {}, effects: [], failure, ...extra };
}

describe("a command its client says is still running", () => {
  it("is the gateway's running code", () => {
    expect(RUNNING).toMatchObject({ code: CLIENT_GATEWAY_COMMAND_RUNNING_CODE, retryable: false, effect: "ambiguous" });
  });

  it("is held as an uncertain act, even on a node that says repeating it is safe, and even after a check said not_landed", () => {
    for (const node of [press("add"), press("add", { metadata: { idempotent: true } })]) {
      expect(automationStudioAssessAttemptFault(failed(RUNNING), node)).toMatchObject({ disposition: "refuse", effect: "ambiguous", actUncertain: true });
      expect(automationStudioAssessAttemptFault(failed(RUNNING, { effectCheck: { result: "not_landed", checkedAt: 2 } }), node)).toMatchObject({ disposition: "refuse", actUncertain: true });
    }
  });

  it("is never not_landed by the effect check, while a lost answer its client could say nothing of still may be", async () => {
    const check = async (): Promise<AutomationStudioEffectCheckResult> => "not_landed";
    expect(await automationStudioRunEffectCheck(check, 1, 1, RUNNING)).toBe("unknown");
    expect(await automationStudioRunEffectCheck(async () => "landed", 1, 1, RUNNING)).toBe("landed");
    expect(await automationStudioRunEffectCheck(check, 1, 1, LOST)).toBe("not_landed");
  });

  it("in a graph run, is sent once and stops the run as Outcome uncertain where the page shows nothing of it", async () => {
    for (const node of [press("add"), press("add", { metadata: { idempotent: true } })]) {
      const presses: string[] = [];
      const trace = await runAutomationStudioGraph(flow(node), options(presses, RUNNING));

      expect(presses).toEqual(["add"]);
      expect(trace.status).toBe("failed");
      expect(trace.message).toMatch(/^Outcome uncertain: /u);
      expect(trace.attempts.filter((attempt) => attempt.nodeId === "add")).toHaveLength(1);
      expect(trace.attempts[1]).toMatchObject({ failure: { code: CLIENT_GATEWAY_COMMAND_RUNNING_CODE }, effectCheck: { result: "unknown" } });
    }
  });

  it("in a graph run, carries on without sending it again where the page shows it done", async () => {
    const presses: string[] = [];
    const trace = await runAutomationStudioGraph(flow(press("add")), options(presses, RUNNING, true));

    expect(presses).toEqual(["add"]);
    expect(trace.status).toBe("succeeded");
    expect(trace.attempts[1]).toMatchObject({ effectCheck: { result: "landed" }, stateHeld: { route: "success" } });
  });

  it("in a graph run, a lost answer its client could say nothing of is still made again once the page shows it did nothing", async () => {
    const presses: string[] = [];
    await runAutomationStudioGraph(flow(press("add")), options(presses, LOST));
    expect(presses.length).toBeGreaterThan(1);
  });

  it("outside a graph, is sent once and left uncertain where the check says not_landed", async () => {
    for (const [failure, sends] of [[RUNNING, 1], [LOST, 4]] as const) {
      let dispatched = 0;
      const outcome = await automationStudioDispatchWithNodeRetries<{ ok: false; failure: AutomationStudioFailureRecord }>({
        node: press("add"),
        dispatch: async () => {
          dispatched += 1;
          return { ok: false, failure };
        },
        read: (answer) => answer,
        checkEffect: async () => "not_landed",
        delay: async () => undefined,
        now: () => 0
      });
      expect(dispatched).toBe(sends);
      if (failure === RUNNING) expect(outcome.lastingAct).toBe("uncertain");
    }
  });
});
