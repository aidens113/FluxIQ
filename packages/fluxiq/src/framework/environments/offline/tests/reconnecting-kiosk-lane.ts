// One FluxIQ instance serving the made-up kiosk to a client that can leave and come back, with nothing standing in
// for any part of the path:
//
// - the kiosk registered through `registerEnvironment`, as a host module does;
// - Core's own client gateway behind its real WebSocket listener, on a port the machine picks;
// - the real `createEnvironmentClient` from `@fluxiq/client-gateway-websocket` over a real socket, in front of a small
//   device that shows the ticket screens and follows their rules (`../../../tests/kiosk-ticket-screens.ts`);
// - the real FluxNode API on a loopback listener, and the real `@fluxiq/sdk` client, so a test calls `fluxiq.run`;
// - a scripted model bound as the instance's provider. No live model is ever asked.
//
// The client leaves by its own socket closing (`leave`), and comes back by itself with the token the server gave it,
// under a new session, as any client does after a drop. `loseNextAnswerThenLeave` makes the socket swallow the next
// action result before it closes: the client did the act and believes it answered, and Core never hears.
//
// The engine can stop and start again (`restart`): this instance closes as a host closes one, and another opens on the
// same files and ports. The device and its client go on, and the client pairs with nobody again. How it stops:
// `orderly`, the instance first; `runs_first`, its FluxNode runs first, as `fluxiq dev` stops (`server/cli/run-dev.ts`);
// `killed`, as a process killed under its runs leaves them: the instance's files put back as they stood while the runs
// were working, so nothing the close would have saved or ended is there.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FluxIQ as FluxIQClient } from "@fluxiq/sdk";
import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { createEnvironmentClient, type EnvironmentClient, type TestEnvironmentTransition } from "../../../../../../client-gateway-websocket/src/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import { startClientGatewayWebSocketServer } from "../../../../server/client-gateway-websocket/index.ts";
import { FLUXNODE_OPEN_MODE_CALLER, fluxNodeApiHandler } from "../../../../server/fluxnode-api/index.ts";
import { judgedYes } from "../../../automation-service/service/answer-first/tests/fake-library.ts";
import { createFluxNodeService, type FluxNodeService } from "../../../automation-service/service/fluxnode/index.ts";
import { FluxIQ } from "../../../index.ts";
import { kioskComplete, type KioskDecision } from "../../../tests/kiosk-fluxnode-lane.ts";
import { registerEnvironment } from "../../index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };

/** One act the device carried out: the screen it was showing, the action, and the client's own refs. */
export type PerformedAct = { screen: string; action: string; refs: Record<string, string>; params: JsonObject };

export type ReconnectingKioskLane = {
  /** The engine as it stands: another instance after `restart`. */
  readonly fluxiq: FluxIQ;
  /** The real SDK client, connected to this instance's FluxNode API. */
  sdk: Awaited<ReturnType<typeof FluxIQClient.connect>>;
  readonly fluxNodes: FluxNodeService;
  client: EnvironmentClient;
  /** Every act the device carried out, in order. */
  performed: PerformedAct[];
  /** The screen the device shows now. */
  screen(): string;
  /** How many times the client asked to be paired. */
  pairings(): number;
  /** How many sessions of the client's the gateway has made ready so far. */
  readySessions(): number;
  /** The client's socket closes now. It comes back by itself, under a new session. */
  leave(): void;
  /** The socket sends the next action result, then closes: the act was done, Core heard so, and the client is gone. */
  leaveAfterNextAnswer(): void;
  /** The socket swallows the next action result, then closes: the act was done and its answer never arrives. */
  loseNextAnswerThenLeave(): void;
  /** The engine stops where it stands, whatever it was running, `how` the header says, and starts again; resolves once the client is back on it. */
  restart(how?: "orderly" | "runs_first" | "killed"): Promise<void>;
  /** Resolves once the client is back on a ready session that is not `sessionId`. */
  back(after: number): Promise<void>;
  /** The script for the runs that follow, and what was asked of the model since. */
  arm(script?: readonly KioskDecision[]): { asked(): AutomationStudioLlmTaskRequest[]; decided(): JsonObject[] };
  /** A run's whole result as the server holds it. */
  resultOf(runId: string): Promise<FluxNodeRunResult>;
};

