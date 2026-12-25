import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest, contrastiveProofTreeSchema } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  KnowledgePack,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import { environmentViewWithoutSecrets, isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  AUTH_PORTAL_RAW_SECRET_SEED,
  AUTH_PORTAL_VALID_PASSCODE,
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import type { ActionHistoryEntry, SymbolicDecision, SymbolicSessionStatus } from "../../planner/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../planner/tests/shared-l2-pack.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";
import {
  KB_SLICE_RETRIEVAL_POLICY_VERSION,
  compileKnowledgeBase,
  computeSliceDigest,
  createInMemoryKbQueryProvider,
  formatArg0BoundKey,
  getPredicateCompleteness,
  isAtomCompleteInManifest
} from "../index.ts";
import type { ViewNodeTextInput } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const whenClause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const baseProvenance: RuleProvenance = {
  supportCount: 5,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 2,
  recencyMs: 1_000,
  linguisticMatchStrength: 0.9,
  supportIds: ["obs_seed"],
  logicalCounterexampleIds: []
};

function makeFact(id: string, predicate: string, args: FactTerm[], grade: KnowledgeFact["evidenceGrade"] = "validated"): KnowledgeFact {
  return { id, predicate, args, layer: "l1_global", evidenceGrade: grade };
}

function extractMaterializationInputs(environment: Environment, view: EnvironmentView) {
  const cleanView = environmentViewWithoutSecrets(view);
  const viewNodeTexts: ViewNodeTextInput[] = [];
  const offeredSet = new Set<string>();
  for (const [actionName, decl] of Object.entries(environment.actions)) {
    if (decl.offeredOn === "shown") offeredSet.add(actionName);
  }
  const walk = (nodes: readonly EnvironmentNode[]): void => {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      for (const action of node.actions ?? []) {
        if (Object.hasOwn(environment.actions, action)) offeredSet.add(action);
      }
      for (const [attr, value] of Object.entries(node.attributes)) {
        const decl = environment.attributes[attr];
        if (decl !== undefined && isAttributeExposedToReasoner(decl) && typeof value === "string" && value.length > 0) {
          viewNodeTexts.push({ nodeId: node.ref, attribute: attr, text: value });
        }
      }
      if (node.children !== undefined) walk(node.children);
    }
  };
  walk(cleanView.nodes);
  const viewContextValues = Object.values(cleanView.context ?? {}).filter(
    (value): value is string => typeof value === "string" && value.length > 0
  );
  return { viewNodeTexts, offeredActions: [...offeredSet], viewContextValues };
}

