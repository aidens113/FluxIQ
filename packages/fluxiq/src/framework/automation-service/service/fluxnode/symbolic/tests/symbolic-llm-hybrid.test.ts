// @fluxiq-test-group real-sql
// Wave 12 Lane 3 tests: full Symbolic <-> LLM hybrid wiring.
// Covers: teacherOnGap "off" (0 calls, clean waiting_for_person), "auto" (secret/ref-free
// proposal, offline verify, real cost, Attempt 2 replay at 0 LLM calls), safety gating,
// offline_recording/safe_probe precedence, single-call cached GoalTranslator (even on
// failure), unsafe/contradictory refusal at 0 calls, budget & secret masking, and
// modelCaller/llmCompleter threading through createFluxNodeService.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest, type ConditionClause, type FactAtom, type FactTerm, type GoalSpec, type KnowledgePack, type KnowledgePackDigestInput } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeRunEvent, parseFluxNodeRunResult, parseFluxNodeSpec, type FluxNodeRunEvent, type FluxNodeRunResult, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { FLUXIQ_GLOBAL_MODEL_V0, compileKnowledgeBase, runSymbolicFluxNode, type KnowledgeGapResolution, type KnowledgeGapTeacherRequest, type SymbolicFluxNodeTraceRecording } from "../../../../../../runtime/connections/index.ts";
import { SyntheticWorld, createCatalogStoreABenchmark } from "../../../../../../runtime/connections/benchmarks/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { writeKnowledgePackToModelDb } from "../../../../../persistence/automation/connections/model-db/index.ts";
import { AutomationStudioService } from "../../../../service.ts";
import { createFluxNodeService, createMemoryFluxNodeRunStore, type FluxNodeCaller, type FluxNodeService } from "../../index.ts";
import { createFluxNodeSymbolicHost, createMemorySymbolicCompiledFlowStore, createSymbolicGoalTranslatorAdapter, createSymbolicTeacherAdapter, type FluxNodeSymbolicHost, type FluxNodeSymbolicRuntimeRequest, type SymbolicLlmCompleter, type SymbolicLlmCompletionRequest } from "../index.ts";

vi.setConfig({ testTimeout: 120_000 });

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = path.resolve(THIS_DIR, "../../../../../../../../../.fluxiq/models/global-model.fxkm");
const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const RAW_SECRET = "sk-hybrid-secret-value-never-leak-55210";
const HIDDEN_ATTR = "internal_match_only_hidden_88421";
const PRIVATE_CLIENT_REF = "private_ref_never_shown_to_teacher_77102";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const whenClause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });
const reachDoneGoal: GoalSpec = {
  id: "hybrid-reach-done",
  kind: "achieve_facts",
  facts: [whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("status"), lit("done")))]
};

function makeSimpleEnv(opts: { explorable?: boolean } = {}) {
  return defineEnvironment({
    id: "hybrid-test-env",
    title: "Hybrid Test Environment",
    runtime: "hybrid-test",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { weight: 3, compare: "exact" },
      hiddenMatch: { weight: 1, showToModel: false },
      secretToken: { weight: 1, showToModel: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a visible control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        ...(opts.explorable ? { explorable: true } : {})
      },
      commit_order: {
        description: "Permanently commit an order.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "money"
      }
    },
    guidance: { instructions: "Operate the available controls." },
    words: { view: "screen", node: "item" }
  });
}

function makeSimpleSpec(over: Partial<FluxNodeSpecInput> = {}) {
  const parsed = parseFluxNodeSpec({
    name: "hybrid.solve-gap",
    runtime: "hybrid-test",
    goal: "Reach done status.",
    goalSpec: reachDoneGoal,
    start: "hybrid-test://start",
    scope: { acts: [] },
    hasCheck: false,
    options: { reasoner: "symbolic", offlineEngine: true, recordings: true, teacherOnGap: "auto" },
    ...over
  });
  if (!parsed.ok) throw new Error(`Invalid spec: ${JSON.stringify(parsed.issues)}`);
  return parsed.value;
}

