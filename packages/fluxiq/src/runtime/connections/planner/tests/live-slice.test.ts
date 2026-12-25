import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema
} from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  KnowledgePack,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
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
import { runStratifiedInference } from "../../inference/index.ts";
import {
  KB_SLICE_RETRIEVAL_POLICY_VERSION,
  compileKnowledgeBase,
  computeSliceDigest,
  createInMemoryKbQueryProvider,
  isAtomCompleteInManifest
} from "../../knowledge-base/index.ts";
import type {
  CompiledKnowledgeBase,
  SliceManifest,
  SnapshotKnowledgeSlice
} from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  decideNextSymbolicStep,
  runSymbolicBenchmarkLoop,
  runSymbolicSliceLoop
} from "../index.ts";
import { buildSharedBenchmarkDomainPack } from "./shared-l2-pack.ts";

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

function clause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

const TEST_PROVENANCE: RuleProvenance = {
  supportCount: 5,
  distinctContextCount: 5,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 2,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: ["obs_seed"],
  logicalCounterexampleIds: []
};

function buildCompleteSliceForKb(
  kb: CompiledKnowledgeBase,
  truncatedPredicates: readonly string[] = []
): SnapshotKnowledgeSlice {
  const allPredicates = new Set<string>();
  for (const fact of kb.facts) allPredicates.add(fact.predicate);
  for (const rule of kb.factRules) {
    allPredicates.add(rule.assert.predicate);
    for (const c of rule.when) allPredicates.add(c.atom.predicate);
  }
  for (const rule of kb.transitionRules) {
    for (const c of rule.when) allPredicates.add(c.atom.predicate);
  }
  for (const rule of kb.methodRules) {
    allPredicates.add(rule.goal.predicate);
    for (const c of rule.when) allPredicates.add(c.atom.predicate);
  }

  const truncatedSet = new Set(truncatedPredicates);
  const completePredicates = [...allPredicates]
    .filter((pred) => !truncatedSet.has(pred))
    .sort();
  const mountedLayerDigests = kb.packs.map((pack) => ({
    layer: pack.layer,
    packId: pack.id,
    digest: pack.digest ?? computeKnowledgePackDigest(pack)
  }));
  const completeBoundKeys = new Map<string, readonly string[]>();

  const sliceDigest = computeSliceDigest({
    retrievalPolicyVersion: KB_SLICE_RETRIEVAL_POLICY_VERSION,
    mountedLayerDigests,
    workspaceEpoch: 1,
    factIds: kb.facts.map((fact) => fact.id),
    lexiconIds: kb.lexicon.map((entry) => entry.id),
    ruleIds: [...kb.rulesById.keys()],
    completePredicates,
    completeBoundKeys,
    truncatedPredicates
  });

  const manifest: SliceManifest = {
    retrievalPolicyVersion: KB_SLICE_RETRIEVAL_POLICY_VERSION,
    mountedLayerDigests,
    workspaceEpoch: 1,
    sliceDigest,
    completePredicates,
    completeBoundKeys,
    truncatedPredicates: [...truncatedPredicates],
    budgetUsed: {
      facts: kb.facts.length,
      lexicon: kb.lexicon.length,
      rules: kb.rulesById.size,
      activationHops: 0
    }
  };

  return {
    kb,
    manifest,
    advisoryFacts: [],
    isAtomComplete: (checked) => isAtomCompleteInManifest(manifest, checked)
  };
}

