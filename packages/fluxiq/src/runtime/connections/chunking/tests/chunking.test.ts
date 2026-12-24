import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema,
  knowledgePackSchema,
  methodRuleSchema
} from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput,
  MethodRule
} from "@fluxiq/contracts/connections";
import {
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { runSymbolicBenchmarkLoop } from "../../planner/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../planner/tests/shared-l2-pack.ts";
import {
  compileTraceToMethodRule,
  expandMethodRuleDerivation,
  runChunkedSymbolicLoop
} from "../index.ts";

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

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function buildChunkPack(
  id: string,
  rules: readonly MethodRule[],
  dependsOn: readonly string[]
): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id,
    version: "0.1.0",
    name: `Compiled Chunk Pack (${id})`,
    description: "Workspace-learned MethodRule chunk pack generated from verified symbolic traces.",
    layer: "l2_5_workspace",
    dependsOn: [...dependsOn],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

const sharedL2Pack: KnowledgePack = buildSharedBenchmarkDomainPack();

const sharedCatalogPurchaseGoal: GoalSpec = {
  id: "purchase-cheapest-available-drinkware",
  kind: "achieve_facts",
  facts: [whenClause(atom("workflow_status", lit("completed")))],
  constraints: [{ field: "available", operator: "eq", value: lit(true) }],
  select: {
    targetVar: "item",
    orderBy: "price",
    direction: "asc"
  }
};

describe("Phase 5 Soar-style chunking & hierarchical composition", () => {
  it("compiles verified Store A trace into 1 verified MethodRule chunk, transfers to unseen Store B with evaluation savings, and expands back to every primitive rule & observation", () => {
    const storeA = createCatalogStoreABenchmark();
    const baseKbA = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
      storeA.environment
    );
    const worldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);

    const traceA = runSymbolicBenchmarkLoop({
      environment: storeA.environment,
      world: worldA,
      kb: baseKbA,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });
    expect(traceA.status).toBe("achieved");
    expect(worldA.currentScreen()).toBe(storeA.expectedFinalScreen);
    expect(worldA.currentState().basketItem).toBe("mug");

    const proofTreesA = traceA.steps.map((step) => step.decision.proofTree);
    const workingMemoriesA = traceA.steps.map((step) => step.workingMemory);

    const compiled = compileTraceToMethodRule({
      goal: sharedCatalogPurchaseGoal,
      proofTrees: proofTreesA,
      workingMemories: workingMemoriesA,
      kb: baseKbA,
      compiledFlowId: "flow.store-a.purchase-cheapest"
    });

    // Deterministic re-compilation produces identical MethodRule
    const compiledAgain = compileTraceToMethodRule({
      goal: sharedCatalogPurchaseGoal,
      proofTrees: proofTreesA,
      workingMemories: workingMemoriesA,
      kb: baseKbA,
      compiledFlowId: "flow.store-a.purchase-cheapest"
    });
    expect(compiledAgain.chunk).toEqual(compiled.chunk);

    // Schema & lineage invariants
    expect(() => methodRuleSchema.parse(compiled.chunk)).not.toThrow();
    expect(compiled.actionStepCount).toBe(3);
    expect(compiled.chunk.steps).toHaveLength(3);
    expect(compiled.chunk.steps.map((step) => (step.kind === "action" ? step.action.action : ""))).toEqual([
      "activate",
      "activate",
      "commit_order"
    ]);
    expect(compiled.chunk.lineage.compiledFlowId).toBe("flow.store-a.purchase-cheapest");
    expect(compiled.chunk.lineage.derivedFromRules).toEqual(
      expect.arrayContaining([
        "l2.trans.open-catalog-item",
        "l2.trans.add-to-cart",
        "l2.trans.commit-order",
        "l1.rule.workflow-status-completed",
        "l1.rule.view-state-order-confirmed"
      ])
    );
    expect(compiled.chunk.lineage.derivedFromObservationIds.length).toBeGreaterThan(0);
    // No concrete ephemeral nodeId leaks into the reusable chunk
    expect(JSON.stringify(compiled.chunk.when)).not.toContain('"kind":"nodeId"');
    expect(JSON.stringify(compiled.chunk.steps)).not.toContain('"kind":"nodeId"');

    // Static Knowledge Verifier passes with 0 errors and 0 shadowed rules
    const chunkPack = buildChunkPack(
      "fluxiq.workspace.catalog-purchase-chunk",
      [compiled.chunk],
      [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id]
    );
    expect(() => knowledgePackSchema.parse(chunkPack)).not.toThrow();

    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
      SHARED_BENCHMARK_ENVIRONMENT,
      { rejectShadowedRules: true }
    );
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);

    // Transfer to UNSEEN Store B (nested product cards, varied vocabulary, extra bag_overview screen)
    const storeB = createCatalogStoreBBenchmark();
    const kbBWithoutChunk = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
      storeB.environment
    );
    const kbBWithChunk = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
      storeB.environment
    );

    // 1. Standard planner directly fires the compiled MethodRule chunk on unseen Store B
    const standardWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const standardRunB = runSymbolicBenchmarkLoop({
      environment: storeB.environment,
      world: standardWorldB,
      kb: kbBWithChunk,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });
    expect(standardRunB.status).toBe("achieved");
    expect(standardWorldB.currentScreen()).toBe(storeB.expectedFinalScreen);
    expect(standardWorldB.currentState().bagItem).toBe("flask");
    expect(standardWorldB.currentState().finalized).toBe(true);
    expect(standardRunB.steps[0]?.decision.proofTree.winner?.ruleId).toBe(compiled.chunk.id);
    expect(standardRunB.steps[0]?.decision.proofTree.winner?.ruleKind).toBe("method");

    // 2. Chunk-first hierarchical loop proves measurable evaluation savings on unseen Store B (0 LLM calls)
    const baselineWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const baselineRunB = runChunkedSymbolicLoop({
      environment: storeB.environment,
      world: baselineWorldB,
      kb: kbBWithoutChunk,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });

    const chunkedWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const chunkedRunB = runChunkedSymbolicLoop({
      environment: storeB.environment,
      world: chunkedWorldB,
      kb: kbBWithChunk,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });

    expect(baselineRunB.status).toBe("achieved");
    expect(chunkedRunB.status).toBe("achieved");
    expect(chunkedWorldB.currentScreen()).toBe(storeB.expectedFinalScreen);
    expect(chunkedWorldB.currentState().bagItem).toBe("flask");
    expect(chunkedWorldB.currentState().finalized).toBe(true);
    expect(chunkedRunB.chunkFiredSteps).toBeGreaterThanOrEqual(2);
    expect(chunkedRunB.activeChunkIds).toContain(compiled.chunk.id);
    expect(chunkedRunB.stepMetrics[0]?.usedChunkPath).toBe(true);
    expect(chunkedRunB.stepMetrics[0]?.winningRuleId).toBe(compiled.chunk.id);
    expect(chunkedRunB.stepMetrics[0]?.rulesEvaluated).toBe(1);
    expect(chunkedRunB.totalRulesEvaluated).toBeLessThan(baselineRunB.totalRulesEvaluated);

    for (const step of chunkedRunB.steps) {
      expect(() => contrastiveProofTreeSchema.parse(step.decision.proofTree)).not.toThrow();
    }

    // Safety invariant preserved under chunked execution: lasting act still requires permission
    const gatedWorldB = new SyntheticWorld(storeB.environment, storeB.worldSpec);
    const gatedRunB = runChunkedSymbolicLoop({
      environment: storeB.environment,
      world: gatedWorldB,
      kb: kbBWithChunk,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: false
    });
    expect(gatedRunB.status).toBe("permission_required");
    expect(gatedRunB.finalDecision.action?.action).toBe("commit_order");
    expect(gatedRunB.finalDecision.requiresPermission).toBe(true);

    // Store A re-run with chunk compresses full workflow to minimal evaluations
    const kbAWithChunk = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
      storeA.environment
    );
    const rerunWorldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const rerunA = runChunkedSymbolicLoop({
      environment: storeA.environment,
      world: rerunWorldA,
      kb: kbAWithChunk,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });
    expect(rerunA.status).toBe("achieved");
    expect(rerunA.chunkFiredSteps).toBe(3);
    expect(rerunA.fallbackSteps).toBe(0);
    expect(rerunA.totalRulesEvaluated).toBe(3);

    // 3. Full primitive derivation expansion recovers every rule & observation ID
    const expanded = expandMethodRuleDerivation({
      chunk: compiled.chunk,
      kb: kbBWithChunk
    });
    expect(expanded.chunkId).toBe(compiled.chunk.id);
    expect(expanded.missingRuleIds).toEqual([]);
    expect(expanded.cycleGuardTriggered).toBe(false);
    expect(expanded.steps).toHaveLength(3);
    expect(expanded.supportingTransitionRules.map((rule) => rule.id)).toEqual(
      expect.arrayContaining([
        "l2.trans.open-catalog-item",
        "l2.trans.add-to-cart",
        "l2.trans.commit-order"
      ])
    );
    expect(expanded.supportingFactRules.map((rule) => rule.id)).toEqual(
      expect.arrayContaining([
        "l1.rule.workflow-status-completed",
        "l1.rule.view-state-order-confirmed"
      ])
    );
    for (const obsId of compiled.derivedFromObservationIds) {
      expect(expanded.derivedFromObservationIds).toContain(obsId);
    }
    expect(expanded.steps[0]?.resolvedRule?.id).toBe("l2.trans.open-catalog-item");
    expect(expanded.steps[1]?.resolvedRule?.id).toBe("l2.trans.add-to-cart");
    expect(expanded.steps[2]?.resolvedRule?.id).toBe("l2.trans.commit-order");
  });

  it("generalizes literal input arguments matching goal.inputBindings into typed $var parameters", () => {
    const formScenario = createFormSubmissionBenchmark();
    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
      formScenario.environment
    );
    const world = new SyntheticWorld(formScenario.environment, formScenario.worldSpec);

    const formGoal: GoalSpec = {
      id: "submit-dispatch-request",
      kind: "achieve_facts",
      facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
      inputBindings: {
        requester: "Jordan Vance",
        department: "OPS-42",
        notes: "Deliver to loading dock B"
      }
    };

    const trace = runSymbolicBenchmarkLoop({
      environment: formScenario.environment,
      world,
      kb,
      goal: formGoal
    });
    expect(trace.status).toBe("achieved");

    // Compile without passing kb to also verify derivation-only guard extraction
    const compiled = compileTraceToMethodRule({
      goal: formGoal,
      proofTrees: trace.steps.map((step) => step.decision.proofTree),
      workingMemories: trace.steps.map((step) => step.workingMemory)
    });

    expect(() => methodRuleSchema.parse(compiled.chunk)).not.toThrow();
    expect(compiled.parameterBindings.map((item) => item.variableName).sort()).toEqual([
      "$department",
      "$notes",
      "$requester"
    ]);
    for (const binding of compiled.parameterBindings) {
      expect(binding.valueType).toBe("string");
    }

    const serializedSteps = JSON.stringify(compiled.chunk.steps);
    expect(serializedSteps).not.toContain("Jordan Vance");
    expect(serializedSteps).not.toContain("OPS-42");
    expect(serializedSteps).not.toContain("Deliver to loading dock B");
    expect(serializedSteps).toContain("$requester");
    expect(serializedSteps).toContain("$department");
    expect(serializedSteps).toContain("$notes");

    expect(
      compiled.chunk.when.some(
        (clause) =>
          clause.atom.predicate === "input_binding" &&
          clause.atom.args[1]?.kind === "variable" &&
          clause.atom.args[1].name.startsWith("$")
      )
    ).toBe(true);

    const chunkPack = buildChunkPack(
      "fluxiq.workspace.form-submission-chunk",
      [compiled.chunk],
      [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id]
    );
    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack],
      SHARED_BENCHMARK_ENVIRONMENT
    );
    expect(verification.ok).toBe(true);
  });

  it("recursively expands nested MethodRule hierarchies and guards against cyclic MethodRule references", () => {
    const storeA = createCatalogStoreABenchmark();
    const baseKb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack],
      storeA.environment
    );
    const worldA = new SyntheticWorld(storeA.environment, storeA.worldSpec);
    const traceA = runSymbolicBenchmarkLoop({
      environment: storeA.environment,
      world: worldA,
      kb: baseKb,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });

    const innerCompiled = compileTraceToMethodRule({
      goal: sharedCatalogPurchaseGoal,
      proofTrees: traceA.steps.map((step) => step.decision.proofTree),
      workingMemories: traceA.steps.map((step) => step.workingMemory),
      kb: baseKb,
      chunkId: "chunk.l2_5.inner-purchase"
    });

    const outerChunk: MethodRule = methodRuleSchema.parse({
      kind: "method",
      id: "chunk.l2_5.outer-procurement",
      name: "Composite procurement workflow",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: innerCompiled.chunk.provenance,
      goal: atom("procurement_done", lit("true")),
      when: innerCompiled.chunk.when,
      steps: [
        {
          kind: "subgoal",
          goal: atom("workflow_status", lit("completed"))
        }
      ],
      verify: [whenClause(atom("procurement_done", lit("true")))],
      lineage: {
        derivedFromRules: [innerCompiled.chunk.id],
        derivedFromObservationIds: ["obs_outer_0"]
      },
      enabled: true
    });

    const hierarchicalPack = buildChunkPack(
      "fluxiq.workspace.hierarchical-chunks",
      [innerCompiled.chunk, outerChunk],
      [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id]
    );
    const kbHierarchical = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, hierarchicalPack],
      storeA.environment
    );

    const expandedOuter = expandMethodRuleDerivation({
      chunk: outerChunk,
      kb: kbHierarchical
    });
    expect(expandedOuter.cycleGuardTriggered).toBe(false);
    expect(expandedOuter.nestedMethodRules).toHaveLength(1);
    expect(expandedOuter.nestedMethodRules[0]?.chunkId).toBe(innerCompiled.chunk.id);
    expect(expandedOuter.steps[0]?.nestedExpansion?.chunkId).toBe(innerCompiled.chunk.id);
    expect(expandedOuter.supportingTransitionRules.map((rule) => rule.id)).toEqual(
      expect.arrayContaining([
        "l2.trans.open-catalog-item",
        "l2.trans.add-to-cart",
        "l2.trans.commit-order"
      ])
    );
    expect(expandedOuter.derivedFromObservationIds).toContain("obs_outer_0");
    for (const obsId of innerCompiled.derivedFromObservationIds) {
      expect(expandedOuter.derivedFromObservationIds).toContain(obsId);
    }

    // Mutually cyclic MethodRules must terminate cleanly with cycleGuardTriggered: true
    const cyclicA: MethodRule = methodRuleSchema.parse({
      ...outerChunk,
      id: "chunk.l2_5.cycle-a",
      goal: atom("cycle_goal_a", lit("true")),
      steps: [
        {
          kind: "action",
          action: { action: "activate", target: v("item", "nodeId") },
          ruleId: "chunk.l2_5.cycle-b"
        }
      ],
      lineage: {
        derivedFromRules: ["chunk.l2_5.cycle-b"],
        derivedFromObservationIds: ["obs_cycle_a"]
      }
    });
    const cyclicB: MethodRule = methodRuleSchema.parse({
      ...outerChunk,
      id: "chunk.l2_5.cycle-b",
      goal: atom("cycle_goal_b", lit("true")),
      steps: [
        {
          kind: "action",
          action: { action: "activate", target: v("item", "nodeId") },
          ruleId: "chunk.l2_5.cycle-a"
        }
      ],
      lineage: {
        derivedFromRules: ["chunk.l2_5.cycle-a"],
        derivedFromObservationIds: ["obs_cycle_b"]
      }
    });

    const cyclicPack = buildChunkPack(
      "fluxiq.workspace.cyclic-chunks",
      [cyclicA, cyclicB],
      [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2Pack.id]
    );
    const kbCyclic = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, cyclicPack],
      storeA.environment
    );

    const expandedCycle = expandMethodRuleDerivation({
      chunk: cyclicA,
      kb: kbCyclic
    });
    expect(expandedCycle.cycleGuardTriggered).toBe(true);
    expect(expandedCycle.cycleRuleIds).toContain("chunk.l2_5.cycle-a");
    expect(expandedCycle.derivedFromObservationIds).toEqual(
      expect.arrayContaining(["obs_cycle_a", "obs_cycle_b"])
    );
  });

  it("rejects compiling an empty trace with no winning action steps", () => {
    expect(() =>
      compileTraceToMethodRule({
        goal: sharedCatalogPurchaseGoal,
        proofTrees: [],
        workingMemories: []
      })
    ).toThrow(/chunking\.empty_action_trace/);
  });
});