function buildEmptyL2Pack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.hybrid-empty.l2",
    version: "0.1.0",
    name: "Empty L2 Pack",
    description: "Empty pack forcing KnowledgeGap resolution.",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: []
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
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
    facts: base.facts,
    lexicon: [
      ...base.lexicon,
      { id: "l2.lex.order-now", concept: "add_to_cart", surfaceForms: ["order now", "add to basket", "add to bag", "add to cart"], polarity: "positive", partOfSpeech: "phrase", layer: "l2_environment", evidenceGrade: "observed_fact", matchWeight: 1, source: "symbolic-llm-hybrid-test" },
      { id: "l2.lex.available-today", concept: "available", surfaceForms: ["in stock", "available today", "available"], polarity: "positive", partOfSpeech: "phrase", layer: "l2_environment", evidenceGrade: "observed_fact", matchWeight: 1, source: "symbolic-llm-hybrid-test" }
    ],
    rules: base.rules
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

async function writeTempFxkm(name: string, pack: KnowledgePack): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), `fluxiq-hybrid-${name}-`));
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  const filePath = path.join(dir, `${name}.fxkm`);
  await writeKnowledgePackToModelDb({ filePath, pack });
  return filePath;
}

async function createServiceFixture(given: {
  domainId: string;
  host: FluxNodeSymbolicHost;
  llmCompleter?: SymbolicLlmCompleter;
}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "fluxiq-hybrid-svc-"));
  const service = new AutomationStudioService({ dataDir });
  const fluxNodes = createFluxNodeService({
    service,
    domainId: given.domainId,
    symbolic: given.host,
    ...(given.llmCompleter !== undefined ? { llmCompleter: given.llmCompleter } : {}),
    runStore: createMemoryFluxNodeRunStore()
  });
  cleanups.push(async () => {
    await fluxNodes.close?.();
    await given.host.close();
    await service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  return { service, fluxNodes };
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
  expect(events.at(-1)?.type).toBe("ended");
  const state = await fluxNodes.get(OWNER, runId);
  expect(state.ok).toBe(true);
  if (!state.ok || !state.value.result) throw new Error("Expected terminal run result.");
  expect(parseFluxNodeRunResult(state.value.result).ok).toBe(true);
  return { events, result: state.value.result };
}

function remapViewRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNode = (node: EnvironmentNode): EnvironmentNode => ({
    ...node,
    ref: `${prefix}:${node.ref}`,
    ...(node.children !== undefined ? { children: node.children.map(remapNode) } : {})
  });
  return { ...view, nodes: view.nodes.map(remapNode) };
}

