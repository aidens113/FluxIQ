// Test support: a deterministic scripted-client run through the production executor, graph
// options, RuntimeService and the client gateway's transport (the fixture pattern of
// `../../wiring/tests/gateway-tap-episodes.test.ts`), traced through whatever capture source the
// test hands it. Each step sends one action command whose parameters the test may extend.
import type { ClientGatewayCapability, ClientGatewayServerMessage, ClientGatewayTraceCaptureSource } from "../../../../../client-gateway/index.ts";
import { ClientGatewayService } from "../../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import { defineOutput, IoRegistry } from "../../../../../io/index.ts";
import { ClientGatewayRuntimeTransport, RuntimeService } from "../../../../index.ts";
import type { AutomationStudioFlowDocument } from "../../../../../flows/authoring/model/index.ts";
import { AutomationStudioChannelScope, AutomationStudioVirtualClock, createAutomationStudioScopedRunEnvironment } from "../../../../../framework/automation-service/environment/index.ts";
import { FixtureGatewayClient } from "../../../../../framework/automation-service/environment/tests/fixture-client.ts";
import { runAutomationStudioGraph } from "../../../../../framework/automation-service/executor/index.ts";
import { automationStudioRunGraphOptions } from "../../../../../framework/automation-service/service/runtime-session/index.ts";

export const SCRIPTED_ACTION = "fixture.tally.add";
const DOMAIN = "fixture";
const capability: ClientGatewayCapability = { id: "fixture.actions", kind: "action", actionTypes: [SCRIPTED_ACTION], metadata: { domainId: DOMAIN } };

function tallyFlow(parameters: readonly JsonObject[]): AutomationStudioFlowDocument {
  const nodes = parameters.map((each, index) => ({ id: `add-${index}`, definitionId: "builtin.policy.action", parameterValues: { outputId: SCRIPTED_ACTION, parameters: each } }));
  const edges = nodes.slice(1).map((node, index) => ({ id: `edge-${index}`, sourceNodeId: nodes[index]!.id, targetNodeId: node.id }));
  return { schemaVersion: "0.1", flowId: "flow.fixture-tally", ownerKind: "task", ownerId: "task.fixture-tally", name: "Fixture tally", createdAt: 1, updatedAt: 1, nodes, edges };
}

/** One scripted run of `steps` commands, the n-th with parameters `{ amount: n, ...extra(n) }`, run inside `around`. */
export async function scriptedGatewayRun(input: {
  steps: number;
  trace: ClientGatewayTraceCaptureSource | undefined;
  around?: <T>(work: () => Promise<T>) => Promise<T>;
  extra?: (index: number) => JsonObject;
}): Promise<{ status: string; commands: ClientGatewayServerMessage[] }> {
  const gateway = new ClientGatewayService({ commandTimeoutMs: 2_000, channelScope: AutomationStudioChannelScope.gatewaySource, ...(input.trace ? { trace: input.trace } : {}) });
  const environment = createAutomationStudioScopedRunEnvironment({ kind: "fixture", clock: new AutomationStudioVirtualClock(1_700_000_000_000), random: () => 0.5 });
  const parameters = Array.from({ length: input.steps }, (_, index): JsonObject => ({ amount: index + 1, ...(input.extra?.(index) ?? {}) }));
  const answers = parameters.map((each, index) => ({ actionType: SCRIPTED_ACTION, parameters: each, occurrence: 1, result: { status: "succeeded" as const, payload: { total: index + 1 } } }));
  const fixture = new FixtureGatewayClient(gateway, answers);
  fixture.attach(environment.scopeId, { clientType: "custom", name: "Fixture client", capabilities: [capability], metadata: { domainId: DOMAIN } });
  const runtimeService = new RuntimeService();
  runtimeService.registerTransport(new ClientGatewayRuntimeTransport({ gateway }));
  const io = new IoRegistry();
  io.registerOutput(DOMAIN, defineOutput({ definition: { id: SCRIPTED_ACTION, title: "Add to tally" }, mode: "request", dispatch: (request) => ({ ok: false, outputId: request.outputId, error: "dispatched locally" }) }));
  const options = automationStudioRunGraphOptions({ io: { io, domainId: DOMAIN }, runtimeService, signal: new AbortController().signal, authorizedDomainIds: [DOMAIN] });
  options.now = environment.now;
  options.delay = environment.delay;
  options.random = environment.random;
  const around = input.around ?? (<T>(work: () => Promise<T>) => work());
  const result = await around(() => environment.within(() => runAutomationStudioGraph(tallyFlow(parameters), options)));
  return { status: result.status, commands: fixture.received.filter((message) => message.type === "server.execute_action") };
}
