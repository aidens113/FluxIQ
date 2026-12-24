import { describe, expect, it } from "vitest";
import { contrastiveProofTreeSchema, knowledgePackSchema } from "@fluxiq/contracts/connections";
import type { ConditionClause, FactAtom, FactTerm, GoalSpec, KnowledgePack } from "@fluxiq/contracts/connections";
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
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep, runSymbolicBenchmarkLoop } from "../index.ts";
import type { SymbolicBenchmarkLoopResult } from "../index.ts";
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

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

const sharedDomainPack: KnowledgePack = buildSharedBenchmarkDomainPack();

function assertProofTreeInvariants(result: SymbolicBenchmarkLoopResult): void {
  expect(result.medianDecisionMs).toBeLessThan(10);

  for (const step of result.steps) {
    const { proofTree } = step.decision;
    expect(() => contrastiveProofTreeSchema.parse(proofTree)).not.toThrow();

    if (step.decision.status === "act") {
      expect(proofTree.winner).toBeDefined();
      expect(proofTree.scoreBreakdown).toBeDefined();
      expect(proofTree.derivation.length).toBeGreaterThan(0);
      expect(proofTree.runnerUps.length).toBeGreaterThan(0);

      const breakdown = proofTree.scoreBreakdown!;
      const summed =
        Math.round(
          breakdown.contributions.reduce((acc, item) => acc + item.contribution, 0) * 10_000
        ) / 10_000;
      expect(breakdown.totalScore).toBe(summed);
    }
  }
}

describe("Phase 1 end-to-end symbolic benchmark suite (1 shared L2 pack across all 5 environments)", () => {
  it("validates sharedDomainPack with schema and Static Knowledge Verifier cleanly", () => {
    expect(() => knowledgePackSchema.parse(sharedDomainPack)).not.toThrow();
    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack],
      SHARED_BENCHMARK_ENVIRONMENT,
      { rejectShadowedRules: true }
    );
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);
  });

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

  it("solves Catalog Store A (Add to Basket / Out of Stock) choosing cheapest available Travel Mug", () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], scenario.environment);

    const gatedWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const gatedResult = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world: gatedWorld,
      kb,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: false
    });
    expect(gatedResult.status).toBe("permission_required");
    expect(gatedResult.finalDecision.action?.action).toBe("commit_order");
    expect(gatedResult.finalDecision.requiresPermission).toBe(true);

    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const result = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world,
      kb,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });

    expect(result.status).toBe("achieved");
    expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(world.currentState().basketItem).toBe("mug");
    expect(world.currentState().orderCommitted).toBe(true);

    const step0RunnerUps = result.steps[0]?.decision.proofTree.runnerUps ?? [];
    expect(
      step0RunnerUps.some(
        (ru) => ru.ruleId === "l2.trans.open-catalog-item" && ru.reason === "outranked"
      )
    ).toBe(true);

    assertProofTreeInvariants(result);

    // Bit-for-bit identical snapshot replay
    const step0 = result.steps[0]!;
    const replay1 = decideNextSymbolicStep({
      kb,
      workingMemory: step0.workingMemory,
      inferenceState: step0.inferenceState,
      goal: sharedCatalogPurchaseGoal,
      history: [],
      dataReturned: [],
      nowMs: step0.workingMemory.observedAtMs,
      allowLasting: true,
      environment: scenario.environment
    });
    const replay2 = decideNextSymbolicStep({
      kb,
      workingMemory: step0.workingMemory,
      inferenceState: step0.inferenceState,
      goal: sharedCatalogPurchaseGoal,
      history: [],
      dataReturned: [],
      nowMs: step0.workingMemory.observedAtMs,
      allowLasting: true,
      environment: scenario.environment
    });
    expect(replay1.proofTree).toEqual(replay2.proofTree);
    expect(replay1.proofTree).toEqual(step0.decision.proofTree);
  });

  it("solves Catalog Store B (Order Now / Sold Out) with the EXACT SAME L2 pack & GoalSpec", () => {
    const scenario = createCatalogStoreBBenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const result = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world,
      kb,
      goal: sharedCatalogPurchaseGoal,
      allowLasting: true
    });

    expect(result.status).toBe("achieved");
    expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(world.currentState().bagItem).toBe("flask");
    expect(world.currentState().finalized).toBe(true);

    const step0 = result.steps[0]!;
    expect(step0.decision.proofTree.winner?.ruleId).toBe("l2.trans.order-from-product-card");
    expect(step0.decision.proofTree.runnerUps.some((ru) => ru.reason === "outranked")).toBe(true);

    assertProofTreeInvariants(result);
  });

  it("solves Auth Detour Portal via Global Model auth_gate without reading secret attribute values", () => {
    const scenario = createAuthDetourPortalBenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const goal: GoalSpec = {
      id: "open-restricted-ledger",
      kind: "achieve_facts",
      facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
      inputBindings: {
        targetQuery: "treasury ledger",
        passcode: AUTH_PORTAL_VALID_PASSCODE
      }
    };

    const result = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world,
      kb,
      goal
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

    assertProofTreeInvariants(result);
  });

  it("solves Form Submission both directly and when recovering from a validation error state", () => {
    const scenario = createFormSubmissionBenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], scenario.environment);

    const goal: GoalSpec = {
      id: "submit-dispatch-request",
      kind: "achieve_facts",
      facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
      inputBindings: {
        requester: "Jordan Vance",
        department: "OPS-42",
        notes: "Deliver to loading dock B"
      }
    };

    const directWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const directResult = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world: directWorld,
      kb,
      goal
    });
    expect(directResult.status).toBe("achieved");
    expect(directWorld.currentScreen()).toBe(scenario.expectedFinalScreen);
    assertProofTreeInvariants(directResult);

    const errorWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    errorWorld.execute("enter_text", { target: "f-requester", text: "Jordan Vance" });
    errorWorld.execute("activate", { target: "f-submit" });
    expect(errorWorld.currentScreen()).toBe("intake_form_error");

    const recoveryResult = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world: errorWorld,
      kb,
      goal
    });
    expect(recoveryResult.status).toBe("achieved");
    expect(errorWorld.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(
      recoveryResult.steps[0]?.inferenceState.derivedFacts.some(
        (fact) =>
          fact.predicate === "view_state" &&
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === "validation_error"
      )
    ).toBe(true);
    assertProofTreeInvariants(recoveryResult);
  });

  it("solves Paginated Directory extracting rows across both slices and completing urgent triage", () => {
    const scenario = createPaginatedDirectoryBenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedDomainPack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const goal: GoalSpec = {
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
            whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))
          ],
          inputBindings: {
            targetQuery: "urgent"
          }
        }
      ]
    };

    const result = runSymbolicBenchmarkLoop({
      environment: scenario.environment,
      world,
      kb,
      goal
    });

    expect(result.status).toBe("achieved");
    expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(result.dataReturned).toHaveLength(2);
    expect(world.currentState().triagedIds).toEqual(["INC-103"]);

    expect(
      result.steps.some((step) =>
        step.decision.proofTree.runnerUps.some((ru) => ru.reason === "cycle_detected")
      )
    ).toBe(true);

    assertProofTreeInvariants(result);
  });
});
