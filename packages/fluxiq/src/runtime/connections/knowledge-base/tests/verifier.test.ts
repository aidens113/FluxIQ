import { describe, expect, it } from "vitest";
import type { KnowledgePack, RuleProvenance } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { verifyKnowledgeBase } from "../index.ts";

function makeProvenance(): RuleProvenance {
  return {
    supportCount: 4,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: 2,
    recencyMs: 1000,
    linguisticMatchStrength: 0.85,
    supportIds: ["obs_1"],
    logicalCounterexampleIds: []
  };
}

function buildTestEnvironment() {
  return defineEnvironment({
    id: "checkout-env",
    title: "Checkout Env",
    runtime: "checkout-env",
    attributes: {
      role: { weight: 3 },
      label: { weight: 4 },
      status: { state: true },
      internal_score: { exposeToReasoner: false }
    },
    identity: { idFrom: ["role", "label"] },
    actions: {
      activate: {
        description: "Activate control.",
        params: z.object({ target: environmentNodeId() })
      },
      dismiss: {
        description: "Dismiss control.",
        params: z.object({ target: environmentNodeId() })
      },
      submit_payment: {
        description: "Complete irreversible purchase.",
        params: z.object({ target: environmentNodeId() }),
        lasting: "money"
      }
    },
    guidance: { instructions: "Operate checkout controls." }
  });
}

