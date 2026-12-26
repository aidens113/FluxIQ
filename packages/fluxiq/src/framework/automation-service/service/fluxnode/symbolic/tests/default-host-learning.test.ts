import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgePack,
  type KnowledgePackDigestInput,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  compileKnowledgeBase,
  ingestEnvironmentView,
  runSymbolicFluxNode
} from "../../../../../../runtime/connections/index.ts";
import {
  openLayeredModelDatabase,
  encodeRuleForFxkm,
  writeKnowledgePackToModelDb
} from "../../../../../persistence/automation/connections/model-db/index.ts";
import {
  createExploratoryProgressHandler,
  extractSanitizedOriginKey,
  learnToL25FromRecordings
} from "../default-host-learning.ts";
import {
  createFluxNodeSymbolicHost,
  type FluxNodeSymbolicEngineLog,
  type FluxNodeSymbolicRuntimeRequest
} from "../index.ts";

const RAW_SECRET = "l25_secret_token_never_persist_99123";
const RAW_REF_OPEN = "client_ref_open_toggle_xyz_881";
const RAW_REF_TARGET = "client_ref_target_done_xyz_882";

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
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function buildLearningEnv() {
  return defineEnvironment({
    id: "l25-learning-test-env",
    title: "L2.5 Learning Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      view_state: { state: true },
      apiToken: { weight: 1, showToModel: false },
      internalOnly: { weight: 1, showToModel: false }
    },
    identity: {
      idFrom: ["role", "label"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view"
      }
    },
    guidance: { instructions: "Activate controls cleanly." },
    words: { view: "screen", node: "item" }
  });
}

function buildL2Kb(env: ReturnType<typeof buildLearningEnv>) {
  const rule: TransitionRule = {
    kind: "transition",
    id: "l2.trans.open-panel",
    name: "Open panel control",
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 5,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 3,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["l25-test-pack"],
      logicalCounterexampleIds: [],
      source: "l25-test-pack"
    },
    when: [
      whenClause(atom("active_goal_kind", lit("achieve_facts"))),
      whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("button"))),
      whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
    ],
    do: { action: "activate", target: v("ctrl", "nodeId") },
    expect: [],
    safety: "read_only",
    enabled: true
  };
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.l25-learning.l2",
    version: "0.1.0",
    name: "L2.5 Learning Test Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [rule]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return { pack, kb: compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env) };
}

function buildRuntimeRequest(flowId: string): FluxNodeSymbolicRuntimeRequest {
  const parsed = parseFluxNodeSpec({
    name: "panel.open-flow",
    runtime: "neutral",
    start: "neutral://home",
    goal: "Open the target panel",
    inputs: {
      type: "object",
      properties: { apiToken: { type: "string", format: "secret" } },
      required: ["apiToken"]
    },
    scope: { acts: [] },
    hasCheck: false,
    options: { reasoner: "symbolic", offlineEngine: true, recordings: true }
  });
  if (!parsed.ok) {
    throw new Error(`Invalid test FluxNodeSpec: ${parsed.issues.map((i) => i.message).join("; ")}`);
  }
  const spec = parsed.value;
  return {
    registered: {
      name: spec.name,
      flowId,
      projectId: "proj-l25-test",
      spec,
      specHash: "a".repeat(64),
      flowPath: `nodes/test/${flowId}`,
      registeredAt: 1_000
    },
    spec,
    runId: `run-${flowId}`,
    flowId,
    projectId: "proj-l25-test",
    actScope: "scope-l25-test",
    goalText: "Open the target panel",
    inputs: {},
    options: {
      retries: 1,
      judge: "off",
      budgetUsd: 0,
      mode: "explore",
      recordings: true,
      offlineEngine: true,
      prediction: "off",
      teacherOnGap: "off"
    },
    repeatPolicy: { mode: "strict" },
    permittedConsequences: [],
    permittedActs: []
  };
}

