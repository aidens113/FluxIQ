// One FluxIQ instance serving the made-up kiosk, as a host builds it: the kiosk
// registered through `registerEnvironment`, the FluxNode runner over the
// instance's own service (`createFluxNodeService`, as `server/cli/run-command.ts`
// builds it), a scripted model bound as the instance's model provider, and the
// test client from `@fluxiq/client-gateway-websocket` attached to Core's real
// client gateway, paired and showing its screens. Nothing here stands in for the
// engine: each run goes through `generateFlowBootstrapAdaptation`'s Answer First
// attempt, the same entry the chat uses.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeEventAnswer, type FluxNodeRunEvent, type FluxNodeRunRequest, type FluxNodeRunResult, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { createTestEnvironmentClient, type ClientGatewayConnectionSender, type TestEnvironmentClient, type TestEnvironmentTransition } from "../../../../client-gateway-websocket/src/index.ts";
import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../client-gateway/index.ts";
import type { JsonObject, JsonValue } from "../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import { createFluxNodeService, type FluxNodeCaller, type FluxNodeService } from "../automation-service/service/fluxnode/index.ts";
import { judgedYes } from "../automation-service/service/answer-first/tests/fake-library.ts";
import { registerEnvironment } from "../environments/index.ts";
import { kioskEnvironment } from "../environments/tests/made-up-environment.ts";
import { FluxIQ } from "../index.ts";

export const KIOSK_OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
/** How long a run may go before the test stops it as a program would: nothing else ends one but its result or purse. */
const RUN_GUARD_MS = 120_000;

/** One scripted model decision, or one made from what the model was sent. */
export type KioskDecision = JsonObject | ((request: AutomationStudioLlmTaskRequest) => JsonObject);

export type KioskLane = {
  /** Where the instance stores what it keeps. */
  rootDir: string;
  fluxiq: FluxIQ;
  fluxNodes: FluxNodeService;
  client: TestEnvironmentClient;
  /** The client's gateway session, and its way in: what it sends reaches Core as this session's messages. */
  sessionId: string;
  send: ClientGatewayConnectionSender;
  /** Every model request the instance made, of every kind, in order. */
  requests: AutomationStudioLlmTaskRequest[];
  run(body: unknown, given?: { script?: readonly KioskDecision[]; judge?: readonly unknown[]; answers?: (event: FluxNodeRunEvent) => FluxNodeEventAnswer | undefined; /** Who starts and reads the run; absent, the owner. A person acts only in clients they paired (`kiosk.owner`). */ caller?: FluxNodeCaller; /** Told the run's id as soon as it has one. */ started?: (runId: string) => void }): Promise<KioskRun>;
};

export type KioskRun = {
  events: FluxNodeRunEvent[];
  result: FluxNodeRunResult;
  /** Every model request this run made, whatever its kind. */
  asked: AutomationStudioLlmTaskRequest[];
  decisions: AutomationStudioLlmTaskRequest[];
  judgeCalls: AutomationStudioLlmTaskRequest[];
  /** The decisions the script gave, as the model answered them. */
  decided: JsonObject[];
};

/** A FluxNode spec on the kiosk's runtime. */
export function kioskSpec(over: Partial<FluxNodeSpecInput> = {}): FluxNodeSpecInput {
  return {
    name: "kiosk.night-ferry", runtime: kioskEnvironment.runtime, goal: "Buy one Night ferry ticket, then press Done to go back to the ticket list.", start: "ticket list",
    scope: { acts: ["money"] },
    ...over
  };
}

/** A model's call of one kiosk action through Core's own `core.run_node`. */
export function kioskAction(callId: string, action: string, parameters: JsonObject, consequences: readonly string[] = []): JsonObject {
  return { kind: "tool_call", callId, toolId: "core.run_node", input: { node: `${kioskEnvironment.id}.${action}`, parameters, consequences: [...consequences] } };
}

export function kioskComplete(summary: string): JsonObject {
  return { kind: "complete", result: { summary } };
}

/**
 * The id the newest view the model was sent shows on the line that names
 * `words`: the model reads ids off the view and never sees a ref. Throws when no
 * view the model was sent has such a line.
 */
export function shownId(request: AutomationStudioLlmTaskRequest, words: string): string {
  const views: string[] = [];
  collectViews(request.context as unknown as JsonValue, views);
  for (const view of views.reverse()) {
    const line = view.split("\n").reverse().find((entry) => entry.includes(`"${words}"`));
    const id = line === undefined ? undefined : /\[(n[a-z0-9]+)\]/u.exec(line)?.[1];
    if (id !== undefined) return id;
  }
  throw new Error(`no view the model was sent shows "${words}"`);
}

function collectViews(value: JsonValue | undefined, into: string[]): void {
  if (Array.isArray(value)) {
    for (const each of value) collectViews(each, into);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, inner] of Object.entries(value)) {
    if (key === "view" && typeof inner === "string") into.push(inner);
    else collectViews(inner, into);
  }
}

/**
 * Opens an instance with the kiosk registered and its test client paired, showing `screens`. With `after`, the instance
 * is another lane's, closed, opened again on what it stored, its client standing where it stood.
 */
