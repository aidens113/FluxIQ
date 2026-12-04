// One FluxIQ instance serving the ticket office (`./ticket-office.ts`), as a host builds it: the
// environment registered through `registerEnvironment`, the FluxNode runner over the instance's own
// service, a scripted model, and the test client paired over Core's own gateway. Like
// `../../tests/kiosk-fluxnode-lane.ts`, over an environment of its own, and its host can restart on the
// same data.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeRunEvent, type FluxNodeRunRequest, type FluxNodeRunResult, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { createTestEnvironmentClient, type ClientGatewayConnectionSender, type TestEnvironmentClient, type TestEnvironmentTransition } from "../../../../../client-gateway-websocket/src/index.ts";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../client-gateway/index.ts";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../../runtime/llm/index.ts";
import { judgedYes } from "../../automation-service/service/answer-first/tests/fake-library.ts";
import { createFluxNodeService, type FluxNodeCaller, type FluxNodeService } from "../../automation-service/service/fluxnode/index.ts";
import { FluxIQ } from "../../index.ts";
import type { KioskDecision } from "../../tests/kiosk-fluxnode-lane.ts";
import { registerEnvironment } from "../register/index.ts";
import { streamingLink } from "./streaming-link.ts";
import { officeEnvironment } from "./ticket-office.ts";

export const OFFICE_OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const RUN_GUARD_MS = 120_000;

/** `streams`: its client streams the rows of a read rather than answer with them. */
export type OfficeWorld = { screens: Record<string, EnvironmentView>; on: readonly TestEnvironmentTransition[]; start?: string; streams?: true };
export type OfficeRun = { events: FluxNodeRunEvent[]; result: FluxNodeRunResult; asked: AutomationStudioLlmTaskRequest[]; decisions: AutomationStudioLlmTaskRequest[]; judgeCalls: AutomationStudioLlmTaskRequest[] };
export type OfficeLane = {
  fluxiq(): FluxIQ;
  client(): TestEnvironmentClient;
  fluxNodes(): FluxNodeService;
  /** How many answers its client streamed since it was opened. */
  streamed(): number;
  /** Closes the instance and opens another on the same data, its client newly paired and showing `world`. */
  restart(world: OfficeWorld): Promise<void>;
  run(body: unknown, given?: { script?: readonly KioskDecision[]; judge?: readonly unknown[] }): Promise<OfficeRun>;
};

/** A FluxNode that lists the register, typed. */
export function officeSpec(over: Partial<FluxNodeSpecInput> = {}): FluxNodeSpecInput {
  return {
    name: "office.register", runtime: officeEnvironment.runtime, goal: "List every ticket of the register with its ticket name, price and seats.", start: "desk", scope: { acts: [] },
    outputs: {
      type: "object",
      properties: { tickets: { type: "array", items: { type: "object", properties: { "Ticket name": { type: "string" }, price: { type: "number" }, seats: { type: "string" } }, required: ["Ticket name", "price", "seats"] } } },
      required: ["tickets"]
    },
    ...over
  };
}

export function officeAction(callId: string, action: string, parameters: JsonObject = {}, over: JsonObject = {}): JsonObject {
  return { kind: "tool_call", callId, toolId: "core.run_node", input: { node: `${officeEnvironment.id}.${action}`, parameters, consequences: [] }, ...over };
}

