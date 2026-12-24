import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { KnowledgePack, RuleProvenance } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { compileKnowledgeBase } from "../index.ts";

function makeProvenance(overrides?: Partial<RuleProvenance>): RuleProvenance {
  return {
    supportCount: 5,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: 1000,
    linguisticMatchStrength: 0.9,
    supportIds: ["obs_1"],
    logicalCounterexampleIds: [],
    ...overrides
  };
}

function makePack(partial: Omit<KnowledgePack, "schemaVersion" | "digest"> & { withDigest?: boolean }): KnowledgePack {
  const { withDigest, ...rest } = partial;
  const base: KnowledgePack = {
    schemaVersion: "1.0.0",
    ...rest
  };
  if (withDigest) {
    return {
      ...base,
      digest: computeKnowledgePackDigest(base)
    };
  }
  return base;
}

describe("knowledge-base compileKnowledgeBase", () => {
  it("compiles layered packs, builds transitive is_a taxonomy, merged lexicon, and stratified rule indexes", () => {
    const environment = defineEnvironment({
      id: "inventory-env",
      title: "Inventory",
      runtime: "inventory-env",
      attributes: {
        role: { weight: 3 },
        label: { weight: 4 }
      },
      identity: { idFrom: ["role", "label"] },
      actions: {
        activate: {
          description: "Activate target.",
          params: z.object({ target: environmentNodeId() })
        }
      },
      guidance: { instructions: "Use inventory actions." }
    });

    const l1Pack = makePack({
      id: "pack.l1.global",
      version: "0.1.0",
      name: "Global Seed",
      layer: "l1_global",
      withDigest: true,
      facts: [
        {
          id: "fact.mug_is_drinkware",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "mug" },
            { kind: "literal", value: "drinkware" }
          ],
          layer: "l1_global",
          evidenceGrade: "validated"
        },
        {
          id: "fact.drinkware_is_product",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "drinkware" },
            { kind: "literal", value: "product" }
          ],
          layer: "l1_global",
          evidenceGrade: "validated"
        }
      ],
      lexicon: [
        {
          id: "lex.confirm",
          concept: "confirm_action",
          surfaceForms: ["Confirm", "Submit"],
          synonyms: ["Proceed"],
          polarity: "positive",
          layer: "l1_global",
          evidenceGrade: "validated"
        }
      ],
      rules: [
        {
          kind: "fact",
          id: "rule.fact.stratum1",
          stratum: 1,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "is_actionable",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          assert: {
            predicate: "ready_target",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "fact",
          id: "rule.fact.stratum0",
          stratum: 0,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "offers_action",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "activate" }
                ]
              }
            }
          ],
          assert: {
            predicate: "is_actionable",
            args: [{ kind: "variable", name: "n" }]
          }
        }
      ]
    });

    const l2Pack = makePack({
      id: "pack.l2.inventory",
      version: "0.1.0",
      name: "Inventory Pack",
      layer: "l2_environment",
      environmentId: "inventory-env",
      dependsOn: ["pack.l1.global"],
      withDigest: true,
      facts: [
        {
          id: "fact.product_is_entity",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "product" },
            { kind: "literal", value: "entity" }
          ],
          layer: "l2_environment",
          evidenceGrade: "validated"
        }
      ],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.transition.activate_ready",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "ready_target",
                args: [{ kind: "variable", name: "target" }]
              }
            }
          ],
          do: {
            action: "activate",
            target: { kind: "variable", name: "target" }
          },
          expect: [{ kind: "context_changed", field: "stage" }],
          safety: "reversible"
        },
        {
          kind: "method",
          id: "rule.method.complete_step",
          layer: "l2_environment",
          evidenceGrade: "promoted",
          provenance: makeProvenance(),
          goal: {
            predicate: "step_completed",
            args: [{ kind: "variable", name: "target" }]
          },
          when: [],
          steps: [
            {
              kind: "action",
              action: {
                action: "activate",
                target: { kind: "variable", name: "target" }
              },
              ruleId: "rule.transition.activate_ready"
            }
          ],
          verify: [],
          lineage: {
            derivedFromRules: ["rule.transition.activate_ready"],
            derivedFromObservationIds: ["obs_0"]
          }
        }
      ]
    });

    const kb = compileKnowledgeBase([l1Pack, l2Pack], environment);

    expect(kb.packIds).toEqual(["pack.l1.global", "pack.l2.inventory"]);
    expect(kb.environmentId).toBe("inventory-env");

    // Transitive is_a taxonomy
    expect(kb.isSubtypeOf("mug", "mug")).toBe(true);
    expect(kb.isSubtypeOf("mug", "drinkware")).toBe(true);
    expect(kb.isSubtypeOf("mug", "product")).toBe(true);
    expect(kb.isSubtypeOf("mug", "entity")).toBe(true);
    expect(kb.isSubtypeOf("entity", "mug")).toBe(false);

    // Merged lexicon index (surfaceForms + synonyms normalized)
    expect(kb.lexiconBySurfaceForm.get("confirm")).toHaveLength(1);
    expect(kb.lexiconBySurfaceForm.get("proceed")).toHaveLength(1);
    expect(kb.lexiconByConcept.get("confirm_action")).toHaveLength(1);

    // Stratified FactRule buckets sorted by stratum ascending
    expect(kb.factRulesByStratum.map((bucket) => bucket.stratum)).toEqual([0, 1]);
    expect(kb.factRulesByStratum[0]?.rules[0]?.id).toBe("rule.fact.stratum0");
    expect(kb.factRulesByStratum[1]?.rules[0]?.id).toBe("rule.fact.stratum1");

    // Transition and Method indexes
    expect(kb.transitionRulesByAction.get("activate")).toHaveLength(1);
    expect(kb.methodRulesByGoalPredicate.get("step_completed")).toHaveLength(1);
    expect(kb.rulesById.size).toBe(4);
  });

  it("rejects out-of-order layers, missing dependencies, duplicate pack IDs, and mismatched digests", () => {
    const l2Pack = makePack({
      id: "pack.l2",
      version: "0.1.0",
      name: "L2",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: []
    });
    const l1Pack = makePack({
      id: "pack.l1",
      version: "0.1.0",
      name: "L1",
      layer: "l1_global",
      facts: [],
      lexicon: [],
      rules: []
    });

    expect(() => compileKnowledgeBase([l2Pack, l1Pack])).toThrow("invalid_pack_layer_order");
    expect(() => compileKnowledgeBase([l1Pack, l1Pack])).toThrow("duplicate_pack_id");

    const missingDepPack = makePack({
      id: "pack.dep",
      version: "0.1.0",
      name: "Missing Dep",
      layer: "l2_environment",
      dependsOn: ["nonexistent"],
      facts: [],
      lexicon: [],
      rules: []
    });
    expect(() => compileKnowledgeBase([missingDepPack])).toThrow("missing_pack_dependency");

    const badDigestPack: KnowledgePack = {
      ...l1Pack,
      digest: "0".repeat(64)
    };
    expect(() => compileKnowledgeBase([badDigestPack])).toThrow("digest_mismatch");

    const envMismatchPack = makePack({
      id: "pack.wrong_env",
      version: "0.1.0",
      name: "Wrong Env",
      layer: "l2_environment",
      environmentId: "other-env",
      facts: [],
      lexicon: [],
      rules: []
    });
    const env = defineEnvironment({
      id: "expected-env",
      title: "Expected",
      runtime: "expected-env",
      attributes: { role: { weight: 1 } },
      identity: { idFrom: ["role"] },
      actions: {},
      guidance: { instructions: "Operate expected env." }
    });
    expect(() => compileKnowledgeBase([envMismatchPack], env)).toThrow("environment_mismatch");
  });

  it("handles cyclic is_a taxonomy facts safely without infinite recursion", () => {
    const cyclicPack = makePack({
      id: "pack.cyclic_taxonomy",
      version: "0.1.0",
      name: "Cyclic Taxonomy",
      layer: "l1_global",
      facts: [
        {
          id: "fact.a_is_b",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "alpha" },
            { kind: "literal", value: "beta" }
          ],
          layer: "l1_global",
          evidenceGrade: "validated"
        },
        {
          id: "fact.b_is_a",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "beta" },
            { kind: "literal", value: "alpha" }
          ],
          layer: "l1_global",
          evidenceGrade: "validated"
        }
      ],
      lexicon: [],
      rules: []
    });

    const kb = compileKnowledgeBase([cyclicPack]);
    expect(kb.isSubtypeOf("alpha", "beta")).toBe(true);
    expect(kb.isSubtypeOf("beta", "alpha")).toBe(true);
    expect(kb.isSubtypeOf("alpha", "gamma")).toBe(false);
  });
});