function buildUnknownGuardPack(): KnowledgePack {
  const facts: KnowledgeFact[] = [
    {
      id: "fact.item.ready",
      predicate: "item_candidate",
      args: [lit("dispatch_action")],
      layer: "l2_environment",
      evidenceGrade: "validated"
    }
  ];

  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.live_slice.unknown_guard",
    version: "1.0.0",
    name: "Truncated Slice Unknown Guard Pack",
    layer: "l2_environment" as const,
    facts,
    lexicon: [],
    rules: [
      {
        kind: "fact" as const,
        id: "l2.fact.safe_to_dispatch",
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const,
        stratum: 0,
        when: [
          clause(atom("item_candidate", v("item", "string"))),
          clause(atom("restriction_active", v("item", "string")), "unknown")
        ],
        assert: atom("safe_to_dispatch", v("item", "string")),
        provenance: TEST_PROVENANCE
      },
      {
        kind: "transition" as const,
        id: "l2.trans.guarded_activate",
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const,
        safety: "reversible" as const,
        when: [
          clause(atom("offers_action", v("btn", "nodeId"), lit("activate"))),
          clause(atom("external_lock", v("reason", "string")), "unknown")
        ],
        do: {
          action: "activate",
          target: v("btn", "nodeId")
        },
        expect: [{ kind: "fact" as const, atom: atom("workflow_status", lit("completed")) }],
        provenance: TEST_PROVENANCE
      },
      {
        kind: "method" as const,
        id: "l2.method.guarded_finish",
        layer: "l2_environment" as const,
        evidenceGrade: "validated" as const,
        goal: atom("guarded_completion", lit("done")),
        when: [
          clause(atom("offers_action", v("btn", "nodeId"), lit("activate"))),
          clause(atom("external_lock", v("reason", "string")), "unknown")
        ],
        steps: [
          {
            kind: "action" as const,
            action: {
              action: "activate",
              target: v("btn", "nodeId")
            }
          }
        ],
        verify: [clause(atom("guarded_completion", lit("done")))],
        lineage: {
          derivedFromRules: ["l2.trans.guarded_activate"],
          derivedFromObservationIds: ["obs_seed"]
        },
        provenance: TEST_PROVENANCE
      }
    ]
  };

  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

const singleButtonView: EnvironmentView = {
  settled: true,
  context: { screen: "guarded_dispatch" },
  nodes: [
    {
      ref: "btn-go",
      attributes: { role: "button", label: "Proceed" },
      actions: ["activate"]
    }
  ]
};

