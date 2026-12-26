import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause, ConnectionRule, ExtractDataGoalSpec, FactAtom, FactTerm,
  GoalSpec, KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference, type InferenceState } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildBatchReadKey, computeViewReadProgress } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const when = (factAtom: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause => ({
  atom: factAtom,
  expectedTruth
});
const prov = (specificity: number) => ({
  supportCount: 5,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: ["wave24"],
  logicalCounterexampleIds: [],
  source: "wave24"
});
const mkFact = (
  id: string,
  stratum: number,
  clauses: readonly ConditionClause[],
  assert: FactAtom
): ConnectionRule => ({
  kind: "fact",
  id,
  name: id,
  stratum,
  layer: "l2_environment",
  evidenceGrade: "validated",
  provenance: prov(clauses.length),
  when: [...clauses],
  assert,
  assertTruth: "true",
  enabled: true
});

function makeWave24Env() {
  return defineEnvironment({
    id: "wave24-neutral-env",
    title: "Wave 24 Neutral Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read: {
        description: "Inspect a single shown node.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        offeredOn: "shown",
        explorable: true
      },
      read_list: {
        description: "Read rows from a collection container.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      },
      activate: {
        description: "Activate a non-repeatable control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: false
      },
      next_page: {
        description: "Advance to the next batch (explicitly repeatable).",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        repeatable: true
      }
    },
    guidance: { instructions: "Neutral symbolic environment for Wave 24 checks." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeWave24Env>, rules: readonly ConnectionRule[] = []) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "test.wave24.core",
    version: "0.1.0",
    name: "Wave 24 Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

const hasActiveGoalKind = (
  extraFacts: readonly { readonly predicate: string; readonly args: readonly FactTerm[] }[],
  expected: string
): boolean =>
  extraFacts.some(
    (fact) =>
      fact.predicate === "active_goal_kind" &&
      fact.args.length === 1 &&
      fact.args[0]?.kind === "literal" &&
      fact.args[0].value === expected
  );

const hasDerivedLiteral = (
  inferenceState: InferenceState,
  predicate: string,
  expected: string
): boolean =>
  (inferenceState.derivedFactsByPredicate.get(predicate) ?? []).some(
    (fact) => fact.truth === "true" && fact.args[0]?.kind === "literal" && fact.args[0].value === expected
  );

describe("Wave 24.1: computeViewReadProgress ignores offeredOn === 'shown' passive data readers", () => {
  it("counts only collection-level data readers as unread lists and reaches zero after reading read_list", () => {
    const env = makeWave24Env();
    const kb = makeKb(env);
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "hdr", attributes: { role: "heading", label: "Catalog" } },
        { ref: "btn_a", attributes: { role: "button", label: "Filter A" }, actions: ["activate"] },
        { ref: "btn_b", attributes: { role: "button", label: "Filter B" }, actions: ["activate"] },
        { ref: "card_1", attributes: { role: "article", label: "Item 1" } },
        { ref: "card_2", attributes: { role: "article", label: "Item 2" } },
        { ref: "grid", attributes: { role: "grid", label: "Items Grid" }, actions: ["read_list"] }
      ]
    };
    const workingMemory = ingestEnvironmentView({
      environment: env,
      view,
      lexicon: kb.lexicon,
      groundText: (input) => groundAttributeText({ ...input, lexicon: kb.lexicon }),
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const inferenceState = runStratifiedInference({ kb, workingMemory });

    // Confirm passive `read` (offeredOn: "shown") is present on every shown node.
    expect(workingMemory.nodes.size).toBe(6);
    for (const node of workingMemory.nodes.values()) {
      expect(node.actions).toContain("read");
    }

    const beforeRead = computeViewReadProgress({
      history: [],
      trackingState: undefined,
      readCollectionKeys: new Set<string>(),
      workingMemory,
      inferenceState,
      environment: env,
      kb
    });
    expect(beforeRead.unreadListCount).toBe(1);
    expect(beforeRead.hasUnreadListOnCurrentView).toBe(true);

    const gridNodeId = [...workingMemory.nodes.values()].find((n) => n.attributes.role === "grid")?.nodeId;
    expect(gridNodeId).toBeDefined();
    const readCollectionKeys = new Set<string>([buildBatchReadKey(workingMemory.stateSignature, gridNodeId!)]);

    const afterRead = computeViewReadProgress({
      history: [
        {
          stepIndex: 0,
          stateSignature: workingMemory.stateSignature,
          goalId: "wave24-extract",
          actionKey: `read_list:${gridNodeId!}`,
          action: "read_list",
          targetNodeId: gridNodeId!,
          dataReturned: { rows: [{ title: "Item 1" }] }
        }
      ],
      trackingState: undefined,
      readCollectionKeys,
      workingMemory,
      inferenceState,
      environment: env,
      kb
    });
    expect(afterRead.unreadListCount).toBe(0);
    expect(afterRead.hasUnreadListOnCurrentView).toBe(false);
    expect(afterRead.sameViewListsRead).toBe(1);
  });
});

describe("Wave 24.2: repeat-guard closes distinctActionKeys.size >= 2 loophole", () => {
  it("refuses a single non-repeatable actionKey repeated 3+ times across drifting stateSignatures with passive read probes", () => {
    const env = makeWave24Env();
    const guard = createSymbolicRepeatGuard();

    for (let i = 0; i < 3; i += 1) {
      guard.record({
        stepIndex: i * 2,
        action: "activate",
        targetNodeId: "sort_trigger",
        params: {},
        beforeStateSignature: `drift_${String(i)}`,
        afterStateSignature: `drift_${String(i + 1)}`
      });
      guard.record({
        stepIndex: i * 2 + 1,
        action: "read",
        targetNodeId: `probe_${String(i)}`,
        params: {},
        beforeStateSignature: `drift_${String(i + 1)}`,
        afterStateSignature: `drift_${String(i + 1)}`,
        dataReturned: { text: "ambient text" }
      });
    }

    const refused = guard.check({
      environment: env,
      action: "activate",
      targetNodeId: "sort_trigger",
      params: {},
      stateSignature: "drift_3"
    });
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.code).toBe("short_cycle_detected");
      expect(refused.priorStepIndex).toBe(0);
      expect(refused.reason).toContain("no-progress repeat");
      expect(refused.reason).not.toContain("across 1");
    }

    // Distinct target click remains allowed.
    expect(
      guard.check({
        environment: env,
        action: "activate",
        targetNodeId: "other_control",
        params: {},
        stateSignature: "drift_3"
      }).allowed
    ).toBe(true);
  });

  it("still allows repeatable actions, data-returning resets, and fewer than 3 prior attempts", () => {
    const env = makeWave24Env();

    // Fewer than 3 prior attempts remain allowed.
    const twoAttemptGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 2; i += 1) {
      twoAttemptGuard.record({
        stepIndex: i,
        action: "activate",
        targetNodeId: "sort_trigger",
        params: {},
        beforeStateSignature: `a${String(i)}`,
        afterStateSignature: `a${String(i + 1)}`
      });
    }
    expect(
      twoAttemptGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "sort_trigger",
        params: {},
        stateSignature: "a2"
      }).allowed
    ).toBe(true);

    // Repeatable action remains allowed after 4+ attempts.
    const repeatableGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 4; i += 1) {
      repeatableGuard.record({
        stepIndex: i,
        action: "next_page",
        targetNodeId: "pager_next",
        params: {},
        beforeStateSignature: `p${String(i)}`,
        afterStateSignature: `p${String(i + 1)}`
      });
    }
    expect(
      repeatableGuard.check({
        environment: env,
        action: "next_page",
        targetNodeId: "pager_next",
        params: {},
        stateSignature: "p4"
      }).allowed
    ).toBe(true);

    // Non-passive data-returning step resets the single-key no-progress counter.
    const dataResetGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 3; i += 1) {
      const base = i * 2;
      dataResetGuard.record({
        stepIndex: base,
        action: "activate",
        targetNodeId: "sort_trigger",
        params: {},
        beforeStateSignature: `d${String(base)}`,
        afterStateSignature: `d${String(base + 1)}`
      });
      dataResetGuard.record({
        stepIndex: base + 1,
        action: "read_list",
        targetNodeId: "grid",
        params: {},
        beforeStateSignature: `d${String(base + 1)}`,
        afterStateSignature: `d${String(base + 1)}`,
        dataReturned: { rows: [{ id: i }] }
      });
    }
    expect(
      dataResetGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "sort_trigger",
        params: {},
        stateSignature: "d6"
      }).allowed
    ).toBe(true);
  });
});

