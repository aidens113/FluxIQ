// @fluxiq-test-group real-sql
// Full production `createFluxNodeService` lifecycle tests for `reasoner: "symbolic"`
// mounted against the live `.fluxiq/models/global-model.fxkm` + compiled L2 `.fxkm` pack:
// - Attempt 1: register -> start -> Rust `FxkmRuntimeSession` exploration -> real
//   `compileSymbolicTraceToFlow` -> real `verifyCompiledFlowOffline` -> persist Flow
//   (`status: "achieved"`, `path: "explored"`, `cost.calls === 0`, zero LLM calls).
// - Attempt 2: start again with remapped client refs -> real `replayCompiledSymbolicFlow`
//   (`status: "achieved"`, `path: "replayed"`, `reasoningDecisions === 0`, zero LLM calls).
// - Lasting-action permission pause (`waiting_for_person`) on both explore and replay.
// - Strict secret, `showToModel: false`, and client `ref` isolation on Rust wire bytes.
// - Fail-closed `offline_engine_failed` when a tampered recording fails `verifyCompiledFlowOffline`.
// - Transparent fallback to TS `decideNextSymbolicStep` when a goal is outside Rust parity.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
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
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNode,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  parseFluxNodeRunEvent,
  parseFluxNodeRunResult,
  parseFluxNodeSpec,
  type FluxNodeRunEvent,
  type FluxNodeRunResult,
  type FluxNodeSpecInput
} from "@fluxiq/contracts/fluxnode";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  compileKnowledgeBase,
  type SymbolicFluxNodeTraceRecording
} from "../../../../../../runtime/connections/index.ts";
import {
  SyntheticWorld,
  createCatalogStoreABenchmark
} from "../../../../../../runtime/connections/benchmarks/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import { automationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { writeKnowledgePackToModelDb } from "../../../../../persistence/automation/connections/model-db/index.ts";
import { AutomationStudioService } from "../../../../service.ts";
import {
  createFluxNodeService,
  createMemoryFluxNodeRunStore,
  type FluxNodeCaller,
  type FluxNodeService
} from "../../index.ts";
import {
  createFluxNodeSymbolicHost,
  createMemorySymbolicCompiledFlowStore,
  type FluxNodeSymbolicEngineLog,
  type FluxNodeSymbolicHost
} from "../index.ts";

vi.setConfig({ testTimeout: 120_000 });

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = path.resolve(
  THIS_DIR,
  "../../../../../../../../../.fluxiq/models/global-model.fxkm"
);
const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const RAW_SECRET = "sym_prod_secret_do_not_leak_44821";
const HIDDEN_ATTR = "internal_match_only_do_not_encode_77319";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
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
        source: "fluxnode-service-symbolic-test"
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
        source: "fluxnode-service-symbolic-test"
      }
    ],
    rules: base.rules
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

const catalogGoal: GoalSpec = {
  id: "purchase-cheapest-available-drinkware",
  kind: "achieve_facts",
  facts: [whenClause(atom("workflow_status", lit("completed")))],
  constraints: [{ field: "available", operator: "eq", value: lit(true) }],
  select: { targetVar: "item", orderBy: "price", direction: "asc" }
};

function makeCatalogSpec(over: Partial<FluxNodeSpecInput> = {}) {
  const parsed = parseFluxNodeSpec({
    name: "shop.buy-cheapest-live",
    runtime: "catalog",
    goal: "Buy the cheapest available drinkware item.",
    goalSpec: catalogGoal,
    start: "catalog://home",
    scope: { acts: ["money"] },
    hasCheck: false,
    options: { reasoner: "symbolic", offlineEngine: true, recordings: true },
    ...over
  });
  if (!parsed.ok) {
    throw new Error(`Invalid test spec: ${JSON.stringify(parsed.issues)}`);
  }
  return parsed.value;
}

function remapViewRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNode = (node: EnvironmentNode): EnvironmentNode => ({
    ...node,
    ref: `${prefix}:${node.ref}`,
    ...(node.children !== undefined ? { children: node.children.map(remapNode) } : {})
  });
  return {
    ...view,
    nodes: view.nodes.map(remapNode)
  };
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
  expect(events.map((e) => e.seq)).toEqual(events.map((_e, idx) => idx + 1));
  expect(events.at(-1)?.type).toBe("ended");

  const state = await fluxNodes.get(OWNER, runId);
  expect(state.ok).toBe(true);
  if (!state.ok || !state.value.result) {
    throw new Error("Expected terminal run result after ended event.");
  }
  const parsedResult = parseFluxNodeRunResult(state.value.result);
  expect(parsedResult.ok, JSON.stringify(parsedResult)).toBe(true);
  return { events, result: state.value.result };
}

async function createServiceFixture(given: {
  domainId: string;
  host: FluxNodeSymbolicHost;
}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "fluxiq-fn-symbolic-svc-"));
  const llmProviderResolver = vi.fn(() => {
    throw new Error("LLM provider resolver must never be invoked for symbolic runs.");
  });
  const service = new AutomationStudioService({ dataDir, llmProviderResolver });
  const fluxNodes = createFluxNodeService({
    service,
    domainId: given.domainId,
    symbolic: given.host,
    runStore: createMemoryFluxNodeRunStore()
  });
  cleanups.push(async () => {
    await fluxNodes.close?.();
    await given.host.close();
    await service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  return { dataDir, service, fluxNodes, llmProviderResolver };
}

async function writeCatalogL2Fxkm(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "fluxiq-fn-symbolic-l2-"));
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  const l2Path = path.join(dir, "catalog-l2.fxkm");
  await writeKnowledgePackToModelDb({ filePath: l2Path, pack: buildCatalogL2Pack() });
  return l2Path;
}

