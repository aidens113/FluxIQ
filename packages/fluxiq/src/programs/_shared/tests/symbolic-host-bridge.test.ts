// @fluxiq-test-group real-sql
// Tests for `symbolic-host-bridge.ts` verifying:
// 1. Auto-discovery precedence for `global-model.fxkm` and `env-*.fxkm` packs.
// 2. End-to-end live symbolic execution over real `ClientGatewayService` +
//    `ClientGatewayRuntimeTransport` socket messages (`client.state_update`,
//    `server.execute_action`, `client.action_result`) with real `.fxkm` packs
//    and real offline verification, followed by remapped-ref replay with 0 model calls.
// 3. `createGlobalProgramRuntime` wiring and clean shutdown via `detach()` / `settled()`.

import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePack,
  type KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  parseFluxNodeRunEvent,
  parseFluxNodeRunResult,
  parseFluxNodeSpec,
  type FluxNodeRunEvent,
  type FluxNodeRunResult,
  type FluxNodeSpecInput
} from "@fluxiq/contracts/fluxnode";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayClientMessage,
  type ClientGatewayServerMessage
} from "../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../framework/automation-service/service.ts";
import {
  createFluxNodeService,
  createMemoryFluxNodeRunStore,
  type FluxNodeCaller,
  type FluxNodeService
} from "../../../framework/automation-service/service/fluxnode/index.ts";
import type { FluxNodeSymbolicEngineLog } from "../../../framework/automation-service/service/fluxnode/symbolic/index.ts";
import { writeKnowledgePackToModelDb } from "../../../framework/persistence/automation/connections/model-db/index.ts";
import { AutomationStudioRuntimeBundles } from "../../../runtime/automation-runtimes/index.ts";
import { ClientGatewayRuntimeTransport, RuntimeService } from "../../../runtime/index.ts";
import {
  SyntheticWorld,
  createCatalogStoreABenchmark
} from "../../../runtime/connections/benchmarks/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import { FluxIQ } from "../../../framework/index.ts";
import { registerEnvironment } from "../../../framework/environments/index.ts";
import { createGlobalProgramSymbolicHost, discoverSymbolicModelPaths } from "../symbolic-host-bridge.ts";

vi.setConfig({ testTimeout: 120_000 });

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = path.resolve(THIS_DIR, "../../../../../../.fluxiq/models/global-model.fxkm");
const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function buildCatalogL2Pack(): KnowledgePack {
  const base = buildSharedBenchmarkDomainPack();
  const payload: KnowledgePackDigestInput = {
    schemaVersion: base.schemaVersion,
    id: base.id,
    version: base.version,
    name: base.name,
    description: base.description,
    layer: base.layer,
    dependsOn: base.dependsOn,
    facts: [
      ...base.facts,
      {
        id: "l2.fact.alias.commit_order",
        predicate: "action_alias",
        args: [lit("commit_order"), lit("purchase")],
        layer: "l2_environment",
        evidenceGrade: "observed_fact"
      },
      {
        id: "l2.fact.risk.purchase",
        predicate: "action_risk",
        args: [lit("purchase"), lit("lasting"), lit("Irreversible transaction"), lit(true)],
        layer: "l2_environment",
        evidenceGrade: "observed_fact"
      }
    ],
    lexicon: [
      ...base.lexicon,
      {
        id: "l2.lex.order-now",
        concept: "add_to_cart",
        surfaceForms: ["order now", "add to basket", "add to bag", "add to cart"],
        polarity: "positive",
        partOfSpeech: "phrase",
        layer: "l2_environment",
        evidenceGrade: "observed_fact",
        matchWeight: 1,
        source: "symbolic-host-bridge-test"
      },
      {
        id: "l2.lex.available-today",
        concept: "available",
        surfaceForms: ["in stock", "available today", "available"],
        polarity: "positive",
        partOfSpeech: "phrase",
        layer: "l2_environment",
        evidenceGrade: "observed_fact",
        matchWeight: 1,
        source: "symbolic-host-bridge-test"
      }
    ],
    rules: base.rules
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

const catalogGoal: GoalSpec = {
  id: "bridge-purchase-cheapest-drinkware",
  kind: "achieve_facts",
  facts: [whenClause(atom("workflow_status", lit("completed")))],
  constraints: [{ field: "available", operator: "eq", value: lit(true) }],
  select: { targetVar: "item", orderBy: "price", direction: "asc" }
};

function makeCatalogSpec(over: Partial<FluxNodeSpecInput> = {}) {
  const parsed = parseFluxNodeSpec({
    name: "shop.bridge-buy-cheapest",
    runtime: "catalog",
    goal: "Buy the cheapest available drinkware item.",
    goalSpec: catalogGoal,
    start: "catalog://home",
    scope: { acts: ["money"] },
    hasCheck: false,
    options: { reasoner: "symbolic", offlineEngine: true, recordings: true },
    ...over
  });
  if (!parsed.ok) throw new Error(`Invalid test spec: ${JSON.stringify(parsed.issues)}`);
  return parsed.value;
}

function remapViewRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNode = (node: EnvironmentNode): EnvironmentNode => ({
    ...node,
    ref: `${prefix}:${node.ref}`,
    ...(node.children !== undefined ? { children: node.children.map(remapNode) } : {})
  });
  return { ...view, nodes: view.nodes.map(remapNode) };
}

function clientMessage<TType extends ClientGatewayClientMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
): Extract<ClientGatewayClientMessage, { type: TType }> {
  return {
    id: `msg.${Math.random().toString(36).slice(2)}`,
    type,
    protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
    timestamp: Date.now(),
    payload
  } as Extract<ClientGatewayClientMessage, { type: TType }>;
}