export async function officeLane(cleanups: (() => Promise<void>)[], world: OfficeWorld): Promise<OfficeLane> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-office-"));
  const options = { rootDir: root, domainId: officeEnvironment.id, loadEnv: false, envFiles: [], modelProvidersEnabled: false };
  const setup = FluxIQ.create(options);
  try { await setup.setup(); } finally { await setup.close(); }
  const requests: AutomationStudioLlmTaskRequest[] = [];
  const current: { script: readonly KioskDecision[]; judge: unknown[]; decided: number; runId?: string | undefined } = { script: [], judge: [], decided: 0 };
  let at = await open(world);
  cleanups.push(async () => {
    await at.fluxiq.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  async function open(shown: OfficeWorld) {
    const fluxiq = FluxIQ.create(options);
    registerEnvironment(fluxiq, officeEnvironment);
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "scripted", model: "scripted-office" },
      estimateCostUsd: () => USAGE.estimatedCostUsd,
      runTask: async (request: AutomationStudioLlmTaskRequest) => {
        requests.push(request);
        if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
        if (request.taskKind === "loop_verification") {
          const reply = current.judge.shift();
          return (typeof reply === "function" ? (reply as (asked: AutomationStudioLlmTaskRequest) => unknown)(request) : reply) ?? judgedYes(request);
        }
        const next = current.script[current.decided];
        current.decided += 1;
        if (next === undefined) {
          // Past the script nothing would end the run but its purse, so the program stops it, as a person would.
          if (current.runId) void fluxNodes.stop(OFFICE_OWNER, current.runId, { reason: "The script has no more decisions." });
          return { response: { kind: "evidence_tool_decision", summary: "Waiting.", decision: { kind: "complete", result: { summary: "Nothing more to do." } } }, usage: USAGE };
        }
        return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision: typeof next === "function" ? next(request) : next }, usage: USAGE };
      }
    };
    fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
    const fluxNodes = createFluxNodeService({ service: fluxiq.programs.automationStudio, domainId: fluxiq.activeDomainId });
    const { streams, ...world } = shown;
    const client = createTestEnvironmentClient(officeEnvironment, { ...world, clientId: "office.test-client" });
    const gateway = fluxiq.programs.clientGateway;
    let link: ReturnType<typeof streamingLink> | undefined;
    const session = gateway.connect({ socket: { send: (raw) => {
      const sent = JSON.parse(raw) as { type: string; payload?: unknown };
      link?.heard(sent);
      void client.receive(sent);
    } } });
    let message = 0;
    const send: ClientGatewayConnectionSender = async (type, payload) => {
      message += 1;
      await gateway.receive(session.sessionId, { id: `office.${message}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type, payload } as ClientGatewayClientMessage);
    };
    if (streams) link = streamingLink(send);
    await client.attach({ send: link?.send ?? send });
    const pairing = gateway.snapshot().pairings.find((each) => each.requestedBySessionId === session.sessionId);
    if (!pairing) throw new Error("the office client asked for no pairing");
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "office.owner" });
    return { fluxiq, fluxNodes, client, streamed: () => link?.streamed() ?? 0 };
  }

  const run: OfficeLane["run"] = async (body, given = {}) => {
    const parsed = parseFluxNodeRunRequest(body);
    if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
    Object.assign(current, { script: given.script ?? [], judge: [...(given.judge ?? [])], decided: 0, runId: undefined });
    const from = requests.length;
    const nodes = at.fluxNodes;
    const started = await nodes.start(OFFICE_OWNER, parsed.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(`start refused: ${JSON.stringify(started.refusal)}`);
    const { runId } = started.value;
    current.runId = runId;
    const guard = setTimeout(() => void nodes.stop(OFFICE_OWNER, runId, { reason: "The test's guard ran out." }), RUN_GUARD_MS);
    try {
      const stream = await nodes.events(OFFICE_OWNER, runId, 0, new AbortController().signal);
      if (!stream.ok) throw new Error(`events refused: ${JSON.stringify(stream.refusal)}`);
      const events: FluxNodeRunEvent[] = [];
      for await (const event of stream.value) events.push(event);
      const state = await nodes.get(OFFICE_OWNER, runId);
      if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
      const asked = requests.slice(from);
      return {
        events, result: state.value.result as FluxNodeRunResult, asked,
        decisions: asked.filter((request) => request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority"),
        judgeCalls: asked.filter((request) => request.taskKind === "loop_verification")
      };
    } finally {
      clearTimeout(guard);
    }
  };
  return {
    fluxiq: () => at.fluxiq, client: () => at.client, fluxNodes: () => at.fluxNodes, streamed: () => at.streamed(), run,
    restart: async (next) => {
      await at.fluxiq.close();
      at = await open(next);
    }
  };
}