async function createTempFxkmPaths(l2Pack: KnowledgePack) {
  const dir = await mkdtemp(path.join(tmpdir(), "fxkm-l25-learning-"));
  const l1Path = path.join(dir, "global.fxkm");
  const l2Path = path.join(dir, "env.fxkm");
  const wsDir = path.join(dir, "workspace-wal");
  await mkdir(wsDir, { recursive: true });
  await writeKnowledgePackToModelDb({
    filePath: l1Path,
    pack: FLUXIQ_GLOBAL_MODEL_V0
  });
  await writeKnowledgePackToModelDb({
    filePath: l2Path,
    pack: l2Pack
  });
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, l1Path, l2Path, wsDir };
}

function runWithBinding(binding: Awaited<ReturnType<ReturnType<typeof createFluxNodeSymbolicHost>["prepare"]>>) {
  return runSymbolicFluxNode({
    environment: binding.environment,
    kb: binding.kb,
    goal: binding.goal as GoalSpec,
    getView: binding.getView,
    dispatch: binding.dispatch,
    ...(binding.verifyOffline !== undefined ? { verifyOffline: binding.verifyOffline } : {}),
    ...(binding.onSaveRecording !== undefined ? { onSaveRecording: binding.onSaveRecording } : {}),
    ...(binding.decideStep !== undefined ? { decideStep: binding.decideStep } : {})
  });
}

const GOAL: GoalSpec = {
  id: "open-panel-goal",
  kind: "achieve_facts",
  facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("opened")))]
};

