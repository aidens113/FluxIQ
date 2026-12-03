// @fluxiq-test-group real-sql
// t434: a required run on Core's own `ClientGatewayRuntimeTransport` -- no domain
// runtime adapter, a paired client that names its actions as action types --
// sends its commands and settles. Before, the runtime took that client for no
// match, so the command was never sent and the run stopped as if its answer had
// been lost. A command that provably never left now ends as an act that did not
// happen, never as Outcome uncertain.
//
// The required mode was a run option of the removed `runRuntimeSession` (`commandOutcomeMode: "required"`); nothing sets it for a FluxNode
// run, so the engine is run directly under a FluxNode run's stored root session (`../../fluxnode/tests/harness/fluxnode-harness.ts`) with the
// service's own command-execution controller, which is what that option opened.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService } from "../../../../../client-gateway/index.ts";
import { defineOutput, IoRegistry } from "../../../../../io/index.ts";
import { ClientGatewayRuntimeTransport, RuntimeService } from "../../../../../runtime/index.ts";
import type { AutomationStudioFlowDocument } from "../../../../../flows/authoring/model/index.ts";
import { runAutomationStudioGraph } from "../../../executor/index.ts";
import { createRuntimePolicyEffectDispatcher } from "../../../io-policy.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function flowOf(flowId: string, outputId: string): AutomationStudioFlowDocument {
  return { schemaVersion: "0.1", flowId, ownerKind: "routine", ownerId: "routine.synthetic", name: "Synthetic transport effects", createdAt: 1, updatedAt: 1, nodes: [
    { id: "first", definitionId: "builtin.policy.action", parameterValues: { outputId, parameters: { value: 1 }, timeoutMs: 10_000 } },
    { id: "second", definitionId: "builtin.policy.action", parameterValues: { outputId, parameters: { value: 2 }, timeoutMs: 10_000 } }
  ], edges: [{ id: "first.second", sourceNodeId: "first", sourcePortId: "success", targetNodeId: "second", targetPortId: "in" }] };
}

type Sent = { payload: { commandId: string; actionType: string } };

async function fixture(operation: (h: { run(outputId: string): ReturnType<typeof runAutomationStudioGraph>; sends: Sent[]; legacy: ReturnType<typeof vi.fn> }) => Promise<void>): Promise<void> {
  const lane = await fluxNodeHarness(cleanups);
  const held = await lane.hold();
  const sends: Sent[] = [], legacy = vi.fn(() => { throw new Error("legacy output dispatch invoked"); });
  const execution = lane.service.commandExecution;
  const gateway = new ClientGatewayService({ resolveCommandLedger: (context) => execution.resolve(context) });
  const client = gateway.connect({ socket: { send: (raw) => {
    const envelope = JSON.parse(raw);
    if (envelope.type !== "server.execute_action") return;
    sends.push(envelope);
    queueMicrotask(() => { void gateway.receive(client.sessionId, { id: `ack.${sends.length}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId: envelope.payload.commandId, status: "succeeded", payload: { synthetic: sends.length } } }); });
  } } });
  try {
    const io = new IoRegistry(), runtime = new RuntimeService();
    runtime.registerTransport(new ClientGatewayRuntimeTransport({ gateway }));
    // The output is known to IO only by its definition; nothing but the paired client can perform it.
    io.registerOutput("synthetic.domain", defineOutput({ definition: { id: "synthetic.action", title: "Synthetic" }, mode: "request", dispatch: legacy }));
    await gateway.receive(client.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "synthetic.client", clientType: "extension", capabilities: [{ id: "synthetic.actions", kind: "action", actionTypes: ["synthetic.action"], metadata: { domainId: "synthetic.domain" } }] } });
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === client.sessionId)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "synthetic.user" });
    const session = await held.session();
    await operation({
      sends, legacy,
      run: async (outputId) => {
        const commandRun = await execution.open({ projectId: held.projectId, runId: session.runId, rootFlowId: session.flowId });
        return await runAutomationStudioGraph(flowOf(session.flowId, outputId), { commandRun, signal: commandRun.signal, effectDispatcher: createRuntimePolicyEffectDispatcher(io, "synthetic.domain", runtime) });
      }
    });
  } finally {
    await gateway.close();
    await held.cancel();
  }
}

describe("required run on Core's client gateway runtime transport", () => {
  it("sends each command to the paired client and settles", async () => fixture(async (h) => {
    const trace = await h.run("synthetic.action");
    expect(trace.status, trace.message).toBe("succeeded");
    expect(h.sends.map((send) => send.payload.actionType)).toEqual(["synthetic.action", "synthetic.action"]);
    expect(h.legacy).not.toHaveBeenCalled();
  }));

  it("ends a command that never left as an act that did not happen, not as Outcome uncertain", async () => fixture(async (h) => {
    // Nothing registers this output, so the dispatcher answers without ever sending it.
    const trace = await h.run("synthetic.unregistered");
    expect(trace.status).toBe("failed");
    expect(h.sends).toEqual([]);
    expect(h.legacy).not.toHaveBeenCalled();
    const first = trace.attempts.find((attempt) => attempt.nodeId === "first");
    expect(first?.failure).toMatchObject({ code: "output_dispatch.output_not_registered", effect: "unacted" });
    expect(first?.failure?.code).not.toBe("executor.required_outcome_unknown");
    expect(trace.message ?? "").not.toMatch(/Outcome uncertain|never came back/);
    expect(trace.attempts.some((attempt) => attempt.nodeId === "second")).toBe(false);
  }));
});
