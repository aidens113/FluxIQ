import { describe, expect, it } from "vitest";
import { derivationStepSchema } from "@fluxiq/contracts/connections";
import type { ConditionClause, FactAtom, FactTerm } from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildUnificationContext,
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

    // Stratum 0 -> container_price & item_available; Stratum 1 -> control_unavailable; Stratum 2 -> container_purchasable
    expect(first.derivedFactsByPredicate.get("container_price")?.length).toBe(1);
    expect(first.derivedFactsByPredicate.get("item_available")?.length).toBe(2);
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
});