type Socket = { send(data: string): void; close(code?: number, reason?: string): void };

/** Opens the instance, its listeners and its client, paired and showing `world.start ?? "list"`. */
export async function reconnectingKioskLane(cleanups: (() => Promise<void>)[], world: { screens: Record<string, EnvironmentView>; on: readonly TestEnvironmentTransition[]; start?: string }): Promise<ReconnectingKioskLane> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-kiosk-reconnect-"));
  const options = { rootDir: root, domainId: kioskEnvironment.id, loadEnv: false, envFiles: [], modelProvidersEnabled: false };
  const setup = FluxIQ.create(options);
  try { await setup.setup(); } finally { await setup.close(); }
  cleanups.push(async () => { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

  const current: { script: readonly KioskDecision[]; decided: JsonObject[]; asked: AutomationStudioLlmTaskRequest[] } = { script: [], decided: [], asked: [] };
  let ready = 0;
  /** Opens an engine on `ports` (0: the machine picks), with Core's gateway and the FluxNode API behind their real listeners. */
  const open = async (ports: { gateway: number; api: number }) => {
    const fluxiq = FluxIQ.create(options);
    registerEnvironment(fluxiq, kioskEnvironment);
    const going = { away: false };
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "scripted", model: "scripted-kiosk" },
      estimateCostUsd: () => USAGE.estimatedCostUsd,
      runTask: async (request: AutomationStudioLlmTaskRequest) => {
        // An engine that has stopped hears nothing more from the model it was asking.
        if (going.away) return await new Promise<never>(() => undefined);
        current.asked.push(request);
        if (request.metadata?.source === "instructionAuthority") return { response: { kind: "evidence_tool_decision", summary: "Read.", decision: { kind: "complete", result: { instructed: [] } } }, usage: USAGE };
        if (request.taskKind === "loop_verification") return judgedYes(request);
        const next = current.script[current.decided.length];
        // Past the script the run ends by its purse, which every run here is given.
        if (next === undefined) return { response: { kind: "evidence_tool_decision", summary: "Waiting.", decision: kioskComplete("Nothing more to do.") }, usage: USAGE };
        const decision = typeof next === "function" ? next(request) : next;
        if (going.away) return await new Promise<never>(() => undefined);
        current.decided.push(decision);
        return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision }, usage: USAGE };
      }
    };
    fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
    const fluxNodes = createFluxNodeService({ service: fluxiq.programs.automationStudio, domainId: fluxiq.activeDomainId });
    const gateway = fluxiq.programs.clientGateway;
    gateway.onEvent((event) => { if (event.type === "session.ready") ready += 1; });
    const listener = startClientGatewayWebSocketServer({ gateway, port: ports.gateway });
    await new Promise<void>((resolve) => (listener.server.listening ? resolve() : listener.server.once("listening", () => resolve())));
    const api = createServer(fluxNodeApiHandler(fluxNodes));
    await new Promise<void>((resolve) => api.listen(ports.api, "127.0.0.1", resolve));
    return {
      fluxiq, fluxNodes, gateway,
      ports: { gateway: (listener.server.address() as AddressInfo).port, api: (api.address() as AddressInfo).port },
      close: async (runsFirst = false) => {
        going.away = true;
        if (runsFirst) await fluxNodes.close?.();
        await listener.close();
        api.closeAllConnections();
        await new Promise<void>((resolve, reject) => api.close((error) => (error ? reject(error) : resolve())));
        await fluxiq.close();
        await fluxNodes.close?.();
      }
    };
  };
  let engine = await open({ gateway: 0, api: 0 });
  cleanups.unshift(async () => { await engine.close(); });

  // The device: one screen at a time, moved by the rules.
  let showing = world.start ?? "list";
  const performed: PerformedAct[] = [];
  const sockets: Socket[] = [];
  let pairings = 0;
  let loseNext = false;
  let leaveNext = false;
  class TrackedSocket extends WebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
    override send(data: string): void {
      if (loseNext && typeof data === "string" && data.includes("\"client.action_result\"")) {
        loseNext = false;
        this.close();
        return;
      }
      super.send(data);
      if (leaveNext && typeof data === "string" && data.includes("\"client.action_result\"")) {
        leaveNext = false;
        this.close();
      }
    }
  }
  const errors: string[] = [];
  const client = createEnvironmentClient(kioskEnvironment, {
    connection: { url: `ws://127.0.0.1:${engine.ports.gateway}/client` },
    clientId: "kiosk.reconnecting-client",
    capture: () => world.screens[showing]!,
    perform: (action, refs, params) => {
      const rule = world.on.find((each) => each.action === action && (each.from === undefined || each.from === showing) && (each.target === undefined || Object.values(refs).includes(each.target)) && (each.params === undefined || JSON.stringify(each.params) === JSON.stringify(params)));
      performed.push({ screen: showing, action, refs: { ...refs }, params });
      if (rule?.data !== undefined) return { data: rule.data };
      if (rule === undefined || rule.to === undefined) return { status: "failed", acted: false, error: "The kiosk has nothing to do for that." };
      showing = rule.to;
      return { view: world.screens[showing]! };
    },
    onPairing: (referenceCode) => {
      pairings += 1;
      const pairing = engine.gateway.snapshot().pairings.find((each) => (each.referenceCode ?? each.pairingCode) === referenceCode);
      if (pairing) void engine.gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.owner" });
    },
    onError: (message) => errors.push(message),
    WebSocketImpl: TrackedSocket as unknown as NonNullable<Parameters<typeof createEnvironmentClient>[1]["WebSocketImpl"]>
  });
  cleanups.unshift(async () => { await client.stop(); });
  await client.start();
  const back = async (after: number): Promise<void> => {
    const until = Date.now() + 30_000;
    while (ready <= after || !engine.gateway.snapshot().sessions.some((session) => session.status === "ready")) {
      if (Date.now() > until) throw new Error(`the kiosk client did not come back: ${errors.join("; ") || "no error said"}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await back(0);

  const home = await mkdtemp(path.join(os.tmpdir(), "fluxiq-kiosk-reconnect-home-"));
  cleanups.push(async () => { await rm(home, { recursive: true, force: true }); });
  const sdk = await FluxIQClient.connect({ url: `http://127.0.0.1:${engine.ports.api}`, env: { FLUXIQ_CONFIG_DIR: home }, cwd: home });

  return {
    get fluxiq() { return engine.fluxiq; },
    get fluxNodes() { return engine.fluxNodes; },
    sdk, client, performed,
    screen: () => showing,
    pairings: () => pairings,
    readySessions: () => ready,
    leave: () => { sockets.at(-1)?.close(); },
    leaveAfterNextAnswer: () => { leaveNext = true; },
    loseNextAnswerThenLeave: () => { loseNext = true; },
    restart: async (how = "orderly") => {
      const after = ready;
      // Killed: every file the instance keeps, as it stood while its runs worked, is what the next one opens on.
      const stood = how === "killed" ? await mkdtemp(path.join(os.tmpdir(), "fluxiq-kiosk-killed-")) : undefined;
      // A database's shared-memory index is left out, as a crash leaves it to be rebuilt from its log on the next open.
      if (stood !== undefined) await cp(root, stood, { recursive: true, filter: (from) => !from.endsWith("-shm") });
      await engine.close(how === "runs_first");
      if (stood !== undefined) {
        await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
        await cp(stood, root, { recursive: true });
        await heldByEnded(root);
        await rm(stood, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      }
      engine = await open(engine.ports);
      await back(after);
    },
    back,
    arm: (script = []) => {
      Object.assign(current, { script, decided: [], asked: [] });
      const { asked, decided } = current;
      return { asked: () => [...asked], decided: () => [...decided] };
    },
    resultOf: async (runId) => {
      const state = await engine.fluxNodes.get(FLUXNODE_OPEN_MODE_CALLER, runId);
      if (!state.ok || !state.value.result) throw new Error(`the run ${runId} has no result`);
      return state.value.result as FluxNodeRunResult;
    }
  };
}

/** A killed engine's process is gone: every claim it held now names a process that has ended. */
async function heldByEnded(root: string): Promise<void> {
  const ended = spawnSync(process.execPath, ["--version"]).pid;
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith(".owner")) continue;
    const file = path.join(root, name);
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")) as JsonObject, pid: ended }), "utf8");
  }
}
