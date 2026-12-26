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
  runSymbolicFluxNode
} from "../../../../../../runtime/connections/index.ts";
import {
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../../../../../persistence/automation/connections/model-db/index.ts";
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
});