async function runBenchmarkThroughProvider(input: {
  readonly environment: Environment;
  readonly world: SyntheticWorld;
  readonly kb: ReturnType<typeof compileKnowledgeBase>;
  readonly goal: GoalSpec;
  readonly allowLasting?: boolean;
}): Promise<{
  readonly status: SymbolicSessionStatus;
  readonly dataReturned: JsonValue[];
  readonly decisions: SymbolicDecision[];
  readonly authGateObserved: boolean;
  readonly observationsJson: string;
}> {
  const provider = createInMemoryKbQueryProvider(input.kb);
  const allowLasting = input.allowLasting === true;
  const history: ActionHistoryEntry[] = [];
  const dataReturned: JsonValue[] = [];
  const decisions: SymbolicDecision[] = [];
  let previousMemory: WorkingMemoryState | undefined;
  let lastStepData: JsonValue | undefined;
  let authGateObserved = false;
  let observationsJson = "";

  try {
    for (let stepIndex = 0; stepIndex < 20; stepIndex += 1) {
      const view = input.world.currentView();
      const matInputs = extractMaterializationInputs(input.environment, view);
      const slice = await provider.materializeWorkingSet({
        environment: input.environment,
        viewNodeTexts: matInputs.viewNodeTexts,
        offeredActions: matInputs.offeredActions,
        viewContextValues: matInputs.viewContextValues,
        goal: input.goal,
        budget: { maxAdvisoryFacts: 0, maxActivationHops: 0 }
      });

      const observedAtMs = stepIndex * 1_000;
      const workingMemory = ingestEnvironmentView({
        environment: input.environment,
        view,
        ...(previousMemory !== undefined ? { previous: previousMemory } : {}),
        lexicon: slice.kb.lexicon,
        groundText: (groundInput) =>
          groundAttributeText({
            nodeId: groundInput.nodeId,
            attribute: groundInput.attribute,
            text: groundInput.text,
            lexicon: groundInput.lexicon ?? slice.kb.lexicon,
            stepIndex: groundInput.stepIndex,
            observedAtMs: groundInput.observedAtMs
          }),
        viewSequence: stepIndex,
        observedAtMs,
        ...(lastStepData !== undefined ? { dataReturned: lastStepData } : {})
      });
      const inferenceState = runStratifiedInference({
        kb: slice.kb,
        workingMemory,
        ...(input.goal.inputBindings !== undefined ? { inputBindings: input.goal.inputBindings } : {})
      });
      if (
        inferenceState.derivedFacts.some(
          (fact) => fact.predicate === "view_state" && fact.args[0]?.kind === "literal" && fact.args[0].value === "auth_gate"
        )
      ) {
        authGateObserved = true;
        observationsJson = JSON.stringify(workingMemory.observations);
      }

      const decision = decideNextSymbolicStep({
        kb: slice.kb,
        workingMemory,
        inferenceState,
        goal: input.goal,
        history,
        dataReturned,
        nowMs: observedAtMs,
        allowLasting,
        environment: input.environment
      });
      expect(() => contrastiveProofTreeSchema.parse(decision.proofTree)).not.toThrow();
      decisions.push(decision);

      if (decision.status === "achieved" || decision.status === "refuted") {
        return { status: decision.status, dataReturned, decisions, authGateObserved, observationsJson };
      }
      if (decision.status === "knowledge_gap" || decision.action === undefined) {
        return {
          status: decision.cycleDetected === true ? "cycle_stopped" : "knowledge_gap",
          dataReturned,
          decisions,
          authGateObserved,
          observationsJson
        };
      }
      if (decision.action.requiresPermission && !allowLasting) {
        return { status: "permission_required", dataReturned, decisions, authGateObserved, observationsJson };
      }

      const callParams: JsonObject = { ...decision.action.params };
      if (decision.action.targetNodeId !== undefined) {
        const ref = workingMemory.resolveRef(decision.action.targetNodeId);
        if (ref === undefined) throw new Error(`Missing ref for ${decision.action.targetNodeId}`);
        callParams.target = ref;
      }
      const execResult = input.world.execute(decision.action.action, callParams);
      history.push({
        stepIndex,
        stateSignature: workingMemory.stateSignature,
        goalId: decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind,
        actionKey: decision.action.actionKey,
        action: decision.action.action,
        ...(decision.action.targetNodeId !== undefined ? { targetNodeId: decision.action.targetNodeId } : {}),
        ...(execResult.data !== undefined ? { dataReturned: execResult.data } : {})
      });
      if (execResult.data !== undefined) {
        dataReturned.push(execResult.data);
        lastStepData = execResult.data;
      } else {
        lastStepData = undefined;
      }
      if (!execResult.ok) {
        return { status: "knowledge_gap", dataReturned, decisions, authGateObserved, observationsJson };
      }
      previousMemory = workingMemory;
    }
    throw new Error("Exceeded step limit");
  } finally {
    await provider.close();
  }
}