describe("End-to-end SnapshotKnowledgeSlice & K3 soundness forwarding", () => {
  it("fails closed during forward chaining when a FactRule checks expectedTruth: unknown on a truncated predicate", () => {
    const pack = buildUnknownGuardPack();
    const kb = compileKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
    const workingMemory = ingestEnvironmentView({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      view: singleButtonView,
      lexicon: kb.lexicon,
      viewSequence: 0,
      observedAtMs: 1_000
    });

    const truncatedSlice = buildCompleteSliceForKb(kb, ["restriction_active"]);
    const truncatedInference = runStratifiedInference({
      kb: truncatedSlice.kb,
      workingMemory,
      isAtomComplete: truncatedSlice.isAtomComplete
    });
    expect(
      truncatedInference.derivedFacts.some((fact) => fact.predicate === "safe_to_dispatch")
    ).toBe(false);

    const completeSlice = buildCompleteSliceForKb(kb);
    const completeInference = runStratifiedInference({
      kb: completeSlice.kb,
      workingMemory,
      isAtomComplete: completeSlice.isAtomComplete
    });
    expect(
      completeInference.derivedFacts.some((fact) => fact.predicate === "safe_to_dispatch")
    ).toBe(true);
  });

  it("fails closed to KnowledgeGap in decideNextSymbolicStep on truncated transition, method, and goal unknown guards", () => {
    const pack = buildUnknownGuardPack();
    const kb = compileKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
    const workingMemory = ingestEnvironmentView({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      view: singleButtonView,
      lexicon: kb.lexicon,
      viewSequence: 0,
      observedAtMs: 1_000
    });

    const truncatedSlice = buildCompleteSliceForKb(kb, ["external_lock", "restriction_active"]);
    const completeSlice = buildCompleteSliceForKb(kb);

    // 1. TransitionRule + MethodRule with truncated `external_lock` -> MUST fail closed to KnowledgeGap
    const methodAndTransGoal: GoalSpec = {
      id: "guarded-goal",
      kind: "achieve_facts",
      facts: [clause(atom("guarded_completion", lit("done")))]
    };

    const truncatedInference = runStratifiedInference({
      kb: truncatedSlice.kb,
      workingMemory,
      isAtomComplete: truncatedSlice.isAtomComplete
    });
    const truncatedDecision = decideNextSymbolicStep({
      slice: truncatedSlice,
      workingMemory,
      inferenceState: truncatedInference,
      goal: methodAndTransGoal,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });

    expect(truncatedDecision.status).toBe("knowledge_gap");
    expect(truncatedDecision.action).toBeUndefined();
    expect(truncatedDecision.gap?.kind).toBe("precondition_blocked");
    expect(
      truncatedDecision.proofTree.runnerUps.some(
        (ru) =>
          ru.ruleId === "l2.trans.guarded_activate" &&
          ru.reason === "precondition_unknown" &&
          ru.failedConditions?.some((c) => c.atom.predicate === "external_lock")
      )
    ).toBe(true);
    expect(
      truncatedDecision.proofTree.runnerUps.some(
        (ru) =>
          ru.ruleId === "l2.method.guarded_finish" &&
          ru.reason === "precondition_unknown" &&
          ru.failedConditions?.some((c) => c.atom.predicate === "external_lock")
      )
    ).toBe(true);

    // Complete slice fires cleanly!
    const completeInference = runStratifiedInference({
      kb: completeSlice.kb,
      workingMemory,
      isAtomComplete: completeSlice.isAtomComplete
    });
    const completeDecision = decideNextSymbolicStep({
      slice: completeSlice,
      workingMemory,
      inferenceState: completeInference,
      goal: methodAndTransGoal,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(completeDecision.status).toBe("act");
    expect(completeDecision.action?.action).toBe("activate");

    // 2. GoalSpec itself checking expectedTruth: "unknown" on truncated predicate MUST NOT falsely achieve
    // even if inferenceState was computed without passing isAtomComplete directly!
    const unguardedInference = runStratifiedInference({ kb: truncatedSlice.kb, workingMemory });
    const unknownGoal: GoalSpec = {
      id: "verify-no-lock",
      kind: "achieve_facts",
      facts: [clause(atom("external_lock", v("reason", "string")), "unknown")]
    };
    const truncatedGoalDecision = decideNextSymbolicStep({
      slice: truncatedSlice,
      workingMemory,
      inferenceState: unguardedInference,
      goal: unknownGoal,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(truncatedGoalDecision.status).toBe("knowledge_gap");
    expect(truncatedGoalDecision.goalEvaluation.truth).toBe("unknown");

    const completeGoalDecision = decideNextSymbolicStep({
      slice: completeSlice,
      workingMemory,
      inferenceState: completeInference,
      goal: unknownGoal,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(completeGoalDecision.status).toBe("achieved");
    expect(completeGoalDecision.goalEvaluation.truth).toBe("true");
  });

  it("enforces truncated-slice fail-closed soundness in runSymbolicBenchmarkLoop", () => {
    const pack = buildUnknownGuardPack();
    const kb = compileKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
    const truncatedSlice = buildCompleteSliceForKb(kb, ["external_lock", "restriction_active"]);

    let executeCalls = 0;
    const world = {
      currentView: () => singleButtonView,
      execute: () => {
        executeCalls += 1;
        return { ok: true, view: singleButtonView };
      }
    };

    const result = runSymbolicBenchmarkLoop({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      world,
      slice: truncatedSlice,
      goal: {
        id: "guarded-loop",
        kind: "achieve_facts",
        facts: [clause(atom("workflow_status", lit("completed")))]
      }
    });

    expect(result.status).toBe("knowledge_gap");
    expect(executeCalls).toBe(0);
    expect(result.finalDecision.gap?.kind).toBe("precondition_blocked");
  });

  it("produces bit-for-bit identical proof trees when planning with a complete slice vs full KB", () => {
    const exactOnlyBudget = { maxAdvisoryFacts: 0, maxActivationHops: 0 } as const;
    const sharedDomainPack = buildSharedBenchmarkDomainPack();
    const scenario = createCatalogStoreABenchmark();
    const fullKb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
      scenario.environment
    );
    const completeSlice = buildCompleteSliceForKb(fullKb);

    const goal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [clause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: {
        targetVar: "item",
        orderBy: "price",
        direction: "asc"
      }
    };

    const fullWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const fullRun = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world: fullWorld,
      kb: fullKb,
      goal,
      allowLasting: true
    });

    const sliceWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const sliceRun = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world: sliceWorld,
      slice: completeSlice,
      goal,
      allowLasting: true
    });

    expect(sliceRun.status).toBe("achieved");
    expect(sliceRun.steps).toHaveLength(fullRun.steps.length);
    for (let index = 0; index < fullRun.steps.length; index += 1) {
      expect(sliceRun.steps[index]?.decision.proofTree).toEqual(
        fullRun.steps[index]?.decision.proofTree
      );
      expect(sliceRun.steps[index]?.decision.action).toEqual(
        fullRun.steps[index]?.decision.action
      );
    }

    // Direct single-step replay parity with explicit `slice`
    const step0 = fullRun.steps[0]!;
    const sliceStep0Inference = runStratifiedInference({
      kb: completeSlice.kb,
      workingMemory: step0.workingMemory,
      isAtomComplete: completeSlice.isAtomComplete
    });
    const sliceStep0Decision = decideNextSymbolicStep({
      slice: completeSlice,
      workingMemory: step0.workingMemory,
      inferenceState: sliceStep0Inference,
      goal,
      history: [],
      dataReturned: [],
      nowMs: step0.workingMemory.observedAtMs,
      allowLasting: true,
      environment: scenario.environment
    });
    expect(sliceStep0Decision.proofTree).toEqual(step0.decision.proofTree);
  });

  describe("All 5 synthetic benchmarks pass via live SnapshotKnowledgeSlice (runSymbolicSliceLoop)", () => {
    const exactOnlyBudget = { maxAdvisoryFacts: 0, maxActivationHops: 0 } as const;
    const sharedDomainPack = buildSharedBenchmarkDomainPack();
    const sharedCatalogPurchaseGoal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [clause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: {
        targetVar: "item",
        orderBy: "price",
        direction: "asc"
      }
    };

    it("1. Catalog Store A (permission gating + full achievement)", async () => {
      const scenario = createCatalogStoreABenchmark();
      const kb = compileKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
        scenario.environment
      );
      const provider = createInMemoryKbQueryProvider(kb);

      try {
        const gatedWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const gatedResult = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world: gatedWorld,
          provider,
          budget: exactOnlyBudget,
          goal: sharedCatalogPurchaseGoal,
          allowLasting: false
        });
        expect(gatedResult.status).toBe("permission_required");
        expect(gatedResult.finalDecision.action?.action).toBe("commit_order");
        expect(gatedResult.finalDecision.requiresPermission).toBe(true);

        const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const result = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world,
          provider,
          budget: exactOnlyBudget,
          goal: sharedCatalogPurchaseGoal,
          allowLasting: true
        });
        expect(result.status).toBe("achieved");
        expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
        expect(world.currentState().basketItem).toBe("mug");
        expect(world.currentState().orderCommitted).toBe(true);
        for (const step of result.steps) {
          expect(() => contrastiveProofTreeSchema.parse(step.decision.proofTree)).not.toThrow();
        }
      } finally {
        await provider.close();
      }
    });

    it("2. Catalog Store B", async () => {
      const scenario = createCatalogStoreBBenchmark();
      const kb = compileKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
        scenario.environment
      );
      const provider = createInMemoryKbQueryProvider(kb);

      try {
        const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const result = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world,
          provider,
          budget: exactOnlyBudget,
          goal: sharedCatalogPurchaseGoal,
          allowLasting: true
        });
        expect(result.status).toBe("achieved");
        expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
        expect(world.currentState().bagItem).toBe("flask");
        expect(world.currentState().finalized).toBe(true);
        expect(result.steps[0]?.decision.proofTree.winner?.ruleId).toBe(
          "l2.trans.order-from-product-card"
        );
      } finally {
        await provider.close();
      }
    });

    it("3. Auth Detour Portal (with secret stripping verified)", async () => {
      const scenario = createAuthDetourPortalBenchmark();
      const kb = compileKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
        scenario.environment
      );
      const provider = createInMemoryKbQueryProvider(kb);

      try {
        const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const result = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world,
          provider,
          budget: exactOnlyBudget,
          goal: {
            id: "open-restricted-ledger",
            kind: "achieve_facts",
            facts: [
              clause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))
            ],
            inputBindings: {
              targetQuery: "treasury ledger",
              passcode: AUTH_PORTAL_VALID_PASSCODE
            }
          }
        });
        expect(result.status).toBe("achieved");
        expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
        expect(world.currentState().authenticated).toBe(true);

        const authStep = result.steps.find((step) =>
          step.inferenceState.derivedFacts.some(
            (fact) =>
              fact.predicate === "view_state" &&
              fact.args[0]?.kind === "literal" &&
              fact.args[0].value === "auth_gate"
          )
        );
        expect(authStep).toBeDefined();
        expect(JSON.stringify(authStep?.workingMemory.observations)).not.toContain(
          AUTH_PORTAL_RAW_SECRET_SEED
        );
      } finally {
        await provider.close();
      }
    });

    it("4. Form Submission (direct and validation-error recovery)", async () => {
      const scenario = createFormSubmissionBenchmark();
      const kb = compileKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
        scenario.environment
      );
      const provider = createInMemoryKbQueryProvider(kb);
      const goal: GoalSpec = {
        id: "submit-dispatch-request",
        kind: "achieve_facts",
        facts: [clause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
        inputBindings: {
          requester: "Jordan Vance",
          department: "OPS-42",
          notes: "Deliver to loading dock B"
        }
      };

      try {
        const directWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const directResult = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world: directWorld,
          provider,
          budget: exactOnlyBudget,
          goal
        });
        expect(directResult.status).toBe("achieved");
        expect(directWorld.currentScreen()).toBe(scenario.expectedFinalScreen);

        const errorWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        errorWorld.execute("enter_text", { target: "f-requester", text: "Jordan Vance" });
        errorWorld.execute("activate", { target: "f-submit" });
        expect(errorWorld.currentScreen()).toBe("intake_form_error");

        const recoveryResult = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world: errorWorld,
          provider,
          budget: exactOnlyBudget,
          goal
        });
        expect(recoveryResult.status).toBe("achieved");
        expect(errorWorld.currentScreen()).toBe(scenario.expectedFinalScreen);
      } finally {
        await provider.close();
      }
    });

    it("5. Paginated Directory (multi-slice extraction + urgent triage)", async () => {
      const scenario = createPaginatedDirectoryBenchmark();
      const kb = compileKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
        scenario.environment
      );
      const provider = createInMemoryKbQueryProvider(kb);

      try {
        const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
        const result = await runSymbolicSliceLoop({
          environment: scenario.environment,
          world,
          provider,
          budget: exactOnlyBudget,
          goal: {
            id: "extract-and-triage-directory",
            kind: "sequence",
            steps: [
              {
                id: "extract-all-incidents",
                kind: "extract_data",
                fields: ["id", "label", "status", "category"]
              },
              {
                id: "triage-urgent-incident",
                kind: "achieve_facts",
                facts: [
                  clause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))
                ],
                inputBindings: {
                  targetQuery: "urgent"
                }
              }
            ]
          }
        });
        expect(result.status).toBe("achieved");
        expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
        expect(result.dataReturned).toHaveLength(2);
        expect(world.currentState().triagedIds).toEqual(["INC-103"]);
      } finally {
        await provider.close();
      }
    });
  });
});
