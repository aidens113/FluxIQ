import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  type ActionSafetyLevel,
  type ConditionClause,
  type EvidenceGrade,
  type FactAtom,
  type FactTerm,
  type GoalSpec,
  type KnowledgeLayer,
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
import {
  SyntheticWorld,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark
} from "../../../../../../runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  compileKnowledgeBase,
  decideNextSymbolicStep,
  groundAttributeText,
  ingestEnvironmentView,
  runStratifiedInference
} from "../../../../../../runtime/connections/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../../../../runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  createFxkmRuntimeSession,
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../index.ts";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const GLOBAL_FXKM_PATH = resolve(
  THIS_DIR,
  "../../../../../../../../../.fluxiq/models/global-model.fxkm"
);
const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fluxiq-fxkm-runtime-parity-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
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

function makeRule(opts: {
  id: string;
  layer?: KnowledgeLayer;
  grade?: EvidenceGrade;
  when: readonly ConditionClause[];
  action: string;
  target: FactTerm;
  safety: ActionSafetyLevel;
  supportCount?: number;
  distinctContextCount?: number;
  logicalCounterexampleCount?: number;
  specificity?: number;
  recencyMs?: number;
  linguisticMatchStrength?: number;
}): TransitionRule {
  return {
    kind: "transition",
    id: opts.id,
    name: opts.id,
    layer: opts.layer ?? "l2_environment",
    evidenceGrade: opts.grade ?? "validated",
    provenance: {
      supportCount: opts.supportCount ?? 5,
      distinctContextCount: opts.distinctContextCount ?? 3,
      logicalCounterexampleCount: opts.logicalCounterexampleCount ?? 0,
      environmentFaultCount: 0,
      specificity: opts.specificity ?? opts.when.length,
      recencyMs: opts.recencyMs ?? 1_000,
      linguisticMatchStrength: opts.linguisticMatchStrength ?? 1,
      supportIds: ["fxkm-runtime-parity"],
      logicalCounterexampleIds: [],
      source: "fxkm-runtime-parity"
    },
    when: [...opts.when],
    do: { action: opts.action, target: opts.target },
    expect: [],
    safety: opts.safety,
    enabled: true
  };
}

function buildPack(
  id: string,
  layer: KnowledgeLayer,
  rules: readonly TransitionRule[],
  facts: KnowledgePackDigestInput["facts"] = [],
  lexicon: KnowledgePackDigestInput["lexicon"] = []
): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id,
    version: "0.1.0",
    name: id,
    description: "Parity test pack",
    layer,
    facts: [...facts],
    lexicon: [...lexicon],
    rules: [...rules]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx] ?? 0;
}