function buildSyntheticTestKb(): ReturnType<typeof compileKnowledgeBase> {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "pack.l1.query-provider-test",
    version: "1.0.0",
    name: "Query Provider Test Pack",
    layer: "l1_global" as const,
    facts: [
      makeFact("fact.alias.buy", "action_alias", [lit("commit_order"), lit("purchase_commit")]),
      makeFact("fact.risk.purchase", "action_risk", [lit("purchase_commit"), lit("irreversible"), lit("external_transfer"), lit(true)]),
      makeFact("fact.risk.activate", "action_risk", [lit("activate"), lit("reversible"), lit("local_state"), lit(false)]),
      makeFact("fact.isa.mug_drinkware", "is_a", [lit("mug"), lit("drinkware")]),
      makeFact("fact.isa.drinkware_product", "is_a", [lit("drinkware"), lit("product")]),
      makeFact("fact.isa.vehicle_transport", "is_a", [lit("vehicle"), lit("transport")]),
      makeFact("fact.isa.cycle_a", "is_a", [lit("cycle_alpha"), lit("cycle_beta")]),
      makeFact("fact.isa.cycle_b", "is_a", [lit("cycle_beta"), lit("cycle_alpha")]),
      makeFact("fact.bound.unit_label", "unit_label", [lit("USD"), lit("US Dollar")]),
      makeFact("fact.bound.unit_other", "unit_label", [lit("EUR"), lit("Euro")]),
      makeFact("fact.rel.mug_coffee", "related_to", [lit("mug"), lit("coffee")], "hypothesis"),
      makeFact("fact.rel.mug_tea", "related_to", [lit("mug"), lit("tea")], "hypothesis"),
      makeFact("fact.rel.mug_ceramic", "related_to", [lit("mug"), lit("ceramic")], "hypothesis"),
      makeFact("fact.rel.coffee_roast", "related_to", [lit("coffee"), lit("roast")], "hypothesis")
    ],
    lexicon: [
      { id: "lex.currency.usd", concept: "USD", surfaceForms: ["USD"], partOfSpeech: "symbol" as const, polarity: "neutral" as const, layer: "l1_global" as const, evidenceGrade: "validated" as const },
      { id: "lex.mug", concept: "mug", surfaceForms: ["mug"], synonyms: ["tumbler"], polarity: "neutral" as const, layer: "l1_global" as const, evidenceGrade: "validated" as const },
      { id: "lex.order", concept: "order_action", surfaceForms: ["order"], polarity: "positive" as const, layer: "l1_global" as const, evidenceGrade: "validated" as const },
      { id: "lex.unused_banana", concept: "banana", surfaceForms: ["banana"], polarity: "neutral" as const, layer: "l1_global" as const, evidenceGrade: "validated" as const }
    ],
    rules: [
      {
        kind: "fact" as const,
        id: "rule.fact.active_usd_check",
        stratum: 0,
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        when: [
          whenClause(atom("phrase_concept", v("n", "nodeId"), lit("mug"), lit("neutral"))),
          whenClause(atom("unit_label", lit("USD"), v("label", "string")))
        ],
        assert: atom("has_mug_with_currency", v("n", "nodeId"), v("label", "string"))
      },
      {
        kind: "fact" as const,
        id: "rule.fact.inactive_banana",
        stratum: 0,
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        when: [whenClause(atom("phrase_concept", v("n", "nodeId"), lit("banana"), lit("neutral")))],
        assert: atom("has_banana", v("n", "nodeId"))
      },
      {
        kind: "transition" as const,
        id: "rule.trans.commit_order",
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        when: [whenClause(atom("phrase_concept", v("n", "nodeId"), lit("order_action"), lit("positive")))],
        do: { action: "commit_order", target: v("n", "nodeId") },
        expect: [],
        safety: "lasting" as const
      },
      {
        kind: "transition" as const,
        id: "rule.trans.unoffered_enter_text",
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        when: [],
        do: { action: "enter_text", target: v("n", "nodeId"), params: { text: lit("hi") } },
        expect: [],
        safety: "reversible" as const
      },
      {
        kind: "method" as const,
        id: "rule.method.matched_goal",
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        goal: atom("workflow_status", lit("completed")),
        when: [],
        steps: [{ kind: "action" as const, action: { action: "commit_order", target: v("n", "nodeId") } }],
        verify: [],
        lineage: { derivedFromRules: ["rule.trans.commit_order"], derivedFromObservationIds: ["obs_1"] }
      },
      {
        kind: "method" as const,
        id: "rule.method.unmatched_goal",
        layer: "l1_global" as const,
        evidenceGrade: "validated" as const,
        provenance: baseProvenance,
        goal: atom("other_goal", lit("ignored")),
        when: [],
        steps: [{ kind: "action" as const, action: { action: "activate", target: v("n", "nodeId") } }],
        verify: [],
        lineage: { derivedFromRules: [], derivedFromObservationIds: ["obs_2"] }
      }
    ]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
}

