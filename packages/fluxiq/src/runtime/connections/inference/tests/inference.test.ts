import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest, derivationStepSchema } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildUnificationContext,
  collectCandidateAssertions,
  evaluateConditionClauses,
  runStratifiedInference,
  unifyAtom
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

function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function ingestSampleCatalogView() {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], SHARED_BENCHMARK_ENVIRONMENT);
  const view: EnvironmentView = {
    settled: true,
    context: { screen: "catalog_demo" },
    nodes: [
      {
        ref: "card-mug",
        attributes: {
          role: "product_card",
          label: "Stoneware Travel Mug",
          category: "drinkware"
        },
        children: [
          {
            ref: "mug-price",
            attributes: { role: "price", label: "$19.25" }
          },
          {
            ref: "mug-stock",
            attributes: { role: "badge", label: "In Stock" }
          }
        ]
      },
      {
        ref: "card-grinder",
        attributes: {
          role: "product_card",
          label: "Cast Iron Burr Grinder",
          category: "kitchenware"
        },
        children: [
          {
            ref: "grinder-stock",
            attributes: { role: "badge", label: "Out of Stock" }
          },
          {
            ref: "grinder-btn",
            attributes: { role: "control", label: "Add to Basket", disabled: true },
            actions: ["activate"]
          }
        ]
      }
    ]
  };

  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 1_000
  });

  return { kb, workingMemory };
}