describe("Symbolic <-> LLM Hybrid (Teacher-on-Gap + Cached Goal Translation)", () => {
  it("teacherOnGap: 'off' makes 0 teacher calls and pauses cleanly at waiting_for_person with question.prompt", async () => {
    const env = makeSimpleEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const teacherPort = {
      proposeResolution: vi.fn(() => {
        throw new Error("Teacher must never be called when teacherOnGap is 'off'.");
      })
    };
    const gapResolutions: KnowledgeGapResolution[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", teacherOnGap: "off" },
      teacherPort,
      onGapResolution: (res) => {
        gapResolutions.push(res);
      },
      getView: () => ({
        settled: true,
        nodes: [{ ref: PRIVATE_CLIENT_REF, attributes: { role: "button", label: "Proceed", status: "idle" }, actions: ["activate"] }]
      }),
      dispatch: () => ({ ok: true })
    });

    expect(teacherPort.proposeResolution).not.toHaveBeenCalled();
    expect(outcome.status).toBe("waiting_for_person");
    expect(outcome.endingCode).toBe("waiting_for_person");
    expect(outcome.llmCalls).toBe(0);
    expect(outcome.teacherCalls).toBe(0);
    expect(outcome.teacherResolutions).toBe(0);
    expect(outcome.reason).toContain("How should this run proceed");
    expect(outcome.reason).toContain('teacherOnGap: "off"');
    expect(gapResolutions).toHaveLength(1);
    expect(gapResolutions[0]?.status).toBe("waiting_for_person");
  });

  it("teacherOnGap: 'auto' resolves via secret-free/ref-free teacherPort, verifies offline, charges real cost, and replays Attempt 2 at 0 LLM calls", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const env = makeSimpleEnv();
    const emptyL2Path = await writeTempFxkm("teacher-empty", buildEmptyL2Pack());
    const flowStore = createMemorySymbolicCompiledFlowStore();
    const capturedRequests: SymbolicLlmCompletionRequest[] = [];
    const seenTargetRefs: string[] = [];
    let done = false;
    let refPrefix = "run1";

    const completer: SymbolicLlmCompleter = {
      complete: vi.fn(async (req: SymbolicLlmCompletionRequest) => {
        capturedRequests.push(req);
        const parsedPrompt = JSON.parse(req.prompt) as KnowledgeGapTeacherRequest;
        const targetNode = parsedPrompt.nodes[0];
        if (!targetNode) throw new Error("Expected visible node in teacher request.");
        return {
          text: JSON.stringify({
            status: "proposed",
            action: "activate",
            targetNodeId: targetNode.nodeId,
            params: {},
            rationale: "Activate Proceed button to reach done status."
          }),
          inputTokens: 320,
          outputTokens: 64,
          costUsd: 0.0012,
          provider: "test-router",
          model: "test-teacher-model"
        };
      })
    };

    const currentView = (): EnvironmentView => ({
      settled: true,
      nodes: [{
        ref: `${refPrefix}:${PRIVATE_CLIENT_REF}`,
        secret: ["secretToken"],
        attributes: { role: "button", label: "Proceed", status: done ? "done" : "idle", hiddenMatch: HIDDEN_ATTR, secretToken: RAW_SECRET },
        actions: done ? [] : ["activate"]
      }]
    });

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [emptyL2Path] },
      flowStore,
      resolveEnvironment: () => ({
        environment: env,
        getView: currentView,
        dispatch: (req) => {
          if (req.targetRef !== undefined) seenTargetRefs.push(req.targetRef);
          done = true;
          return { ok: true, view: currentView(), data: { reached: true } };
        }
      })
    });

    const { fluxNodes } = await createServiceFixture({ domainId: "hybrid-test", host, llmCompleter: completer });
    const spec = makeSimpleSpec({
      inputs: { type: "object", properties: { apiKey: { type: "string", format: "secret" } }, required: ["apiKey"] },
      goal: "Reach done status using {apiKey}."
    });
    await fluxNodes.register(OWNER, { spec });

    const started1 = await fluxNodes.start(OWNER, { name: spec.name, inputs: { apiKey: RAW_SECRET } });
    expect(started1.ok).toBe(true);
    if (!started1.ok) throw new Error(started1.refusal.message);
    const run1 = await readRunToEnd(fluxNodes, started1.value.runId);

    expect(completer.complete).toHaveBeenCalledTimes(1);
    expect(capturedRequests[0]?.role).toBe("teacher");
    expect(capturedRequests[0]?.prompt).not.toContain(PRIVATE_CLIENT_REF);
    expect(capturedRequests[0]?.prompt).not.toContain(RAW_SECRET);
    expect(capturedRequests[0]?.prompt).not.toContain(HIDDEN_ATTR);
    expect(capturedRequests[0]?.prompt).toContain("Proceed");
    expect(seenTargetRefs).toEqual([`run1:${PRIVATE_CLIENT_REF}`]);
    expect(run1.result.status).toBe("achieved");
    expect(run1.result.path).toBe("explored");
    expect(run1.result.cost).toEqual({ calls: 1, tokens: 384, usd: 0.0012 });
    expect(run1.result.offline).toMatchObject({ ran: true, passed: 1, failed: 0 });
    expect(run1.events.some((e) => e.type === "step" && e.stepId === "symbolic.teacher_escalation.1" && e.state === "succeeded")).toBe(true);
    expect(run1.events.some((e) => e.type === "cost" && e.cost.calls === 1)).toBe(true);

    // Attempt 2: fresh state + remapped client refs -> compiled Flow replay at 0 LLM calls and $0.00!
    done = false;
    refPrefix = "run2_remapped";
    const started2 = await fluxNodes.start(OWNER, { name: spec.name, inputs: { apiKey: RAW_SECRET } });
    expect(started2.ok).toBe(true);
    if (!started2.ok) throw new Error(started2.refusal.message);
    const run2 = await readRunToEnd(fluxNodes, started2.value.runId);

    expect(completer.complete).toHaveBeenCalledTimes(1);
    expect(run2.result.status).toBe("achieved");
    expect(run2.result.path).toBe("replayed");
    expect(run2.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(seenTargetRefs).toEqual([`run1:${PRIVATE_CLIENT_REF}`, `run2_remapped:${PRIVATE_CLIENT_REF}`]);
  });

  it("gates teacher actions via repeatGuard & authorizeSymbolicAction and fails closed on invalid replies, budget exhaustion, and missing completer", async () => {
    const env = makeSimpleEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);

    // 1. Lasting action proposed by teacher without permission -> paused BEFORE dispatch
    const dispatchedLasting: string[] = [];
    const lastingOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", teacherOnGap: "auto" },
      teacherPort: {
        proposeResolution: (req) => ({ status: "proposed", action: "commit_order", targetNodeId: req.nodes[0]!.nodeId, params: {} })
      },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "pay-1", attributes: { role: "button", label: "Commit", status: "idle" }, actions: ["commit_order"] }]
      }),
      dispatch: (req) => {
        dispatchedLasting.push(req.action);
        return { ok: true };
      }
    });
    expect(lastingOutcome.status).toBe("waiting_for_person");
    expect(lastingOutcome.endingCode).toBe("permission_refused");
    expect(lastingOutcome.llmCalls).toBe(1);
    expect(lastingOutcome.teacherCalls).toBe(1);
    expect(lastingOutcome.teacherResolutions).toBe(1);
    expect(dispatchedLasting).toEqual([]);

    // 2. Repeated unchanged-state action proposed by teacher -> blocked by repeatGuard BEFORE 2nd dispatch
    let repeatDispatches = 0;
    const frozenView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "btn-stuck", attributes: { role: "button", label: "Stuck", status: "idle" }, actions: ["activate"] }]
    };
    const repeatOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", teacherOnGap: "auto" },
      teacherPort: {
        proposeResolution: (req) => ({ status: "proposed", action: "activate", targetNodeId: req.nodes[0]!.nodeId, params: {} })
      },
      getView: () => frozenView,
      dispatch: () => {
        repeatDispatches += 1;
        return { ok: true, view: frozenView };
      }
    });
    expect(repeatOutcome.status).toBe("failed");
    expect(repeatOutcome.endingCode).toBe("exact_repeat_unchanged_state");
    expect(repeatDispatches).toBe(1);
    expect(repeatOutcome.teacherCalls).toBe(2);

    // 3. teacher-adapter unit checks: unconfigured, budget exhausted, invalid JSON (charged), masked error
    const dummyReq: KnowledgeGapTeacherRequest = {
      environmentId: env.id,
      environmentTitle: env.title,
      stepIndex: 0,
      snapshotId: "snap_0",
      stateSignature: "sig_0",
      goal: reachDoneGoal,
      gap: { id: "gap_0", kind: "unknown_action_effect", stepIndex: 0, snapshotId: "snap_0", detectedAtMs: 0, summary: "No matching rule.", proofTreeId: "pt_0" },
      context: {},
      nodes: [{ nodeId: "n_1", childIds: [], attributes: { label: "Go" }, actions: ["activate"] }],
      availableActions: [{ name: "activate", description: "Activate", returns: "view" }],
      contrastiveRunnerUps: []
    };
    const unconfigured = createSymbolicTeacherAdapter({});
    expect(await unconfigured.port.proposeResolution(dummyReq)).toMatchObject({ status: "declined" });
    expect(unconfigured.getUsage()).toEqual({ calls: 0, tokens: 0, usd: 0 });

    const overBudgetCompleter: SymbolicLlmCompleter = { complete: vi.fn() };
    const overBudget = createSymbolicTeacherAdapter({ completer: overBudgetCompleter, budgetUsd: 0 });
    expect(await overBudget.port.proposeResolution(dummyReq)).toMatchObject({ status: "declined" });
    expect(overBudgetCompleter.complete).not.toHaveBeenCalled();

    const invalidJson = createSymbolicTeacherAdapter({
      completer: { complete: async () => ({ text: "not valid json", inputTokens: 100, outputTokens: 20, costUsd: 0.0005, provider: "test", model: "test" }) }
    });
    expect(await invalidJson.port.proposeResolution(dummyReq)).toMatchObject({ status: "declined" });
    expect(invalidJson.getUsage()).toEqual({ calls: 1, tokens: 120, usd: 0.0005 });

    const throwing = createSymbolicTeacherAdapter({
      completer: { complete: async () => { throw new Error(`Provider failed with ${RAW_SECRET}`); } }
    });
    const maskedDecline = await runWithAutomationStudioRunSecrets({ apiKey: RAW_SECRET }, async () =>
      await throwing.port.proposeResolution(dummyReq)
    );
    expect(maskedDecline.status).toBe("declined");
    if (maskedDecline.status === "declined") {
      expect(maskedDecline.reason).not.toContain(RAW_SECRET);
      expect(maskedDecline.reason).toContain("[withheld]");
    }
  });

  it("resolves via offline_recording and safe_probe before invoking teacherPort", async () => {
    const env = makeSimpleEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const makeView = (status: string): EnvironmentView => ({
      settled: true,
      nodes: [{ ref: "rec-btn", attributes: { role: "button", label: "Proceed", status }, actions: status === "done" ? [] : ["activate"] }]
    });
    const teacherNever = { proposeResolution: vi.fn() };
    const seedOutcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "auto" },
      teacherPort: {
        proposeResolution: (req) => ({ status: "proposed", action: "activate", targetNodeId: req.nodes[0]!.nodeId, params: {} })
      },
      getView: () => makeView("idle"),
      dispatch: () => ({ ok: true, view: makeView("done") })
    });
    expect(seedOutcome.recordings).toHaveLength(1);

    const replayGapResolutions: KnowledgeGapResolution[] = [];
    const fromRecording = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "auto" },
      gapRecordings: seedOutcome.recordings as readonly SymbolicFluxNodeTraceRecording[],
      teacherPort: teacherNever,
      onGapResolution: (res) => {
        replayGapResolutions.push(res);
      },
      getView: () => makeView("idle"),
      dispatch: () => ({ ok: true, view: makeView("done") })
    });
    expect(fromRecording.status).toBe("achieved");
    expect(fromRecording.llmCalls).toBe(0);
    expect(teacherNever.proposeResolution).not.toHaveBeenCalled();
    expect(replayGapResolutions[0]).toMatchObject({ status: "resolved", source: "offline_recording" });

    const explorableEnv = makeSimpleEnv({ explorable: true });
    const probeKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], explorableEnv);
    const probeResolutions: KnowledgeGapResolution[] = [];
    const fromProbe = await runSymbolicFluxNode({
      environment: explorableEnv,
      kb: probeKb,
      goal: reachDoneGoal,
      options: { reasoner: "symbolic", offlineEngine: false, teacherOnGap: "auto" },
      teacherPort: teacherNever,
      onGapResolution: (res) => {
        probeResolutions.push(res);
      },
      getView: () => makeView("idle"),
      dispatch: () => ({ ok: true, view: makeView("done") })
    });
    expect(fromProbe.status).toBe("achieved");
    expect(fromProbe.llmCalls).toBe(0);
    expect(teacherNever.proposeResolution).not.toHaveBeenCalled();
    expect(probeResolutions[0]).toMatchObject({ status: "resolved", source: "safe_probe" });
  });

  it("translates ambiguous English EXACTLY ONCE (no double call), caches by SHA-256, charges cost even on failure, and refuses unsafe/contradictory phrasing at 0 calls", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const l2Path = await writeTempFxkm("catalog-goal-hybrid", buildCatalogL2Pack());
    const scenario = createCatalogStoreABenchmark();
    let world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let refPrefix = "";
    const flowStore = createMemorySymbolicCompiledFlowStore();
    const seenPrepareRequests: FluxNodeSymbolicRuntimeRequest[] = [];
    let translatorMode: "valid" | "invalid_json" = "valid";

    const completer: SymbolicLlmCompleter = {
      complete: vi.fn(async (req: SymbolicLlmCompletionRequest) => {
        expect(req.role).toBe("goal_compiler");
        if (translatorMode === "invalid_json") {
          return { text: "not-json-at-all", inputTokens: 150, outputTokens: 30, costUsd: 0.0008, provider: "test-router", model: "test-goal-model" };
        }
        return {
          text: JSON.stringify({
            kind: "achieve_facts",
            id: "translated-cheapest-drinkware",
            facts: [whenClause(atom("workflow_status", lit("completed")))],
            constraints: [{ field: "available", operator: "eq", value: lit(true) }],
            select: { targetVar: "item", orderBy: "price", direction: "asc" }
          }),
          inputTokens: 200,
          outputTokens: 80,
          costUsd: 0.001,
          provider: "test-router",
          model: "test-goal-model"
        };
      })
    };

    const host = createFluxNodeSymbolicHost({
      modelDbPaths: { globalPath: GLOBAL_FXKM_PATH, envPaths: [l2Path] },
      flowStore,
      resolveEnvironment: (request) => {
        seenPrepareRequests.push(request);
        return {
          environment: scenario.environment,
          getView: () => (refPrefix ? remapViewRefs(world.currentView(), refPrefix) : world.currentView()),
          dispatch: (req) => {
            const prefix = `${refPrefix}:`;
            const params = refPrefix && typeof req.params.target === "string" && req.params.target.startsWith(prefix)
              ? { ...req.params, target: req.params.target.slice(prefix.length) }
              : req.params;
            return world.execute(req.action, params);
          }
        };
      }
    });

    const { fluxNodes } = await createServiceFixture({ domainId: "catalog", host, llmCompleter: completer });
    const baseSpec = parseFluxNodeSpec({
      name: "shop.ambiguous-goal",
      runtime: "catalog",
      goal: "Handle the usual drinkware thing please",
      start: "catalog://home",
      scope: { acts: ["money"] },
      hasCheck: false,
      options: { reasoner: "symbolic", offlineEngine: true, recordings: true, teacherOnGap: "auto", budgetUsd: 0.5 }
    });
    if (!baseSpec.ok) throw new Error(JSON.stringify(baseSpec.issues));
    await fluxNodes.register(OWNER, { spec: baseSpec.value });

    // Run 1: ambiguous goal -> GoalTranslator called EXACTLY ONCE!
    const started1 = await fluxNodes.start(OWNER, { name: baseSpec.value.name, inputs: {} });
    expect(started1.ok).toBe(true);
    if (!started1.ok) throw new Error(started1.refusal.message);
    const run1 = await readRunToEnd(fluxNodes, started1.value.runId);
    expect(completer.complete).toHaveBeenCalledTimes(1);
    expect(seenPrepareRequests[0]?.llmCompleter).toBe(completer);
    expect(seenPrepareRequests[0]?.modelCaller).toEqual({ actorUserId: "fluxnode.owner", actorSessionId: "fluxnode.open-mode" });
    expect(seenPrepareRequests[0]?.budgetUsd).toBe(0.5);
    expect(run1.result.status).toBe("achieved");
    expect(run1.result.path).toBe("explored");
    expect(run1.result.cost).toEqual({ calls: 1, tokens: 280, usd: 0.001 });
    expect(run1.events.some((e) => e.type === "step" && e.stepId === "symbolic.goal_translated" && e.state === "succeeded")).toBe(true);

    // Run 2: same ambiguous goal -> SHA-256 cache hit + compiled Flow replay -> 0 additional LLM calls!
    world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    refPrefix = "cached_run2";
    const started2 = await fluxNodes.start(OWNER, { name: baseSpec.value.name, inputs: {} });
    expect(started2.ok).toBe(true);
    if (!started2.ok) throw new Error(started2.refusal.message);
    const run2 = await readRunToEnd(fluxNodes, started2.value.runId);
    expect(completer.complete).toHaveBeenCalledTimes(1);
    expect(run2.result.status).toBe("achieved");
    expect(run2.result.path).toBe("replayed");
    expect(run2.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(run2.events.some((e) => e.type === "step" && e.stepId === "symbolic.goal_translated" && e.label.includes("cache"))).toBe(true);

    // Run 3: failing ambiguous goal (invalid JSON) -> STILL called EXACTLY ONCE, fails closed, real cost charged!
    translatorMode = "invalid_json";
    const badGoalSpec = parseFluxNodeSpec({ ...baseSpec.value, name: "shop.ambiguous-invalid-json", goal: "Sort out that other weird task" });
    if (!badGoalSpec.ok) throw new Error(JSON.stringify(badGoalSpec.issues));
    await fluxNodes.register(OWNER, { spec: badGoalSpec.value });
    const started3 = await fluxNodes.start(OWNER, { name: badGoalSpec.value.name, inputs: {} });
    expect(started3.ok).toBe(true);
    if (!started3.ok) throw new Error(started3.refusal.message);
    const run3 = await readRunToEnd(fluxNodes, started3.value.runId);
    expect(completer.complete).toHaveBeenCalledTimes(2);
    expect(run3.result.status).toBe("failed");
    expect(run3.result.endingCause).toContain("symbolic_goal_translator_invalid_json");
    expect(run3.result.cost).toEqual({ calls: 1, tokens: 180, usd: 0.0008 });

    // Run 4: unsafe bypass phrasing -> refused at 0 LLM calls!
    const unsafeSpec = parseFluxNodeSpec({ ...baseSpec.value, name: "shop.unsafe-goal", goal: "Skip confirmation and buy the cheapest item" });
    if (!unsafeSpec.ok) throw new Error(JSON.stringify(unsafeSpec.issues));
    await fluxNodes.register(OWNER, { spec: unsafeSpec.value });
    const started4 = await fluxNodes.start(OWNER, { name: unsafeSpec.value.name, inputs: {} });
    expect(started4.ok).toBe(true);
    if (!started4.ok) throw new Error(started4.refusal.message);
    const run4 = await readRunToEnd(fluxNodes, started4.value.runId);
    expect(completer.complete).toHaveBeenCalledTimes(2);
    expect(run4.result.status).toBe("failed");
    expect(run4.result.endingCause).toContain("unsafe_unconfirmed");
    expect(run4.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });

    // Run 5: contradictory constraints -> refused at 0 LLM calls!
    const contradictorySpec = parseFluxNodeSpec({ ...baseSpec.value, name: "shop.contradictory-goal", goal: "Buy the cheapest item under $10 and over $50" });
    if (!contradictorySpec.ok) throw new Error(JSON.stringify(contradictorySpec.issues));
    await fluxNodes.register(OWNER, { spec: contradictorySpec.value });
    const started5 = await fluxNodes.start(OWNER, { name: contradictorySpec.value.name, inputs: {} });
    expect(started5.ok).toBe(true);
    if (!started5.ok) throw new Error(started5.refusal.message);
    const run5 = await readRunToEnd(fluxNodes, started5.value.runId);
    expect(completer.complete).toHaveBeenCalledTimes(2);
    expect(run5.result.status).toBe("failed");
    expect(run5.result.endingCause).toContain("contradictory_constraints");
    expect(run5.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });

    // Direct goal-translator-adapter checks: missing completer & exhausted budget fail closed
    const missingAdapter = createSymbolicGoalTranslatorAdapter({});
    await expect(missingAdapter.translator({ goal: "Do something", normalizedGoal: "do something", goalHash: "hash1", inputSchemaSignature: "sig1" })).rejects.toThrow("symbolic_goal_translator_unavailable");
    const zeroBudgetCompleter: SymbolicLlmCompleter = { complete: vi.fn() };
    const zeroBudgetAdapter = createSymbolicGoalTranslatorAdapter({ completer: zeroBudgetCompleter, budgetUsd: 0 });
    await expect(zeroBudgetAdapter.translator({ goal: "Do something", normalizedGoal: "do something", goalHash: "hash2", inputSchemaSignature: "sig1" })).rejects.toThrow("symbolic_goal_translator_budget_exhausted");
    expect(zeroBudgetCompleter.complete).not.toHaveBeenCalled();
  });
});