describe("Wave 24.3: driver.ts computeStepInference seeds activeGoalKind", () => {
  it("threads activeGoalKind into runStratifiedInference on step 1 for extract_data and achieve_facts goals", async () => {
    const env = makeWave24Env();
    const kb = makeKb(env, [
      mkFact("f_is_extract", 0, [when(atom("active_goal_kind", lit("extract_data")))], atom("goal_mode", lit("extract"))),
      mkFact("f_is_achieve", 0, [when(atom("active_goal_kind", lit("achieve_facts")))], atom("goal_mode", lit("achieve")))
    ]);
    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] }]
    };

    const runWithGoal = async (goal: GoalSpec): Promise<InferenceState> => {
      let captured: InferenceState | undefined;
      const outcome = await runSymbolicFluxNode({
        environment: env,
        kb,
        goal,
        getView: () => view,
        dispatch: () => ({ ok: true }),
        options: { recordings: false, offlineEngine: false },
        decideStep: (stepInput) => {
          if (captured === undefined) captured = stepInput.inferenceState;
          return {
            status: "achieved",
            goalEvaluation: { truth: "true", details: "captured step 1 inference" },
            proofTree: {
              id: "wave24-proof",
              snapshotId: stepInput.workingMemory.snapshotId,
              modelDigest: kb.modelDigest,
              stepIndex: stepInput.workingMemory.stepIndex,
              decidedAtMs: stepInput.nowMs ?? stepInput.workingMemory.observedAtMs,
              goalId: goal.id ?? goal.kind,
              derivation: [],
              runnerUps: []
            }
          };
        }
      });
      expect(outcome.status).toBe("achieved");
      expect(captured).toBeDefined();
      return captured!;
    };

    const extractGoal: ExtractDataGoalSpec = {
      id: "wave24-extract",
      kind: "extract_data",
      fields: ["title"]
    };
    const extractInf = await runWithGoal(extractGoal);
    expect(hasActiveGoalKind(extractInf.extraFacts, "extract_data")).toBe(true);
    expect(hasActiveGoalKind(extractInf.extraFacts, "achieve_facts")).toBe(false);
    expect(hasDerivedLiteral(extractInf, "goal_mode", "extract")).toBe(true);
    expect(hasDerivedLiteral(extractInf, "goal_mode", "achieve")).toBe(false);

    const achieveGoal: GoalSpec = {
      id: "wave24-achieve",
      kind: "achieve_facts",
      facts: [when(atom("goal_mode", lit("achieve")))]
    };
    const achieveInf = await runWithGoal(achieveGoal);
    expect(hasActiveGoalKind(achieveInf.extraFacts, "achieve_facts")).toBe(true);
    expect(hasActiveGoalKind(achieveInf.extraFacts, "extract_data")).toBe(false);
    expect(hasDerivedLiteral(achieveInf, "goal_mode", "achieve")).toBe(true);
    expect(hasDerivedLiteral(achieveInf, "goal_mode", "extract")).toBe(false);
  });
});