describe("default-host L2.5 self-learning hook", () => {
  it("induces, verifies, and persists L2.5 transition rules into a writable WAL without leaking secrets or client refs, and advances grade across contexts", async () => {
    const env = buildLearningEnv();
    const { pack: l2Pack, kb } = buildL2Kb(env);
    const { l1Path, l2Path, wsDir } = await createTempFxkmPaths(l2Pack);
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const runInScreen = async (screen: string, flowId: string) => {
      const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
      let opened = false;
      const view = (): EnvironmentView => ({
        settled: true,
        context: { screen },
        nodes: opened
          ? [{ ref: RAW_REF_TARGET, attributes: { role: "status", label: "Panel", view_state: "opened", apiToken: RAW_SECRET, internalOnly: RAW_SECRET } }]
          : [{ ref: RAW_REF_OPEN, attributes: { role: "button", label: "Open Panel", view_state: "closed", apiToken: RAW_SECRET, internalOnly: RAW_SECRET }, actions: ["activate"] }]
      });

      const host = createFluxNodeSymbolicHost({
        modelDb: db,
        onEngineLog: (entry) => logs.push(entry),
        resolveEnvironment: () => ({
          environment: env,
          kb,
          goal: GOAL,
          getView: view,
          dispatch: () => {
            opened = true;
            return { ok: true, view: view() };
          }
        })
      });

      try {
        const binding = await host.prepare(buildRuntimeRequest(flowId));
        const outcome = await runWithBinding(binding);
        expect(outcome.status).toBe("achieved");
        await binding.close?.();
      } finally {
        await host.close();
        await db.close();
      }
    };

    // Run 1 in screen_a -> persists hypothesis rule to L2.5 WAL.
    await runInScreen("screen_a", "flow-learn-1");
    const learnedLogs1 = logs.filter((entry) => entry.event === "l25_learned");
    expect(learnedLogs1.length).toBe(1);
    expect(learnedLogs1[0]?.rulesLearned).toBe(1);

    // Re-open fresh LayeredModelDatabase from disk to prove WAL durability and zero leaks.
    const reopened1 = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    try {
      const rules = await reopened1.getAllRules();
      const l25Rules = rules.filter((rule) => rule.layer === "l2_5_workspace" && rule.kind === "transition");
      expect(l25Rules.length).toBe(1);
      expect(l25Rules[0]?.evidenceGrade).toBe("hypothesis");
      const serialized = JSON.stringify(l25Rules[0]);
      expect(serialized).not.toContain(RAW_SECRET);
      expect(serialized).not.toContain("apiToken");
      expect(serialized).not.toContain("internalOnly");
      expect(serialized).not.toContain(RAW_REF_OPEN);
      expect(serialized).not.toContain(RAW_REF_TARGET);
    } finally {
      await reopened1.close();
    }

    // Run 2 in screen_b -> same rule advances to validated across 2 distinct contexts.
    await runInScreen("screen_b", "flow-learn-2");
    const reopened2 = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    try {
      const rules = await reopened2.getAllRules();
      const l25Rules = rules.filter((rule) => rule.layer === "l2_5_workspace" && rule.kind === "transition");
      expect(l25Rules.length).toBe(1);
      expect(l25Rules[0]?.evidenceGrade).toBe("validated");
      expect(l25Rules[0]?.provenance.supportCount).toBe(2);
      expect(l25Rules[0]?.provenance.distinctContextCount).toBe(2);
    } finally {
      await reopened2.close();
    }
  });

  it("safely no-ops on a read-only LayeredModelDatabase, immutable L2.5 pack without WAL, disabled option, and write failures without failing verified runs", async () => {
    const env = buildLearningEnv();
    const { pack: l2Pack, kb } = buildL2Kb(env);
    const { l1Path, l2Path, dir } = await createTempFxkmPaths(l2Pack);

    // 1. Read-only DB (no workspacePath) -> no rules written, no errors, run achieved.
    const readOnlyDb = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path] });
    const readOnlyLogs: FluxNodeSymbolicEngineLog[] = [];
    let opened = false;
    const view = (): EnvironmentView => ({
      settled: true,
      nodes: opened
        ? [{ ref: "done", attributes: { role: "status", label: "Panel", view_state: "opened" } }]
        : [{ ref: "btn", attributes: { role: "button", label: "Open Panel", view_state: "closed" }, actions: ["activate"] }]
    });

    const readOnlyHost = createFluxNodeSymbolicHost({
      modelDb: readOnlyDb,
      onEngineLog: (entry) => readOnlyLogs.push(entry),
      resolveEnvironment: () => ({
        environment: env,
        kb,
        goal: GOAL,
        getView: view,
        dispatch: () => {
          opened = true;
          return { ok: true, view: view() };
        }
      })
    });
    const roBinding = await readOnlyHost.prepare(buildRuntimeRequest("flow-ro"));
    const roOutcome = await runWithBinding(roBinding);
    expect(roOutcome.status).toBe("achieved");
    expect(readOnlyLogs.some((entry) => entry.event === "l25_learned")).toBe(false);
    expect((await readOnlyDb.getAllRules()).filter((r) => r.layer === "l2_5_workspace")).toEqual([]);
    await roBinding.close?.();
    await readOnlyHost.close();
    await readOnlyDb.close();

    // 2. Immutable L2.5 .fxkm file with no companion .wal-dir -> no-op, run achieved.
    const immutableWsPath = path.join(dir, "immutable-ws.fxkm");
    await writeKnowledgePackToModelDb({
      filePath: immutableWsPath,
      pack: {
        ...FLUXIQ_GLOBAL_MODEL_V0,
        id: "immutable-ws-pack",
        layer: "l2_5_workspace",
        digest: computeKnowledgePackDigest({
          schemaVersion: "1.0.0",
          id: "immutable-ws-pack",
          version: "0.1.0",
          name: "Immutable WS",
          layer: "l2_5_workspace",
          facts: [],
          lexicon: [],
          rules: []
        }),
        facts: [],
        lexicon: [],
        rules: []
      }
    });
    const immDb = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: immutableWsPath });
    const immLogs: FluxNodeSymbolicEngineLog[] = [];
    opened = false;
    const immHost = createFluxNodeSymbolicHost({
      modelDb: immDb,
      onEngineLog: (entry) => immLogs.push(entry),
      resolveEnvironment: () => ({
        environment: env,
        kb,
        goal: GOAL,
        getView: view,
        dispatch: () => {
          opened = true;
          return { ok: true, view: view() };
        }
      })
    });
    const immBinding = await immHost.prepare(buildRuntimeRequest("flow-imm"));
    const immOutcome = await runWithBinding(immBinding);
    expect(immOutcome.status).toBe("achieved");
    expect(immLogs.some((entry) => entry.event === "l25_learned")).toBe(false);
    await immBinding.close?.();
    await immHost.close();
    await immDb.close();

    // 3. Forced WAL write error -> fails open, logs fallback, verified run STILL achieves.
    const wsErrDir = path.join(dir, "wal-err");
    await mkdir(wsErrDir, { recursive: true });
    const errDb = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsErrDir });
    const nativeStore = errDb.getNativeStore();
    vi.spyOn(nativeStore, "upsertRule").mockImplementation(() => {
      throw new Error("Simulated read-only filesystem");
    });
    const errLogs: FluxNodeSymbolicEngineLog[] = [];
    opened = false;
    const errHost = createFluxNodeSymbolicHost({
      modelDb: errDb,
      onEngineLog: (entry) => errLogs.push(entry),
      resolveEnvironment: () => ({
        environment: env,
        kb,
        goal: GOAL,
        getView: view,
        dispatch: () => {
          opened = true;
          return { ok: true, view: view() };
        }
      })
    });
    const errBinding = await errHost.prepare(buildRuntimeRequest("flow-err"));
    const errOutcome = await runWithBinding(errBinding);
    expect(errOutcome.status).toBe("achieved");
    expect(errLogs.some((entry) => entry.event === "fallback" && (entry.reason ?? "").includes("l25_learning_failed"))).toBe(true);
    await errBinding.close?.();
    await errHost.close();
    await errDb.close();

    // 4. Explicit opt-out enableL25Learning: false skips persistence.
    const wsOffDir = path.join(dir, "wal-off");
    await mkdir(wsOffDir, { recursive: true });
    const offDb = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsOffDir });
    const offLogs: FluxNodeSymbolicEngineLog[] = [];
    opened = false;
    const offHost = createFluxNodeSymbolicHost({
      modelDb: offDb,
      enableL25Learning: false,
      onEngineLog: (entry) => offLogs.push(entry),
      resolveEnvironment: () => ({
        environment: env,
        kb,
        goal: GOAL,
        getView: view,
        dispatch: () => {
          opened = true;
          return { ok: true, view: view() };
        }
      })
    });
    const offBinding = await offHost.prepare(buildRuntimeRequest("flow-off"));
    const offOutcome = await runWithBinding(offBinding);
    expect(offOutcome.status).toBe("achieved");
    expect(offLogs.some((entry) => entry.event === "l25_learned")).toBe(false);
    expect((await offDb.getAllRules()).filter((r) => r.layer === "l2_5_workspace")).toEqual([]);
    await offBinding.close?.();
    await offHost.close();
    await offDb.close();
  });

  it("groups by (action, kind, phrase_concepts, overlayActive) when role/label are hidden from the model", async () => {
    const hiddenRoleEnv = defineEnvironment({
      id: "l25-hidden-role-env",
      title: "Hidden Role Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact", showToModel: false },
        label: { weight: 4, compare: "text", showToModel: false },
        kind: { weight: 2, compare: "exact" },
        view_state: { state: true }
      },
      identity: { idFrom: ["role", "kind", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: {
          description: "Activate a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: { instructions: "Operate controls." },
      words: { view: "screen", node: "item" }
    });
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "test.l25-hidden-role.l2",
      version: "0.1.0",
      name: "Hidden Role Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [
        { id: "lex.sort", concept: "sort_control", surfaceForms: ["sort by"], polarity: "positive", partOfSpeech: "phrase", layer: "l2_environment", evidenceGrade: "linguistic_hypothesis", matchWeight: 1, source: "test" },
        { id: "lex.next", concept: "next_batch", surfaceForms: ["next page"], polarity: "positive", partOfSpeech: "phrase", layer: "l2_environment", evidenceGrade: "linguistic_hypothesis", matchWeight: 1, source: "test" }
      ],
      rules: []
    };
    const l2Pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], hiddenRoleEnv);
    const { l1Path, l2Path, wsDir } = await createTempFxkmPaths(l2Pack);
    const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const makeRec = (stepIndex: number, ref: string, label: string, viewStateBefore: string, viewStateAfter: string, overlay: boolean) => {
      const beforeView: EnvironmentView = {
        settled: true,
        context: { ...(overlay ? { dialog: "promo" } : {}), url: "https://shop-a.example/items?token=secret123" },
        nodes: [{ ref, attributes: { role: "button", kind: "button", label, view_state: viewStateBefore }, actions: ["activate"] }]
      };
      const beforeWm = ingestEnvironmentView({ environment: hiddenRoleEnv, view: beforeView, lexicon: kb.lexicon, viewSequence: stepIndex });
      const targetNodeId = beforeWm.rootNodeIds[0]!;
      return {
        stepIndex,
        beforeView,
        afterView: {
          settled: true,
          context: { ...(overlay ? { dialog: "promo" } : {}), url: "https://shop-a.example/items?token=secret123" },
          nodes: [{ ref, attributes: { role: "button", kind: "button", label, view_state: viewStateAfter }, actions: ["activate"] }]
        },
        beforeStateSignature: `sig_b_${String(stepIndex)}`,
        afterStateSignature: `sig_a_${String(stepIndex)}`,
        diff: { afterSnapshotId: `snap_${String(stepIndex)}`, nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [], recordedAtMs: 1_000 + stepIndex },
        action: { action: "activate", targetNodeId, targetNodeAttributes: { role: "button", kind: "button", label }, params: {}, safety: "read_only" as const, actionKey: `activate:${ref}` },
        dispatchResult: { ok: true },
        proofTree: { id: `pt_${String(stepIndex)}`, snapshotId: `snap_${String(stepIndex)}`, modelDigest: kb.modelDigest, stepIndex, decidedAtMs: 1_000, goalId: "g", derivation: [], runnerUps: [] },
        recordedAtMs: 1_000 + stepIndex
      };
    };

    try {
      await learnToL25FromRecordings({
        activeDb: db,
        environment: hiddenRoleEnv,
        kb,
        recordings: [
          makeRec(0, "ref_sort", "Sort by", "list", "sorted_results", false),
          makeRec(1, "ref_next", "Next page", "list", "page_2", false),
          makeRec(2, "ref_sort_ov", "Sort by", "list", "sorted_results", true)
        ],
        flowId: "flow-group",
        goalId: "g",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      const learned = (await db.getAllRules()).filter((r) => r.layer === "l2_5_workspace" && r.kind === "transition");
      expect(learned.length).toBe(3);
      for (const rule of learned) {
        const text = JSON.stringify(rule);
        expect(text).not.toContain('"role"');
        expect(text).not.toContain('"label"');
        expect(text).not.toContain("secret123");
      }
    } finally {
      await db.close();
    }
  });

  it("extracts sanitized URL origins for distinctContextCount quorum, generalizes $var inputBindings, and clamps exploratory rules to hypothesis until 2 origins", async () => {
    expect(extractSanitizedOriginKey("https://User:Pass@Alpha.Example.COM:443/path/a?token=tok#frag")).toBe("https://alpha.example.com");
    expect(extractSanitizedOriginKey("http://Beta.Example.ORG:80/x?q=1")).toBe("http://beta.example.org");
    expect(extractSanitizedOriginKey("https://[::1]:8443/api?k=v")).toBe("https://[::1]:8443");
    expect(extractSanitizedOriginKey("javascript:alert(1)")).toBeUndefined();

    const searchEnv = defineEnvironment({
      id: "l25-search-env",
      title: "L2.5 Search Env",
      runtime: "neutral",
      attributes: {
        kind: { weight: 2, compare: "exact" },
        view_state: { state: true }
      },
      identity: { idFrom: ["kind"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        type_text: {
          description: "Enter text.",
          params: z.object({ target: environmentNodeId(), text: z.string() }),
          returns: "view"
        },
        risky_commit: {
          description: "Lasting commit.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          lasting: "change"
        }
      },
      guidance: { instructions: "Enter search queries safely." },
      words: { view: "screen", node: "item" }
    });
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0", id: "test.l25-search.l2", version: "0.1.0", name: "Search Pack",
      layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: []
    };
    const l2Pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], searchEnv);
    const { l1Path, l2Path, wsDir } = await createTempFxkmPaths(l2Pack);
    const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    const logs: FluxNodeSymbolicEngineLog[] = [];

    const makeSearchSample = (stepIndex: number, url: string, query: string, targetRef: string) => {
      const beforeView: EnvironmentView = {
        settled: true,
        context: { url },
        nodes: [{ ref: targetRef, attributes: { kind: "textbox", view_state: "idle" }, actions: ["type_text"] }]
      };
      const beforeWm = ingestEnvironmentView({ environment: searchEnv, view: beforeView, lexicon: kb.lexicon, viewSequence: stepIndex });
      const targetNodeId = beforeWm.rootNodeIds[0]!;
      return {
        stepIndex,
        beforeView,
        afterView: {
          settled: true,
          context: { url: `${url}/results?q=${query}` },
          nodes: [{ ref: targetRef, attributes: { kind: "textbox", view_state: "search_results" }, actions: ["type_text"] }]
        },
        beforeStateSignature: `sb_${String(stepIndex)}`,
        afterStateSignature: `sa_${String(stepIndex)}`,
        diff: { afterSnapshotId: `sn_${String(stepIndex)}`, nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [], recordedAtMs: 2_000 + stepIndex },
        action: { action: "type_text", targetNodeId, targetNodeAttributes: { kind: "textbox" }, params: { text: query }, safety: "read_only" as const, actionKey: `type_text:${query}` },
        dispatchResult: { ok: true as const },
        proofTree: { id: `pts_${String(stepIndex)}`, snapshotId: `sn_${String(stepIndex)}`, modelDigest: kb.modelDigest, stepIndex, decidedAtMs: 2_000, goalId: "g", derivation: [], runnerUps: [] },
        recordedAtMs: 2_000 + stepIndex,
        progressReasons: ["goal_view_state_advanced"],
        probeKind: "keyboard" as const,
        inputBindings: { searchQuery: query, apiToken: RAW_SECRET, leakedRef: targetRef }
      };
    };

    try {
      const handler = createExploratoryProgressHandler({
        activeDb: db,
        environment: searchEnv,
        kb,
        flowId: "flow-exp",
        goalId: "search-goal",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });

      // Two probes on the SAME origin (different path/query/token) -> distinctContextCount stays 1 and grade stays hypothesis!
      await handler(makeSearchSample(0, "https://alpha.example/home?token=t1", "widgets", "ref_box_1"));
      await handler(makeSearchSample(1, "https://alpha.example/other?token=t2", "gadgets", "ref_box_2"));
      const afterSameOrigin = (await db.getAllRules()).filter((r) => r.layer === "l2_5_workspace" && r.kind === "transition");
      expect(afterSameOrigin).toHaveLength(1);
      expect(afterSameOrigin[0]?.provenance.distinctContextCount).toBe(1);
      expect(afterSameOrigin[0]?.evidenceGrade).toBe("hypothesis");

      // Third probe on a SECOND distinct origin -> distinctContextCount hits 2 and rule promotes!
      await handler(makeSearchSample(2, "https://beta.example/catalog?token=t3", "lamps", "ref_box_3"));
      const afterSecondOrigin = (await db.getAllRules()).filter((r) => r.layer === "l2_5_workspace" && r.kind === "transition");
      expect(afterSecondOrigin).toHaveLength(1);
      expect(afterSecondOrigin[0]?.provenance.distinctContextCount).toBe(2);
      expect(afterSecondOrigin[0]?.evidenceGrade).toBe("promoted");

      // Reject lasting action in exploratory handler.
      await handler({
        ...makeSearchSample(3, "https://gamma.example/", "x", "ref_last"),
        action: { action: "risky_commit", targetNodeAttributes: { kind: "textbox" }, params: {}, safety: "lasting", actionKey: "risky_commit" }
      });
      expect((await db.getAllRules()).filter((r) => r.layer === "l2_5_workspace" && r.kind === "transition")).toHaveLength(1);

      // Batch learning with 2 differing searchQuery bindings induces $searchQuery variable parameter without leaking secrets/refs.
      await learnToL25FromRecordings({
        activeDb: db,
        environment: searchEnv,
        kb,
        recordings: [
          makeSearchSample(10, "https://delta.example/a", "chairs", "ref_d1"),
          makeSearchSample(11, "https://epsilon.example/b", "tables", "ref_d2")
        ],
        flowId: "flow-var",
        goalId: "search-goal",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      const generalized = (await db.getAllRules()).find((r) => r.layer === "l2_5_workspace" && r.kind === "transition" && r.provenance.source === "default_host.l25_learning");
      expect(generalized?.kind).toBe("transition");
      if (generalized?.kind === "transition") {
        expect(generalized.do.params?.text).toEqual({ kind: "variable", name: "$searchQuery", valueType: "string" });
        const serialized = JSON.stringify(generalized);
        expect(serialized).not.toContain(RAW_SECRET);
        expect(serialized).not.toContain("apiToken");
        expect(serialized).not.toContain("ref_d1");
        expect(serialized).not.toContain("ref_d2");
      }
    } finally {
      await db.close();
    }
  });

  it("evaluates real rule expect outcomes to specialize L2.5 rules on logical counterexamples while ignoring environment faults and never mutating L2 packs", async () => {
    const cexEnv = defineEnvironment({
      id: "l25-cex-env", title: "L2.5 Counterexample Env", runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" }, label: { weight: 4, compare: "text" },
        locked: { state: true, modelFormat: "flag" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: { activate: { description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view" } },
      guidance: { instructions: "Activate controls." }, words: { view: "screen", node: "item" }
    });
    const baseRule = (id: string, layer: "l2_environment" | "l2_5_workspace"): TransitionRule => ({
      kind: "transition", id, name: id, layer, evidenceGrade: "validated",
      provenance: { supportCount: 2, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: 2, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["seed"], logicalCounterexampleIds: [], source: "test" },
      when: [whenClause(atom("node_attr", v("$target", "nodeId"), lit("role"), lit("button"))), whenClause(atom("offers_action", v("$target", "nodeId"), lit("activate")))],
      do: { action: "activate", target: v("$target", "nodeId") },
      expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("opened") }],
      safety: "reversible", enabled: true
    });
    const l2Rule = baseRule("l2.immutable.open", "l2_environment");
    const l25Rule = baseRule("l25.mutable.open", "l2_5_workspace");
    const l2Payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0", id: "test.l25-cex.l2", version: "0.1.0", name: "CEX L2 Pack",
      layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [l2Rule]
    };
    const l2Pack: KnowledgePack = { ...l2Payload, digest: computeKnowledgePackDigest(l2Payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], cexEnv);
    const { l1Path, l2Path, wsDir } = await createTempFxkmPaths(l2Pack);
    const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    const logs: FluxNodeSymbolicEngineLog[] = [];
    const makeRec = (stepIndex: number, ruleId: string, locked: boolean, afterScreen: string, settled = true, ok = true, error?: string) => {
      const beforeView: EnvironmentView = {
        settled: true, context: { screen: "closed" },
        nodes: [{ ref: `btn_${String(stepIndex)}`, attributes: { role: "button", label: "Open", ...(locked ? { locked: true } : {}) }, actions: ["activate"] }]
      };
      const beforeWm = ingestEnvironmentView({ environment: cexEnv, view: beforeView, lexicon: kb.lexicon, viewSequence: stepIndex });
      const targetNodeId = beforeWm.rootNodeIds[0]!;
      return {
        stepIndex, beforeView,
        afterView: { settled, context: { screen: afterScreen }, nodes: [{ ref: `btn_${String(stepIndex)}`, attributes: { role: "button", label: "Open", ...(locked ? { locked: true } : {}) }, actions: ["activate"] }] },
        beforeStateSignature: `cb_${String(stepIndex)}`, afterStateSignature: `ca_${String(stepIndex)}`,
        diff: { afterSnapshotId: `sn_${String(stepIndex)}`, nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [], recordedAtMs: 5_000 + stepIndex },
        action: { action: "activate", targetNodeId, targetNodeAttributes: { role: "button", label: "Open", ...(locked ? { locked: true } : {}) }, params: {}, safety: "reversible" as const, actionKey: `activate:${targetNodeId}` },
        dispatchResult: { ok, ...(error !== undefined ? { error } : {}) },
        proofTree: {
          id: `ptc_${String(stepIndex)}`, snapshotId: `sn_${String(stepIndex)}`, modelDigest: kb.modelDigest, stepIndex, decidedAtMs: 5_000, goalId: "g",
          winner: {
            ruleId, ruleKind: "transition" as const,
            layer: ruleId === l2Rule.id ? "l2_environment" as const : "l2_5_workspace" as const,
            evidenceGrade: "validated" as const,
            bindings: { $target: { kind: "nodeId" as const, nodeId: targetNodeId } },
            scoreBreakdown: {
              formulaVersion: "1.0.0",
              layer: ruleId === l2Rule.id ? "l2_environment" as const : "l2_5_workspace" as const,
              evidenceGrade: "validated" as const, totalScore: 10, tieBreakerId: ruleId, contributions: [],
              provenance: { supportCount: 2, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: 2, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["seed"], logicalCounterexampleIds: [], source: "test" }
            },
            action: { action: "activate", target: { kind: "nodeId" as const, nodeId: targetNodeId } }
          },
          derivation: [], runnerUps: []
        },
        recordedAtMs: 5_000 + stepIndex
      };
    };

    try {
      db.getNativeStore().upsertRule(encodeRuleForFxkm(l25Rule));
      // Transient environment fault (unsettled + timeout) must NOT specialize or alter the L2.5 rule.
      await learnToL25FromRecordings({
        activeDb: db, environment: cexEnv, kb,
        recordings: [
          makeRec(0, l25Rule.id, true, "closed", false, true),
          makeRec(1, l25Rule.id, true, "closed", true, false, "network timeout")
        ],
        flowId: "flow-fault", goalId: "g", secretInputNames: [], onLog: (e) => logs.push(e), nowMs: 6_000
      });
      const afterFault = (await db.getAllRules()).find((r) => r.id === l25Rule.id);
      expect(afterFault?.kind === "transition" ? afterFault.when.length : 0).toBe(2);

      // Real counterexample on L2 rule MUST NOT mutate L2, while real counterexample on L2.5 rule specializes & verifies it.
      await learnToL25FromRecordings({
        activeDb: db, environment: cexEnv, kb,
        recordings: [
          makeRec(2, l25Rule.id, false, "opened"),
          makeRec(3, l25Rule.id, true, "closed"),
          makeRec(4, l2Rule.id, true, "closed")
        ],
        flowId: "flow-cex", goalId: "g", secretInputNames: [], onLog: (e) => logs.push(e), nowMs: 7_000
      });
      const allRules = await db.getAllRules();
      const updatedL25 = allRules.find((r) => r.id === l25Rule.id);
      expect(updatedL25?.kind).toBe("transition");
      if (updatedL25?.kind === "transition") {
        expect(updatedL25.provenance.logicalCounterexampleCount).toBe(1);
        expect(updatedL25.when.some((c) => c.atom.predicate === "node_attr" && c.atom.args[1]?.kind === "literal" && c.atom.args[1].value === "locked" && c.expectedTruth === "unknown")).toBe(true);
      }
      const unchangedL2 = allRules.find((r) => r.id === l2Rule.id);
      expect(unchangedL2?.kind === "transition" ? unchangedL2.when.length : 0).toBe(2);
    } finally {
      await db.close();
    }
  });
});
