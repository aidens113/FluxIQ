import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConditionClause,
  type ContrastiveProofTree,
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
  encodeRuleForFxkm,
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../../../../../persistence/automation/connections/model-db/index.ts";
import {
  consolidateWorkspaceLearnedRules,
  distillContrastiveDemoToL25,
  learnToL25FromRecordings
} from "../default-host-learning.ts";
import {
  createFluxNodeSymbolicHost,
  type FluxNodeSymbolicEngineLog
} from "../default-host.ts";
import type { FluxNodeSymbolicRuntimeRequest } from "../symbolic-run.ts";

const RAW_SECRET = "sk-teacher_secret_never_persist_884422";
const RAW_CUSTOM_SECRET = "custom_pin_never_persist_7711";
const RAW_EMAIL = "alice.person@example.org";
const RAW_URL_TOKEN = "query_tok_never_persist_5544";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom, expectedTruth: "true" });

function buildEnv() {
  return defineEnvironment({
    id: "teacher-distill-test-env",
    title: "Teacher Distillation Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      section: { weight: 1, compare: "exact" },
      panelState: { state: true },
      apiToken: { weight: 1, showToModel: false }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a reversible control.",
        params: z.object({ target: environmentNodeId(), recipient: z.string().optional(), customCode: z.string().optional() }),
        returns: "view"
      },
      finalize: {
        description: "Finalize a lasting operation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "change"
      }
    },
    guidance: { instructions: "Operate controls safely." },
    words: { view: "screen", node: "item" }
  });
}

function buildEmptyL2Pack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.teacher-distill.l2",
    version: "0.1.0",
    name: "Teacher Distillation Empty L2 Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: []
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

async function createTempDbPaths(l2Pack: KnowledgePack) {
  const dir = await mkdtemp(path.join(tmpdir(), "fxkm-teacher-distill-"));
  const l1Path = path.join(dir, "global.fxkm");
  const l2Path = path.join(dir, "env.fxkm");
  const wsDir = path.join(dir, "workspace-wal");
  await mkdir(wsDir, { recursive: true });
  await writeKnowledgePackToModelDb({ filePath: l1Path, pack: FLUXIQ_GLOBAL_MODEL_V0 });
  await writeKnowledgePackToModelDb({ filePath: l2Path, pack: l2Pack });
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, l1Path, l2Path, wsDir };
}

function buildL25TransitionRule(params: {
  readonly id: string;
  readonly extraAttr: string;
  readonly extraValue: string;
  readonly supportCount?: number;
  readonly counterexamples?: number;
  readonly labelLiteral?: string;
  readonly updatedAtMs?: number;
}): TransitionRule {
  const when: ConditionClause[] = [
    clause(atom("offers_action", v("$target", "nodeId"), lit("activate"))),
    clause(atom("node_attr", v("$target", "nodeId"), lit("role"), lit("button"))),
    clause(atom("node_attr", v("$target", "nodeId"), lit("label"), lit(params.labelLiteral ?? "Confirm"))),
    clause(atom("node_attr", v("$target", "nodeId"), lit(params.extraAttr), lit(params.extraValue)))
  ];
  return {
    kind: "transition",
    id: params.id,
    name: params.id,
    layer: "l2_5_workspace",
    evidenceGrade: "validated",
    provenance: {
      supportCount: params.supportCount ?? 2,
      distinctContextCount: 1,
      logicalCounterexampleCount: params.counterexamples ?? 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: params.updatedAtMs ?? 1_000,
      linguisticMatchStrength: 1,
      supportIds: [`sup_${params.id}`],
      logicalCounterexampleIds: [],
      source: "default_host.l25_teacher_demo",
      updatedAtMs: params.updatedAtMs ?? 1_000
    },
    when,
    do: { action: "activate", target: v("$target", "nodeId") },
    expect: [{ kind: "attr_changed", target: v("$target", "nodeId"), attribute: "panelState", expectedValue: lit("confirmed") }],
    safety: "reversible",
    enabled: true
  };
}

