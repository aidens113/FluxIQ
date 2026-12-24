import { describe, expect, it } from "vitest";
import {
  connectionRuleSchema,
  factRuleSchema,
  methodRuleSchema,
  transitionRuleSchema
} from "../index.ts";

const sampleProvenance = {
  supportCount: 4,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 2,
  recencyMs: 10_000,
  linguisticMatchStrength: 0.9,
  supportIds: ["obs-1"],
  logicalCounterexampleIds: []
};

describe("rules contracts", () => {
  it("parses FactRule, TransitionRule, and MethodRule through ConnectionRule union", () => {
    const factRule = factRuleSchema.parse({
      kind: "fact",
      id: "rule.fact.selectable_item",
      stratum: 1,
      layer: "l1_global",
      evidenceGrade: "validated",
      provenance: sampleProvenance,
      when: [
        {
          atom: {
            predicate: "node_attr",
            args: [
              { kind: "variable", name: "n" },
              { kind: "literal", value: "role" },
              { kind: "literal", value: "action_trigger" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "activatable",
        args: [{ kind: "variable", name: "n" }]
      }
    });

    const transitionRule = transitionRuleSchema.parse({
      kind: "transition",
      id: "rule.transition.add_to_basket",
      layer: "l2_environment",
      evidenceGrade: "corroborated",
      provenance: sampleProvenance,
      when: [
        {
          atom: {
            predicate: "phrase_concept",
            args: [
              { kind: "variable", name: "btn" },
              { kind: "literal", value: "add_to_basket" }
            ]
          }
        }
      ],
      do: {
        action: "activate",
        target: { kind: "variable", name: "btn" }
      },
      expect: [
        {
          kind: "context_changed",
          field: "basketCount"
        }
      ],
      safety: "reversible"
    });

    const methodRule = methodRuleSchema.parse({
      kind: "method",
      id: "rule.method.acquire_item",
      layer: "l2_5_workspace",
      evidenceGrade: "promoted",
      provenance: sampleProvenance,
      goal: {
        predicate: "in_basket",
        args: [{ kind: "variable", name: "item" }]
      },
      when: [],
      steps: [
        {
          kind: "subgoal",
          goal: {
            predicate: "focused_item",
            args: [{ kind: "variable", name: "item" }]
          }
        },
        {
          kind: "action",
          action: {
            action: "activate",
            target: { kind: "variable", name: "addButton" }
          },
          ruleId: transitionRule.id
        }
      ],
      verify: [
        {
          atom: {
            predicate: "in_basket",
            args: [{ kind: "variable", name: "item" }]
          },
          expectedTruth: "true"
        }
      ],
      lineage: {
        derivedFromRules: [factRule.id, transitionRule.id],
        derivedFromObservationIds: ["obs-10", "obs-11"]
      }
    });

    expect(connectionRuleSchema.parse(factRule).kind).toBe("fact");
    expect(connectionRuleSchema.parse(transitionRule).kind).toBe("transition");
    expect(connectionRuleSchema.parse(methodRule).kind).toBe("method");
  });

  it("rejects negative stratum and empty method steps", () => {
    expect(
      factRuleSchema.safeParse({
        kind: "fact",
        id: "bad-stratum",
        stratum: -1,
        layer: "l1_global",
        evidenceGrade: "hypothesis",
        provenance: sampleProvenance,
        when: [],
        assert: { predicate: "p", args: [{ kind: "literal", value: 1 }] }
      }).success
    ).toBe(false);

    expect(
      methodRuleSchema.safeParse({
        kind: "method",
        id: "empty-steps",
        layer: "l2_5_workspace",
        evidenceGrade: "hypothesis",
        provenance: sampleProvenance,
        goal: { predicate: "done", args: [{ kind: "literal", value: true }] },
        when: [],
        steps: [],
        verify: [],
        lineage: { derivedFromRules: [], derivedFromObservationIds: [] }
      }).success
    ).toBe(false);
  });
});