describe("KBQueryProvider & SliceManifest (createInMemoryKbQueryProvider)", () => {
  it("produces deterministic, order-independent SHA-256 sliceDigests", async () => {
    const kb = buildSyntheticTestKb();
    const provider = createInMemoryKbQueryProvider(kb, { workspaceEpoch: 7 });
    const goal: GoalSpec = {
      id: "order-mug",
      kind: "achieve_facts",
      facts: [whenClause(atom("workflow_status", lit("completed")))]
    };

    const sliceA = await provider.materializeWorkingSet({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      viewNodeTexts: [
        { nodeId: "n1", attribute: "label", text: "Ordering mugs" },
        { nodeId: "n2", attribute: "label", text: "cycle_alpha" }
      ],
      offeredActions: ["commit_order", "activate"],
      viewContextValues: ["catalog"],
      goal,
      previousSliceHints: ["drinkware", "mug"],
      budget: { maxAdvisoryFacts: 2, maxActivationHops: 2 }
    });
    const sliceB = await provider.materializeWorkingSet({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      viewNodeTexts: [
        { nodeId: "n2", attribute: "label", text: "cycle_alpha" },
        { nodeId: "n1", attribute: "label", text: "Ordering mugs" }
      ],
      offeredActions: ["activate", "commit_order"],
      viewContextValues: ["catalog"],
      goal,
      previousSliceHints: ["mug", "drinkware"],
      budget: { maxAdvisoryFacts: 2, maxActivationHops: 2 }
    });

    expect(sliceA.manifest.retrievalPolicyVersion).toBe(KB_SLICE_RETRIEVAL_POLICY_VERSION);
    expect(sliceA.manifest.workspaceEpoch).toBe(7);
    expect(sliceA.manifest.sliceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(sliceA.manifest.sliceDigest).toBe(sliceB.manifest.sliceDigest);
    expect(sliceA.advisoryFacts.map((f) => f.id)).toEqual(sliceB.advisoryFacts.map((f) => f.id));

    const digest1 = computeSliceDigest({
      mountedLayerDigests: sliceA.manifest.mountedLayerDigests,
      workspaceEpoch: 7,
      factIds: ["b", "a", "a"],
      lexiconIds: ["l2", "l1"],
      ruleIds: ["r2", "r1"],
      completePredicates: ["p2", "p1"],
      completeBoundKeys: new Map([["is_a", ["arg0:lit:\"z\"", "arg0:lit:\"a\""]]]),
      truncatedPredicates: ["t2", "t1"]
    });
    const digest2 = computeSliceDigest({
      mountedLayerDigests: [...sliceA.manifest.mountedLayerDigests].reverse(),
      workspaceEpoch: 7,
      factIds: ["a", "b"],
      lexiconIds: ["l1", "l2"],
      ruleIds: ["r1", "r2"],
      completePredicates: ["p1", "p2"],
      completeBoundKeys: new Map([["is_a", ["arg0:lit:\"a\"", "arg0:lit:\"z\"", "arg0:lit:\"a\""]]]),
      truncatedPredicates: ["t1", "t2"]
    });
    expect(digest1).toBe(digest2);

    const epochProvider = createInMemoryKbQueryProvider(kb, { workspaceEpoch: 8 });
    const sliceEpoch8 = await epochProvider.materializeWorkingSet({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      viewNodeTexts: [{ nodeId: "n1", attribute: "label", text: "Ordering mugs" }],
      offeredActions: ["commit_order", "activate"],
      viewContextValues: ["catalog"],
      goal,
      budget: { maxAdvisoryFacts: 2, maxActivationHops: 2 }
    });
    expect(sliceEpoch8.manifest.sliceDigest).not.toBe(sliceA.manifest.sliceDigest);
    await provider.close();
    await epochProvider.close();
  });

  it("keeps safety/risk, currency symbols, active rules, bound rule facts, and taxonomy exact under tight advisory budgets", async () => {
    const kb = buildSyntheticTestKb();
    const provider = createInMemoryKbQueryProvider(kb);
    const slice = await provider.materializeWorkingSet({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      viewNodeTexts: [
        { nodeId: "n1", attribute: "label", text: "Ordering mugs" },
        { nodeId: "n2", attribute: "label", text: "cycle_alpha" }
      ],
      offeredActions: ["commit_order", "activate"],
      viewContextValues: ["catalog"],
      goal: { id: "order-mug", kind: "achieve_facts", facts: [whenClause(atom("workflow_status", lit("completed")))] },
      budget: { maxAdvisoryFacts: 1, maxActivationHops: 2 }
    });

    // Exact safety/risk retention regardless of tight advisory budget
    expect(slice.kb.factsById.has("fact.alias.buy")).toBe(true);
    expect(slice.kb.factsById.has("fact.risk.purchase")).toBe(true);
    expect(slice.kb.factsById.has("fact.risk.activate")).toBe(true);
    expect(isAtomCompleteInManifest(slice.manifest, atom("action_risk", lit("purchase_commit"), v("r"), v("d"), v("p")))).toBe(true);
    expect(isAtomCompleteInManifest(slice.manifest, atom("action_risk", lit("never_queried_action"), v("r"), v("d"), v("p")))).toBe(false);

    // Lexicon filter keeps inflected matches + always retains ISO currency symbol entries
    expect(slice.kb.lexiconById.has("lex.currency.usd")).toBe(true);
    expect(slice.kb.lexiconById.has("lex.mug")).toBe(true);
    expect(slice.kb.lexiconById.has("lex.order")).toBe(true);
    expect(slice.kb.lexiconById.has("lex.unused_banana")).toBe(false);

    // Active rule trigger selection excludes unrelated rules
    expect(slice.kb.rulesById.has("rule.fact.active_usd_check")).toBe(true);
    expect(slice.kb.rulesById.has("rule.fact.inactive_banana")).toBe(false);
    expect(slice.kb.rulesById.has("rule.trans.commit_order")).toBe(true);
    expect(slice.kb.rulesById.has("rule.trans.unoffered_enter_text")).toBe(false);
    expect(slice.kb.rulesById.has("rule.method.matched_goal")).toBe(true);
    expect(slice.kb.rulesById.has("rule.method.unmatched_goal")).toBe(false);

    // Bound rule-body fact lookup retained USD and excluded EUR
    expect(slice.kb.factsById.has("fact.bound.unit_label")).toBe(true);
    expect(slice.kb.factsById.has("fact.bound.unit_other")).toBe(false);
    expect(slice.manifest.completeBoundKeys.get("unit_label")).toContain(formatArg0BoundKey(lit("USD")));
    expect(slice.isAtomComplete(atom("unit_label", lit("USD"), v("label")))).toBe(true);
    expect(slice.isAtomComplete(atom("unit_label", lit("EUR"), v("label")))).toBe(false);

    // Exact is_a ancestor closure (including cycles) excludes unrelated branches
    expect(slice.kb.isSubtypeOf("mug", "drinkware")).toBe(true);
    expect(slice.kb.isSubtypeOf("mug", "product")).toBe(true);
    expect(slice.kb.isSubtypeOf("cycle_alpha", "cycle_beta")).toBe(true);
    expect(slice.kb.isSubtypeOf("cycle_beta", "cycle_alpha")).toBe(true);
    expect(slice.kb.factsById.has("fact.isa.vehicle_transport")).toBe(false);
    expect(slice.isAtomComplete(atom("is_a", lit("mug"), v("ancestor")))).toBe(true);
    expect(slice.isAtomComplete(atom("is_a", lit("vehicle"), v("ancestor")))).toBe(false);

    // Bounded advisory expansion stays isolated and strictly truncated
    expect(slice.advisoryFacts).toHaveLength(1);
    expect(slice.kb.factsByPredicate.get("related_to")).toBeUndefined();
    expect(slice.manifest.truncatedPredicates).toContain("related_to");
    expect(getPredicateCompleteness(slice.manifest, "related_to")).toBe("truncated");
    expect(slice.isAtomComplete(atom("related_to", lit("mug"), v("target")))).toBe(false);

    // Unbudgeted helper methods
    expect(await provider.epoch()).toBe(0);
    expect(await provider.checkIsA("mug", "product")).toBe(true);
    expect(await provider.checkIsA("mug", "transport")).toBe(false);
    const riskMap = await provider.lookupExactActionRisk(["commit_order", "activate"]);
    expect(riskMap.get("commit_order")).toEqual({
      actionName: "commit_order",
      concept: "purchase_commit",
      risk: "irreversible",
      requiresPermission: true,
      factId: "fact.risk.purchase"
    });
    expect(riskMap.get("activate")?.risk).toBe("reversible");
    const exactFacts = await provider.lookupExactFacts([
      { predicate: "unit_label", arg0: lit("EUR") },
      { predicate: "related_to", arg0: lit("mug"), arg1: lit("tea") }
    ]);
    expect(exactFacts.map((f) => f.id)).toEqual(["fact.bound.unit_other", "fact.rel.mug_tea"]);
    const relatedRules = await provider.lookupRulesForIncrementalVerify(kb.rulesById.get("rule.method.matched_goal")!);
    expect(relatedRules.map((r) => r.id)).toEqual(["rule.method.matched_goal"]);
    await provider.close();
  });

  it("solves all 5 Phase 1 benchmark environments through createInMemoryKbQueryProvider", async () => {
    const sharedDomainPack = buildSharedBenchmarkDomainPack();
    const catalogGoal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [whenClause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: { targetVar: "item", orderBy: "price", direction: "asc" }
    };

    // 1. Catalog Store A
    const storeA = createCatalogStoreABenchmark();
    const kbA = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], storeA.environment);
    const gatedA = await runBenchmarkThroughProvider({
      environment: storeA.environment,
      world: new SyntheticWorld(storeA.environment, storeA.worldSpec),
      kb: kbA,
      goal: catalogGoal,
      allowLasting: false
    });
    expect(gatedA.status).toBe("permission_required");
    expect(gatedA.decisions.at(-1)?.action?.action).toBe("commit_order");

    const worldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const resultA = await runBenchmarkThroughProvider({
      environment: storeA.environment,
      world: worldA,
      kb: kbA,
      goal: catalogGoal,
      allowLasting: true
    });
    expect(resultA.status).toBe("achieved");
    expect(worldA.currentScreen()).toBe(storeA.expectedFinalScreen);
    expect(worldA.currentState().basketItem).toBe("mug");
    expect(worldA.currentState().orderCommitted).toBe(true);
    expect(resultA.decisions[0]?.proofTree.runnerUps.some((ru) => ru.ruleId === "l2.trans.open-catalog-item" && ru.reason === "outranked")).toBe(true);

    // 2. Catalog Store B
    const storeB = createCatalogStoreBBenchmark();
    const kbB = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], storeB.environment);
    const worldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const resultB = await runBenchmarkThroughProvider({
      environment: storeB.environment,
      world: worldB,
      kb: kbB,
      goal: catalogGoal,
      allowLasting: true
    });
    expect(resultB.status).toBe("achieved");
    expect(worldB.currentScreen()).toBe(storeB.expectedFinalScreen);
    expect(worldB.currentState().bagItem).toBe("flask");
    expect(worldB.currentState().finalized).toBe(true);
    expect(resultB.decisions[0]?.proofTree.winner?.ruleId).toBe("l2.trans.order-from-product-card");

    // 3. Auth Detour Portal
    const authScenario = createAuthDetourPortalBenchmark();
    const kbAuth = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], authScenario.environment);
    const authWorld = new SyntheticWorld(authScenario.environment, authScenario.worldSpec);
    const authResult = await runBenchmarkThroughProvider({
      environment: authScenario.environment,
      world: authWorld,
      kb: kbAuth,
      goal: {
        id: "open-restricted-ledger",
        kind: "achieve_facts",
        facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
        inputBindings: { targetQuery: "treasury ledger", passcode: AUTH_PORTAL_VALID_PASSCODE }
      }
    });
    expect(authResult.status).toBe("achieved");
    expect(authWorld.currentScreen()).toBe(authScenario.expectedFinalScreen);
    expect(authWorld.currentState().authenticated).toBe(true);
    expect(authResult.authGateObserved).toBe(true);
    expect(authResult.observationsJson).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);

    // 4. Form Submission (direct + validation error recovery)
    const formScenario = createFormSubmissionBenchmark();
    const kbForm = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], formScenario.environment);
    const formGoal: GoalSpec = {
      id: "submit-dispatch-request",
      kind: "achieve_facts",
      facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
      inputBindings: { requester: "Jordan Vance", department: "OPS-42", notes: "Deliver to loading dock B" }
    };
    const directFormWorld = new SyntheticWorld(formScenario.environment, formScenario.worldSpec);
    expect((await runBenchmarkThroughProvider({ environment: formScenario.environment, world: directFormWorld, kb: kbForm, goal: formGoal })).status).toBe("achieved");
    expect(directFormWorld.currentScreen()).toBe(formScenario.expectedFinalScreen);

    const errorFormWorld = new SyntheticWorld(formScenario.environment, formScenario.worldSpec);
    errorFormWorld.execute("enter_text", { target: "f-requester", text: "Jordan Vance" });
    errorFormWorld.execute("activate", { target: "f-submit" });
    expect(errorFormWorld.currentScreen()).toBe("intake_form_error");
    expect((await runBenchmarkThroughProvider({ environment: formScenario.environment, world: errorFormWorld, kb: kbForm, goal: formGoal })).status).toBe("achieved");
    expect(errorFormWorld.currentScreen()).toBe(formScenario.expectedFinalScreen);

    // 5. Paginated Directory
    const dirScenario = createPaginatedDirectoryBenchmark();
    const kbDir = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], dirScenario.environment);
    const dirWorld = new SyntheticWorld(dirScenario.environment, dirScenario.worldSpec);
    const dirResult = await runBenchmarkThroughProvider({
      environment: dirScenario.environment,
      world: dirWorld,
      kb: kbDir,
      goal: {
        id: "extract-and-triage-directory",
        kind: "sequence",
        steps: [
          { id: "extract-all-incidents", kind: "extract_data", fields: ["id", "label", "status", "category"] },
          {
            id: "triage-urgent-incident",
            kind: "achieve_facts",
            facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))],
            inputBindings: { targetQuery: "urgent" }
          }
        ]
      }
    });
    expect(dirResult.status).toBe("achieved");
    expect(dirWorld.currentScreen()).toBe(dirScenario.expectedFinalScreen);
    expect(dirResult.dataReturned).toHaveLength(2);
    expect(dirWorld.currentState().triagedIds).toEqual(["INC-103"]);
  });
});