describe("teacher distillation and sleep consolidation wiring", () => {
  it("compiles one verified teacher/demo step with distractors into an L2.5 rule that fires with 0 LLM calls on unseen views, deduplicates across contexts, and preserves lasting safety", async () => {
    const env = buildEnv();
    const l2Pack = buildEmptyL2Pack();
    const seedKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], env);
    const { l1Path, l2Path, wsDir } = await createTempDbPaths(l2Pack);
    const logs: FluxNodeSymbolicEngineLog[] = [];
    const onLearned = vi.fn();

    const beforeView: EnvironmentView = {
      settled: true,
      context: { url: `https://alpha.example/dispatch?token=${RAW_URL_TOKEN}` },
      nodes: [
        { ref: "orig_ref_cancel", attributes: { role: "button", kind: "secondary", label: "Cancel", panelState: "pending", apiToken: RAW_SECRET }, actions: ["activate"] },
        { ref: "orig_ref_preview", attributes: { role: "button", kind: "preview", label: "Preview Draft", panelState: "pending" }, actions: ["activate"] },
        { ref: "orig_ref_confirm", attributes: { role: "button", kind: "primary", label: "Confirm Dispatch", panelState: "pending", apiToken: RAW_SECRET }, actions: ["activate", "finalize"] }
      ]
    };
    const afterView: EnvironmentView = {
      settled: true,
      context: { url: `https://alpha.example/done?token=${RAW_URL_TOKEN}` },
      nodes: [
        { ref: "orig_ref_cancel", attributes: { role: "button", kind: "secondary", label: "Cancel", panelState: "pending" }, actions: ["activate"] },
        { ref: "orig_ref_confirm", attributes: { role: "button", kind: "primary", label: "Confirm Dispatch", panelState: "confirmed" }, actions: ["activate", "finalize"] }
      ]
    };

    const beforeWm = ingestEnvironmentView({ environment: env, view: beforeView, lexicon: seedKb.lexicon, viewSequence: 0 });
    const confirmNodeId = [...beforeWm.nodes.values()].find((n) => n.attributes.label === "Confirm Dispatch")?.nodeId;
    const previewNodeId = [...beforeWm.nodes.values()].find((n) => n.attributes.label === "Preview Draft")?.nodeId;
    expect(confirmNodeId).toBeDefined();
    expect(previewNodeId).toBeDefined();

    const proofTree: ContrastiveProofTree = {
      id: "pt_teacher_1",
      snapshotId: beforeWm.snapshotId,
      modelDigest: seedKb.modelDigest,
      stepIndex: 0,
      decidedAtMs: 5_000,
      goalId: "confirm-dispatch",
      derivation: [],
      runnerUps: [
        {
          ruleId: "l2.distractor.preview",
          ruleKind: "transition",
          layer: "l2_environment",
          evidenceGrade: "hypothesis",
          reason: "precondition_false",
          failedConditions: [clause(atom("node_attr", { kind: "nodeId", nodeId: previewNodeId! }, lit("kind"), lit("preview")))]
        }
      ]
    };

    const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    try {
      const distilled = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb: seedKb,
        beforeView,
        chosenAction: { action: "activate", targetNodeId: confirmNodeId! },
        afterView,
        proofTree,
        flowId: "flow-teacher-1",
        goalId: "confirm-dispatch",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry),
        onLearned,
        nowMs: 5_000
      });
      expect(distilled.ok).toBe(true);
      expect(distilled.persisted).toBe(true);
      expect(distilled.deduplicated).toBe(false);
      expect(distilled.compileResult.fullyDiscriminated).toBe(true);
      expect(distilled.rule?.layer).toBe("l2_5_workspace");
      expect(distilled.rule?.safety).toBe("reversible");
      expect(onLearned).toHaveBeenCalledTimes(1);
      expect(logs.some((l) => l.event === "l25_learned" && l.rulesLearned === 1)).toBe(true);

      // Re-distill same step in a second origin -> deduplicates into the single rule and advances context count to 2.
      const secondDistilled = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb: seedKb,
        beforeView: { ...beforeView, context: { url: `https://beta.example/dispatch?token=${RAW_URL_TOKEN}_2` } },
        chosenAction: { action: "activate", targetNodeId: confirmNodeId! },
        afterView: { ...afterView, context: { url: `https://beta.example/done?token=${RAW_URL_TOKEN}_2` } },
        proofTree,
        flowId: "flow-teacher-2",
        goalId: "confirm-dispatch",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry),
        nowMs: 6_000
      });
      expect(secondDistilled.ok).toBe(true);
      expect(secondDistilled.persisted).toBe(true);
      expect(secondDistilled.deduplicated).toBe(true);
      expect(secondDistilled.rule?.id).toBe(distilled.rule?.id);
      expect(secondDistilled.rule?.provenance.supportCount).toBe(2);
      expect(secondDistilled.rule?.provenance.distinctContextCount).toBe(2);

      // Fail-closed lasting safety preservation via declared lasting action.
      const lastingDistilled = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb: seedKb,
        beforeView,
        chosenAction: { action: "finalize", targetNodeId: confirmNodeId! },
        afterView,
        flowId: "flow-teacher-lasting",
        goalId: "finalize-dispatch",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry),
        nowMs: 7_000
      });
      expect(lastingDistilled.ok).toBe(true);
      expect(lastingDistilled.rule?.safety).toBe("lasting");

      // Fail-closed lasting safety preservation via proofTree blocked_by_safety runner-up on a distinct action target.
      const blockedBefore: EnvironmentView = {
        settled: true,
        context: { url: "https://alpha.example/transfer" },
        nodes: [
          { ref: "blk_ref_cancel", attributes: { role: "button", kind: "secondary", label: "Back", panelState: "pending" }, actions: ["activate"] },
          { ref: "blk_ref_transfer", attributes: { role: "button", kind: "transfer", label: "Send Transfer", panelState: "pending" }, actions: ["activate"] }
        ]
      };
      const blockedAfter: EnvironmentView = {
        settled: true,
        context: { url: "https://alpha.example/transfer-done" },
        nodes: [
          { ref: "blk_ref_transfer", attributes: { role: "button", kind: "transfer", label: "Send Transfer", panelState: "confirmed" }, actions: ["activate"] }
        ]
      };
      const blockedWm = ingestEnvironmentView({ environment: env, view: blockedBefore, lexicon: seedKb.lexicon, viewSequence: 0 });
      const blockedTargetId = [...blockedWm.nodes.values()].find((n) => n.attributes.label === "Send Transfer")?.nodeId!;
      const blockedTree: ContrastiveProofTree = {
        ...proofTree,
        id: "pt_blocked",
        runnerUps: [{ ruleId: "rule.activate.guard", ruleKind: "transition", layer: "l2_5_workspace", evidenceGrade: "validated", reason: "blocked_by_safety" }]
      };
      const blockedDistilled = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb: seedKb,
        beforeView: blockedBefore,
        chosenAction: { action: "activate", targetNodeId: blockedTargetId },
        afterView: blockedAfter,
        proofTree: blockedTree,
        ruleId: "l25.blocked.activate",
        flowId: "flow-teacher-blocked",
        goalId: "blocked-dispatch",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry),
        nowMs: 8_000
      });
      expect(blockedDistilled.ok).toBe(true);
      expect(blockedDistilled.deduplicated).toBe(false);
      expect(blockedDistilled.rule?.safety).toBe("lasting");
    } finally {
      await db.close();
    }

    // Reopen fresh DB from disk and run compiled L2.5 rule on a novel unseen view with completely different refs and 0 LLM calls.
    const reopened = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    try {
      const persisted = (await reopened.getAllRules()).filter((r): r is TransitionRule => r.layer === "l2_5_workspace" && r.kind === "transition");
      expect(persisted.filter((r) => r.do.action === "activate" && r.safety === "reversible")).toHaveLength(1);
      const serialized = JSON.stringify(persisted);
      expect(serialized).not.toContain("orig_ref_confirm");
      expect(serialized).not.toContain("orig_ref_cancel");
      expect(serialized).not.toContain("orig_ref_preview");
      expect(serialized).not.toContain(RAW_SECRET);
      expect(serialized).not.toContain(RAW_URL_TOKEN);

      const rulePayload: KnowledgePackDigestInput = {
        schemaVersion: "1.0.0",
        id: "test.replayed.l25",
        version: "0.1.0",
        name: "Persisted L2.5 Rules",
        layer: "l2_5_workspace",
        dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
        facts: [],
        lexicon: [],
        rules: persisted.filter((r) => r.do.action === "activate" && r.safety === "reversible")
      };
      const learnedKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...rulePayload, digest: computeKnowledgePackDigest(rulePayload) }], env);
      const teacherSpy = vi.fn(() => {
        throw new Error("Teacher must never be called when compiled L2.5 rule fires");
      });
      let confirmed = false;
      const dispatchedRefs: string[] = [];
      const unseenView = (): EnvironmentView => ({
        settled: true,
        context: { url: "https://gamma.example/unseen" },
        nodes: [
          { ref: "unseen_ref_distractor_901", attributes: { role: "button", kind: "secondary", label: "Cancel", panelState: "pending" }, actions: ["activate"] },
          { ref: "unseen_ref_preview_902", attributes: { role: "button", kind: "preview", label: "Preview Draft", panelState: "pending" }, actions: ["activate"] },
          { ref: "unseen_ref_confirm_903", attributes: { role: "button", kind: "primary", label: "Confirm Dispatch", panelState: confirmed ? "confirmed" : "pending" }, actions: ["activate"] }
        ]
      });
      const goal: GoalSpec = {
        id: "confirm-dispatch-unseen",
        kind: "achieve_facts",
        facts: [clause(atom("node_attr", v("n", "nodeId"), lit("panelState"), lit("confirmed")))]
      };
      const outcome = await runSymbolicFluxNode({
        environment: env,
        kb: learnedKb,
        goal,
        options: {
          reasoner: "symbolic",
          mode: "explore",
          retries: 1,
          judge: "off",
          budgetUsd: 0,
          recordings: false,
          offlineEngine: false,
          prediction: "off",
          teacherOnGap: "off"
        },
        teacherPort: { proposeResolution: teacherSpy },
        getView: unseenView,
        dispatch: (req) => {
          if (req.targetRef !== undefined) dispatchedRefs.push(req.targetRef);
          confirmed = true;
          return { ok: true, view: unseenView() };
        }
      });
      expect(outcome.status).toBe("achieved");
      expect(outcome.llmCalls).toBe(0);
      expect(outcome.teacherCalls).toBe(0);
      expect(teacherSpy).not.toHaveBeenCalled();
      expect(dispatchedRefs).toEqual(["unseen_ref_confirm_903"]);
    } finally {
      await reopened.close();
    }
  });

  it("scrubs or rejects PII and secret values fail-closed and never overwrites refuted or higher-layer rules", async () => {
    const env = buildEnv();
    const l2Rule: TransitionRule = {
      ...buildL25TransitionRule({ id: "l2.protected.rule", extraAttr: "section", extraValue: "header" }),
      layer: "l2_environment"
    };
    const l2Payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0", id: "test.pii.l2", version: "0.1.0", name: "Protected L2",
      layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: [l2Rule]
    };
    const l2Pack: KnowledgePack = { ...l2Payload, digest: computeKnowledgePackDigest(l2Payload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], env);
    const { l1Path, l2Path, wsDir } = await createTempDbPaths(l2Pack);
    const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
    const logs: FluxNodeSymbolicEngineLog[] = [];

    try {
      const piiOnlyBefore: EnvironmentView = {
        settled: true,
        nodes: [
          { ref: "pii_ref_1", attributes: { role: "button", label: RAW_EMAIL, panelState: "pending" }, actions: ["activate"] },
          { ref: "pii_ref_2", attributes: { role: "button", label: "bob.other@example.org", panelState: "pending" }, actions: ["activate"] }
        ]
      };
      const piiOnlyAfter: EnvironmentView = {
        settled: true,
        nodes: [
          { ref: "pii_ref_1", attributes: { role: "button", label: RAW_EMAIL, panelState: "confirmed" }, actions: ["activate"] }
        ]
      };
      const piiWm = ingestEnvironmentView({ environment: env, view: piiOnlyBefore, lexicon: kb.lexicon, viewSequence: 0 });
      const piiTarget = [...piiWm.nodes.values()].find((n) => n.attributes.label === RAW_EMAIL)?.nodeId!;

      // Case 1: Sole distinguishing attribute is PII email -> fail-closed rejection, nothing persisted.
      const rejectedPii = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb,
        beforeView: piiOnlyBefore,
        chosenAction: { action: "activate", targetNodeId: piiTarget },
        afterView: piiOnlyAfter,
        flowId: "flow-pii",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      expect(rejectedPii.ok).toBe(false);
      expect(rejectedPii.persisted).toBe(false);
      expect(rejectedPii.compileResult.scrubbedItems.some((item) => item.reason === "email_literal")).toBe(true);

      // Case 2: Custom secret key from secretInputNames in chosenAction.params -> fail-closed rejection.
      const safeBefore: EnvironmentView = {
        settled: true,
        nodes: [
          { ref: "safe_ref_1", attributes: { role: "button", kind: "primary", label: "Approve", panelState: "pending", apiToken: RAW_SECRET }, actions: ["activate"] },
          { ref: "safe_ref_2", attributes: { role: "button", kind: "secondary", label: "Reject", panelState: "pending" }, actions: ["activate"] }
        ]
      };
      const safeAfter: EnvironmentView = {
        settled: true,
        nodes: [
          { ref: "safe_ref_1", attributes: { role: "button", kind: "primary", label: "Approve", panelState: "confirmed" }, actions: ["activate"] }
        ]
      };
      const safeWm = ingestEnvironmentView({ environment: env, view: safeBefore, lexicon: kb.lexicon, viewSequence: 0 });
      const safeTarget = [...safeWm.nodes.values()].find((n) => n.attributes.label === "Approve")?.nodeId!;

      const rejectedSecret = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb,
        beforeView: safeBefore,
        chosenAction: { action: "activate", targetNodeId: safeTarget, params: { customCode: RAW_CUSTOM_SECRET } },
        afterView: safeAfter,
        flowId: "flow-secret",
        secretInputNames: ["apiToken", "customCode"],
        onLog: (entry) => logs.push(entry)
      });
      expect(rejectedSecret.ok).toBe(false);
      expect(rejectedSecret.persisted).toBe(false);
      expect(rejectedSecret.reasons).toContain("l25_demo_rejected_secret_or_ref");

      // Case 3: Higher-layer ID collision is blocked.
      const rejectedCollision = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb,
        beforeView: safeBefore,
        chosenAction: { action: "activate", targetNodeId: safeTarget },
        afterView: safeAfter,
        ruleId: l2Rule.id,
        flowId: "flow-collision",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      expect(rejectedCollision.ok).toBe(false);
      expect(rejectedCollision.persisted).toBe(false);
      expect(rejectedCollision.reasons).toContain("l25_demo_id_conflicts_with_higher_layer");

      // Case 4: Refuted L2.5 rule is never overwritten.
      const refuted: TransitionRule = {
        ...buildL25TransitionRule({ id: "l25.refuted.rule", extraAttr: "section", extraValue: "footer" }),
        evidenceGrade: "refuted"
      };
      db.getNativeStore().upsertRule(encodeRuleForFxkm(refuted));
      const rejectedRefuted = await distillContrastiveDemoToL25({
        activeDb: db,
        environment: env,
        kb,
        beforeView: safeBefore,
        chosenAction: { action: "activate", targetNodeId: safeTarget },
        afterView: safeAfter,
        ruleId: refuted.id,
        flowId: "flow-refuted",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      expect(rejectedRefuted.ok).toBe(false);
      expect(rejectedRefuted.persisted).toBe(false);
      expect(rejectedRefuted.reasons).toContain("l25_demo_rule_refuted");

      // Case 5: learnToL25FromRecordings accepts explicit guidedSteps and scrubs email param into $recipient variable.
      await learnToL25FromRecordings({
        activeDb: db,
        environment: env,
        kb,
        recordings: [],
        guidedSteps: [
          { beforeView: safeBefore, chosenAction: { action: "activate", targetNodeId: safeTarget, params: { recipient: RAW_EMAIL } }, afterView: safeAfter }
        ],
        flowId: "flow-guided-batch",
        goalId: "approve-goal",
        secretInputNames: ["apiToken"],
        onLog: (entry) => logs.push(entry)
      });
      const allL25 = (await db.getAllRules()).filter((r) => r.layer === "l2_5_workspace" && r.id !== refuted.id);
      expect(allL25).toHaveLength(1);
      const serialized = JSON.stringify(allL25[0]);
      expect(serialized).not.toContain(RAW_EMAIL);
      expect(serialized).not.toContain(RAW_SECRET);
      expect(serialized).not.toContain(RAW_CUSTOM_SECRET);
      expect(serialized).not.toContain("safe_ref_1");
      if (allL25[0]?.kind === "transition") {
        expect(allL25[0].do.params?.recipient).toEqual({ kind: "variable", name: "$recipient", valueType: "string" });
      }
    } finally {
      await db.close();
    }
  });

  it("consolidates 3 multi-context L2.5 rules into 1 compact L2 rule, prunes contradicted/PII rules, deduplicates IDs, and rolls back regressions", () => {
    const r1 = buildL25TransitionRule({ id: "l25.ctx1.confirm", extraAttr: "section", extraValue: "alpha", updatedAtMs: 1_000 });
    const r1Stale = buildL25TransitionRule({ id: "l25.ctx1.confirm", extraAttr: "section", extraValue: "stale", updatedAtMs: 500 });
    const r2 = buildL25TransitionRule({ id: "l25.ctx2.confirm", extraAttr: "section", extraValue: "beta", updatedAtMs: 2_000 });
    const r3 = buildL25TransitionRule({ id: "l25.ctx3.confirm", extraAttr: "section", extraValue: "gamma", updatedAtMs: 3_000 });
    const contradicted = buildL25TransitionRule({ id: "l25.bad.contradicted", extraAttr: "section", extraValue: "bad", supportCount: 1, counterexamples: 5 });
    const piiRule = buildL25TransitionRule({ id: "l25.bad.pii", extraAttr: "section", extraValue: "pii", labelLiteral: RAW_EMAIL });

    const consolidated = consolidateWorkspaceLearnedRules([r1Stale, r1, r2, r3, contradicted, piiRule], {
      contextByRuleId: {
        [r1.id]: "origin_alpha",
        [r2.id]: "origin_beta",
        [r3.id]: "origin_gamma"
      },
      minDistinctContexts: 3,
      nowMs: 10_000
    });
    expect(consolidated.graduatedRules).toHaveLength(1);
    const graduated = consolidated.graduatedRules[0]!;
    expect(graduated.layer).toBe("l2_environment");
    expect(consolidated.mergedGroups).toHaveLength(1);
    expect(consolidated.mergedGroups[0]?.graduationStage).toBe("l2_5_to_l2");
    expect(consolidated.mergedGroups[0]?.sourceRuleIds).toEqual([r1.id, r2.id, r3.id]);
    expect(consolidated.mergedGroups[0]?.distinctContextCount).toBe(3);
    expect(consolidated.prunedRuleIds).toEqual([contradicted.id]);
    expect(consolidated.privacyRejectedRuleIds).toEqual([piiRule.id]);
    expect(consolidated.retainedRules).toHaveLength(0);
    expect(consolidated.stats.inputRuleCount).toBe(5);
    expect(consolidated.stats.compressionRatio).toBeLessThan(1);

    // Zero-regression rollback retains all 3 original L2.5 rules when replay verification fails.
    const rolledBack = consolidateWorkspaceLearnedRules([r1, r2, r3], {
      contextByRuleId: {
        [r1.id]: "origin_alpha",
        [r2.id]: "origin_beta",
        [r3.id]: "origin_gamma"
      },
      minDistinctContexts: 3,
      verifyRegression: () => ({
        ok: false,
        regressedTraceIds: ["trace-alpha-2"],
        reason: "Dropped section guard regressed trace-alpha-2."
      })
    });
    expect(rolledBack.graduatedRules).toHaveLength(0);
    expect(rolledBack.rolledBackMerges).toHaveLength(1);
    expect(rolledBack.rolledBackMerges[0]?.regressedTraceIds).toEqual(["trace-alpha-2"]);
    expect(rolledBack.rolledBackMerges[0]?.sourceRuleIds).toEqual([r1.id, r2.id, r3.id]);
    expect(rolledBack.retainedRules.map((r) => r.id)).toEqual([r1.id, r2.id, r3.id]);
  });

  it("default-host forwards verified live teacher-resolved steps into learnToL25FromRecordings and skips failed or disabled runs", async () => {
    const env = buildEnv();
    const l2Pack = buildEmptyL2Pack();
    const seedKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, l2Pack], env);
    const goal: GoalSpec = {
      id: "confirm-dispatch-live",
      kind: "achieve_facts",
      facts: [clause(atom("node_attr", v("n", "nodeId"), lit("panelState"), lit("confirmed")))]
    };
    const buildRequest = (flowId: string): FluxNodeSymbolicRuntimeRequest => {
      const parsed = parseFluxNodeSpec({
        name: "live-teacher-flow",
        runtime: "neutral",
        start: "neutral://home",
        goal: "Confirm dispatch",
        inputs: { type: "object", properties: { apiToken: { type: "string", format: "secret" } }, required: ["apiToken"] },
        scope: { acts: [] },
        hasCheck: false,
        options: { reasoner: "symbolic", offlineEngine: true, recordings: true, teacherOnGap: "auto" }
      });
      if (!parsed.ok) throw new Error(parsed.issues.map((i) => i.message).join("; "));
      const spec = parsed.value;
      return {
        registered: { name: spec.name, flowId, projectId: "proj-teacher-live", spec, specHash: "b".repeat(64), flowPath: `nodes/test/${flowId}`, registeredAt: 1_000 },
        spec, runId: `run-${flowId}`, flowId, projectId: "proj-teacher-live", actScope: "scope-teacher-live",
        goalText: "Confirm dispatch", inputs: {},
        options: { retries: 1, judge: "off", budgetUsd: 0, mode: "explore", recordings: true, offlineEngine: true, prediction: "off", teacherOnGap: "auto" },
        repeatPolicy: { mode: "strict" }, permittedConsequences: [], permittedActs: []
      };
    };

    const runScenario = async (opts: { readonly flowId: string; readonly dispatchOk: boolean; readonly enableL25Learning?: boolean }) => {
      const { l1Path, l2Path, wsDir } = await createTempDbPaths(l2Pack);
      const db = await openLayeredModelDatabase({ globalPath: l1Path, envPaths: [l2Path], workspacePath: wsDir });
      const logs: FluxNodeSymbolicEngineLog[] = [];
      let confirmed = false;
      const makeView = (): EnvironmentView => ({
        settled: true,
        context: { url: `https://live-teacher.example/dispatch?token=${RAW_URL_TOKEN}` },
        nodes: [
          { ref: "live_ref_cancel", attributes: { role: "button", kind: "secondary", label: "Cancel", panelState: "pending", apiToken: RAW_SECRET }, actions: ["activate"] },
          { ref: "live_ref_confirm", attributes: { role: "button", kind: "primary", label: "Confirm Dispatch", panelState: confirmed ? "confirmed" : "pending", apiToken: RAW_SECRET }, actions: ["activate"] }
        ]
      });
      const host = createFluxNodeSymbolicHost({
        modelDb: db,
        onEngineLog: (entry) => logs.push(entry),
        resolveEnvironment: () => ({
          environment: env,
          kb: seedKb,
          goal,
          ...(opts.enableL25Learning !== undefined ? { enableL25Learning: opts.enableL25Learning } : {}),
          getView: makeView,
          dispatch: () => {
            if (!opts.dispatchOk) return { ok: false, error: "button_not_ready", view: makeView() };
            confirmed = true;
            return { ok: true, view: makeView() };
          },
          teacherPort: {
            proposeResolution: (req) => {
              const target = req.nodes.find((n) => n.attributes.label === "Confirm Dispatch");
              return { status: "proposed", action: "activate", ...(target !== undefined ? { targetNodeId: target.nodeId } : {}), rationale: "Click Confirm Dispatch." };
            }
          }
        })
      });
      try {
        const binding = await host.prepare(buildRequest(opts.flowId));
        const outcome = await runSymbolicFluxNode({
          environment: binding.environment,
          kb: binding.kb,
          goal: binding.goal as GoalSpec,
          options: { reasoner: "symbolic", mode: "explore", retries: 1, judge: "off", budgetUsd: 0, recordings: true, offlineEngine: true, prediction: "off", teacherOnGap: "auto" },
          getView: binding.getView,
          dispatch: binding.dispatch,
          ...(binding.teacherPort !== undefined ? { teacherPort: binding.teacherPort } : {}),
          ...(binding.onGapResolution !== undefined ? { onGapResolution: binding.onGapResolution } : {}),
          ...(binding.verifyOffline !== undefined ? { verifyOffline: binding.verifyOffline } : {}),
          ...(binding.onSaveRecording !== undefined ? { onSaveRecording: binding.onSaveRecording } : {}),
          ...(binding.decideStep !== undefined ? { decideStep: binding.decideStep } : {})
        });
        await binding.close?.();
        return { l1Path, l2Path, wsDir, logs, outcome };
      } finally {
        await host.close();
        await db.close();
      }
    };

    const okRun = await runScenario({ flowId: "flow-live-teacher-ok", dispatchOk: true });
    expect(okRun.outcome.status).toBe("achieved");
    expect(okRun.outcome.teacherResolutions).toBe(1);
    expect(okRun.logs.some((entry) => entry.event === "l25_learned" && (entry.rulesLearned ?? 0) >= 1)).toBe(true);
    const reopenedOk = await openLayeredModelDatabase({ globalPath: okRun.l1Path, envPaths: [okRun.l2Path], workspacePath: okRun.wsDir });
    try {
      const persisted = (await reopenedOk.getAllRules()).filter((r): r is TransitionRule => r.layer === "l2_5_workspace" && r.kind === "transition");
      const teacherRules = persisted.filter((r) => r.provenance.source === "default_host.l25_teacher_demo");
      expect(teacherRules).toHaveLength(1);
      expect(teacherRules[0]?.safety).toBe("reversible");
      const serialized = JSON.stringify(teacherRules[0]);
      expect(serialized).not.toContain("live_ref_confirm");
      expect(serialized).not.toContain(RAW_SECRET);
      expect(serialized).not.toContain(RAW_URL_TOKEN);
    } finally {
      await reopenedOk.close();
    }

    const failedRun = await runScenario({ flowId: "flow-live-teacher-fail", dispatchOk: false });
    expect(failedRun.outcome.status).toBe("failed");
    const reopenedFail = await openLayeredModelDatabase({ globalPath: failedRun.l1Path, envPaths: [failedRun.l2Path], workspacePath: failedRun.wsDir });
    try {
      expect((await reopenedFail.getAllRules()).filter((r) => r.layer === "l2_5_workspace")).toEqual([]);
    } finally {
      await reopenedFail.close();
    }

    const disabledRun = await runScenario({ flowId: "flow-live-teacher-disabled", dispatchOk: true, enableL25Learning: false });
    expect(disabledRun.outcome.status).toBe("achieved");
    const reopenedDisabled = await openLayeredModelDatabase({ globalPath: disabledRun.l1Path, envPaths: [disabledRun.l2Path], workspacePath: disabledRun.wsDir });
    try {
      expect((await reopenedDisabled.getAllRules()).filter((r) => r.layer === "l2_5_workspace")).toEqual([]);
    } finally {
      await reopenedDisabled.close();
    }
  });
});