describe("createFluxNodeService with reasoner: 'symbolic' end-to-end", () => {
  it("explores via live Rust FxkmRuntimeSession, passes real offline verification, persists Flow, and replays Attempt 2 on remapped refs with 0 reasoning decisions & 0 LLM calls", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const l2Path = await writeCatalogL2Fxkm();
    const scenario = createCatalogStoreABenchmark();
    let world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let refPrefix = "attempt1";
    const dispatchedActions: string[] = [];
    const logs: FluxNodeSymbolicEngineLog[] = [];
    const flowStore = createMemorySymbolicCompiledFlowStore();

    const remapForSession = (ref: string): string => {
      const prefix = `${refPrefix}:`;
      return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
    };

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      flowStore,
      onEngineLog: (entry) => logs.push(entry),
      onLastingPermission: () => ({ allowed: true }),
      resolveEnvironment: () => ({
        environment: scenario.environment,
        getView: () => remapViewRefs(world.currentView(), refPrefix),
        dispatch: (req) => {
          dispatchedActions.push(req.action);
          const unmappedParams =
            typeof req.params.target === "string"
              ? { ...req.params, target: remapForSession(req.params.target) }
              : req.params;
          const result = world.execute(req.action, unmappedParams);
          return {
            ...result,
            ...(result.view !== undefined ? { view: remapViewRefs(result.view, refPrefix) } : {})
          };
        }
      })
    });

    const { fluxNodes, llmProviderResolver } = await createServiceFixture({
      domainId: "catalog",
      host
    });
    const spec = makeCatalogSpec();
    const registered = await fluxNodes.register(OWNER, { spec });
    expect(registered).toMatchObject({ ok: true, value: { name: spec.name, created: true } });

    // Attempt 1: Explore via sub-1ms Rust FxkmRuntimeSession -> compile -> real verifyCompiledFlowOffline -> persist.
    const started1 = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started1.ok).toBe(true);
    if (!started1.ok) throw new Error(started1.refusal.message);
    const run1 = await readRunToEnd(fluxNodes, started1.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(run1.result.status).toBe("achieved");
    expect(run1.result.path).toBe("explored");
    expect(run1.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(run1.result.offline).toMatchObject({
      ran: true,
      verdict: "Every recording passed.",
      passed: 3,
      failed: 0,
      notCovered: 0
    });
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(world.currentState().orderCommitted).toBe(true);
    expect(logs.some((entry) => entry.event === "engine_selected" && entry.engine === "rust_fxkm")).toBe(true);
    expect(logs.some((entry) => entry.event === "verify_offline" && entry.ok === true)).toBe(true);
    expect(run1.events.some((event) => event.type === "offline" && event.phase === "ended")).toBe(true);

    const savedFlow = await flowStore.get({
      flowId: run1.result.flowId,
      environmentId: scenario.environment.id,
      goalId: catalogGoal.id!
    });
    expect(savedFlow).toBeDefined();
    expect(savedFlow?.steps).toHaveLength(3);
    expect(savedFlow?.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(savedFlow?.steps.at(-1)?.action).toBe("commit_order");
    expect(savedFlow?.steps.at(-1)?.safety).toBe("lasting");

    // Attempt 2: Fresh world with completely remapped client refs -> real replayCompiledSymbolicFlow!
    logs.length = 0;
    dispatchedActions.length = 0;
    world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    refPrefix = "attempt2_remapped";

    const started2 = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started2.ok).toBe(true);
    if (!started2.ok) throw new Error(started2.refusal.message);
    const run2 = await readRunToEnd(fluxNodes, started2.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(run2.result.status).toBe("achieved");
    expect(run2.result.path).toBe("replayed");
    expect(run2.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(run2.result.offline?.ran).toBe(false);
    expect(run2.result.offline?.note).toContain("Saved replay succeeded cleanly");
    expect(dispatchedActions).toEqual(["activate", "activate", "commit_order"]);
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(world.currentState().orderCommitted).toBe(true);
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "engine_selected",
        engine: "compiled_flow_replay",
        stepsExecuted: 3,
        reasoningDecisions: 0
      })
    );
    expect(logs.some((entry) => entry.engine === "rust_fxkm")).toBe(false);

    // Confirm Attempt 2 also refuses to bypass lasting permission if run under scope.acts: [].
    const restrictedSpec = makeCatalogSpec({ name: "shop.buy-cheapest-restricted", scope: { acts: [] } });
    const regRestricted = await fluxNodes.register(OWNER, { spec: restrictedSpec });
    expect(regRestricted.ok).toBe(true);
    world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    dispatchedActions.length = 0;

    const pausedStart = await fluxNodes.start(OWNER, { name: restrictedSpec.name, inputs: {} });
    expect(pausedStart.ok).toBe(true);
    if (!pausedStart.ok) throw new Error(pausedStart.refusal.message);
    const pausedRun = await readRunToEnd(fluxNodes, pausedStart.value.runId);

    expect(pausedRun.result.status).toBe("waiting_for_person");
    expect(pausedRun.result.waitingReason).toBe("person");
    expect(pausedRun.result.resumeHandle).toBeDefined();
    expect(pausedRun.result.waitingFor).toContain("scope.acts");
    expect(pausedRun.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(dispatchedActions).not.toContain("commit_order");
    expect(world.currentState().orderCommitted).not.toBe(true);

    // Even if a compiled Flow exists under the restricted flowId, replay must still pause without committing.
    if (savedFlow !== undefined) {
      await flowStore.set(
        {
          flowId: pausedRun.result.flowId,
          environmentId: scenario.environment.id,
          goalId: catalogGoal.id!
        },
        savedFlow
      );
    }
    world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    dispatchedActions.length = 0;
    const pausedReplayStart = await fluxNodes.start(OWNER, { name: restrictedSpec.name, inputs: {} });
    expect(pausedReplayStart.ok).toBe(true);
    if (!pausedReplayStart.ok) throw new Error(pausedReplayStart.refusal.message);
    const pausedReplayRun = await readRunToEnd(fluxNodes, pausedReplayStart.value.runId);

    expect(pausedReplayRun.result.status).toBe("waiting_for_person");
    expect(pausedReplayRun.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(dispatchedActions).not.toContain("commit_order");
    expect(world.currentState().orderCommitted).not.toBe(true);
  });

  it("strips secret inputs, showToModel: false attributes, and client refs from Rust wire bytes while preserving run-secrets in dispatch", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const env = defineEnvironment({
      id: "svc-secret-env",
      title: "Service Secret Check Env",
      runtime: "svc-secret",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 3, compare: "text" },
        status: { weight: 3, compare: "exact" },
        hiddenMatch: { weight: 1, showToModel: false },
        apiTokenAttr: { weight: 1, showToModel: true }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        submit_token: {
          description: "Submit action using host-held secret.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: { instructions: "Operate the trigger control." },
      words: { view: "screen", node: "item" }
    });
    const rulePayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "fluxiq.svc-secret.l2",
      version: "0.1.0",
      name: "Service Secret L2",
      description: "Single-step rule for production secret isolation test.",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "l2.svc.submit-secret",
          name: "Submit secret trigger",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: {
            supportCount: 5,
            distinctContextCount: 3,
            logicalCounterexampleCount: 0,
            environmentFaultCount: 0,
            specificity: 3,
            recencyMs: 1_000,
            linguisticMatchStrength: 1,
            supportIds: ["svc-secret-test"],
            logicalCounterexampleIds: [],
            source: "svc-secret-test"
          },
          when: [
            whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("trigger"))),
            whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("status"), lit("ready"))),
            whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("submit_token")))
          ],
          do: { action: "submit_token", target: v("ctrl", "nodeId") },
          expect: [],
          safety: "reversible",
          enabled: true
        }
      ]
    };
    const pack: KnowledgePack = { ...rulePayload, digest: computeKnowledgePackDigest(rulePayload) };
    const dir = await mkdtemp(path.join(tmpdir(), "fluxiq-fn-secret-l2-"));
    cleanups.push(async () => {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
    });
    const l2Path = path.join(dir, "secret-l2.fxkm");
    await writeKnowledgePackToModelDb({ filePath: l2Path, pack });

    const clientRef = "private_client_handle_91827";
    const capturedWireChunks: string[] = [];
    let hostSawSecret: unknown;
    let done = false;

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      onEncodedDelta: (bytes) => {
        capturedWireChunks.push(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
      },
      resolveEnvironment: () => ({
        environment: env,
        getView: () => ({
          settled: true,
          nodes: [
            {
              ref: clientRef,
              secret: ["apiTokenAttr"],
              attributes: {
                role: "trigger",
                label: "Send Token",
                status: done ? "done" : "ready",
                hiddenMatch: HIDDEN_ATTR,
                apiTokenAttr: RAW_SECRET
              },
              actions: done ? [] : ["submit_token"]
            }
          ]
        }),
        dispatch: (req) => {
          expect(req.targetRef).toBe(clientRef);
          hostSawSecret = automationStudioRunSecrets()?.["apiToken"];
          done = true;
          return { ok: true, data: { completed: true } };
        }
      })
    });

    const { fluxNodes, llmProviderResolver } = await createServiceFixture({
      domainId: "svc-secret",
      host
    });
    const spec = makeCatalogSpec({
      name: "secret.submit-live",
      runtime: "svc-secret",
      start: "svc-secret://start",
      goal: "Complete {label} using {apiToken}.",
      inputs: {
        type: "object",
        properties: {
          label: { type: "string" },
          apiToken: { type: "string", format: "secret" }
        },
        required: ["label", "apiToken"]
      },
      goalSpec: {
        id: "svc-secret-goal",
        kind: "achieve_facts",
        facts: [whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("status"), lit("done")))],
        inputBindings: { apiToken: RAW_SECRET, extra: "ok" }
      },
      scope: { acts: [] }
    });
    await fluxNodes.register(OWNER, { spec });
    const started = await fluxNodes.start(OWNER, {
      name: spec.name,
      inputs: { label: "alpha", apiToken: RAW_SECRET }
    });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);
    const ended = await readRunToEnd(fluxNodes, started.value.runId);

    const allWire = capturedWireChunks.join("\n");
    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(ended.result.status).toBe("achieved");
    expect(ended.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(hostSawSecret).toBe(RAW_SECRET);
    expect(allWire.length).toBeGreaterThan(0);
    expect(allWire).toContain("Send Token");
    expect(allWire).not.toContain(RAW_SECRET);
    expect(allWire).not.toContain(HIDDEN_ATTR);
    expect(allWire).not.toContain(clientRef);
    expect(JSON.stringify(ended.events)).not.toContain(RAW_SECRET);
    expect(JSON.stringify(ended.result)).not.toContain(RAW_SECRET);
  });

  it("fails closed with offline_engine_failed when a tampered recording fails real verifyCompiledFlowOffline", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const l2Path = await writeCatalogL2Fxkm();
    const scenario = createCatalogStoreABenchmark();
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const flowStore = createMemorySymbolicCompiledFlowStore();
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const innerHost = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      flowStore,
      onEngineLog: (entry) => logs.push(entry),
      onLastingPermission: () => ({ allowed: true }),
      resolveEnvironment: () => ({
        environment: scenario.environment,
        getView: () => world.currentView(),
        dispatch: (req) => world.execute(req.action, req.params)
      })
    });

    // Inject a tampered recording (emptied pre-step view) into the REAL verifyOffline callback.
    const tamperingHost: FluxNodeSymbolicHost = {
      flowStore,
      close: () => innerHost.close(),
      prepare: async (request) => {
        const binding = await innerHost.prepare(request);
        return {
          ...binding,
          verifyOffline: async (recordings: readonly SymbolicFluxNodeTraceRecording[]) => {
            const tampered = recordings.map((rec, idx) =>
              idx === 0 ? { ...rec, beforeView: { ...rec.beforeView, nodes: [] } } : rec
            );
            return await binding.verifyOffline!(tampered);
          }
        };
      }
    };

    const { fluxNodes, llmProviderResolver } = await createServiceFixture({
      domainId: "catalog",
      host: tamperingHost
    });
    const spec = makeCatalogSpec({ name: "shop.buy-cheapest-tampered" });
    await fluxNodes.register(OWNER, { spec });
    const started = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);
    const ended = await readRunToEnd(fluxNodes, started.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(ended.result.status).toBe("failed");
    expect(ended.result.endingCode).toBe("offline_engine_failed");
    expect(ended.result.endingCause).toContain("target_not_found");
    expect(ended.result.offline).toMatchObject({ ran: true, failed: 1, passed: 0 });
    expect(ended.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(ended.result.resumeHandle).toBeUndefined();
    expect(
      await flowStore.get({
        flowId: ended.result.flowId,
        environmentId: scenario.environment.id,
        goalId: catalogGoal.id!
      })
    ).toBeUndefined();
    expect(logs.some((entry) => entry.event === "verify_offline" && entry.ok === false)).toBe(true);
  });

  it("falls back transparently to TS decideNextSymbolicStep and logs fallback when goal uses extract_data.fromPattern", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const l2Path = await writeCatalogL2Fxkm();
    const scenario = createCatalogStoreABenchmark();
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const logs: FluxNodeSymbolicEngineLog[] = [];
    const fallbackKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, buildCatalogL2Pack()], scenario.environment);

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      kb: fallbackKb,
      onEngineLog: (entry) => logs.push(entry),
      resolveEnvironment: () => ({
        environment: scenario.environment,
        getView: () => world.currentView(),
        dispatch: (req) => world.execute(req.action, req.params)
      })
    });

    const { fluxNodes, llmProviderResolver } = await createServiceFixture({
      domainId: "catalog",
      host
    });
    const spec = makeCatalogSpec({
      name: "shop.extract-fallback",
      goal: "Extract item records from the catalog.",
      goalSpec: {
        id: "extract-from-pattern-goal",
        kind: "extract_data",
        fields: ["title"],
        fromPattern: atom("node_attr", v("n", "nodeId"), lit("role"), lit("catalog_item"))
      }
    });
    await fluxNodes.register(OWNER, { spec });
    const started = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);
    await readRunToEnd(fluxNodes, started.value.runId);

    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(logs).toContainEqual(
      expect.objectContaining({
        event: "fallback",
        engine: "ts_reference",
        goalId: "extract-from-pattern-goal"
      })
    );
    expect(logs.some((entry) => entry.engine === "rust_fxkm")).toBe(false);
  });

  it("compiles plain English symbolically (no goalSpec JSON) through createFluxNodeService, runs Rust FXKM + real offline verification + replay, and fails closed on ambiguous English", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const l2Path = await writeCatalogL2Fxkm();
    const scenario = createCatalogStoreABenchmark();
    const world1 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const world2 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let activeWorld = world1;
    let refPrefix = "";
    const flowStore = createMemorySymbolicCompiledFlowStore();
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      flowStore,
      onEngineLog: (entry) => logs.push(entry),
      resolveEnvironment: () => ({
        environment: scenario.environment,
        getView: () => (refPrefix.length > 0 ? remapViewRefs(activeWorld.currentView(), refPrefix) : activeWorld.currentView()),
        dispatch: (req) => {
          const prefixWithColon = `${refPrefix}:`;
          const params = refPrefix.length > 0 && typeof req.params.target === "string" && req.params.target.startsWith(prefixWithColon)
            ? { ...req.params, target: req.params.target.slice(prefixWithColon.length) }
            : req.params;
          return activeWorld.execute(req.action, params);
        }
      })
    });
    const { fluxNodes, llmProviderResolver } = await createServiceFixture({ domainId: "catalog", host });

    // No goalSpec JSON at all — pure plain English compiled symbolically at 0 LLM calls.
    const { goalSpec: _omitted, ...plainEnglishBase } = makeCatalogSpec({
      name: "shop.plain-english-buy",
      goal: "Buy the cheapest in-stock item under $50"
    });
    await fluxNodes.register(OWNER, { spec: plainEnglishBase });
    const run1 = await fluxNodes.start(OWNER, { name: plainEnglishBase.name, inputs: {} });
    expect(run1.ok).toBe(true);
    if (!run1.ok) throw new Error(run1.refusal.message);
    const ended1 = await readRunToEnd(fluxNodes, run1.value.runId);
    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(ended1.result.status, JSON.stringify(ended1.result)).toBe("achieved");
    expect(ended1.result.path).toBe("explored");
    expect(ended1.result.offline).toMatchObject({ ran: true, passed: 3, failed: 0 });
    expect(ended1.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(logs.some((e) => e.event === "engine_selected" && e.engine === "rust_fxkm")).toBe(true);

    activeWorld = world2;
    refPrefix = "replayed_nl_";
    const run2 = await fluxNodes.start(OWNER, { name: plainEnglishBase.name, inputs: {} });
    expect(run2.ok).toBe(true);
    if (!run2.ok) throw new Error(run2.refusal.message);
    const ended2 = await readRunToEnd(fluxNodes, run2.value.runId);
    expect(ended2.result.status).toBe("achieved");
    expect(ended2.result.path).toBe("replayed");
    expect(ended2.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });

    // Genuinely open-ended / unsupported English must fail closed without guessing.
    const { goalSpec: _omitted2, ...ambiguousSpec } = makeCatalogSpec({
      name: "shop.plain-english-ambiguous",
      goal: "Write a funny poem about my Tuesday afternoon"
    });
    await fluxNodes.register(OWNER, { spec: ambiguousSpec });
    const run3 = await fluxNodes.start(OWNER, { name: ambiguousSpec.name, inputs: {} });
    expect(run3.ok).toBe(true);
    if (!run3.ok) throw new Error(run3.refusal.message);
    const ended3 = await readRunToEnd(fluxNodes, run3.value.runId);
    expect(llmProviderResolver).not.toHaveBeenCalled();
    expect(ended3.result.status).toBe("failed");
    expect(ended3.result.endingCause).toContain("symbolic_goal_compile_failed");
  });
});