describe("knowledge-base Static Knowledge Verifier", () => {
  it("passes a clean, strictly stratified, non-conflicting knowledge pack", () => {
    const environment = buildTestEnvironment();
    const cleanPack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.clean",
      version: "0.1.0",
      name: "Clean Pack",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "fact",
          id: "fact.s0",
          stratum: 0,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          assert: {
            predicate: "is_trigger",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "fact",
          id: "fact.s1",
          stratum: 1,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "is_trigger",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          assert: {
            predicate: "ready_trigger",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "transition",
          id: "trans.lasting_ok",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "ready_trigger",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          do: {
            action: "submit_payment",
            target: { kind: "variable", name: "n" }
          },
          expect: [{ kind: "context_changed", field: "order_state" }],
          safety: "lasting"
        }
      ]
    };

    const result = verifyKnowledgeBase([cleanPack], environment);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("1. catches undeclared_attribute and undeclared_action against Environment", () => {
    const environment = buildTestEnvironment();
    const pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.undeclared",
      version: "0.1.0",
      name: "Undeclared Refs",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.bad_refs",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "ghost_attr" },
                  { kind: "literal", value: "yes" }
                ]
              }
            }
          ],
          do: {
            action: "ghost_action",
            target: { kind: "variable", name: "n" }
          },
          expect: [],
          safety: "reversible"
        }
      ]
    };

    const result = verifyKnowledgeBase([pack], environment);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "undeclared_attribute" && i.attribute === "ghost_attr")).toBe(true);
    expect(result.issues.some((i) => i.code === "undeclared_action" && i.action === "ghost_action")).toBe(true);
  });

  it("2. catches fact_rule_cycle and strict invalid_stratum violations", () => {
    const pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.cycles",
      version: "0.1.0",
      name: "Cycles & Bad Strata",
      layer: "l1_global",
      facts: [],
      lexicon: [],
      rules: [
        // Cycle: pred_a <-> pred_b
        {
          kind: "fact",
          id: "rule.cycle_a",
          stratum: 0,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [{ atom: { predicate: "pred_b", args: [{ kind: "variable", name: "x" }] } }],
          assert: { predicate: "pred_a", args: [{ kind: "variable", name: "x" }] }
        },
        {
          kind: "fact",
          id: "rule.cycle_b",
          stratum: 1,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [{ atom: { predicate: "pred_a", args: [{ kind: "variable", name: "x" }] } }],
          assert: { predicate: "pred_b", args: [{ kind: "variable", name: "x" }] }
        },
        // Acyclic but violates strict stratification (same stratum 2 -> 2)
        {
          kind: "fact",
          id: "rule.same_stratum_producer",
          stratum: 2,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [{ atom: { predicate: "node_present", args: [{ kind: "variable", name: "x" }] } }],
          assert: { predicate: "pred_c", args: [{ kind: "variable", name: "x" }] }
        },
        {
          kind: "fact",
          id: "rule.same_stratum_consumer",
          stratum: 2,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [{ atom: { predicate: "pred_c", args: [{ kind: "variable", name: "x" }] } }],
          assert: { predicate: "pred_d", args: [{ kind: "variable", name: "x" }] }
        }
      ]
    };

    const result = verifyKnowledgeBase([pack]);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "fact_rule_cycle")).toBe(true);
    expect(
      result.issues.some(
        (i) => i.code === "invalid_stratum" && i.ruleId === "rule.same_stratum_consumer"
      )
    ).toBe(true);
  });

  it("3. catches transition_conflict for same layer/grade with identical normalized when commanding different actions or conflicting expectations", () => {
    const environment = buildTestEnvironment();
    const pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.conflicts",
      version: "0.1.0",
      name: "Transition Conflicts",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.conflict_1",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "nodeA" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            },
            {
              atom: {
                predicate: "offers_action",
                args: [
                  { kind: "variable", name: "nodeA" },
                  { kind: "literal", value: "activate" }
                ]
              }
            }
          ],
          do: { action: "activate", target: { kind: "variable", name: "nodeA" } },
          expect: [{ kind: "context_changed", field: "stage", expectedValue: { kind: "literal", value: "done" } }],
          safety: "reversible"
        },
        {
          kind: "transition",
          id: "rule.conflict_2",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          // Same clauses in reversed order and renamed variable `nodeB`!
          when: [
            {
              atom: {
                predicate: "offers_action",
                args: [
                  { kind: "variable", name: "nodeB" },
                  { kind: "literal", value: "activate" }
                ]
              }
            },
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "nodeB" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: { action: "dismiss", target: { kind: "variable", name: "nodeB" } },
          expect: [{ kind: "context_changed", field: "stage", expectedValue: { kind: "literal", value: "closed" } }],
          safety: "reversible"
        }
      ]
    };

    const result = verifyKnowledgeBase([pack], environment);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "transition_conflict")).toBe(true);
  });

  it("3b. catches transition_conflict when identical layer/grade/when/action declare conflicting expectations", () => {
    const environment = buildTestEnvironment();
    const pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.expect_conflicts",
      version: "0.1.0",
      name: "Expectation Conflicts",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.exp_1",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "t" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: { action: "activate", target: { kind: "variable", name: "t" } },
          expect: [{ kind: "context_changed", field: "status", expectedValue: { kind: "literal", value: "approved" } }],
          safety: "reversible"
        },
        {
          kind: "transition",
          id: "rule.exp_2",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: { action: "activate", target: { kind: "variable", name: "n" } },
          expect: [{ kind: "context_changed", field: "status", expectedValue: { kind: "literal", value: "rejected" } }],
          safety: "reversible"
        }
      ]
    };

    const result = verifyKnowledgeBase([pack], environment);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "transition_conflict" && i.ruleId === "rule.exp_1")).toBe(true);
  });

  it("4. catches shadowed_rule when a lower-layer/lower-grade rule matches a higher-priority rule for the same action", () => {
    const environment = buildTestEnvironment();
    const l1Pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.l1",
      version: "0.1.0",
      name: "L1",
      layer: "l1_global",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.l1.activate",
          layer: "l1_global",
          evidenceGrade: "hypothesis",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "x" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: { action: "activate", target: { kind: "variable", name: "x" } },
          expect: [],
          safety: "reversible"
        }
      ]
    };

    const l2Pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.l2",
      version: "0.1.0",
      name: "L2",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "transition",
          id: "rule.l2.activate",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "target" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: { action: "activate", target: { kind: "variable", name: "target" } },
          expect: [],
          safety: "reversible"
        }
      ]
    };

    const warningResult = verifyKnowledgeBase([l1Pack, l2Pack], environment);
    expect(warningResult.issues.some((i) => i.code === "shadowed_rule" && i.ruleId === "rule.l1.activate")).toBe(true);

    const strictResult = verifyKnowledgeBase([l1Pack, l2Pack], environment, {
      rejectShadowedRules: true
    });
    expect(strictResult.ok).toBe(false);
  });

  it("5. catches safety_violation for secret attribute patterns, exposeToReasoner:false, and read_only on lasting actions", () => {
    const environment = buildTestEnvironment();
    const unsafePack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.unsafe",
      version: "0.1.0",
      name: "Unsafe Pack",
      layer: "l2_environment",
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "fact",
          id: "rule.reads_secret",
          stratum: 0,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "authToken" },
                  { kind: "variable", name: "v" }
                ]
              }
            }
          ],
          assert: {
            predicate: "has_secret",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "fact",
          id: "rule.reads_hidden_attr",
          stratum: 0,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "internal_score" },
                  { kind: "variable", name: "s" }
                ]
              }
            }
          ],
          assert: {
            predicate: "has_internal",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "transition",
          id: "rule.unsafe_lasting",
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: makeProvenance(),
          when: [
            {
              atom: {
                predicate: "node_attr",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "role" },
                  { kind: "literal", value: "trigger" }
                ]
              }
            }
          ],
          do: {
            action: "submit_payment",
            target: { kind: "variable", name: "n" }
          },
          expect: [],
          safety: "read_only"
        }
      ]
    };

    const result = verifyKnowledgeBase([unsafePack], environment);
    expect(result.ok).toBe(false);
    expect(
      result.issues.some((i) => i.code === "safety_violation" && i.ruleId === "rule.reads_secret")
    ).toBe(true);
    expect(
      result.issues.some((i) => i.code === "safety_violation" && i.ruleId === "rule.reads_hidden_attr")
    ).toBe(true);
    expect(
      result.issues.some(
        (i) => i.code === "safety_violation" && i.ruleId === "rule.unsafe_lasting" && i.action === "submit_payment"
      )
    ).toBe(true);
  });
});
