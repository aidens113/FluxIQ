import type {
  ContrastiveProofTree,
  GoalSpec,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import {
  evaluateConditionClauses,
  runStratifiedInference,
  type UnificationContext
} from "../../inference/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  compileContrastiveDemoRule,
  compileDemonstratedSequence,
  detectSensitiveLiteralReason
} from "../contrastive-demo-compiler.ts";

const env = defineEnvironment({
  id: "synthetic-demo-env",
  title: "Contrastive Demo Compiler Test Environment",
  runtime: "synthetic-demo-env",
  attributes: {
    role: { weight: 3, compare: "exact" },
    label: { weight: 3, compare: "exact" },
    status: { state: true },
    note: { weight: 1, compare: "exact" },
    contact: { weight: 1, compare: "exact" },
    phone: { weight: 1, compare: "exact" },
    accountCode: { weight: 1, compare: "exact" },
    password: { weight: 1, compare: "exact" },
    token: { weight: 1, compare: "exact" },
    secret: { weight: 1, compare: "exact" },
    cvv: { weight: 1, compare: "exact" },
    ssn: { weight: 1, compare: "exact" },
    otp: { weight: 1, compare: "exact" },
    api_key: { weight: 1, compare: "exact" },
    internal_code: { weight: 1, compare: "exact" },
    hiddenFlag: { weight: 1, showToModel: false }
  },
  identity: {
    idFrom: ["role", "label"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  },
  actions: {
    activate: {
      description: "Activate a control.",
      params: z.object({
        target: environmentNodeId(),
        memo: z.string().optional(),
        api_key: z.string().optional(),
        contact: z.string().optional()
      }),
      returns: "view"
    },
    read_item: {
      description: "Read item data.",
      params: z.object({ target: environmentNodeId() }),
      returns: "data"
    },
    commit_transfer: {
      description: "Commit a lasting transfer.",
      params: z.object({ target: environmentNodeId() }),
      returns: "view",
      lasting: "money"
    }
  },
  guidance: { instructions: "Compile minimal safe rules from demonstrations." },
  words: { view: "state", node: "entity" }
});

function buildEmptyPack(rules: KnowledgePack["rules"]): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0",
    id: "test.demo.pack",
    version: "0.0.1",
    name: "Demo Pack",
    layer: "l2_5_workspace" as const,
    environmentId: env.id,
    facts: [],
    lexicon: [],
    rules
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

function findMatchingTargets(
  view: EnvironmentView,
  rule: NonNullable<ReturnType<typeof compileContrastiveDemoRule>["rule"]>
): string[] {
  const kb = compileKnowledgeBase([buildEmptyPack([rule])]);
  const wm = ingestEnvironmentView({ environment: env, view, viewSequence: 0, observedAtMs: 5_000 });
  const inference = runStratifiedInference({ kb, workingMemory: wm });
  const ctx: UnificationContext = {
    kb,
    workingMemory: wm,
    derivedFacts: inference.derivedFacts,
    derivedFactsByPredicate: inference.derivedFactsByPredicate,
    extraFacts: inference.extraFacts,
    inputBindings: inference.inputBindings
  };
  const evaluation = evaluateConditionClauses(rule.when, ctx);
  const targets = new Set<string>();
  if (evaluation.truth === "true") {
    for (const match of evaluation.matches) {
      const targetTerm = match.bindings.$target;
      if (targetTerm?.kind === "nodeId") targets.add(targetTerm.nodeId);
    }
  }
  return [...targets];
}

function makeProofTree(overrides: Partial<ContrastiveProofTree>): ContrastiveProofTree {
  return {
    id: "pt_1",
    snapshotId: "snap_1",
    modelDigest: "digest_1",
    stepIndex: 0,
    decidedAtMs: 2_000,
    derivation: [],
    runnerUps: [],
    ...overrides
  };
}

describe("compileContrastiveDemoRule (Moonshot #12)", () => {
  it("compiles a minimal generalized rule from 1 demo with 3 distracting siblings and selects the right target on an unseen view", () => {
    const beforeView: EnvironmentView = {
      settled: true,
      context: { screen: "editor" },
      nodes: [
        {
          ref: "panel_a",
          attributes: { role: "panel", label: "Toolbar" },
          children: [
            { ref: "btn_target", attributes: { role: "control", label: "Save Profile" }, actions: ["activate"] },
            { ref: "btn_cancel", attributes: { role: "control", label: "Cancel Profile" }, actions: ["activate"] },
            { ref: "btn_delete", attributes: { role: "control", label: "Delete Draft" }, actions: ["activate"] },
            { ref: "btn_reset", attributes: { role: "control", label: "Reset Form" }, actions: ["activate"] }
          ]
        }
      ]
    };
    const afterView: EnvironmentView = {
      settled: true,
      context: { screen: "saved" },
      nodes: [
        {
          ref: "panel_a",
          attributes: { role: "panel", label: "Toolbar" },
          children: [
            { ref: "btn_target", attributes: { role: "control", label: "Save Profile", status: "done" }, actions: ["activate"] },
            { ref: "toast_ok", attributes: { role: "notice", status: "confirmed" } }
          ]
        }
      ]
    };

    const result = compileContrastiveDemoRule({
      beforeView,
      afterView,
      environment: env,
      chosenAction: { action: "activate", targetRef: "btn_target", dataReturned: { saved: true } },
      nowMs: 1_500
    });

    expect(result.ok).toBe(true);
    expect(result.fullyDiscriminated).toBe(true);
    expect(result.safety).toEqual({
      level: "reversible",
      isLasting: false,
      requiresPermission: false,
      reason: "declared_reversible_action"
    });
    expect(result.harvestedHardNegatives.filter((h) => h.source === "sibling_node")).toHaveLength(3);
    expect(result.rule).toBeDefined();
    const rule = result.rule!;

    // Prefers token-level text_contains("save") over brittle exact label or concrete nodeId
    expect(rule.when.some((c) => c.atom.predicate === "offers_action")).toBe(true);
    expect(rule.when.some((c) => c.atom.predicate === "text_contains" && c.atom.args[2]?.kind === "literal" && c.atom.args[2].value === "save")).toBe(true);
    expect(JSON.stringify(rule.when)).not.toContain("btn_target");

    // Captures verified causal diff expectations
    expect(rule.expect.some((e) => e.kind === "context_changed" && e.field === "screen")).toBe(true);
    expect(rule.expect.some((e) => e.kind === "attr_changed" && e.attribute === "status")).toBe(true);
    expect(rule.expect.some((e) => e.kind === "node_added")).toBe(true);
    expect(rule.expect.some((e) => e.kind === "data_returned")).toBe(true);

    // Passes Static Knowledge Verifier
    const verification = verifyKnowledgeBase([buildEmptyPack([rule])], env);
    expect(verification.ok).toBe(true);

    // Replays cleanly on a NOVEL unseen view with different refs, container, and label suffix!
    const unseenView: EnvironmentView = {
      settled: true,
      context: { screen: "editor_v2" },
      nodes: [
        {
          ref: "totally_different_container_99",
          attributes: { role: "region", label: "Header Actions" },
          children: [
            { ref: "unseen_x1", attributes: { role: "control", label: "Cancel Profile Changes" }, actions: ["activate"] },
            { ref: "unseen_x2", attributes: { role: "control", label: "Delete Draft Now" }, actions: ["activate"] },
            { ref: "unseen_right", attributes: { role: "control", label: "Save Changes Copy" }, actions: ["activate"] },
            { ref: "unseen_x3", attributes: { role: "control", label: "Reset Form Fields" }, actions: ["activate"] }
          ]
        }
      ]
    };
    const unseenWm = ingestEnvironmentView({ environment: env, view: unseenView, viewSequence: 0, observedAtMs: 5_000 });
    const matchedIds = findMatchingTargets(unseenView, rule);
    expect(matchedIds).toHaveLength(1);
    expect(unseenWm.resolveRef(matchedIds[0]!)).toBe("unseen_right");
  });

  it("uses parent region context when siblings share identical target attributes and harvests proof-tree hard negatives", () => {
    const beforeView: EnvironmentView = {
      settled: true,
      context: { screen: "review" },
      nodes: [
        {
          ref: "dlg",
          attributes: { role: "dialog", label: "Confirm Removal" },
          children: [{ ref: "ok_dlg", attributes: { role: "control", label: "Confirm" }, actions: ["activate"] }]
        },
        {
          ref: "side",
          attributes: { role: "sidebar", label: "Tools" },
          children: [{ ref: "ok_side", attributes: { role: "control", label: "Confirm" }, actions: ["activate"] }]
        }
      ]
    };
    const beforeWm = ingestEnvironmentView({ environment: env, view: beforeView, viewSequence: 0, observedAtMs: 100 });
    const wrongNodeId = [...beforeWm.nodes.keys()].find((id) => beforeWm.resolveRef(id) === "ok_side")!;
    const proofTree = makeProofTree({
      winner: {
        ruleId: "rule.wrong",
        ruleKind: "transition",
        layer: "l2_5_workspace",
        evidenceGrade: "hypothesis",
        bindings: {},
        scoreBreakdown: {
          formulaVersion: "v1",
          layer: "l2_5_workspace",
          evidenceGrade: "hypothesis",
          totalScore: 1,
          tieBreakerId: "rule.wrong",
          contributions: [],
          provenance: { supportCount: 1, distinctContextCount: 1, logicalCounterexampleCount: 0, environmentFaultCount: 0, specificity: 1, recencyMs: 100, linguisticMatchStrength: 0, supportIds: [], logicalCounterexampleIds: [] }
        },
        action: { action: "activate", target: { kind: "nodeId", nodeId: wrongNodeId } }
      },
      runnerUps: [
        {
          ruleId: "rule.alt",
          ruleKind: "transition",
          layer: "l2_5_workspace",
          evidenceGrade: "hypothesis",
          reason: "precondition_false",
          failedConditions: [{ atom: { predicate: "node_attr", args: [{ kind: "nodeId", nodeId: wrongNodeId }, { kind: "literal", value: "status" }, { kind: "literal", value: "ready" }] }, expectedTruth: "true" }]
        }
      ]
    });

    const result = compileContrastiveDemoRule({
      beforeView,
      afterView: { settled: true, context: { screen: "removed" }, nodes: [] },
      environment: env,
      chosenAction: { action: "activate", targetRef: "ok_dlg" },
      contrastiveProofTree: proofTree
    });

    expect(result.ok).toBe(true);
    expect(result.fullyDiscriminated).toBe(true);
    expect(result.harvestedHardNegatives.some((h) => h.source === "proof_tree_overridden_winner" && h.nodeId === wrongNodeId)).toBe(true);
    expect(result.rule!.when.some((c) => c.atom.predicate === "child_of")).toBe(true);
    expect(result.rule!.when.some((c) => c.atom.predicate === "node_attr" && c.atom.args[2]?.kind === "literal" && c.atom.args[2].value === "dialog")).toBe(true);
    expect(result.rule!.expect.some((e) => e.kind === "node_removed")).toBe(true);

    const unseenRegionView: EnvironmentView = {
      settled: true,
      context: { screen: "review_v2" },
      nodes: [
        {
          ref: "new_side",
          attributes: { role: "sidebar", label: "Side" },
          children: [{ ref: "new_side_btn", attributes: { role: "control", label: "Confirm" }, actions: ["activate"] }]
        },
        {
          ref: "new_dlg",
          attributes: { role: "dialog", label: "Delete Prompt" },
          children: [{ ref: "new_dlg_btn", attributes: { role: "control", label: "Confirm" }, actions: ["activate"] }]
        }
      ]
    };
    const unseenWm = ingestEnvironmentView({ environment: env, view: unseenRegionView, viewSequence: 0, observedAtMs: 500 });
    const matchedIds = findMatchingTargets(unseenRegionView, result.rule!);
    expect(matchedIds).toHaveLength(1);
    expect(unseenWm.resolveRef(matchedIds[0]!)).toBe("new_dlg_btn");
  });

  it("scrubs all secret attributes and PII literals so user data never leaks into emitted rules", () => {
    const secrets = [
      "hunter2-pass",
      "tok-super-secret",
      "raw-secret-val",
      "942",
      "123-45-6789",
      "482910",
      "sk-live-secret-key-99999",
      "alice@example.com",
      "+1 (555) 234-5678",
      "4111111111111111",
      "hidden-val-xyz",
      "secret-node-code",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sigval"
    ];

    const beforeView: EnvironmentView = {
      settled: true,
      context: { screen: "profile" },
      nodes: [
        {
          ref: "save_btn",
          secret: ["internal_code"],
          attributes: {
            role: "primary_action",
            label: "Update Account",
            password: secrets[0]!,
            token: secrets[1]!,
            secret: secrets[2]!,
            cvv: secrets[3]!,
            ssn: secrets[4]!,
            otp: secrets[5]!,
            api_key: secrets[6]!,
            contact: secrets[7]!,
            phone: secrets[8]!,
            accountCode: secrets[9]!,
            hiddenFlag: secrets[10]!,
            internal_code: secrets[11]!,
            note: `Bearer ${secrets[12]!}`
          },
          actions: ["activate"]
        },
        {
          ref: "cancel_btn",
          attributes: { role: "secondary_action", label: "Cancel" },
          actions: ["activate"]
        }
      ]
    };
    const afterView: EnvironmentView = {
      settled: true,
      context: { screen: "profile_alice@example.com" },
      nodes: [
        {
          ref: "save_btn",
          attributes: { role: "primary_action", label: "Update Account", contact: "bob@example.com", token: "tok-after-secret" },
          actions: ["activate"]
        }
      ]
    };

    const result = compileContrastiveDemoRule({
      beforeView,
      afterView,
      environment: env,
      chosenAction: {
        action: "activate",
        targetRef: "save_btn",
        params: { api_key: secrets[6]!, contact: "charlie@example.com", memo: "safe_note" }
      }
    });

    expect(result.ok).toBe(true);
    expect(result.scrubbedItems.length).toBeGreaterThanOrEqual(10);
    const serialized = JSON.stringify(result);
    for (const secretVal of secrets) {
      expect(serialized).not.toContain(secretVal);
    }
    expect(serialized).not.toContain("bob@example.com");
    expect(serialized).not.toContain("charlie@example.com");
    expect(result.rule!.do.params?.api_key).toBeUndefined();
    expect(result.rule!.do.params?.contact).toEqual({ kind: "variable", name: "$contact", valueType: "string" });
    expect(result.rule!.do.params?.memo).toEqual({ kind: "literal", value: "safe_note" });
    expect(detectSensitiveLiteralReason("2026-12-26")).toBeUndefined();
    expect(detectSensitiveLiteralReason(42)).toBeUndefined();
    expect(detectSensitiveLiteralReason("alice@example.com")).toBe("email_literal");
    expect(detectSensitiveLiteralReason("555-234-5678")).toBe("phone_literal");
    expect(detectSensitiveLiteralReason("12345678901")).toBe("long_numeric_literal");
  });

  it("fails closed when only secret/PII attributes distinguish target from distractors", () => {
    const beforeView: EnvironmentView = {
      settled: true,
      context: { screen: "auth" },
      nodes: [
        { ref: "t", attributes: { role: "control", contact: "alice@example.com" }, actions: ["activate"] },
        { ref: "d", attributes: { role: "control", contact: "bob@example.com" }, actions: ["activate"] }
      ]
    };
    const result = compileContrastiveDemoRule({
      beforeView,
      afterView: { settled: true, context: { screen: "done" }, nodes: [] },
      environment: env,
      chosenAction: { action: "activate", targetRef: "t" }
    });
    expect(result.ok).toBe(false);
    expect(result.rule).toBeUndefined();
    expect(result.scrubbedItems.length).toBeGreaterThan(0);
  });

  it("preserves fail-closed lasting safety for declared, dynamic, throwing, and undeclared actions", () => {
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "checkout" },
      nodes: [{ ref: "pay", attributes: { role: "commit", label: "Send Funds" }, actions: ["commit_transfer", "activate"] }]
    };
    const lastingResult = compileContrastiveDemoRule({
      beforeView: view,
      afterView: { settled: true, context: { screen: "receipt" }, nodes: [] },
      environment: env,
      chosenAction: { action: "commit_transfer", targetRef: "pay" },
      minSafety: "read_only"
    });
    expect(lastingResult.ok).toBe(true);
    expect(lastingResult.rule!.safety).toBe("lasting");
    expect(lastingResult.safety).toMatchObject({ level: "lasting", isLasting: true, requiresPermission: true });

    const undeclared = compileContrastiveDemoRule({
      beforeView: view,
      afterView: view,
      environment: env,
      chosenAction: { action: "unknown_op" }
    });
    expect(undeclared.ok).toBe(false);
    expect(undeclared.safety.level).toBe("lasting");
    expect(undeclared.safety.isLasting).toBe(true);

    const throwingEnv = defineEnvironment({
      ...env,
      id: "throwing-lasting-env",
      lastingAct: () => {
        throw new Error("boom");
      }
    });
    const dynamicFail = compileContrastiveDemoRule({
      beforeView: view,
      afterView: { settled: true, context: { screen: "next" }, nodes: [] },
      environment: throwingEnv,
      chosenAction: { action: "activate", targetRef: "pay" }
    });
    expect(dynamicFail.ok).toBe(true);
    expect(dynamicFail.rule!.safety).toBe("lasting");
    expect(dynamicFail.safety.isLasting).toBe(true);
    expect(dynamicFail.safety.reason).toContain("lasting_check_failed");

    const blockedTree = makeProofTree({
      runnerUps: [{
        ruleId: "l25.activate_guarded",
        ruleKind: "transition",
        layer: "l2_5_workspace",
        evidenceGrade: "hypothesis",
        reason: "blocked_by_safety"
      }]
    });
    const treeBlocked = compileContrastiveDemoRule({
      beforeView: view,
      afterView: { settled: true, context: { screen: "next" }, nodes: [] },
      environment: env,
      chosenAction: { action: "activate", targetRef: "pay" },
      contrastiveProofTree: blockedTree
    });
    expect(treeBlocked.ok).toBe(true);
    expect(treeBlocked.rule!.safety).toBe("lasting");
    expect(treeBlocked.safety.reason).toBe("proof_tree_blocked_by_safety");
  });

  it("compiles a multi-step sequence deterministically into TransitionRule[] and a MethodRule macro preserving lasting safety", () => {
    const view0: EnvironmentView = {
      settled: true,
      context: { screen: "lobby" },
      nodes: [
        { ref: "open_btn", attributes: { role: "nav", label: "Review Order" }, actions: ["activate"] },
        { ref: "help_btn", attributes: { role: "nav", label: "Help Center" }, actions: ["activate"] }
      ]
    };
    const view1: EnvironmentView = {
      settled: true,
      context: { screen: "review" },
      nodes: [
        { ref: "pay_btn", attributes: { role: "commit", label: "Confirm Transfer" }, actions: ["commit_transfer"] },
        { ref: "back_btn", attributes: { role: "nav", label: "Back" }, actions: ["activate"] }
      ]
    };
    const view2: EnvironmentView = { settled: true, context: { screen: "receipt" }, nodes: [] };
    const goal: GoalSpec = {
      id: "transfer_flow",
      kind: "achieve_facts",
      facts: [{ atom: { predicate: "view_context", args: [{ kind: "literal", value: "screen" }, { kind: "literal", value: "receipt" }] }, expectedTruth: "true" }]
    };
    const steps = [
      { beforeView: view0, afterView: view1, chosenAction: { action: "activate", targetRef: "open_btn" } },
      { beforeView: view1, afterView: view2, chosenAction: { action: "commit_transfer", targetRef: "pay_btn" } }
    ];

    const run1 = compileDemonstratedSequence(steps, env, goal, { nowMs: 9_000 });
    const run2 = compileDemonstratedSequence(steps, env, goal, { nowMs: 9_000 });

    expect(run1.ok).toBe(true);
    expect(run1).toEqual(run2);
    expect(run1.rules).toHaveLength(2);
    expect(run1.safety).toMatchObject({ level: "lasting", isLasting: true, requiresPermission: true });
    expect(run1.macroRule).toBeDefined();
    expect(run1.macroRule!.kind).toBe("method");
    expect(run1.macroRule!.steps).toHaveLength(2);
    expect(run1.macroRule!.lineage.derivedFromRules).toEqual(run1.rules.map((r) => r.id));
    expect(run1.macroRule!.steps[0]).toMatchObject({ kind: "action", action: { target: { kind: "variable", name: "$step_0_target" } } });
    expect(run1.macroRule!.steps[1]).toMatchObject({ kind: "action", action: { target: { kind: "variable", name: "$step_1_target" } } });

    const empty = compileDemonstratedSequence([], env, goal);
    expect(empty.ok).toBe(false);
  });
});