async function readRunToEnd(
  fluxNodes: FluxNodeService,
  runId: string
): Promise<{ events: FluxNodeRunEvent[]; result: FluxNodeRunResult }> {
  const stream = await fluxNodes.events(OWNER, runId, 0, new AbortController().signal);
  expect(stream.ok).toBe(true);
  if (!stream.ok) throw new Error(stream.refusal.message);

  const events: FluxNodeRunEvent[] = [];
  for await (const event of stream.value) {
    expect(parseFluxNodeRunEvent(event), JSON.stringify(event)).toMatchObject({ ok: true });
    events.push(event);
  }
  const state = await fluxNodes.get(OWNER, runId);
  expect(state.ok).toBe(true);
  if (!state.ok || !state.value.result) throw new Error("Expected terminal run result.");
  expect(parseFluxNodeRunResult(state.value.result).ok).toBe(true);
  return { events, result: state.value.result };
}

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  return dir;
}

describe("discoverSymbolicModelPaths", () => {
  it("resolves globalPath precedence and auto-discovers deduplicated env-*.fxkm packs", async () => {
    const hostRoot = await makeTempDir("fluxiq-sym-host-");
    const coreRoot = await makeTempDir("fluxiq-sym-core-");
    const explicitGlobal = path.join(hostRoot, "override-global.fxkm");
    const hostModelsDir = path.join(hostRoot, ".fluxiq", "models");
    const coreModelsDir = path.join(coreRoot, ".fluxiq", "models");
    await mkdir(hostModelsDir, { recursive: true });
    await mkdir(coreModelsDir, { recursive: true });

    const hostGlobal = path.join(hostModelsDir, "global-model.fxkm");
    const coreGlobal = path.join(coreModelsDir, "global-model.fxkm");
    const envAlpha = path.join(hostModelsDir, "env-alpha.fxkm");
    const envBeta = path.join(hostModelsDir, "env-beta.fxkm");
    const envExplicit = path.join(hostRoot, "custom-env.fxkm");
    await writeFile(explicitGlobal, "g0");
    await writeFile(hostGlobal, "g1");
    await writeFile(coreGlobal, "g2");
    await writeFile(envAlpha, "e1");
    await writeFile(envBeta, "e2");
    await writeFile(envExplicit, "e3");
    await writeFile(path.join(hostModelsDir, "notes.txt"), "ignore");

    // 1. Explicit env var wins over host root and core root.
    expect(
      discoverSymbolicModelPaths({
        paths: { root: hostRoot, fluxiq: path.join(hostRoot, ".fluxiq") },
        coreRepoRoot: coreRoot,
        env: {
          FLUXIQ_GLOBAL_MODEL_FXKM: explicitGlobal,
          FLUXIQ_ENV_MODEL_FXKM: `${envExplicit}${path.delimiter}${envAlpha}`
        }
      })
    ).toEqual({
      globalPath: explicitGlobal,
      envPaths: [envExplicit, envAlpha, envBeta]
    });

    // 2. Host root beats core root fallback when env var is unset.
    expect(
      discoverSymbolicModelPaths({
        paths: { root: hostRoot, fluxiq: path.join(hostRoot, ".fluxiq") },
        coreRepoRoot: coreRoot,
        env: {}
      })
    ).toEqual({
      globalPath: hostGlobal,
      envPaths: [envAlpha, envBeta]
    });

    // 3. Core root fallback when host root lacks global-model.fxkm.
    const emptyHostRoot = await makeTempDir("fluxiq-sym-empty-host-");
    expect(
      discoverSymbolicModelPaths({
        paths: { root: emptyHostRoot, fluxiq: path.join(emptyHostRoot, ".fluxiq") },
        coreRepoRoot: coreRoot,
        env: {}
      })
    ).toEqual({
      globalPath: coreGlobal
    });

    // 4. Returns undefined when no global pack exists anywhere.
    const emptyCoreRoot = await makeTempDir("fluxiq-sym-empty-core-");
    expect(
      discoverSymbolicModelPaths({
        paths: { root: emptyHostRoot, fluxiq: path.join(emptyHostRoot, ".fluxiq") },
        coreRepoRoot: emptyCoreRoot,
        env: {}
      })
    ).toBeUndefined();
  });
});