describe("symbolic inference engine (unification + stratified K3 forward chaining)", () => {
  it("unifies transitive is_a relations deterministically using kb.isSubtypeOf", () => {
    const { kb, workingMemory } = ingestSampleCatalogView();
    const state = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(state, workingMemory);

    const directCheck = unifyAtom(atom("is_a", lit("mug"), lit("product")), ctx);
    expect(directCheck).toHaveLength(1);
    expect(directCheck[0]?.truth).toBe("true");

    const ancestorMatches = unifyAtom(atom("is_a", lit("mug"), v("ancestor", "string")), ctx);
    const ancestors = ancestorMatches.map((m) =>
      m.bindings.ancestor?.kind === "literal" ? m.bindings.ancestor.value : undefined
    );
    expect(ancestors).toContain("drinkware");
    expect(ancestors).toContain("product");
    expect(ancestors).toContain("offering");
    expect(ancestors).toContain("item");
    expect(ancestors).toEqual([...ancestors].sort());
  });

  it("evaluates Kleene strong K3 truth (true, false, unknown) across clauses", () => {
    const { kb, workingMemory } = ingestSampleCatalogView();
    const state = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(state, workingMemory);

    const mugCardNode = [...workingMemory.nodes.values()].find(
      (node) => node.attributes.label === "Stoneware Travel Mug"
    );
    const grinderCardNode = [...workingMemory.nodes.values()].find(
      (node) => node.attributes.label === "Cast Iron Burr Grinder"
    );
    expect(mugCardNode).toBeDefined();
    expect(grinderCardNode).toBeDefined();

    // True for in-stock mug card
    const trueEval = evaluateConditionClauses(
      [clause(atom("item_available", { kind: "nodeId", nodeId: mugCardNode!.nodeId }))],
      ctx
    );
    expect(trueEval.truth).toBe("true");

    // Explicitly false for out-of-stock grinder card
    const falseEval = evaluateConditionClauses(
      [clause(atom("item_available", { kind: "nodeId", nodeId: grinderCardNode!.nodeId }))],
      ctx
    );
    expect(falseEval.truth).toBe("false");
    expect(falseEval.failedConditions).toHaveLength(1);

    // Unknown for non-existent view state (open-world semantics)
    const unknownEval = evaluateConditionClauses(
      [clause(atom("view_state", lit("auth_gate")))],
      ctx
    );
    expect(unknownEval.truth).toBe("unknown");

    // Kleene strong K3 conjunction: unknown AND false === false
    const strongK3 = evaluateConditionClauses(
      [
        clause(atom("view_state", lit("auth_gate"))),
        clause(atom("item_available", { kind: "nodeId", nodeId: grinderCardNode!.nodeId }))
      ],
      ctx
    );
    expect(strongK3.truth).toBe("false");

    // expectedTruth: "unknown" succeeds when no view_blocked exists
    const absentEval = evaluateConditionClauses(
      [clause(atom("view_blocked", v("reason", "string")), "unknown")],
      ctx
    );
    expect(absentEval.truth).toBe("true");
  });

  it("supports built-in text_contains, matches_query (with taxonomy), and input_binding", () => {
    const { kb, workingMemory } = ingestSampleCatalogView();
    const state = runStratifiedInference({
      kb,
      workingMemory,
      inputBindings: { query: "drinkware", passcode: "ALPHA-774" }
    });
    const ctx = buildUnificationContext(state, workingMemory);

    const textMatches = evaluateConditionClauses(
      [clause(atom("text_contains", v("node", "nodeId"), lit("travel mug")))],
      ctx
    );
    expect(textMatches.truth).toBe("true");
    expect(textMatches.matches).toHaveLength(1);

    const queryMatches = evaluateConditionClauses(
      [
        clause(atom("input_binding", lit("query"), v("q", "string"))),
        clause(atom("matches_query", v("node", "nodeId"), v("q", "string")))
      ],
      ctx
    );
    expect(queryMatches.truth).toBe("true");
    expect(queryMatches.matches.length).toBeGreaterThanOrEqual(1);
  });

  it("derives multi-stratum facts with valid DerivationSteps deterministically without mutating inputs", () => {
    const { kb, workingMemory } = ingestSampleCatalogView();
    const obsCountBefore = workingMemory.observations.length;
    const factCountBefore = kb.facts.length;

    const first = runStratifiedInference({ kb, workingMemory });
    const second = runStratifiedInference({ kb, workingMemory });

    expect(workingMemory.observations.length).toBe(obsCountBefore);
    expect(kb.facts.length).toBe(factCountBefore);

    // Stratum 0 -> container_price & item_available (each on parent container + repeating-group owner); Stratum 1 -> control_unavailable; Stratum 2 -> container_purchasable
    expect(first.derivedFactsByPredicate.get("container_price")?.length).toBe(2);
    expect(first.derivedFactsByPredicate.get("item_available")?.length).toBe(4);
    expect(first.derivedFactsByPredicate.get("control_unavailable")?.length).toBe(1);

    const purchasable = first.derivedFactsByPredicate.get("container_purchasable") ?? [];
    expect(purchasable.some((fact) => fact.truth === "true")).toBe(true);
    expect(purchasable.some((fact) => fact.truth === "false")).toBe(true);

    // Every derivation step matches the contract schema and carries supporting children
    for (const step of first.derivationSteps) {
      expect(() => derivationStepSchema.parse(step)).not.toThrow();
      expect(step.children?.length).toBeGreaterThan(0);
    }

    // Bit-for-bit deterministic output
    expect(first.derivationSteps).toEqual(second.derivationSteps);
    expect(first.derivedFacts.map((fact) => fact.id)).toEqual(
      second.derivedFacts.map((fact) => fact.id)
    );
  });

  it("propagates explicit truth values from KB facts and extraFacts into K3 inference", () => {
    const kbFalseFact: KnowledgeFact = {
      id: "fact.kb.disallowed",
      predicate: "feature_enabled",
      args: [lit("bulk_delete")],
      truth: "false",
      layer: "l2_environment",
      evidenceGrade: "validated"
    };
    const kbDefaultFact: KnowledgeFact = {
      id: "fact.kb.default_true",
      predicate: "feature_enabled",
      args: [lit("quick_filter")],
      layer: "l2_environment",
      evidenceGrade: "validated"
    };
    const kbUnknownFact: KnowledgeFact = {
      id: "fact.kb.uncertain",
      predicate: "feature_enabled",
      args: [lit("beta_export")],
      truth: "unknown",
      layer: "l2_environment",
      evidenceGrade: "validated"
    };
    const packPayload = {
      schemaVersion: "1.0.0" as const,
      id: "test.inference.truth-pack",
      version: "0.1.0",
      name: "Test Truth Pack",
      layer: "l2_environment" as const,
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [kbFalseFact, kbDefaultFact, kbUnknownFact],
      lexicon: [],
      rules: []
    };
    const pack: KnowledgePack = {
      ...packPayload,
      digest: computeKnowledgePackDigest(packPayload)
    };

    const extraFalseFact: KnowledgeFact = {
      id: "fact.extra.disallowed",
      predicate: "runtime_flag",
      args: [lit("auto_commit")],
      truth: "false",
      layer: "l3_task",
      evidenceGrade: "observed_fact"
    };
    const extraDefaultFact: KnowledgeFact = {
      id: "fact.extra.default_true",
      predicate: "runtime_flag",
      args: [lit("safe_preview")],
      layer: "l3_task",
      evidenceGrade: "observed_fact"
    };

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], SHARED_BENCHMARK_ENVIRONMENT);
    const { workingMemory } = ingestSampleCatalogView();
    const state = runStratifiedInference({
      kb,
      workingMemory,
      extraFacts: [extraFalseFact, extraDefaultFact]
    });
    const ctx = buildUnificationContext(state, workingMemory);

    const kbAssertions = collectCandidateAssertions(atom("feature_enabled", lit("bulk_delete")), ctx);
    const kbFalseCandidate = kbAssertions.find((entry) => entry.id === "fact.kb.disallowed");
    expect(kbFalseCandidate?.truth).toBe("false");
    expect(kbFalseCandidate?.derivationStep.truth).toBe("false");

    const extraAssertions = collectCandidateAssertions(atom("runtime_flag", lit("auto_commit")), ctx);
    const extraFalseCandidate = extraAssertions.find((entry) => entry.id === "fact.extra.disallowed");
    expect(extraFalseCandidate?.truth).toBe("false");
    expect(extraFalseCandidate?.derivationStep.truth).toBe("false");

    // KB fact with truth: "false" evaluates as "false" when expectedTruth defaults to "true"
    const kbFalseEval = evaluateConditionClauses(
      [clause(atom("feature_enabled", lit("bulk_delete")))],
      ctx
    );
    expect(kbFalseEval.truth).toBe("false");
    expect(kbFalseEval.failedConditions).toHaveLength(1);

    // Matching expectedTruth: "false" succeeds and preserves false derivationStep
    const kbNegatedEval = evaluateConditionClauses(
      [clause(atom("feature_enabled", lit("bulk_delete")), "false")],
      ctx
    );
    expect(kbNegatedEval.truth).toBe("true");
    expect(kbNegatedEval.matches).toHaveLength(1);
    expect(kbNegatedEval.matches[0]?.derivationSteps[0]?.truth).toBe("false");

    // KB fact with omitted truth defaults to "true"; truth: "unknown" stays "unknown"
    expect(
      evaluateConditionClauses([clause(atom("feature_enabled", lit("quick_filter")))], ctx).truth
    ).toBe("true");
    expect(
      evaluateConditionClauses([clause(atom("feature_enabled", lit("beta_export")))], ctx).truth
    ).toBe("unknown");

    // extraFacts with truth: "false" evaluates as "false" and participates in strong K3 conjunction
    const extraFalseEval = evaluateConditionClauses(
      [clause(atom("runtime_flag", lit("auto_commit")))],
      ctx
    );
    expect(extraFalseEval.truth).toBe("false");
    expect(
      evaluateConditionClauses(
        [
          clause(atom("feature_enabled", lit("beta_export"))),
          clause(atom("runtime_flag", lit("auto_commit")))
        ],
        ctx
      ).truth
    ).toBe("false");
    expect(
      evaluateConditionClauses([clause(atom("runtime_flag", lit("safe_preview")))], ctx).truth
    ).toBe("true");
  });
});