export async function kioskLane(cleanups: (() => Promise<void>)[], world: { screens: Record<string, EnvironmentView>; on: readonly TestEnvironmentTransition[]; after?: KioskLane }): Promise<KioskLane> {
  const root = world.after?.rootDir ?? await mkdtemp(path.join(os.tmpdir(), "fluxiq-kiosk-fluxnode-"));
  const options = { rootDir: root, domainId: kioskEnvironment.id, loadEnv: false, envFiles: [], modelProvidersEnabled: false };
  if (world.after === undefined) {
    const setup = FluxIQ.create(options);
    try { await setup.setup(); } finally { await setup.close(); }
  }
  const fluxiq = FluxIQ.create(options);
  cleanups.unshift(async () => {
    await fluxiq.close();
    // The first lane on a root removes it, once every lane after it is closed.
    if (world.after === undefined) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  registerEnvironment(fluxiq, kioskEnvironment);

  const requests: AutomationStudioLlmTaskRequest[] = [];
  const current: { script: readonly KioskDecision[]; judge: unknown[]; decided: JsonObject[]; runId?: string | undefined } = { script: [], judge: [], decided: [] };
  let fluxNodes: FluxNodeService | undefined;
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "scripted", model: "scripted-kiosk" },
    estimateCostUsd: () => USAGE.estimatedCostUsd,
    runTask: async (request: AutomationStudioLlmTaskRequest) => {
      requests.push(request);
      if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
      if (request.taskKind === "loop_verification") {
        const reply = current.judge.shift();
        return (typeof reply === "function" ? (reply as (asked: AutomationStudioLlmTaskRequest) => unknown)(request) : reply) ?? judgedYes(request);
      }
      const next = current.script[current.decided.length];
      // Past the script nothing would end the run but its purse, so the program stops it, as a person would.
      if (next === undefined) {
        if (fluxNodes && current.runId) void fluxNodes.stop(KIOSK_OWNER, current.runId, { reason: "The script has no more decisions." });
        return { response: { kind: "evidence_tool_decision", summary: "Waiting.", decision: kioskComplete("Nothing more to do.") }, usage: USAGE };
      }
      const decision = typeof next === "function" ? next(request) : next;
      current.decided.push(decision);
      return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision }, usage: USAGE };
    }
  };
  fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
  fluxNodes = createFluxNodeService({ service: fluxiq.programs.automationStudio, domainId: fluxiq.activeDomainId });

  const client = createTestEnvironmentClient(kioskEnvironment, { screens: world.screens, on: world.on, clientId: "kiosk.test-client", ...(world.after ? { start: world.after.client.screen() } : {}) });
  const gateway = fluxiq.programs.clientGateway;
  const session = gateway.connect({ socket: { send: (raw) => { void client.receive(JSON.parse(raw) as { type: string; payload?: unknown }); } } });
  let message = 0;
  const send: ClientGatewayConnectionSender = async (type, payload) => {
    message += 1;
    await gateway.receive(session.sessionId, { id: `kiosk.${message}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type, payload } as ClientGatewayClientMessage);
  };
  await client.attach({ send });
  const pairing = gateway.snapshot().pairings.find((each) => each.requestedBySessionId === session.sessionId);
  if (!pairing) throw new Error("the kiosk client asked for no pairing");
  await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.owner" });

  const run: KioskLane["run"] = async (body, given = {}) => {
    const parsed = parseFluxNodeRunRequest(body);
    if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
    Object.assign(current, { script: given.script ?? [], judge: [...(given.judge ?? [])], decided: [], runId: undefined });
    const from = requests.length;
    const nodes = fluxNodes!;
    const caller = given.caller ?? KIOSK_OWNER;
    const started = await nodes.start(caller, parsed.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(`start refused: ${JSON.stringify(started.refusal)}`);
    current.runId = started.value.runId;
    given.started?.(started.value.runId);
    const guard = setTimeout(() => void nodes.stop(KIOSK_OWNER, started.value.runId, { reason: "The test's guard ran out." }), RUN_GUARD_MS);
    try {
      const events = await readToEnd(nodes, started.value.runId, given.answers, caller);
      const state = await nodes.get(caller, started.value.runId);
      if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
      const asked = requests.slice(from);
      return {
        events, result: state.value.result as FluxNodeRunResult, asked, decided: [...current.decided],
        decisions: asked.filter((request) => request.taskKind === "evidence_tool_decision" && request.metadata?.source !== "instructionAuthority"),
        judgeCalls: asked.filter((request) => request.taskKind === "loop_verification")
      };
    } finally {
      clearTimeout(guard);
    }
  };
  return { rootDir: root, fluxiq, fluxNodes, client, sessionId: session.sessionId, send, requests, run };
}

/** Every event of a run up to `ended`, answering each that waits as `answers` says. */
async function readToEnd(nodes: FluxNodeService, runId: string, answers: ((event: FluxNodeRunEvent) => FluxNodeEventAnswer | undefined) | undefined, caller: FluxNodeCaller): Promise<FluxNodeRunEvent[]> {
  const stream = await nodes.events(caller, runId, 0, new AbortController().signal);
  if (!stream.ok) throw new Error(`events refused: ${JSON.stringify(stream.refusal)}`);
  const events: FluxNodeRunEvent[] = [];
  for await (const event of stream.value) {
    events.push(event);
    const answer = answers?.(event);
    if (answer) {
      const taken = await nodes.answer(caller, runId, answer);
      if (!taken.ok) throw new Error(`answer refused: ${JSON.stringify(taken.refusal)}`);
    }
  }
  return events;
}