describe("createGlobalProgramSymbolicHost live gateway bridge", () => {
  it("drives a real paired client session through ClientGatewayRuntimeTransport and replays on remapped refs with 0 LLM calls", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const hostRoot = await makeTempDir("fluxiq-sym-live-");
    const modelsDir = path.join(hostRoot, ".fluxiq", "models");
    await mkdir(modelsDir, { recursive: true });
    await writeKnowledgePackToModelDb({
      filePath: path.join(modelsDir, "env-catalog.fxkm"),
      pack: buildCatalogL2Pack()
    });

    const scenario = createCatalogStoreABenchmark();
    let world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let refPrefix = "session1";
    const receivedCommands: Array<{ actionType: string; lasting: boolean; targetRef?: string }> = [];
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const clientGateway = new ClientGatewayService({ commandTimeoutMs: 5_000 });
    const runtime = new RuntimeService();
    const transport = new ClientGatewayRuntimeTransport({ gateway: clientGateway });
    runtime.registerTransport(transport);

    const runtimeBundles = new AutomationStudioRuntimeBundles();
    runtimeBundles.register({
      runtime: "catalog",
      domainId: scenario.environment.id,
      environment: scenario.environment
    });

    const symbolicHost = createGlobalProgramSymbolicHost({
      paths: { root: hostRoot, fluxiq: path.join(hostRoot, ".fluxiq"), domainId: scenario.environment.id },
      clientGateway,
      transport,
      runtimeBundles,
      fluxNodeEnvironments: {
        environmentOf: (rt) => runtimeBundles.forRuntime(rt)?.environment,
        viewOf: (rt) => runtimeBundles.forRuntime(rt)?.latestView?.()
      },
      env: { FLUXIQ_GLOBAL_MODEL_FXKM: GLOBAL_FXKM_PATH },
      onEngineLog: (entry) => logs.push(entry)
    });
    expect(symbolicHost).toBeDefined();

    const dataDir = await makeTempDir("fluxiq-sym-svc-");
    const llmProviderResolver = vi.fn(() => {
      throw new Error("LLM provider resolver must never run in symbolic mode.");
    });
    const service = new AutomationStudioService({ dataDir, llmProviderResolver });
    const fluxNodes = createFluxNodeService({
      service,
      domainId: scenario.environment.id,
      clientGateway,
      runtimes: runtimeBundles,
      symbolic: symbolicHost,
      runStore: createMemoryFluxNodeRunStore()
    });

    cleanups.push(async () => {
      await fluxNodes.close?.();
      await symbolicHost?.close();
      await clientGateway.close();
      await service.close();
    });

    const unmapRef = (rawRef: string): string => {
      const prefix = `${refPrefix}:`;
      return rawRef.startsWith(prefix) ? rawRef.slice(prefix.length) : rawRef;
    };

    // Pair a real client session over the gateway socket protocol.
    let sessionId = "";
    const session = clientGateway.connect({
      socket: {
        send: (raw) => {
          const msg = JSON.parse(raw) as ClientGatewayServerMessage;
          if (msg.type !== "server.execute_action") return;
          const cmd = msg.payload;
          const rawTargetRef = typeof cmd.target?.ref === "string" ? cmd.target.ref : undefined;
          receivedCommands.push({
            actionType: cmd.actionType,
            lasting: cmd.lasting,
            ...(rawTargetRef !== undefined ? { targetRef: rawTargetRef } : {})
          });
          const prefix = `${scenario.environment.id}.`;
          const bareAction = cmd.actionType.startsWith(prefix) ? cmd.actionType.slice(prefix.length) : cmd.actionType;
          const params: JsonObject = { ...(cmd.parameters ?? {}) };
          if (typeof params.target === "string") params.target = unmapRef(params.target);
          const result = world.execute(bareAction, params);
          const nextView = result.view !== undefined ? remapViewRefs(result.view, refPrefix) : undefined;
          void clientGateway.receive(
            sessionId,
            clientMessage("client.action_result", {
              commandId: cmd.commandId,
              status: result.ok ? "succeeded" : "failed",
              payload: {
                ...(nextView !== undefined ? { view: nextView as unknown as JsonObject } : {}),
                ...(result.data !== undefined ? { data: result.data } : {})
              },
              ...(result.error !== undefined ? { error: result.error } : {})
            })
          );
        }
      }
    });
    sessionId = session.sessionId;

    await clientGateway.receive(
      sessionId,
      clientMessage("client.hello", {
        clientId: "client.catalog.live",
        clientType: "custom",
        name: "Catalog Live Client",
        capabilities: [
          {
            id: `${scenario.environment.id}.actions`,
            kind: "action",
            actionTypes: Object.keys(scenario.environment.actions).map((name) => `${scenario.environment.id}.${name}`),
            metadata: { domainId: scenario.environment.id }
          }
        ],
        metadata: { domainId: scenario.environment.id }
      })
    );
    const pairingCode =
      clientGateway.snapshot().pairings.find((p) => p.requestedBySessionId === sessionId)?.pairingCode ?? "";
    await clientGateway.approvePairing(pairingCode, { approvedByUserId: "user.operator" });

    // Push initial EnvironmentView through the real `client.state_update` channel.
    await clientGateway.receive(
      sessionId,
      clientMessage("client.state_update", {
        metadata: { domainId: scenario.environment.id, inputId: `${scenario.environment.id}.view` },
        state: { view: remapViewRefs(world.currentView(), refPrefix) as unknown as JsonObject }
      })
    );

    const spec = makeCatalogSpec();
    expect(await fluxNodes.register(OWNER, { spec })).toMatchObject({ ok: true, value: { created: true } });

    // Attempt 1: Explore live over gateway socket -> real offline verification -> persist compiled Flow.
    const started1 = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started1.ok).toBe(true);
    if (!started1.ok) throw new Error(started1.refusal.message);
    const run1 = await readRunToEnd(fluxNodes, started1.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(run1.result.status, JSON.stringify(run1.result)).toBe("achieved");
    expect(run1.result.path).toBe("explored");
    expect(run1.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(run1.result.offline).toMatchObject({ ran: true, passed: 3, failed: 0 });
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(receivedCommands).toEqual([
      expect.objectContaining({ actionType: `${scenario.environment.id}.activate`, lasting: false }),
      expect.objectContaining({ actionType: `${scenario.environment.id}.activate`, lasting: false }),
      expect.objectContaining({ actionType: `${scenario.environment.id}.commit_order`, lasting: true })
    ]);
    expect(receivedCommands.every((cmd) => cmd.targetRef?.startsWith("session1:"))).toBe(true);
    expect(logs.some((entry) => entry.event === "engine_selected" && entry.engine === "rust_fxkm")).toBe(true);
    expect(logs.some((entry) => entry.event === "verify_offline" && entry.ok === true)).toBe(true);

    // Attempt 2: Fresh world + remapped client refs via a new `client.state_update` -> compiled Flow replay!
    receivedCommands.length = 0;
    logs.length = 0;
    world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    refPrefix = "session2";
    await clientGateway.receive(
      sessionId,
      clientMessage("client.state_update", {
        metadata: { domainId: scenario.environment.id, inputId: `${scenario.environment.id}.view` },
        state: { view: remapViewRefs(world.currentView(), refPrefix) as unknown as JsonObject }
      })
    );

    const started2 = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started2.ok).toBe(true);
    if (!started2.ok) throw new Error(started2.refusal.message);
    const run2 = await readRunToEnd(fluxNodes, started2.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(run2.result.status).toBe("achieved");
    expect(run2.result.path).toBe("replayed");
    expect(run2.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(receivedCommands.every((cmd) => cmd.targetRef?.startsWith("session2:"))).toBe(true);
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "engine_selected",
        engine: "compiled_flow_replay",
        stepsExecuted: 3,
        reasoningDecisions: 0
      })
    );
  });

  it("wires symbolic host into FluxIQ/createGlobalProgramRuntime and closes cleanly on close()", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const root = await makeTempDir("fluxiq-sym-rt-");
    const packDir = await makeTempDir("fluxiq-sym-rt-pack-");
    const scenario = createCatalogStoreABenchmark();
    const envPackPath = path.join(packDir, "env-catalog.fxkm");
    await writeKnowledgePackToModelDb({
      filePath: envPackPath,
      pack: buildCatalogL2Pack()
    });

    const previousEnvModel = process.env.FLUXIQ_ENV_MODEL_FXKM;
    process.env.FLUXIQ_ENV_MODEL_FXKM = envPackPath;
    let fluxiq: FluxIQ;
    try {
      fluxiq = FluxIQ.create({
        rootDir: root,
        domainId: scenario.environment.id,
        modelProvidersEnabled: false,
        loadEnv: false
      });
    } finally {
      if (previousEnvModel === undefined) delete process.env.FLUXIQ_ENV_MODEL_FXKM;
      else process.env.FLUXIQ_ENV_MODEL_FXKM = previousEnvModel;
    }
    await fluxiq.setup();
    registerEnvironment(fluxiq, scenario.environment);
    cleanups.push(async () => {
      await fluxiq.close();
    });

    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let sessionId = "";
    const session = fluxiq.programs.clientGateway.connect({
      socket: {
        send: (raw) => {
          const msg = JSON.parse(raw) as ClientGatewayServerMessage;
          if (msg.type !== "server.execute_action") return;
          const cmd = msg.payload;
          const prefix = `${scenario.environment.id}.`;
          const bareAction = cmd.actionType.startsWith(prefix) ? cmd.actionType.slice(prefix.length) : cmd.actionType;
          const result = world.execute(bareAction, { ...(cmd.parameters ?? {}) });
          void fluxiq.programs.clientGateway.receive(
            sessionId,
            clientMessage("client.action_result", {
              commandId: cmd.commandId,
              status: result.ok ? "succeeded" : "failed",
              payload: {
                ...(result.view !== undefined ? { view: result.view as unknown as JsonObject } : {}),
                ...(result.data !== undefined ? { data: result.data } : {})
              },
              ...(result.error !== undefined ? { error: result.error } : {})
            })
          );
        }
      }
    });
    sessionId = session.sessionId;
    await fluxiq.programs.clientGateway.receive(
      sessionId,
      clientMessage("client.hello", {
        clientId: "client.fluxiq.live",
        clientType: "custom",
        name: "FluxIQ Live Client",
        capabilities: [
          {
            id: `${scenario.environment.id}.actions`,
            kind: "action",
            actionTypes: Object.keys(scenario.environment.actions).map((name) => `${scenario.environment.id}.${name}`),
            metadata: { domainId: scenario.environment.id }
          }
        ],
        metadata: { domainId: scenario.environment.id }
      })
    );
    const pairingCode =
      fluxiq.programs.clientGateway.snapshot().pairings.find((p) => p.requestedBySessionId === sessionId)?.pairingCode ?? "";
    await fluxiq.programs.clientGateway.approvePairing(pairingCode, { approvedByUserId: "user.operator" });
    await fluxiq.programs.clientGateway.receive(
      sessionId,
      clientMessage("client.state_update", {
        metadata: { domainId: scenario.environment.id, inputId: `${scenario.environment.id}.view` },
        state: { view: world.currentView() as unknown as JsonObject }
      })
    );

    const spec = makeCatalogSpec({ name: "shop.runtime-wiring-probe", runtime: scenario.environment.runtime });
    expect(await fluxiq.programs.fluxNodes.register(OWNER, { spec })).toMatchObject({ ok: true });
    const started = await fluxiq.programs.fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);
    const ended = await readRunToEnd(fluxiq.programs.fluxNodes, started.value.runId);

    expect(ended.result.status, JSON.stringify(ended.result)).toBe("achieved");
    expect(ended.result.path).toBe("explored");
    expect(ended.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(ended.result.offline).toMatchObject({ ran: true, passed: 3, failed: 0 });
    expect(world.currentScreen()).toBe("order_confirmed");

    await fluxiq.close();
  });
});