describe("FXKM Rust Runtime Session — napi-rs parity, isolation & sub-1ms latency", () => {
  it("matches Core TS reference on multi-step Store A & unseen Store B, lasting/safety refusal, K3 unknown, tie-breaking, and L2.5 WAL/tombstones", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const dir = await createTempDir();
    const l2Path = join(dir, "shared-l2.fxkm");
    const wsDir = join(dir, "ws");

    const sharedL2Base = buildSharedBenchmarkDomainPack();
    const sharedL2Payload: KnowledgePackDigestInput = {
      schemaVersion: sharedL2Base.schemaVersion,
      id: sharedL2Base.id,
      version: sharedL2Base.version,
      name: sharedL2Base.name,
      description: sharedL2Base.description,
      layer: sharedL2Base.layer,
      dependsOn: sharedL2Base.dependsOn,
      facts: [
        ...sharedL2Base.facts,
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
        ...sharedL2Base.lexicon,
        {
          id: "l2.lex.order-now",
          concept: "add_to_cart",
          surfaceForms: ["order now", "add to basket", "add to bag", "add to cart"],
          polarity: "positive",
          partOfSpeech: "phrase",
          layer: "l2_environment",
          evidenceGrade: "observed_fact",
          matchWeight: 1,
          source: "shared-l2-pack"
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
          source: "shared-l2-pack"
        }
      ],
      rules: sharedL2Base.rules
    };
    const sharedL2: KnowledgePack = {
      ...sharedL2Payload,
      digest: computeKnowledgePackDigest(sharedL2Payload)
    };
    await writeKnowledgePackToModelDb({ filePath: l2Path, pack: sharedL2 });

    const layered = await openLayeredModelDatabase({
      globalPath: GLOBAL_FXKM_PATH,
      envPaths: [l2Path],
      workspacePath: wsDir
    });

    try {
      const tsKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2]);
      // 1. Multi-step Store A & unseen Store B parity against Core TS decideNextSymbolicStep
      const catalogGoal: GoalSpec = {
        id: "purchase-cheapest-available-drinkware",
        kind: "achieve_facts",
        facts: [whenClause(atom("workflow_status", lit("completed")))],
        constraints: [{ field: "available", operator: "eq", value: lit(true) }],
        select: { targetVar: "item", orderBy: "price", direction: "asc" }
      };
      for (const scenario of [createCatalogStoreABenchmark(), createCatalogStoreBBenchmark()]) {
        const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const sess = createFxkmRuntimeSession({
          store: layered,
          environment: scenario.environment,
          goal: catalogGoal,
          warmHotSet: true
        });
        try {
          for (let step = 0; step < 3; step += 1) {
            const view = world.currentView();
            const wm = ingestEnvironmentView({
              environment: scenario.environment,
              view,
              lexicon: tsKb.lexicon,
              groundText: (args) =>
                groundAttributeText({ ...args, lexicon: tsKb.lexicon }),
              viewSequence: step,
              observedAtMs: 1_000 + step * 100
            });
            const inf = runStratifiedInference({ kb: tsKb, workingMemory: wm });
            const allowLasting = step === 2;
            const tsDec = decideNextSymbolicStep({
              kb: tsKb,
              inferenceState: inf,
              workingMemory: wm,
              goal: catalogGoal,
              environment: scenario.environment,
              allowLasting,
              nowMs: 1_000 + step * 100
            });
            const rsDec = sess.decideStep(view, {
              fullReset: true,
              allowLasting,
              stepIndex: step,
              observedAtMs: 1_000 + step * 100
            });

            expect(rsDec.status).toBe(tsDec.status);
            expect(tsDec.status).toBe("act");
            if (tsDec.status === "act" && tsDec.action !== undefined) {
              expect(rsDec.action?.action).toBe(tsDec.action.action);
              expect(rsDec.action?.targetNodeId).toBe(tsDec.action.targetNodeId);
              expect(rsDec.requiresPermission).toBe(tsDec.requiresPermission);
              expect(rsDec.action?.ruleId).toBe(tsDec.proofTree.winner?.ruleId);
              // Exact to 0.0001!
              expect(rsDec.totalScore).toBeCloseTo(
                tsDec.proofTree.scoreBreakdown?.totalScore ?? 0,
                4
              );
              const ref = sess.resolveClientRef(rsDec.action!.targetNodeId!);
              expect(ref).toBeDefined();
              world.execute(rsDec.action!.action, { target: ref! });
            }
          }

          // Verify blockLasting refusal on commit_order screen
          const finalPreCommitWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
          for (const g of scenario.goldenPath.slice(0, 2)) {
            finalPreCommitWorld.execute(g.action, g.params);
          }
          const preCommitView = finalPreCommitWorld.currentView();
          const refused = sess.decideStep(preCommitView, {
            fullReset: true,
            allowLasting: false,
            blockLasting: true,
            observedAtMs: 2_000
          });
          expect(refused.runnerUps.some((r) => r.reason === "blocked_by_safety")).toBe(true);
          expect(refused.action?.action !== "commit_order").toBe(true);

          // Verify allowLasting: false marks requiresPermission: true
          const needsPerm = sess.decideStep(preCommitView, {
            fullReset: true,
            allowLasting: false,
            blockLasting: false,
            observedAtMs: 2_000
          });
          expect(needsPerm.status).toBe("act");
          expect(needsPerm.action?.action).toBe("commit_order");
          expect(needsPerm.requiresPermission).toBe(true);
        } finally {
          sess.close();
        }
      }

      // 2. K3 fail-closed unknown refusal + checkpoint/rollback offline replay + L2.5 WAL/tombstones
      const env = createCatalogStoreABenchmark().environment;
      const k3Goal: GoalSpec = {
        id: "k3-check",
        kind: "achieve_facts",
        facts: [whenClause(atom("done", lit(true)))]
      };
      const k3Rule = makeRule({
        id: "l2.k3.guard",
        when: [
          whenClause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("control"))),
          whenClause(atom("offers_action", v("n", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("n", "nodeId")), "unknown")
        ],
        action: "activate",
        target: v("n", "nodeId"),
        safety: "reversible"
      });
      const k3Pack = buildPack("parity.k3", "l2_environment", [k3Rule], [
        {
          id: "l2.isa.alpha",
          predicate: "is_a",
          args: [lit("alpha_node"), lit("root_node")],
          layer: "l2_environment",
          evidenceGrade: "validated"
        }
      ]);
      const k3Path = join(dir, "k3.fxkm");
      await writeKnowledgePackToModelDb({ filePath: k3Path, pack: k3Pack });
      const k3Store = await openLayeredModelDatabase({
        globalPath: GLOBAL_FXKM_PATH,
        envPaths: [k3Path],
        workspacePath: join(dir, "k3-ws")
      });
      const k3Sess = createFxkmRuntimeSession({
        store: k3Store,
        environment: env,
        goal: k3Goal
      });
      const simpleView: EnvironmentView = {
        settled: true,
        nodes: [
          {
            ref: "ref-btn-1",
            attributes: { role: "control", label: "Continue" },
            actions: ["activate"]
          }
        ]
      };
      try {
        // Complete predicate -> unknown is satisfied -> Act!
        const dOpen = k3Sess.decideStep(simpleView, { observedAtMs: 5_000 });
        expect(dOpen.status).toBe("act");
        expect(dOpen.action?.ruleId).toBe("l2.k3.guard");

        // Incomplete predicate -> MUST fail closed to knowledge_gap!
        k3Sess.setPredicateIncomplete("control_unavailable", true);
        const dClosed = k3Sess.decideStep(simpleView, { observedAtMs: 5_000 });
        expect(dClosed.status).toBe("knowledge_gap");
        k3Sess.setPredicateIncomplete("control_unavailable", false);

        // Checkpoint / rollback restores exact stateSigU64, proofIdHash, action & score!
        const baseDec = k3Sess.decideStep(simpleView, { observedAtMs: 5_000 });
        const cp = k3Sess.checkpoint();
        const editedView: EnvironmentView = {
          settled: true,
          nodes: [
            {
              ref: "ref-btn-1",
              attributes: { role: "control", label: "Changed Label" },
              actions: ["activate"]
            }
          ]
        };
        const editedDec = k3Sess.decideStep(editedView, { observedAtMs: 5_100 });
        expect(editedDec.stateSigU64).not.toBe(baseDec.stateSigU64);
        k3Sess.rollback(cp);
        const replayedDec = k3Sess.decideStep(simpleView, { observedAtMs: 5_000 });
        expect(replayedDec.stateSigU64).toBe(baseDec.stateSigU64);
        expect(replayedDec.proofIdHash).toBe(baseDec.proofIdHash);
        expect(replayedDec.totalScoreFx10k).toBe(baseDec.totalScoreFx10k);
        expect(replayedDec.action?.targetNodeId).toBe(baseDec.action?.targetNodeId);

        // L2.5 WAL rule override + tombstone + fact `is_a` tombstone
        const native = k3Store.getNativeStore();
        const walRule = makeRule({
          id: "l2_5.wal.override",
          layer: "l2_5_workspace",
          grade: "observed_fact",
          when: [
            whenClause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("control"))),
            whenClause(atom("offers_action", v("n", "nodeId"), lit("activate")))
          ],
          action: "activate",
          target: v("n", "nodeId"),
          safety: "read_only"
        });
        native.upsertRule({
          ruleId: walRule.id,
          name: walRule.name ?? walRule.id,
          kind: "transition",
          evidenceGrade: "observed_fact",
          enabled: true,
          whenPreds: ["node_attr", "offers_action"],
          actions: ["activate"],
          bodyJson: JSON.stringify(walRule)
        });
        const afterWal = k3Sess.decideStep(simpleView, { observedAtMs: 5_200 });
        expect(afterWal.status).toBe("act");
        expect(afterWal.action?.ruleId).toBe("l2_5.wal.override");
        expect(afterWal.action?.ruleLayer).toBe("l2_5_workspace");

        native.tombstoneRule("l2_5.wal.override");
        const afterTomb = k3Sess.decideStep(simpleView, { observedAtMs: 5_300 });
        expect(afterTomb.action?.ruleId).toBe("l2.k3.guard");

        native.tombstoneFact("is_a", "alpha_node", "root_node");
        expect(native.isSubtypeOf("alpha_node", "root_node")).toBe(false);
      } finally {
        k3Sess.close();
        await k3Store.close();
      }

      // 3. Exact scoring to 0.0001 (negative counterexample penalty, freshness decay) + UTF-16 tie-breaking
      const tieA = makeRule({
        id: "r_\u{1F600}_lead", // UTF-16 lead surrogate 0xD83D < BMP 0xE000
        when: [whenClause(atom("offers_action", v("n", "nodeId"), lit("activate")))],
        action: "activate",
        target: v("n", "nodeId"),
        safety: "reversible",
        supportCount: 7,
        distinctContextCount: 4,
        logicalCounterexampleCount: 1,
        recencyMs: 1_000,
        linguisticMatchStrength: 0.75
      });
      const tieB: TransitionRule = {
        ...tieA,
        id: "r_\u{E000}_bmp"
      };
      const tiePack = buildPack("parity.tie", "l2_environment", [tieB, tieA]);
      const tiePath = join(dir, "tie.fxkm");
      await writeKnowledgePackToModelDb({ filePath: tiePath, pack: tiePack });
      const tieStore = await openLayeredModelDatabase({
        globalPath: GLOBAL_FXKM_PATH,
        envPaths: [tiePath]
      });
      const tieTsKb = compileKnowledgeBase([tiePack]);
      const tieSess = createFxkmRuntimeSession({
        store: tieStore,
        environment: env,
        goal: k3Goal
      });
      try {
        const nowMs = 86_401_000; // 1 day decay -> freshness = 0.5
        const wm = ingestEnvironmentView({
          environment: env,
          view: simpleView,
          lexicon: tieTsKb.lexicon,
          observedAtMs: nowMs
        });
        const inf = runStratifiedInference({ kb: tieTsKb, workingMemory: wm });
        const tsDec = decideNextSymbolicStep({
          kb: tieTsKb,
          inferenceState: inf,
          workingMemory: wm,
          goal: k3Goal,
          environment: env,
          nowMs
        });
        const rsDec = tieSess.decideStep(simpleView, { observedAtMs: nowMs });
        expect(rsDec.status).toBe("act");
        expect(tsDec.status).toBe("act");
        if (tsDec.status === "act") {
          // Exact UTF-16 code-unit order puts \u{1F600} before \u{E000} (opposite of UTF-8!).
          expect(rsDec.action?.ruleId).toBe(tieA.id);
          expect(tsDec.proofTree.winner?.ruleId).toBe(tieA.id);
          expect(rsDec.totalScoreFx10k).toBe(
            BigInt(Math.round((tsDec.proofTree.scoreBreakdown?.totalScore ?? 0) * 10_000))
          );
          expect(rsDec.totalScore).toBeCloseTo(
            tsDec.proofTree.scoreBreakdown?.totalScore ?? 0,
            4
          );
        }
      } finally {
        tieSess.close();
        await tieStore.close();
      }
    } finally {
      await layered.close();
    }
  });

  it("never encodes secret attributes, showToModel: false attributes, or client ref values into Rust wire bytes", async () => {
    const dir = await createTempDir();
    const secretEnv = defineEnvironment({
      id: "parity-secret-env",
      title: "Secret Isolation Env",
      runtime: "parity-secret",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        hiddenMatch: { weight: 1, showToModel: false },
        apiKey: { weight: 1, showToModel: true }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: {
          description: "Activate",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: {
        instructions: "Activate the available control."
      }
    });
    const pack = buildPack("parity.secret", "l2_environment", [
      makeRule({
        id: "l2.secret.ok",
        when: [whenClause(atom("offers_action", v("n", "nodeId"), lit("activate")))],
        action: "activate",
        target: v("n", "nodeId"),
        safety: "read_only"
      })
    ]);
    const l2Path = join(dir, "secret-l2.fxkm");
    await writeKnowledgePackToModelDb({ filePath: l2Path, pack });
    const store = await openLayeredModelDatabase({
      globalPath: GLOBAL_FXKM_PATH,
      envPaths: [l2Path]
    });
    const sess = createFxkmRuntimeSession({
      store,
      environment: secretEnv,
      goal: { id: "g", kind: "achieve_facts", facts: [whenClause(atom("done", lit(true)))] }
    });
    try {
      const secretVal = "TOP_SECRET_CREDENTIAL_XYZ_9911";
      const hiddenVal = "INTERNAL_MATCH_ONLY_HIDDEN_7744";
      const clientRef = "client_private_ref_handle_8822";
      let captured = new Uint8Array();
      const dec = sess.decideStep(
        {
          settled: true,
          nodes: [
            {
              ref: clientRef,
              secret: ["apiKey"],
              attributes: {
                role: "control",
                label: "Proceed",
                hiddenMatch: hiddenVal,
                apiKey: secretVal
              },
              actions: ["activate"]
            }
          ]
        },
        {
          onEncodedDelta: (bytes) => {
            captured = new Uint8Array(bytes);
          }
        }
      );
      const wireText = new TextDecoder("utf-8", { fatal: false }).decode(captured);
      expect(wireText).not.toContain(secretVal);
      expect(wireText).not.toContain(hiddenVal);
      expect(wireText).not.toContain(clientRef);
      expect(wireText).toContain("Proceed");
      expect(dec.status).toBe("act");
      expect(sess.resolveClientRef(dec.action!.targetNodeId!)).toBe(clientRef);
    } finally {
      sess.close();
      await store.close();
    }
  });

  it("measures end-to-end Node<->Rust decideStep latency (<1.0 ms p50 & p95) on live .fluxiq/models/global-model.fxkm", async () => {
    expect(existsSync(GLOBAL_FXKM_PATH)).toBe(true);
    const dir = await createTempDir();
    const l2Path = join(dir, "bench-l2.fxkm");
    const sharedL2 = buildSharedBenchmarkDomainPack();
    await writeKnowledgePackToModelDb({ filePath: l2Path, pack: sharedL2 });

    const layered = await openLayeredModelDatabase({
      globalPath: GLOBAL_FXKM_PATH,
      envPaths: [l2Path],
      workspacePath: join(dir, "bench-ws")
    });
    const scenario = createCatalogStoreABenchmark();
    const goal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [whenClause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: { targetVar: "item", orderBy: "price", direction: "asc" }
    };
    const sess = createFxkmRuntimeSession({
      store: layered,
      environment: scenario.environment,
      goal,
      warmHotSet: true
    });

    try {
      const baseView = new SyntheticWorld(scenario.environment, scenario.worldSpec).currentView();
      const tCold0 = performance.now();
      const coldDec = sess.decideStep(baseView, { fullReset: true, observedAtMs: 10_000 });
      const coldMs = performance.now() - tCold0;
      expect(coldDec.status).toBe("act");

      // Warm up JIT + session symbol/phrase caches.
      for (let i = 0; i < 20; i += 1) {
        sess.decideStep(
          {
            ...baseView,
            nodes: baseView.nodes.map((n, idx) =>
              idx === 1
                ? { ...n, attributes: { ...n.attributes, price: 40 + (i % 10) } }
                : n
            )
          },
          { observedAtMs: 10_100 + i }
        );
      }

      // Warm incremental 5-attr delta benchmark (200 iterations).
      const incTimes: number[] = [];
      let lastBytes = 0;
      for (let i = 0; i < 200; i += 1) {
        const deltaView: EnvironmentView = {
          ...baseView,
          nodes: baseView.nodes.map((n, idx) => {
            if (idx === 1) {
              return {
                ...n,
                attributes: {
                  ...n.attributes,
                  price: 30 + (i % 25),
                  status: i % 2 === 0 ? "In Stock" : "Available"
                }
              };
            }
            if (idx === 3) {
              return {
                ...n,
                attributes: {
                  ...n.attributes,
                  price: 15 + (i % 12),
                  label: i % 2 === 0 ? "Stoneware Travel Mug" : "Ceramic Travel Mug"
                }
              };
            }
            if (idx === 4) {
              return {
                ...n,
                attributes: {
                  ...n.attributes,
                  label: `View Basket (${i % 3})`
                }
              };
            }
            return n;
          })
        };
        const t0 = performance.now();
        const dec = sess.decideStep(deltaView, { observedAtMs: 20_000 + i });
        incTimes.push(performance.now() - t0);
        lastBytes = dec.encodedDeltaBytes;
        expect(dec.status).toBe("act");
      }
      incTimes.sort((a, b) => a - b);

      // Unchanged screen benchmark (200 iterations).
      const sameView: EnvironmentView = {
        ...baseView,
        nodes: baseView.nodes.map((n, idx) =>
          idx === 1 ? { ...n, attributes: { ...n.attributes, price: 42 } } : n
        )
      };
      sess.decideStep(sameView, { observedAtMs: 30_000 });
      const sameTimes: number[] = [];
      for (let i = 0; i < 200; i += 1) {
        const t0 = performance.now();
        const dec = sess.decideStep(sameView, { observedAtMs: 30_001 + i });
        sameTimes.push(performance.now() - t0);
        expect(dec.unchangedShortcut).toBe(true);
      }
      sameTimes.sort((a, b) => a - b);

      const report = {
        bench: "node-rust-fxkm-runtime-live-global-model",
        stats: sess.getStats(),
        coldInitialMs: Number(coldMs.toFixed(3)),
        incrementalDeltaBytes: lastBytes,
        incrementalP50Ms: Number(percentile(incTimes, 0.5).toFixed(3)),
        incrementalP95Ms: Number(percentile(incTimes, 0.95).toFixed(3)),
        incrementalP99Ms: Number(percentile(incTimes, 0.99).toFixed(3)),
        unchangedP50Ms: Number(percentile(sameTimes, 0.5).toFixed(3)),
        unchangedP95Ms: Number(percentile(sameTimes, 0.95).toFixed(3))
      };
      console.info(JSON.stringify(report));

      expect(report.incrementalP50Ms).toBeLessThan(1.0);
      expect(report.incrementalP95Ms).toBeLessThan(1.0);
      expect(report.unchangedP50Ms).toBeLessThan(0.5);
    } finally {
      sess.close();
      await layered.close();
    }
  });
});
